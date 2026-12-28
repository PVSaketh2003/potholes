import { useEffect, useMemo, useRef, useState } from 'react'
import { fileUrl } from '../api.js'
import { PAINT, clock, ringPath } from '../paint.js'

const TILE = 2048, ACROSS = 480

export const offsetAt = (d, t) => {
  const f = Math.min(Math.max(t * d.fps, 0), d.strip.length - 1), i = Math.floor(f), next = Math.min(i + 1, d.strip.length - 1)
  return d.strip[i] + (d.strip[next] - d.strip[i]) * (f - i)
}
export const timeAt = (d, x) => {
  let lo = 0, hi = d.strip.length - 1
  while (lo < hi) { const m = (lo + hi) >> 1; if (d.strip[m] < x) lo = m + 1; else hi = m }
  return lo / d.fps
}

export function Rings({ marks, severity, focus, onPick }) {
  return marks.map(([n, x, y, w, h]) => (
    <g key={n} className={`ring ${focus === n ? 'hot' : ''}`} onClick={onPick && (() => onPick(n))}>
      <path d={ringPath(n, x, y, w, h)} stroke={PAINT[severity[n]]} />
      <text x={x + w / 2} y={y > 40 ? y - 12 : y + h + 34}>{n}</text>
    </g>
  ))
}

// The whole drive as one flat photograph. It moves with the video, and dragging it moves the video.
export default function RoadStrip({ survey, detections: d, videoRef, focus, onPick }) {
  const box = useRef(), road = useRef(), needle = useRef(), drag = useRef(null)
  const [first, setFirst] = useState(0)
  const { strip_tiles: count, strip_length: length, duration } = survey

  useEffect(() => {
    let raf, last
    const move = () => {
      raf = requestAnimationFrame(move)
      const t = videoRef.current?.currentTime || 0, W = box.current.clientWidth, scale = box.current.clientHeight / ACROSS
      const x = drag.current?.x ?? offsetAt(d, t), key = `${x}|${W}|${scale}`
      if (key === last) return
      last = key
      road.current.style.transform = `translate3d(${W * 0.38 - x * scale}px,0,0) scale(${scale})`
      needle.current.style.left = `${(x / length) * 100}%`
      setFirst(Math.max(0, Math.floor((x - (W * 0.38) / scale) / TILE) - 1)) // React skips this when unchanged
    }
    move()
    return () => cancelAnimationFrame(raf)
  }, [d, length, videoRef])

  const down = (e) => {
    if (e.target.closest('.ring')) return
    e.currentTarget.setPointerCapture(e.pointerId)
    videoRef.current.pause()
    drag.current = { from: e.clientX, start: offsetAt(d, videoRef.current.currentTime), x: null }
  }
  const slide = (e) => {
    const g = drag.current
    if (!g) return
    g.x = Math.max(d.strip[0], Math.min(d.strip[d.strip.length - 1], g.start - (e.clientX - g.from) / (box.current.clientHeight / ACROSS)))
    if (!videoRef.current.seeking) videoRef.current.currentTime = timeAt(d, g.x)
  }
  const up = () => { if (drag.current?.x != null) videoRef.current.currentTime = timeAt(d, drag.current.x); drag.current = null }

  const tiles = useMemo(() => Array.from({ length: count }, (_, i) => i), [count])
  return (
    <div className="strip">
      <div className="strip-view" ref={box} onPointerDown={down} onPointerMove={slide} onPointerUp={up} onPointerCancel={up}>
        <div className="strip-road" ref={road} style={{ width: length }}>
          {tiles.slice(first, first + 5).map((i) => <img key={i} src={fileUrl(survey.id, `strip/${i}.webp`)} alt="" draggable="false" decoding="async" style={{ left: i * TILE }} />)}
          <svg width={length} height={ACROSS} viewBox={`0 0 ${length} ${ACROSS}`}>
            <Rings marks={d.marks.filter((m) => m[1] > (first - 1) * TILE && m[1] < (first + 5) * TILE)} severity={d.severity} focus={focus} onPick={onPick} />
          </svg>
        </div>
        <span className="now" aria-hidden="true" />
      </div>
      <div className="strip-map">
        {d.marks.map(([n, x]) => <i key={n} className={d.severity[n]} style={{ left: `${(x / length) * 100}%`, background: PAINT[d.severity[n]] }} />)}
        <b ref={needle} />
        <input type="range" min="0" max={duration} step="0.04" defaultValue="0" aria-label="Position along the road"
          aria-valuetext={clock(videoRef.current?.currentTime)}
          onChange={(e) => { const x = (e.target.value / duration) * length; videoRef.current.currentTime = timeAt(d, x) }} />
      </div>
    </div>
  )
}
