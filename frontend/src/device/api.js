// Stands in for the server on sites that have none: the same paths and answers, worked out in this browser.
import { ApiError } from '../api.js'
import { emit } from '../live.js'
import { player } from './footage.js'
import { talk } from './guide.js'
import * as store from './store.js'

export { talk }

let me = null // surveys belong to whoever was signed in when they were added
const BIG = ['potholes', 'detections'], urls = new Map(), found = new Map(), waiting = []
let worker, busy = null

const counts = (s) => { const live = (s.potholes || []).filter((p) => p.state !== 'dismissed'), of = (k) => live.filter((p) => p.severity === k).length; return { total: live.length, high: of('high'), medium: of('medium'), low: of('low') } }
const open = (s) => ({ ...Object.fromEntries(Object.entries(s).filter(([k]) => !BIG.includes(k))), counts: counts(s), owner: me })
const need = (id) => { const s = store.survey(id); if (!s || s.by !== me?.id) throw new ApiError('Not found.', 404); return s }
export const url = (id, name) => urls.get(`${id}/${name}`)
async function show(id, names) {
  await Promise.all(names.map(async (name) => { const k = `${id}/${name}`; if (urls.has(k)) return; const blob = await store.file(id, name); if (blob) urls.set(k, URL.createObjectURL(blob)) }))
}
const drop = (id, part = '') => { for (const [k, u] of urls) if (k.startsWith(`${id}/${part}`)) { URL.revokeObjectURL(u); urls.delete(k) } }

let begun
export async function enter(user) {
  await (begun ||= store.begin())
  if (me?.id === user.id) return
  me = user
  if (!user.guest) for (const s of store.surveys()) if (!s.by || s.by === 'guest') await store.save({ ...s, by: user.id }) // made here before anyone could sign in
  for (const s of mine().reverse()) if (['queued', 'running'].includes(s.status) && s.id !== busy && !waiting.includes(s.id)) waiting.push(s.id) // the tab was closed mid-scan
  next()
}
const mine = () => store.surveys().filter((s) => s.by === me?.id)

export async function route(path, { method = 'GET', json } = {}) {
  const [where, query] = path.split('?'), q = new URLSearchParams(query), m = where.match(/^\/surveys(?:\/([0-9a-f-]{36})(?:\/potholes(?:\/(\d+))?)?)?$/)
  if (!m) throw new ApiError('This needs the Potholes server, which this site does not have.', 501)
  const [, id, number] = m
  if (!id) {
    const text = (q.get('q') || '').toLowerCase(), status = q.get('status'), from = Number(q.get('cursor') || 0)
    const all = mine().filter((s) => s.name.toLowerCase().includes(text) && (!status || (status === 'active' ? ['queued', 'running'].includes(s.status) : s.status === status))), page = all.slice(from, from + 12)
    await Promise.all(page.map((s) => s.status === 'done' && show(s.id, ['poster.webp', 'strip/0.webp'])))
    return { items: page.map(open), next: all.length > from + 12 ? String(from + 12) : null }
  }
  const s = need(id)
  if (number) { // PATCH: record what happened to one pothole
    const potholes = s.potholes.map((p) => (p.number === +number ? { ...p, state: json.state } : p))
    await store.save({ ...s, potholes }); emit({ event: 'changed', id })
    return potholes.find((p) => p.number === +number)
  }
  if (where.endsWith('/potholes')) {
    const after = Number(q.get('cursor') || 0), rows = (s.potholes || []).filter((p) => p.number > after && (!q.get('severity') || p.severity === q.get('severity')))
    return { items: rows.slice(0, 40), next: rows.length > 40 ? String(rows[39].number) : null }
  }
  if (method === 'DELETE') {
    if (busy === id) { worker?.terminate(); worker = null; busy = null }
    await store.forget(id); drop(id); emit({ event: 'deleted', id }); next()
    return { ok: true }
  }
  if (method === 'PATCH') { const name = String(json.name).trim().slice(0, 120); if (!name) throw new ApiError('Enter a name.', 400); await store.save({ ...s, name }); emit({ event: 'changed', id }); return open({ ...s, name }) }
  await show(id, s.status === 'done' ? ['video.mp4', 'poster.webp', ...Array.from({ length: s.strip_tiles }, (_, i) => `strip/${i}.webp`), ...s.potholes.map((p) => `thumbs/${p.number}.webp`)] : ['video.mp4'])
  return open(s)
}
export const detections = (id) => need(id).detections
export const replay = (id) => { const f = found.get(id); if (f) emit({ event: 'detections', id, start: 0, frames: [...f] }) } // for a page that opens mid-scan

// The browser must be able to play the file too, not only decode it.
const plays = (blob) => new Promise((ok) => {
  const v = document.createElement('video'), src = URL.createObjectURL(blob), end = (yes) => { clearTimeout(t); URL.revokeObjectURL(src); v.removeAttribute('src'); ok(yes) }, t = setTimeout(() => end(true), 8000)
  v.preload = 'metadata'; v.muted = true; v.onloadedmetadata = () => end(v.videoWidth > 0); v.onerror = () => end(false); v.src = src
})

export async function add({ video, sample }) {
  const blob = sample ? await fetch('/demo/video.mp4').then((r) => r.blob()) : video
  if (!(await plays(blob))) throw new ApiError('This browser cannot open that kind of video. iPhone videos are often in a format called HEVC. On the iPhone, choose Settings, Camera, Formats, Most Compatible, or save the video as an MP4 (H.264).', 415)
  const id = crypto.randomUUID(), s = { tries: 0, id, by: me.id, name: (sample ? 'Sample road' : video.name.replace(/\.[^.]+$/, '')).slice(0, 120) || 'Untitled road', status: 'queued', stage: 'Waiting for its turn', error: '', progress: 0, fps: 0, width: 0, height: 0, duration: 0, score: null, strip_tiles: 0, strip_length: 0, has_annotated: false, created: new Date().toISOString() }
  navigator.storage?.persist?.().catch(() => {})
  s.saved = await store.keep(id, 'video.mp4', blob)
  await store.save(s); waiting.push(id); next()
  return open(s)
}

async function next() {
  if (busy || !waiting.length) return
  const id = (busy = waiting.shift())
  const work = async () => { if (store.survey(id)?.status !== 'done') await scan(id) }
  try { await (navigator.locks ? navigator.locks.request(`scan-${id}`, { ifAvailable: true }, (lock) => lock && work()) : work()) } finally { if (busy === id) busy = null; next() }
}

const change = async (id, data) => { const s = store.survey(id); if (!s) return; await store.save({ ...s, ...data }); emit({ event: 'changed', id }) }
const MOST_TRIES = 4 // a scan that is cut off this often without getting any further stops, instead of closing the page forever
export async function retry(id) {
  need(id)
  await change(id, { status: 'queued', stage: 'Waiting for its turn', error: '', tries: 0, cuts: 0 })
  waiting.push(id); next()
}

// Phones pause and close pages whose screen went dark.
async function stayBright() {
  let lock, on = true
  const get = async () => { if (on && document.visibilityState === 'visible') lock = await navigator.wakeLock?.request('screen').catch(() => null) }
  document.addEventListener('visibilitychange', get); await get()
  return () => { on = false; document.removeEventListener('visibilitychange', get); lock?.release().catch(() => {}) }
}

async function scan(id) {
  const blob = await store.file(id, 'video.mp4'), before = store.survey(id)
  if (!before) return
  if (!blob) return change(id, { status: 'error', error: 'The video is no longer on this device. Add it again.' })
  const careful = before.tries || 0
  if (careful >= MOST_TRIES) return change(id, { status: 'error', error: 'Your device closed this page several times during the scan, which happens when it runs short of memory. Close other apps and tabs and try again, or use a shorter video.' })
  const resume = await store.file(id, 'state')
  if (!resume) { await store.forget(id, 'thumbs/'); await store.forget(id, 'strip/') }
  const cuts = (before.cuts || 0) + (before.status === 'running' ? 1 : 0), frames = [...(resume?.seen || [])], files = [], dark = await stayBright(), eyes = {}
  found.set(id, frames)
  await change(id, { status: 'running', stage: resume ? 'Carrying on where it stopped' : 'Getting the detector ready', progress: resume ? before.progress : 0, tries: careful + 1, cuts, light: cuts > 2 }) // light: still pictures instead of the playing video, for a device that keeps closing the page
  worker ||= new Worker(new URL('./scan.worker.js', import.meta.url), { type: 'module' })
  const w = worker, progress = (data) => { const s = store.survey(id); if (s) { Object.assign(s, data); emit({ event: 'progress', id, progress: s.progress, stage: s.stage, found: data.found ?? s.found }) } }
  await new Promise((end) => {
    const over = () => { clearInterval(gone); eyes.video?.close(); dark(); end() }, gone = setInterval(() => { if (!store.survey(id)) over() }, 500)
    const fail = async (error, known) => {
      w.terminate(); if (worker === w) worker = null
      if (!known && store.survey(id)?.tries < MOST_TRIES) { waiting.unshift(id); return over() } // once more from the last save, asking less of the device
      await change(id, { status: 'error', error }); over()
    }
    w.onerror = () => fail('The scanner could not start in this browser. Try an up-to-date Chrome, Edge, Firefox or Safari.')
    w.onmessage = async ({ data: m }) => {
      if (!store.survey(id)) return
      if (m.type === 'ask') { eyes.video ||= player(blob); const answer = await eyes.video.answer(m.what).catch(() => ({})); w.postMessage({ id: m.id, answer }, answer.picture ? [answer.picture] : []) }
      if (m.type === 'stage') progress({ stage: m.stage, progress: m.progress })
      if (m.type === 'start') await change(id, { fps: m.fps, width: m.width, height: m.height, stage: 'Finding potholes' })
      if (m.type === 'frames') { frames.length = Math.min(frames.length, m.start); frames.push(...m.frames); emit({ event: 'detections', id, start: m.start, frames: m.frames }); progress({ progress: m.progress, found: m.found }) }
      if (m.type === 'look') emit({ event: 'look', id, shot: m.shot, boxes: m.boxes })
      if (m.type === 'file') files.push(store.keep(id, m.name, m.blob))
      if (m.type === 'save') { await Promise.all(files.splice(0)); if (await store.keep(id, 'state', m.state)) { const s = store.survey(id); if (s) await store.save({ ...s, progress: m.progress, tries: 0 }) } }
      if (m.type === 'failed') fail(m.message, m.bad)
      if (m.type === 'done') { await Promise.all(files); await change(id, { ...m.survey, potholes: m.potholes, detections: m.detections, status: 'done', stage: 'Complete', progress: 1, error: '', tries: 0 }); await store.forget(id, 'state'); found.delete(id); over() }
    }
    w.postMessage({ file: blob, resume, careful, preview: cuts > 2 })
  })
}

export function csv(id) {
  const s = need(id), rows = [['pothole', 'severity', 'state', 'first_seen_s', 'closest_s', 'last_seen_s', 'confidence', 'largest_share_of_view_pct', 'position_across_view_pct'],
    ...s.potholes.map((p) => [p.number, p.severity, p.state, p.first_t, p.peak_t, p.last_t, p.confidence, (p.area * 100).toFixed(2), Math.round(p.x * 100)])]
  return new Blob([rows.map((r) => r.join(',')).join('\r\n')], { type: 'text/csv' })
}
export async function film(id, onProgress) {
  const { render } = await import('./film.js')
  return render(await store.file(id, 'video.mp4'), need(id).detections, onProgress)
}
