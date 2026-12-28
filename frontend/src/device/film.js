// The footage with its outlines painted in, encoded on this device.
import { ALL_FORMATS, BlobSource, BufferTarget, CanvasSource, Input, Mp4OutputFormat, Output, QUALITY_HIGH, VideoSampleSink, getFirstEncodableVideoCodec } from 'mediabunny'
import { PAINT, drawRing, frameAt } from '../paint.js'

export async function render(blob, d, onProgress) {
  const track = await new Input({ source: new BlobSource(blob), formats: ALL_FORMATS }).getPrimaryVideoTrack(), total = await track.computeDuration()
  const k = Math.min(1, 1920 / Math.max(track.displayWidth, track.displayHeight)), W = Math.round((track.displayWidth * k) / 2) * 2, H = Math.round((track.displayHeight * k) / 2) * 2
  const codec = await getFirstEncodableVideoCodec(['avc', 'hevc', 'vp9', 'av1'], { width: W, height: H })
  if (!codec) throw new Error('This browser cannot make videos.')
  const canvas = new OffscreenCanvas(W, H), g = canvas.getContext('2d'), source = new CanvasSource(canvas, { codec, bitrate: QUALITY_HIGH }), out = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() })
  out.addVideoTrack(source); await out.start()
  let first = null
  for await (const sample of new VideoSampleSink(track).samples()) {
    const t = sample.timestamp, long = sample.duration || 1 / d.fps
    first ??= t
    sample.draw(g, 0, 0, W, H); sample.close()
    for (const [n, x1, y1, x2, y2] of d.frames[frameAt(d.frames, t)][1]) {
      const color = PAINT[d.severity[n]]
      drawRing(g, n, x1 * W, y1 * H, (x2 - x1) * W, (y2 - y1) * H, color, Math.max(3, W / 320))
      if ((x2 - x1) * (y2 - y1) > 0.004) { const s = Math.max(18, W / 48), y = Math.max(y1 * H - s * 1.7, 2); g.font = `800 ${s}px sans-serif`; g.fillStyle = color; g.beginPath(); g.roundRect(x1 * W, y, g.measureText(n).width + s * 0.8, s * 1.4, s / 4); g.fill(); g.fillStyle = '#1d0b14'; g.fillText(n, x1 * W + s * 0.4, y + s * 1.05) }
    }
    await source.add(t - first, long)
    onProgress(Math.min(t / total, 1))
  }
  await out.finalize()
  return new Blob([out.target.buffer], { type: 'video/mp4' })
}
