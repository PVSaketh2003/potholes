import { useEffect, useRef, useState } from 'react'
import { fileUrl } from '../api.js'
import { PAINT, between, drawRing, severityOf } from '../paint.js'

const BUFFER = 4 // while scanning: seconds that must be checked before playback stays within the checked part

// The video with sprayed rings drawn over it. `frames` may still be growing while a scan runs.
export default function Footage({ survey, detections, frames, videoRef, focusRef, scanning, onPlaying }) {
  const canvas = useRef(), [ready, setReady] = useState(false), [blocked, setBlocked] = useState(false), starting = useRef(false)
  const { id, width = 16, height = 9 } = survey

  // Phones that save power only start a video when it is tapped.
  const start = () => {
    const v = videoRef.current
    if (starting.current) return
    starting.current = true
    v.play().then(() => setBlocked(false), (e) => { if (e.name === 'NotAllowedError') setBlocked(true) }).finally(() => { starting.current = false })
  }

  useEffect(() => {
    let raf, drawn = null
    const severity = detections?.severity
    const draw = () => {
      raf = requestAnimationFrame(draw)
      const v = videoRef.current, c = canvas.current
      if (!v || !c) return
      const edge = frames.length ? frames[frames.length - 1][0] : 0
      if (scanning) { // plays at the footage's own speed from the first moment, then keeps to the part that has been checked
        if (v.ended || (!v.paused && !v.seeking && edge >= BUFFER && v.currentTime >= edge - 0.05)) v.currentTime = 0
        if (v.paused && !blocked) start()
      }
      const dpr = Math.min(devicePixelRatio || 1, 2), W = c.clientWidth, H = c.clientHeight
      const key = `${v.currentTime}|${W}|${H}|${focusRef?.current}|${frames.length}`
      if (key === drawn || !W) return // nothing moved, so spend nothing
      drawn = key
      if (c.width !== Math.round(W * dpr)) c.width = Math.round(W * dpr)
      if (c.height !== Math.round(H * dpr)) c.height = Math.round(H * dpr)
      const g = c.getContext('2d')
      g.setTransform(dpr, 0, 0, dpr, 0, 0)
      g.clearRect(0, 0, W, H)
      if (!frames.length || v.readyState < 2) { drawn = null; return }
      if (scanning && v.currentTime > edge + 0.1) return // not checked yet
      g.font = '800 14px "Sofia Sans Variable", sans-serif'
      const labels = []
      for (const [n, x1, y1, x2, y2] of between(frames, v.currentTime)) {
        const area = (x2 - x1) * (y2 - y1), color = PAINT[severity ? severity[n] : severityOf(area)]
        const hot = focusRef?.current === n
        drawRing(g, n, x1 * W, y1 * H, (x2 - x1) * W, (y2 - y1) * H, color, hot ? 5 : Math.max(2, Math.min(3.5, W / 300)))
        if (severity && (area > 0.004 || hot)) labels.push([n, x1 * W, y1 * H, color])
      }
      for (const [n, x, y, color] of labels) {
        const w = g.measureText(n).width + 12, ty = Math.max(y - 24, 2)
        g.fillStyle = color
        g.beginPath(); g.roundRect(x, ty, w, 20, 5); g.fill()
        g.fillStyle = '#1d0b14'
        g.fillText(n, x + 6, ty + 15)
      }
    }
    draw()
    return () => cancelAnimationFrame(raf)
  }, [frames, detections, scanning, videoRef, focusRef, blocked])

  const toggle = () => { const v = videoRef.current; if (scanning) { if (blocked) start() } else v.paused ? v.play().catch(() => {}) : v.pause() }
  return (
    <div className="footage" style={{ aspectRatio: `${width || 16} / ${height || 9}`, '--ratio': (width || 16) / (height || 9) }}>
      {!ready && <span className="skeleton cover" aria-hidden="true" />}
      <video ref={videoRef} src={fileUrl(id, 'video.mp4')} poster={scanning ? undefined : fileUrl(id, 'poster.webp')} muted playsInline
        preload={scanning ? 'auto' : 'metadata'} onLoadedMetadata={(e) => { setReady(true); if (!scanning) e.currentTarget.currentTime = 0.001 }} onClick={toggle}
        onPlay={() => onPlaying?.(true)} onPause={() => onPlaying?.(false)} aria-label="Road footage" />
      <canvas ref={canvas} aria-hidden="true" />
      {blocked && <p className="stage-note">Tap to play</p>}
    </div>
  )
}
