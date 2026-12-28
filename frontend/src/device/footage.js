// Frames for the scan, one at a time and at most about `most` a second. Each has a time and can be drawn once.
import { ALL_FORMATS, BlobSource, Input, VideoSampleSink } from 'mediabunny'
import { Bad } from './engine.js'

const round = (v, n) => +v.toFixed(n)

// The browser's own decoder, fed by us. Returns null where it is missing or does not know this kind of video.
export async function decoded(file, most) {
  if (!self.VideoDecoder) return null
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS }), track = await input.getPrimaryVideoTrack().catch(() => null)
  if (!track || !(await track.canDecode().catch(() => false))) return null
  const rate = round((await track.computePacketStats(300)).averagePacketRate, 3) || 30, skip = Math.max(1, Math.round(rate / most))
  return { rate, fps: rate / skip, width: track.displayWidth, height: track.displayHeight, duration: await track.computeDuration(),
    async *frames(after) {
      let n = 0, last = after
      for await (const s of new VideoSampleSink(track).samples(...(after >= 0 ? [after] : []))) {
        const t = round(s.timestamp, 3)
        if (t <= last || n++ % skip) { s.close(); continue }
        last = t
        yield { t, draw: (g, w, h) => { s.draw(g, 0, 0, w, h); s.close() } }
      }
    } }
}

// Otherwise the page plays the video in a <video> and hands over pictures of it. Slower, but it opens whatever the browser can play.
export async function played(ask) {
  const v = await ask({ open: true })
  if (!v?.duration) throw new Bad('This browser cannot open this kind of video. An MP4 (H.264) works everywhere.')
  const fps = 15
  return { rate: fps, fps, width: v.width, height: v.height, duration: v.duration,
    async *frames(after) {
      for (let i = after >= 0 ? Math.floor(after * fps) + 1 : 0; i / fps < v.duration - 0.02; i++) {
        const { picture } = await ask({ at: (i + 0.5) / fps })
        if (picture) yield { t: round(i / fps, 3), draw: (g, w, h) => { g.drawImage(picture, 0, 0, w, h); picture.close() } }
      }
    } }
}

// The page's side of that.
export function player(file) {
  const v = document.createElement('video'), src = URL.createObjectURL(file)
  Object.assign(v, { muted: true, playsInline: true, preload: 'auto', src })
  const once = (name, ms) => new Promise((ok) => { const t = setTimeout(done, ms); function done() { clearTimeout(t); v.removeEventListener(name, done); ok() } v.addEventListener(name, done) })
  return {
    async answer({ open, at }) {
      if (open) { if (v.readyState < 2) await once('loadeddata', 15000); return v.videoWidth && isFinite(v.duration) ? { duration: v.duration, width: v.videoWidth, height: v.videoHeight } : {} }
      const moved = once('seeked', 8000)
      v.currentTime = at; await moved
      const k = Math.min(1, 1280 / Math.max(v.videoWidth, v.videoHeight)), c = document.createElement('canvas')
      c.width = Math.round(v.videoWidth * k); c.height = Math.round(v.videoHeight * k)
      c.getContext('2d').drawImage(v, 0, 0, c.width, c.height)
      const picture = await createImageBitmap(c)
      c.width = c.height = 0
      return { picture }
    },
    close() { v.removeAttribute('src'); v.load(); URL.revokeObjectURL(src) },
  }
}
