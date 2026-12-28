// What happens to raw detections: follow each pothole between frames, throw out what cannot be one, number the rest and
// score the road. The rules are the ones in backend/surveys/sanity.py and detector.py; change them together.
import { median } from './math.js'

const area = (b) => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1])
const both = (a, b) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]))
export const overlap = (a, b) => { const s = both(a, b); return s / Math.max(area(a) + area(b) - s, 1e-9) }
export const covered = (box, objects) => objects.reduce((m, o) => Math.max(m, both(box, o) / Math.max(area(box), 1e-9)), 0)
export const severity = (a) => (a > 0.04 ? 'high' : a > 0.012 ? 'medium' : 'low')

export function nms(boxes, limit = 0.6) { // [x1, y1, x2, y2, conf]
  const kept = []
  for (const b of boxes.sort((a, c) => c[4] - a[4])) if (kept.every((k) => overlap(k, b) <= limit)) kept.push(b)
  return kept
}

// Matches this frame's boxes to the ones being followed, each expected a little further along its path.
export class Tracker {
  constructor(patience = 1) { this.live = []; this.next = 1; this.patience = patience } // seconds a lost pothole is remembered
  update(boxes, t) {
    const first = !this.started, pairs = [], out = []
    this.started = true
    this.live = this.live.filter((k) => t - k.t <= this.patience)
    for (const k of this.live) {
      const dt = t - k.t, cx = (k.box[0] + k.box[2]) / 2 + k.v[0] * dt, cy = (k.box[1] + k.box[3]) / 2 + k.v[1] * dt
      const w = Math.max((k.box[2] - k.box[0]) * (1 + Math.max(-0.5, Math.min(1, k.v[2] * dt))), 1e-4), h = Math.max((k.box[3] - k.box[1]) * (1 + Math.max(-0.5, Math.min(1, k.v[3] * dt))), 1e-4)
      k.guess = [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2]
      boxes.forEach((b, i) => { const s = overlap(k.guess, b) * b[4]; if (s > (k.sure ? 0.2 : 0.3)) pairs.push([s, k, i]) })
    }
    const taken = new Set(), used = new Set()
    for (const [, k, i] of pairs.sort((a, b) => b[0] - a[0])) {
      if (taken.has(i) || used.has(k)) continue
      taken.add(i); used.add(k)
      const b = boxes[i], dt = Math.max(t - k.t, 1e-3), o = k.box, g = k.sure ? 0.35 : 1, w = o[2] - o[0], h = o[3] - o[1]
      const v = [((b[0] + b[2]) / 2 - (o[0] + o[2]) / 2) / dt, ((b[1] + b[3]) / 2 - (o[1] + o[3]) / 2) / dt, ((b[2] - b[0]) / w - 1) / dt, ((b[3] - b[1]) / h - 1) / dt]
      k.v = k.v.map((x, n) => x + (v[n] - x) * g)
      k.box = b; k.t = t; k.sure = true
      out.push([k.id, ...b])
    }
    this.live = this.live.filter((k) => k.sure) // one look is a flicker, two in a row is a pothole
    boxes.forEach((b, i) => {
      if (taken.has(i)) return
      const k = { id: this.next++, box: b, t, v: [0, 0, 0, 0], sure: first }
      this.live.push(k)
      if (first) out.push([k.id, ...b])
    })
    return out
  }
}

export function reject(tracks, moving, aspect) {
  const out = new Set(), onVehicle = [], middle = new Map()
  for (const [k, v] of tracks) {
    const at = (i) => median(v.boxes.map((b) => b[i])), box = [at(1), at(2), at(3), at(4)], y = v.boxes.map((b) => (b[2] + b[4]) / 2), my = median(y)
    middle.set(k, box)
    const seconds = v.boxes[v.boxes.length - 1][0] - v.boxes[0][0], drop = (y[y.length - 1] - y[0]) / Math.max(seconds, 0.04)
    const tall = (box[3] - box[1]) / Math.max((box[2] - box[0]) * aspect, 1e-9), cut = box[0] < 0.01 || box[2] > 0.99 || box[3] > 0.985
    if (v.cover.reduce((a, b) => a + b, 0) / v.cover.length > 0.5) { out.add(k); onVehicle.push(box) }
    else if (v.conf < 0.45 || my < 0.1) out.add(k)
    else if (moving && (drop < -0.05 || (my > 0.7 && drop < 0.08))) { out.add(k); onVehicle.push(box) }
    else if (tall > 0.78 && my < 0.62 && !cut) out.add(k)
  }
  if (onVehicle.length >= 3) {
    const limit = onVehicle.length >= 6 && !moving ? 0.2 : 0.5
    for (const [k, box] of middle) if (!out.has(k) && onVehicle.some((o) => overlap(box, o) > limit)) out.add(k)
  }
  return out
}

// A pothole that was lost and found again gets a new id. Two that share a patch of road and were never seen together are one.
export function mergeRepeats(tracks) {
  const same = new Map(), placed = []
  for (const k of [...tracks.keys()].sort((a, b) => tracks.get(a).first - tracks.get(b).first)) {
    const v = tracks.get(k)
    if (!v.strip) continue
    const j = placed.find((id) => {
      const u = tracks.get(id), [ax, ay, aw, ah] = u.strip, [bx, by, bw, bh] = v.strip
      const shared = Math.max(0, Math.min(ax + aw, bx + bw) - Math.max(ax, bx)) * Math.max(0, Math.min(ay + ah, by + bh) - Math.max(ay, by))
      return u.last < v.first && shared > 0.5 * Math.min(aw * ah, bw * bh)
    })
    if (j === undefined) { placed.push(k); continue }
    const u = tracks.get(j), best = u.area >= v.area ? u : v, nearest = u.near <= v.near ? u : v
    tracks.set(j, { ...best, first: u.first, last: v.last, conf: Math.max(u.conf, v.conf), hits: u.hits + v.hits, near: nearest.near, strip: nearest.strip })
    same.set(k, j); tracks.delete(k)
  }
  return same
}

export function fillGaps(frames, longest) {
  const last = new Map()
  frames.forEach(([, boxes], i) => {
    for (const box of [...boxes]) {
      const seen = last.get(box[0])
      if (seen && i - seen[0] > 1 && i - seen[0] <= longest + 1) for (let k = seen[0] + 1; k < i; k++) {
        const w = (k - seen[0]) / (i - seen[0])
        frames[k][1].push([box[0], ...seen[1].slice(1).map((a, n) => +(a + (box[n + 1] - a) * w).toFixed(4))])
      }
      last.set(box[0], [i, box])
    }
  })
}

// frames: [t, [[id, x1, y1, x2, y2, conf]]] per video frame. every: how many frames apart the detector looked.
export function finish({ frames, tracks, road, fps, every, aspect }) {
  const least = every > 2 ? 2 : 3
  for (const [k, v] of tracks) if (v.hits < least) tracks.delete(k)
  for (const k of reject(tracks, road.moving(fps), aspect)) tracks.delete(k)
  const same = mergeRepeats(tracks), kept = [...tracks.keys()].sort((a, b) => tracks.get(a).peak - tracks.get(b).peak), number = new Map(kept.map((k, i) => [k, i + 1]))
  for (const [k, to] of same) { let j = to; while (same.has(j)) j = same.get(j); number.set(k, number.get(j)) }
  const clean = frames.map(([t, boxes]) => [t, boxes.filter((b) => number.has(b[0])).map((b) => [number.get(b[0]), ...b.slice(1)])])
  fillGaps(clean, Math.max(Math.floor(fps * 0.3), every))
  const length = road.finish(fps), duration = frames.length / fps
  const potholes = kept.map((k, i) => {
    const v = tracks.get(k), r = (x, n) => +x.toFixed(n)
    return { number: i + 1, severity: severity(v.area), state: 'open', first_t: v.first, peak_t: v.peak, last_t: v.last, confidence: r(v.conf, 3), area: r(v.area, 5), x: r(v.x, 4),
      strip: length && v.strip ? [Math.min(Math.max(v.strip[0], 0), length), ...v.strip.slice(1)] : null }
  })
  const coverage = clean.reduce((s, [, bs]) => s + Math.min(bs.reduce((a, b) => a + (b[3] - b[1]) * (b[4] - b[2]), 0), 1), 0) / Math.max(clean.length, 1)
  const score = Math.round(100 * Math.exp(-(coverage * 4 + (potholes.length / Math.max(duration, 1)) * 10 * 0.02)))
  return { kept, potholes, score, duration, length, detections: { fps, frames: clean, severity: Object.fromEntries(potholes.map((p) => [p.number, p.severity])), strip: length ? road.offsets : null, marks: potholes.filter((p) => p.strip).map((p) => [p.number, ...p.strip]) } }
}
