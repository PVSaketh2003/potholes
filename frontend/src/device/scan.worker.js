// Finds potholes on the visitor's own device: decode with WebCodecs, detect with the graphics card (or the processor), no upload.
import * as ort from 'onnxruntime-web/webgpu'
import wasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url'
import { ALL_FORMATS, BlobSource, Input, VideoSampleSink } from 'mediabunny'
import objectsUrl from '../../models/objects.onnx?url'
import potholesUrl from '../../models/potholes.onnx?url'
import { Tracker, covered, finish, nms } from './road.js'
import { Unroller } from './unroll.js'

const SIZE = 512, SPOTS = 5376, CONF = 0.25, LONGEST = 1800
const SOLID = [0, 1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 13, 14, 15, 16, 17, 18, 19, 24, 25, 26, 28] // COCO classes that are never road
ort.env.wasm.wasmPaths = { wasm }
ort.env.wasm.numThreads = 1
ort.env.logLevel = 'error'

class Bad extends Error {}
const post = (type, data, move) => self.postMessage({ type, ...data }, move || [])
let models

async function load() {
  if (models) return models
  const got = [0, 0], all = 38.2e6
  const fetched = await Promise.all([potholesUrl, objectsUrl].map(async (url, i) => {
    const r = await fetch(url)
    if (!r.ok) throw new Bad('The detector could not be downloaded. Check your connection and try again.')
    const parts = [], reader = r.body.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      parts.push(value); got[i] += value.length
      post('stage', { stage: 'Getting the detector ready', progress: Math.min((got[0] + got[1]) / all, 1) * 0.04 })
    }
    return new Uint8Array(await new Blob(parts).arrayBuffer())
  }))
  post('stage', { stage: 'Warming up the detector', progress: 0.04 })
  const gpu = await navigator.gpu?.requestAdapter().catch(() => null)
  for (const on of gpu ? ['webgpu', 'wasm'] : ['wasm']) {
    try {
      const made = []
      for (const bytes of fetched) made.push(await ort.InferenceSession.create(bytes, { executionProviders: [on] }))
      return (models = { potholes: made[0], objects: made[1], on })
    } catch (e) { if (on === 'wasm') throw e }
  }
}

const eye = new OffscreenCanvas(SIZE, SIZE), look = eye.getContext('2d', { willReadFrequently: true })
function see(canvas) { // letterboxed into a square, as in training
  const k = Math.min(SIZE / canvas.width, SIZE / canvas.height), w = Math.round(canvas.width * k), h = Math.round(canvas.height * k), x = (SIZE - w) >> 1, y = (SIZE - h) >> 1
  look.fillStyle = 'rgb(114,114,114)'; look.fillRect(0, 0, SIZE, SIZE); look.drawImage(canvas, x, y, w, h)
  const px = look.getImageData(0, 0, SIZE, SIZE).data, n = SIZE * SIZE, data = new Float32Array(3 * n)
  for (let i = 0; i < n; i++) { data[i] = px[i * 4] / 255; data[i + n] = px[i * 4 + 1] / 255; data[i + 2 * n] = px[i * 4 + 2] / 255 }
  return { tensor: new ort.Tensor('float32', data, [1, 3, SIZE, SIZE]), x, y, w, h }
}
async function detect(session, view, classes) {
  const feeds = { [session.inputNames[0]]: view.tensor }, out = (await session.run(feeds))[session.outputNames[0]], d = out.data, found = []
  const clip = (v) => Math.max(0, Math.min(1, v))
  for (let i = 0; i < SPOTS; i++) {
    let conf = 0
    if (!classes) conf = d[4 * SPOTS + i]
    else { let best = -1; for (let c = 0; c < 80; c++) { const s = d[(4 + c) * SPOTS + i]; if (s > conf) { conf = s; best = c } } if (!classes.includes(best)) continue }
    if (conf < CONF) continue
    const cx = d[i], cy = d[SPOTS + i], w = d[2 * SPOTS + i], h = d[3 * SPOTS + i]
    found.push([clip((cx - w / 2 - view.x) / view.w), clip((cy - h / 2 - view.y) / view.h), clip((cx + w / 2 - view.x) / view.w), clip((cy + h / 2 - view.y) / view.h), conf])
  }
  out.dispose?.()
  return nms(found)
}
const picture = (canvas, quality) => canvas.convertToBlob({ type: 'image/webp', quality })
const round = (v, n) => +v.toFixed(n)

async function scan(file) {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS })
  const track = await input.getPrimaryVideoTrack().catch(() => { throw new Bad('This file could not be read as a video.') })
  if (!track) throw new Bad('There is no video in this file.')
  if (!self.VideoDecoder || !(await track.canDecode())) throw new Bad('This browser cannot open this kind of video. An MP4 works everywhere.')
  const total = await track.computeDuration(), fps = round((await track.computePacketStats(300)).averagePacketRate, 3) || 30
  if (total > LONGEST) throw new Bad('Videos can be at most 30 minutes long.')
  const { potholes, objects, on } = await load()
  const k = Math.min(1, 1280 / Math.max(track.displayWidth, track.displayHeight)), width = Math.round(track.displayWidth * k), height = Math.round(track.displayHeight * k)
  post('start', { fps, width: track.displayWidth, height: track.displayHeight, duration: total, on })

  const canvas = new OffscreenCanvas(width, height), g = canvas.getContext('2d', { willReadFrequently: true })
  const tiles = [], keepTile = (n, px, w, h) => { const c = new OffscreenCanvas(w, h); c.getContext('2d').putImageData(new ImageData(px, w, h), 0, 0); tiles.push(picture(c, 0.82).then((blob) => post('file', { name: `strip/${n}.webp`, blob }))) }
  const road = new Unroller(width, height, keepTile), tracker = new Tracker(), tracks = new Map(), frames = []
  const poster = new OffscreenCanvas(960, Math.round((960 * height) / width)), pg = poster.getContext('2d')
  let solid = [], every = 1, sent = 0, pushed = performance.now(), busiest = -1, spent = 0, looks = 0, lastLook = -1e9
  const began = performance.now()

  for await (const sample of new VideoSampleSink(track).samples()) {
    const t = round(sample.timestamp, 3), n = frames.length
    sample.draw(g, 0, 0, width, height); sample.close()
    const turn = n % every === 0, eyes = turn && see(canvas), wait = eyes && detect(potholes, eyes)
    wait?.catch?.(() => {}) // reported where it is awaited
    road.add(g.getImageData(0, 0, width, height).data) // while the graphics card is busy with the same frame
    const boxes = []
    if (turn) {
      const before = performance.now(), found = await wait
      if (t - lastLook >= 0.165) { solid = await detect(objects, eyes, SOLID); lastLook = t }
      looks++
      if (looks > 3) spent += performance.now() - before // the first few include warming up
      if (looks === 9) every = Math.max(1, Math.min(8, Math.round((spent / 6000) * fps / 1.5))) // a slow device looks at fewer frames, not smaller ones
      for (const [id, x1, y1, x2, y2, conf] of tracker.update(found, t)) {
        const box = [x1, y1, x2, y2], cover = covered(box, solid), area = (x2 - x1) * (y2 - y1), px = [x1 * width, y1 * height, x2 * width, y2 * height]
        if (!tracks.has(id)) tracks.set(id, { first: t, hits: 0, boxes: [], cover: [], area: 0, conf: 0, near: 1e9, strip: null })
        const v = tracks.get(id)
        v.last = t; v.hits++; v.conf = Math.max(v.conf, conf); v.boxes.push([t, ...box]); v.cover.push(cover)
        if (cover <= 0.7) boxes.push([id, ...box.map((c) => round(c, 4)), round(conf, 3)])
        const [spot, off] = road.locate(px), away = off + (y2 > 0.985 ? 400 : 0)
        if (spot && away < v.near) { v.near = away; v.strip = spot }
        if (area > v.area) {
          const pad = Math.max(px[2] - px[0], px[3] - px[1]) * 0.3 + 6, a = Math.max(px[0] - pad, 0), b = Math.max(px[1] - pad, 0), w = Math.min(px[2] + pad, width) - a, h = Math.min(px[3] + pad, height) - b, s = 320 / Math.max(w, h)
          v.crop ||= new OffscreenCanvas(1, 1)
          v.crop.width = Math.max(1, Math.round(w * s)); v.crop.height = Math.max(1, Math.round(h * s))
          v.crop.getContext('2d').drawImage(canvas, a, b, w, h, 0, 0, v.crop.width, v.crop.height)
          v.area = area; v.peak = t; v.x = (x1 + x2) / 2
        }
      }
      const busy = boxes.reduce((s, b) => s + (b[3] - b[1]) * (b[4] - b[2]), 0)
      if (busy > busiest) { busiest = busy; pg.drawImage(canvas, 0, 0, poster.width, poster.height) }
    }
    frames.push([t, boxes])
    if (performance.now() - pushed > 350) {
      post('frames', { start: sent, frames: frames.slice(sent), progress: 0.05 + 0.9 * Math.min(t / total, 1), found: [...tracks.values()].filter((v) => v.hits >= 3).length })
      sent = frames.length; pushed = performance.now()
    }
  }
  if (!frames.length) throw new Bad('No frames could be read from this video.')
  post('stage', { stage: 'Laying out the road', progress: 0.97 })
  const done = finish({ frames, tracks, road, fps, every, aspect: width / height })
  await Promise.all(tiles)
  post('file', { name: 'poster.webp', blob: await picture(poster, 0.8) })
  await Promise.all(done.kept.map(async (id, i) => post('file', { name: `thumbs/${i + 1}.webp`, blob: await picture(tracks.get(id).crop, 0.78) })))
  post('done', { potholes: done.potholes, detections: done.detections, survey: { score: done.score, duration: done.duration, strip_tiles: done.length ? road.tiles : 0, strip_length: done.length }, took: (performance.now() - began) / 1000, on, every })
}

self.onmessage = async ({ data }) => {
  try { await scan(data.file) } catch (e) { console.error(e); post('failed', { message: e instanceof Bad ? e.message : 'The scan stopped. Your device may be short of memory. Close other tabs, or try a shorter video.' }) }
}
