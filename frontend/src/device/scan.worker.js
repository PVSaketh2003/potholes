// Finds potholes on the visitor's own device, with nothing uploaded. Phones close pages that use much memory, so big buffers are
// used again instead of made anew, and every few seconds everything known so far is handed over, to carry on from there.
import { Bad, load } from './engine.js'
import { decoded, played } from './footage.js'
import { Tracker, covered, finish, nms } from './road.js'
import { Unroller } from './unroll.js'

const SIZE = 512, SPOTS = 5376, CONF = 0.25, LONGEST = 1800, SAVE_EVERY = 6000
const SOLID = [0, 1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 13, 14, 15, 16, 17, 18, 19, 24, 25, 26, 28] // COCO classes that are never road
const post = (type, data, move) => self.postMessage({ type, ...data }, move || [])
const now = () => performance.now(), round = (v, n) => +v.toFixed(n)
let engine

let eye, look, input
function see(canvas) { // letterboxed into a square, as in training
  eye ||= new OffscreenCanvas(SIZE, SIZE); look ||= eye.getContext('2d', { willReadFrequently: true }); input ||= new Float32Array(3 * SIZE * SIZE)
  const k = Math.min(SIZE / canvas.width, SIZE / canvas.height), w = Math.round(canvas.width * k), h = Math.round(canvas.height * k), x = (SIZE - w) >> 1, y = (SIZE - h) >> 1
  look.fillStyle = 'rgb(114,114,114)'; look.fillRect(0, 0, SIZE, SIZE); look.drawImage(canvas, x, y, w, h)
  const px = look.getImageData(0, 0, SIZE, SIZE).data, n = SIZE * SIZE
  for (let i = 0; i < n; i++) { input[i] = px[i * 4] / 255; input[i + n] = px[i * 4 + 1] / 255; input[i + 2 * n] = px[i * 4 + 2] / 255 }
  return { tensor: new engine.ort.Tensor('float32', input, [1, 3, SIZE, SIZE]), x, y, w, h }
}
async function detect(session, view, classes) {
  const out = (await session.run({ [session.inputNames[0]]: view.tensor }))[session.outputNames[0]], d = out.data, found = []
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
const free = (canvas) => { canvas.width = canvas.height = 1 }
async function picture(canvas, quality) { // Safari cannot write WebP and would make a large PNG instead
  const blob = await canvas.convertToBlob({ type: 'image/webp', quality })
  return blob.type === 'image/webp' ? blob : canvas.convertToBlob({ type: 'image/jpeg', quality })
}

// ---- questions for the page, which has the <video> element
const asked = new Map()
const ask = (what) => new Promise((ok) => { const id = Math.random(); asked.set(id, ok); post('ask', { id, what }) })

async function scan({ file, resume, careful, preview }) {
  const film = await decoded(file, resume?.most || (careful ? 15 : 30)) || await played(ask), { fps } = film, total = film.duration
  if (total > LONGEST) throw new Bad('Videos can be at most 30 minutes long.')
  engine ||= await load(careful, (stage, progress) => { if (!resume) post('stage', { stage, progress }) })
  const { potholes, objects, on } = engine
  const k = Math.min(1, 1280 / Math.max(film.width, film.height)), width = Math.round(film.width * k), height = Math.round(film.height * k)
  post('start', { fps: film.rate, width: film.width, height: film.height, duration: total, on })

  const canvas = new OffscreenCanvas(width, height), g = canvas.getContext('2d', { willReadFrequently: true }), tiles = []
  const keepTile = (n, px, w, h) => { const c = new OffscreenCanvas(w, h); c.getContext('2d').putImageData(new ImageData(px, w, h), 0, 0); tiles.push(picture(c, 0.82).then((blob) => { free(c); post('file', { name: `strip/${n}.webp`, blob }) })) }
  const road = new Unroller(width, height, keepTile), tracker = new Tracker(), tracks = new Map(), frames = [], seen = [] // seen: only the frames that were looked at, to show meanwhile
  const poster = new OffscreenCanvas(960, Math.round((960 * height) / width)), pg = poster.getContext('2d')
  let solid = [], every = 1, sent = 0, pushed = now(), saved = now(), busiest = -1, spent = 0, looks = 0, lastLook = -1e9, last = -1, tidied = 0
  const began = now()

  if (resume) {
    ({ last, every, busiest, looks, lastLook, solid } = resume)
    frames.push(...resume.frames); seen.push(...(resume.seen || [])); sent = seen.length; road.restore(resume.road); Object.assign(tracker, resume.tracker)
    for (const [id, v] of resume.tracks) tracks.set(id, v)
    const old = await createImageBitmap(resume.poster).catch(() => null)
    if (old) { pg.drawImage(old, 0, 0, poster.width, poster.height); old.close() }
  }
  const pictureOf = async (v) => { if (v.crop && !v.shot) { v.shot = await picture(v.crop, 0.78) } return v.shot }
  // Potholes that have passed need no canvas any more, and a flicker seen once is nothing.
  const tidy = async (t) => { for (const [id, v] of tracks) if (t - v.last > 1.5) { if (v.hits < 2) { if (v.crop) free(v.crop); tracks.delete(id) } else if (v.crop) { await pictureOf(v); free(v.crop); v.crop = null } } }
  const save = async () => {
    await Promise.all(tiles.splice(0))
    const kept = []
    for (const [id, v] of tracks) { await pictureOf(v); const { crop, ...rest } = v; kept.push([id, { ...rest, boxes: [...v.boxes], cover: [...v.cover] }]) }
    const state = { most: fps > 20 ? 30 : 15, last, every, busiest, looks, lastLook, solid, frames, seen, tracks: kept, tracker: { live: tracker.live, next: tracker.next, started: tracker.started }, road: road.save(), poster: await picture(poster, 0.8) }
    post('save', { state, progress: 0.05 + 0.9 * Math.min(last / total, 1) }, [state.road.acc.buffer, state.road.wt.buffer])
  }

  for await (const frame of film.frames(last)) {
    const { t } = frame, n = frames.length
    frame.draw(g, width, height)
    const turn = n % every === 0, eyes = turn && see(canvas), wait = eyes && detect(potholes, eyes)
    wait?.catch?.(() => {}) // reported where it is awaited
    road.add(g.getImageData(0, 0, width, height).data) // while the graphics card is busy with the same frame
    const boxes = []
    if (turn) {
      const before = now(), found = await wait
      if (t - lastLook >= 0.165) { solid = await detect(objects, eyes, SOLID); lastLook = t }
      looks++
      if (looks > 3) spent += now() - before // the first few include warming up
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
          v.crop.width = Math.max(1, Math.round(w * s)); v.crop.height = Math.max(1, Math.round(h * s)); v.shot = null
          v.crop.getContext('2d').drawImage(canvas, a, b, w, h, 0, 0, v.crop.width, v.crop.height)
          v.area = area; v.peak = t; v.x = (x1 + x2) / 2
        }
      }
      const busy = boxes.reduce((s, b) => s + (b[3] - b[1]) * (b[4] - b[2]), 0)
      if (busy > busiest) { busiest = busy; pg.drawImage(canvas, 0, 0, poster.width, poster.height) }
      if (t - tidied > 1) { tidied = t; await tidy(t) }
    }
    frames.push([t, boxes]); last = t
    if (turn) seen.push([t, boxes])
    if (now() - pushed > 350) {
      post('frames', { start: sent, frames: seen.slice(sent), progress: 0.05 + 0.9 * Math.min(t / total, 1), found: [...tracks.values()].filter((v) => v.hits >= 3).length })
      sent = seen.length; pushed = now()
      if (preview && turn) { const s = 640 / Math.max(width, height), shot = await createImageBitmap(canvas, { resizeWidth: Math.round(width * s), resizeHeight: Math.round(height * s) }); post('look', { shot, boxes }, [shot]) }
    }
    if (now() - saved > SAVE_EVERY) { await save(); saved = now() }
  }
  if (!frames.length) throw new Bad('No frames could be read from this video.')
  post('stage', { stage: 'Laying out the road', progress: 0.97 })
  const done = finish({ frames, tracks, road, fps, every, aspect: width / height })
  await Promise.all(tiles)
  post('file', { name: 'poster.webp', blob: await picture(poster, 0.8) })
  await Promise.all(done.kept.map(async (id, i) => { const blob = await pictureOf(tracks.get(id)); if (blob) post('file', { name: `thumbs/${i + 1}.webp`, blob }) }))
  post('done', { potholes: done.potholes, detections: done.detections, survey: { score: done.score, duration: done.duration, strip_tiles: done.length ? road.tiles : 0, strip_length: done.length }, took: (now() - began) / 1000, on, every })
}

self.onmessage = async ({ data }) => {
  if (data.answer) { asked.get(data.id)?.(data.answer); asked.delete(data.id); return }
  try { await scan(data) } catch (e) { console.error(e); post('failed', { bad: e instanceof Bad, message: e instanceof Bad ? e.message : 'The scan stopped. Your device may be short of memory. Close other tabs, or try a shorter video.' }) }
}
