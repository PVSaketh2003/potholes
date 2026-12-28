export const PAINT = { high: '#ff3b8d', medium: '#ffc21a', low: '#ffffff' }
export const severityOf = (area) => (area > 0.04 ? 'high' : area > 0.012 ? 'medium' : 'low')

const rand = (seed) => { let s = seed * 9301 + 49297; return () => ((s = (s * 9301 + 49297) % 233280) / 233280) }
const loops = new Map()

// A hand-sprayed ring, like the ones road crews leave around potholes. Unit square, stable for each number.
function loop(n) {
  if (!loops.has(n)) {
    const r = rand(n + 7), start = r() * 6.28, pts = []
    for (let i = 0; i <= 13; i++) {
      const a = start + (i / 12) * 6.283, k = 0.5 * (0.97 + r() * 0.1)
      // between an ellipse and a rounded box, so it hugs the detection
      const c = Math.cos(a), s = Math.sin(a), f = 1 / Math.pow(Math.abs(c) ** 3 + Math.abs(s) ** 3, 1 / 3)
      pts.push([0.5 + c * k * f, 0.5 + s * k * f])
    }
    loops.set(n, pts)
  }
  return loops.get(n)
}

export function ringPath(n, x, y, w, h) {
  const p = loop(n).map(([a, b]) => [x + a * w, y + b * h])
  let d = `M${p[0][0].toFixed(1)} ${p[0][1].toFixed(1)}`
  for (let i = 1; i < p.length - 1; i++) {
    const mx = (p[i][0] + p[i + 1][0]) / 2, my = (p[i][1] + p[i + 1][1]) / 2
    d += `Q${p[i][0].toFixed(1)} ${p[i][1].toFixed(1)} ${mx.toFixed(1)} ${my.toFixed(1)}`
  }
  return d
}

export function drawRing(g, n, x, y, w, h, color, thick) {
  const path = new Path2D(ringPath(n, x, y, w, h))
  g.lineCap = 'round'
  g.strokeStyle = 'rgba(0,0,0,.35)'; g.lineWidth = thick + 2; g.stroke(path)
  g.strokeStyle = color; g.lineWidth = thick; g.stroke(path)
  g.globalAlpha = 0.28; g.lineWidth = thick * 2.6; g.stroke(path); g.globalAlpha = 1 // overspray
}

export function frameAt(frames, t) {
  let lo = 0, hi = frames.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (frames[mid][0] <= t + 0.001) lo = mid
    else hi = mid - 1
  }
  return lo
}
// The boxes at a moment. Between two frames that were looked at, a box glides from one place to the other.
export function between(frames, t) {
  const i = frameAt(frames, t), [a, boxes] = frames[i], next = frames[i + 1], long = next ? next[0] - a : 0
  if (!next || t <= a || long > 0.6) return boxes
  const w = (t - a) / long
  return boxes.map((b) => { const to = next[1].find((c) => c[0] === b[0]); return to ? [b[0], ...[1, 2, 3, 4].map((k) => b[k] + (to[k] - b[k]) * w)] : b })
}
export const clock = (s = 0) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
export function condition(score) {
  return score >= 85 ? 'Good' : score >= 70 ? 'Satisfactory' : score >= 55 ? 'Fair' : score >= 40 ? 'Poor' : score >= 25 ? 'Very poor' : score >= 10 ? 'Serious' : 'Failed'
}
