// Unrolls footage into one flat photo of the road. The same method as backend/surveys/unroll.py: each frame's road is
// warped to a view from above, the shift between frames gives the distance driven, and a band of each frame is laid down there.
import { median } from './math.js'

export const WIDE = 480, DEEP = 640
const BAND = [288, 544], CENTER = 441, TILE = 2048, FW = 512, FH = 1024, GW = WIDE, GH = DEEP // smaller pictures misjudge slow driving

function homography(from, to) {
  const a = []
  from.forEach(([x, y], i) => { const [u, v] = to[i]; a.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v]) })
  for (let c = 0; c < 8; c++) {
    let p = c
    for (let r = c + 1; r < 8; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r
    ;[a[c], a[p]] = [a[p], a[c]]
    for (let r = 0; r < 8; r++) if (r !== c) { const f = a[r][c] / a[c][c]; for (let k = c; k < 9; k++) a[r][k] -= f * a[c][k] }
  }
  return [...a.map((row, i) => row[8] / row[i]), 1]
}
const through = (m, x, y) => { const w = m[6] * x + m[7] * y + m[8]; return [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w] }

function plan(n) {
  const bits = Math.log2(n), rev = new Uint16Array(n), cos = new Float64Array(n / 2), sin = new Float64Array(n / 2)
  for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b); rev[i] = r }
  for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos((2 * Math.PI * i) / n); sin[i] = Math.sin((2 * Math.PI * i) / n) }
  const tr = new Float64Array(n), ti = new Float64Array(n)
  return (re, im, at, step, sign) => {
    for (let i = 0; i < n; i++) { const k = at + rev[i] * step; tr[i] = re[k]; ti[i] = im[k] }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1, jump = n / size
      for (let s = 0; s < n; s += size) for (let j = 0, t = 0; j < half; j++, t += jump) {
        const a = s + j, b = a + half, wr = cos[t], wi = sign * sin[t], xr = tr[b] * wr - ti[b] * wi, xi = tr[b] * wi + ti[b] * wr
        tr[b] = tr[a] - xr; ti[b] = ti[a] - xi; tr[a] += xr; ti[a] += xi
      }
    }
    for (let i = 0; i < n; i++) { const k = at + i * step; re[k] = tr[i]; im[k] = ti[i] }
  }
}
const across = plan(FW), along = plan(FH)
const HALF = FW / 2 + 1, rr = new Float64Array(FW), ri = new Float64Array(FW)
// The picture is real, so half of its spectrum mirrors the other half: rows go through in pairs and only half the columns are done.
function forward(re, im, rows) {
  for (let y = 0; y < rows; y += 2) {
    const a = y * FW, b = a + FW
    for (let x = 0; x < FW; x++) { rr[x] = re[a + x]; ri[x] = re[b + x] }
    across(rr, ri, 0, 1, -1)
    for (let x = 0; x < HALF; x++) {
      const m = (FW - x) % FW
      re[a + x] = (rr[x] + rr[m]) / 2; im[a + x] = (ri[x] - ri[m]) / 2
      re[b + x] = (ri[x] + ri[m]) / 2; im[b + x] = (rr[m] - rr[x]) / 2
    }
  }
  for (let x = 0; x < HALF; x++) along(re, im, x, FW, -1)
}
function backward(re, im) { // leaves the real picture in re
  for (let x = 0; x < HALF; x++) along(re, im, x, FW, 1)
  for (let y = 0; y < FH; y += 2) {
    const a = y * FW, b = a + FW
    for (let x = 0; x < HALF; x++) {
      const p = re[a + x], q = im[a + x], u = re[b + x], v = im[b + x], m = FW - x
      rr[x] = p - v; ri[x] = q + u
      if (x && m > x) { rr[m] = p + v; ri[m] = u - q }
    }
    across(rr, ri, 0, 1, 1)
    for (let x = 0; x < FW; x++) { re[a + x] = rr[x]; re[b + x] = ri[x] }
  }
}

export class Unroller {
  constructor(width, height, emit) {
    const src = [[width * 0.3, height * 0.5], [width * 0.7, height * 0.5], [width * 1.1, height], [-width * 0.1, height]], dst = [[0, 0], [WIDE, 0], [WIDE, DEEP], [0, DEEP]]
    this.m = homography(src, dst); this.emit = emit; this.width = width; this.height = height
    const back = homography(dst, src)
    this.small = new Float32Array(GW * GH * 2); this.window = new Float32Array(GW * GH)
    for (let y = 0, i = 0; y < GH; y++) for (let x = 0; x < GW; x++, i++) {
      const [u, v] = through(back, x, y); this.small[i * 2] = u; this.small[i * 2 + 1] = v
      this.window[i] = Math.sqrt(0.25 * (1 - Math.cos((2 * Math.PI * x) / (GW - 1))) * (1 - Math.cos((2 * Math.PI * y) / (GH - 1))))
    }
    const rows = BAND[1] - BAND[0]
    this.band = new Float32Array(WIDE * (rows + 1) * 2) // where each band pixel comes from in the frame
    for (let y = 0, i = 0; y <= rows; y++) for (let x = 0; x < WIDE; x++, i++) { const [u, v] = through(back, x, y + BAND[0]); this.band[i * 2] = u; this.band[i * 2 + 1] = v }
    this.weight = Float32Array.from({ length: rows }, (_, k) => Math.exp(-(((BAND[0] + rows - 1 - k - CENTER) / 14) ** 2)) + 1e-6)
    this.prev = null; this.travel = 0; this.offsets = []; this.steps = []
    this.size = 4096 + DEEP; this.acc = new Float32Array(this.size * WIDE * 3); this.wt = new Float32Array(this.size)
    this.origin = DEEP - BAND[1]; this.base = this.origin; this.length = 0; this.tiles = 0
    this.patch = new Float32Array(WIDE * (rows + 1) * 3)
  }

  sample(px, u, v, out, at) { // bilinear, black outside the frame
    const x = Math.floor(u), y = Math.floor(v), W = this.width
    if (x < 0 || y < 0 || x >= W - 1 || y >= this.height - 1) { out[at] = out[at + 1] = out[at + 2] = 0; return }
    const fx = u - x, fy = v - y, i = (y * W + x) * 4, a = (1 - fx) * (1 - fy), b = fx * (1 - fy), c = (1 - fx) * fy, d = fx * fy, j = i + W * 4
    for (let k = 0; k < 3; k++) out[at + k] = px[i + k] * a + px[i + 4 + k] * b + px[j + k] * c + px[j + 4 + k] * d
  }

  shift(px) {
    this.spare ||= [new Float64Array(FW * FH), new Float64Array(FW * FH)]
    const [re, im] = this.spare, c = [0, 0, 0]
    re.fill(0); im.fill(0)
    for (let y = 0, i = 0; y < GH; y++) for (let x = 0; x < GW; x++, i++) { this.sample(px, this.small[i * 2], this.small[i * 2 + 1], c, 0); re[y * FW + x] = (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) * this.window[i] }
    forward(re, im, GH)
    const p = this.prev
    this.prev = [re, im]; this.spare = p // the two take turns
    if (!p) return null
    this.product ||= [new Float64Array(FW * FH), new Float64Array(FW * FH)]
    const [cr, ci] = this.product, n = FW * FH
    cr.fill(0); ci.fill(0)
    for (let y = 0; y < FH; y++) for (let x = 0, i = y * FW; x < HALF; x++, i++) {
      const r = p[0][i] * re[i] + p[1][i] * im[i], q = p[0][i] * im[i] - p[1][i] * re[i], m = Math.sqrt(r * r + q * q) || 1
      cr[i] = r / m; ci[i] = q / m
    }
    backward(cr, ci)
    let best = 0
    for (let i = 1; i < n; i++) if (cr[i] > cr[best]) best = i
    const bx = best % FW, by = (best / FW) | 0
    let sum = 0, sy = 0
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const v = cr[((by + dy + FH) % FH) * FW + ((bx + dx + FW) % FW)]; sum += v; sy += v * dy }
    const y = by + (sum ? sy / sum : 0)
    return { step: y > FH / 2 ? y - FH : y, response: sum / n }
  }

  add(px) {
    const s = this.shift(px)
    if (s) {
      const usual = this.steps.length ? median(this.steps.slice(-60)) : 0
      let step = s.step
      if (s.response < 0.05 || step < -2 || (this.steps.length > 10 && step > 5 * Math.max(usual, 2))) step = usual // blur, glare or a cut
      this.steps.push(Math.max(step, 0)); this.travel += Math.max(step, 0)
    } else if (this.steps.length) this.travel += median(this.steps.slice(-60)) // the first frame after carrying on
    const start = this.travel + DEEP - BAND[1], i = Math.floor(start), f = start - i, rows = BAND[1] - BAND[0]
    this.offsets.push(Math.round((this.travel + DEEP - CENTER - this.origin) * 10) / 10)
    const p = this.patch, acc = this.acc, row = WIDE * 3
    // The far rows weigh next to nothing, so most frames only need the middle of the band.
    const wide = this.steps.length < 3 || this.steps[this.steps.length - 1] > 30 ? rows : 64, mid = CENTER - BAND[0], y0 = Math.max(0, mid - wide), y1 = Math.min(rows, mid + wide)
    for (let y = y0, k = y0 * WIDE; y <= y1; y++) for (let x = 0; x < WIDE; x++, k++) this.sample(px, this.band[k * 2], this.band[k * 2 + 1], p, k * 3)
    let at = i - this.base
    for (let k = rows - y1; k < rows - y0; k++) {
      const y = rows - 1 - k, w = this.weight[k], a = y * row, b = Math.min(y + 1, y1) * row, to = (at + k) * row
      for (let q = 0; q < row; q++) acc[to + q] += (p[a + q] * (1 - f) + p[b + q] * f) * w
      this.wt[at + k] += w
    }
    while (at >= TILE) { this.cut(TILE); at -= TILE }
  }

  cut(n) {
    const out = new Uint8ClampedArray(n * WIDE * 4)
    for (let k = 0; k < n; k++) { const w = Math.max(this.wt[k], 1e-9); for (let y = 0; y < WIDE; y++) { const s = (k * WIDE + y) * 3, d = (y * n + k) * 4; out[d] = this.acc[s] / w; out[d + 1] = this.acc[s + 1] / w; out[d + 2] = this.acc[s + 2] / w; out[d + 3] = 255 } }
    this.emit(this.tiles++, out, n, WIDE)
    this.length += n
    this.acc.copyWithin(0, n * WIDE * 3); this.acc.fill(0, (this.size - n) * WIDE * 3); this.wt.copyWithin(0, n); this.wt.fill(0, this.size - n)
    this.base += n
  }

  // Everything needed to carry on later, and back.
  save() {
    let used = this.size
    while (used > 0 && !this.wt[used - 1]) used--
    return { travel: this.travel, offsets: this.offsets, steps: this.steps, base: this.base, length: this.length, tiles: this.tiles, acc: this.acc.slice(0, used * WIDE * 3), wt: this.wt.slice(0, used) }
  }
  restore({ acc, wt, ...rest }) { Object.assign(this, rest); this.acc.set(acc); this.wt.set(wt) }

  moving(fps) { return this.travel >= WIDE && (this.travel / this.offsets.length) * fps >= 75 }
  finish(fps) {
    if (!this.moving(fps)) return 0
    const rest = Math.floor(this.travel + DEEP - CENTER) - this.base
    if (rest > 8) this.cut(rest)
    return this.length
  }

  // Where a box (in frame pixels) sits on the flat road, and how far its row is from the band.
  locate([x1, y1, x2, y2]) {
    const pts = [[x1, y1], [x2, y1], [x2, y2], [x1, y2]].map(([x, y]) => through(this.m, x, y)), mid = (y1 + y2) / 2, a = through(this.m, x1, mid), b = through(this.m, x2, mid)
    const far = Math.max(pts[0][1], 0), near = Math.min(pts[2][1], DEEP)
    let left = Math.max(Math.min(...pts.map((p) => p[0])), a[0]), right = Math.min(Math.max(...pts.map((p) => p[0])), b[0])
    const wide = right - left
    left = Math.max(left, 0); right = Math.min(right, WIDE)
    if (near - far < 6 || right - left < Math.max(12, wide * 0.4) || pts[2][1] < DEEP * 0.2) return [null, 1e9]
    return [[this.travel + DEEP - near - this.origin, left, near - far, right - left].map((v) => Math.round(v * 10) / 10), Math.abs((far + near) / 2 - CENTER)]
  }
}
