import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react'
import { SAMPLE, api, fileUrl, getDetections, getSurvey, onDevice } from '../api.js'
import { useOffer } from '../guide.js'
import { useAwake } from '../idle.js'
import { useLive, useWatch } from '../live.js'
import Footage from '../parts/Footage.jsx'
import PotholeList from '../parts/PotholeList.jsx'
import RoadStrip from '../parts/RoadStrip.jsx'
import { PAINT, clock, drawRing, frameAt, severityOf } from '../paint.js'
import { Link } from '../router.jsx'
import { Condition, Counts, Empty, Problem, Skeleton, useToast } from '../ui.jsx'

const Road3D = lazy(() => import('../parts/Road3D.jsx'))

function Name({ survey, canEdit }) {
  const qc = useQueryClient(), toast = useToast(), key = ['survey', survey.id]
  const rename = useMutation({
    mutationFn: (name) => api(`/surveys/${survey.id}`, { method: 'PATCH', json: { name } }),
    onMutate: (name) => { const before = qc.getQueryData(key); qc.setQueryData(key, { ...before, name }); return before },
    onError: (e, _, before) => { qc.setQueryData(key, before); toast(`Not renamed. ${e.message}`, 'bad') },
  })
  if (!canEdit) return <h1>{survey.name}</h1>
  return <h1 data-guide="rename"><input className="rename" key={survey.name} defaultValue={survey.name} maxLength="120" aria-label="Survey name" title="Click to rename"
    onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { e.currentTarget.value = survey.name; e.currentTarget.blur() } }}
    onBlur={(e) => { const v = e.currentTarget.value.trim(); if (v && v !== survey.name) rename.mutate(v); else e.currentTarget.value = survey.name }} /></h1>
}

// While the detector works, its findings arrive over the socket and appear on the moving footage.
const light = () => !!onDevice() && matchMedia('(pointer: coarse)').matches
// On a phone, the pictures the detector is looking at, instead of playing the video a second time while it works.
function Looking({ survey }) {
  const canvas = useRef(), [seen, setSeen] = useState(false), { id, width = 16, height = 9 } = survey
  useLive(useCallback((m) => {
    if (m.id !== id || m.event !== 'look') return
    const c = canvas.current, W = m.shot.width, H = m.shot.height
    if (c) {
      if (c.width !== W) { c.width = W; c.height = H }
      const g = c.getContext('2d'); g.drawImage(m.shot, 0, 0)
      for (const [n, x1, y1, x2, y2] of m.boxes) drawRing(g, n, x1 * W, y1 * H, (x2 - x1) * W, (y2 - y1) * H, PAINT[severityOf((x2 - x1) * (y2 - y1))], 3)
      setSeen(true)
    }
    m.shot.close()
  }, [id]))
  return <div className="footage" style={{ aspectRatio: `${width || 16} / ${height || 9}`, '--ratio': (width || 16) / (height || 9) }}>{!seen && <><Skeleton className="cover" /><p className="stage-note">{survey.stage}</p></>}<canvas ref={canvas} aria-label="Road footage" role="img" /></div>
}

function Scanning({ survey }) {
  const video = useRef(), frames = useRef([]), [n, setN] = useState(0)
  useWatch(survey.id, true)
  useLive(useCallback((m) => {
    if (m.id !== survey.id || m.event !== 'detections') return
    if (m.start === 0) frames.current.length = 0
    if (m.start <= frames.current.length) { frames.current.length = m.start; frames.current.push(...m.frames); setN(frames.current.length) }
  }, [survey.id]))
  const pct = Math.round(survey.progress * 100)
  return (
    <div className="scan">
      {light() ? <Looking survey={survey} /> : survey.fps > 0 && n > 0 ? <Footage survey={survey} frames={frames.current} videoRef={video} scanning />
        : <div className="footage" style={{ aspectRatio: '16/9', '--ratio': 16 / 9 }}><Skeleton className="cover" /><p className="stage-note">{survey.stage}</p></div>}
      <div className="scan-bar" role="progressbar" aria-valuenow={pct} aria-valuemin="0" aria-valuemax="100" aria-label="Scan progress"><i style={{ transform: `scaleX(${survey.progress})` }} /></div>
      <p className="scan-text"><b>{survey.stage}</b><span>{pct}%{survey.found ? `, ${survey.found} found so far` : ''}</span></p>
      <p className="muted">{onDevice() ? 'This is running on your device. Keep this page open until it finishes. If it gets closed, open it again and the scan carries on. The first scan also downloads the detector, about 45 MB.' : 'You can leave this page. The scan carries on without it.'}</p>
    </div>
  )
}

function Player({ survey, user }) {
  const video = useRef(), focusRef = useRef(null), clockEl = useRef()
  const [focus, setFocus] = useState(null), [view, setView] = useState('footage'), [playing, setPlaying] = useState(false), [rate, setRate] = useState(1)
  useAwake(playing)
  const detections = useQuery({ queryKey: ['detections', survey.id], queryFn: () => getDetections(survey.id), staleTime: Infinity })
  const d = detections.data, canEdit = user && (user.role === 'admin' || (user.role === 'inspector' && survey.owner?.id === user.id))
  focusRef.current = focus

  const seek = useCallback((t) => { video.current.currentTime = Math.max(0, Math.min(t, survey.duration - 0.05)) }, [survey.duration])
  const pick = useCallback((n, t) => {
    const at = t ?? (() => { const hits = d.frames.filter(([, bs]) => bs.some((b) => b[0] === n)); return hits.length ? hits[Math.floor(hits.length * 0.7)][0] : 0 })()
    video.current.pause(); setFocus(n); seek(at)
    return at
  }, [d, seek])
  const toggle = useCallback(() => { const v = video.current; if (v.paused) { setFocus(null); v.play().catch(() => {}) } else v.pause() }, [])

  useEffect(() => { if (video.current) video.current.playbackRate = rate }, [rate])
  useEffect(() => {
    const t = setInterval(() => { if (clockEl.current && video.current) clockEl.current.textContent = clock(video.current.currentTime) }, 200)
    const key = (e) => {
      if (e.target.closest('input, select, textarea, button, a, dialog')) return
      if (e.code === 'Space') { e.preventDefault(); toggle() }
      if (e.code === 'ArrowRight') { e.preventDefault(); seek(video.current.currentTime + 1) }
      if (e.code === 'ArrowLeft') { e.preventDefault(); seek(video.current.currentTime - 1) }
    }
    addEventListener('keydown', key)
    return () => { clearInterval(t); removeEventListener('keydown', key) }
  }, [seek, toggle])

  useEffect(() => { // a link such as /sample#5 opens on that pothole
    const n = Number(location.hash.slice(1)), v = video.current
    if (!d || !n || !v) return
    const jump = () => pick(n)
    if (v.readyState >= 1) jump(); else { v.addEventListener('loadedmetadata', jump, { once: true }); return () => v.removeEventListener('loadedmetadata', jump) }
  }, [d, pick])

  const outlined = (t) => (d.frames.length ? d.frames[frameAt(d.frames, t)][1].map((b) => b[0]).sort((a, b) => a - b) : [])
  const now = (t) => ({ video_at_s: +t.toFixed(1), outlined_now: outlined(t) })
  useOffer({
    video,
    describe: () => ({ ...(survey.id === SAMPLE ? { note: 'the public sample road, which cannot be changed' } : { survey_id: survey.id }),
      seconds: Math.round(survey.duration), ...now(video.current.currentTime), playing: !video.current.paused, chosen_pothole: focus, view, speed: rate, can_be_changed: !!canEdit && survey.id !== SAMPLE }),
    actions: {
      jump_to_pothole: ({ number }) => (d.severity[number] ? (document.querySelector('.stage').scrollIntoView({ block: 'nearest', behavior: 'smooth' }), now(pick(number))) : { error: 'there is no pothole with that number on this road' }),
      seek_to: ({ seconds }) => { video.current.pause(); setFocus(null); const t = Math.min(Math.max(Number(seconds) || 0, 0), survey.duration); seek(t); return now(t) },
      set_playback: ({ action }) => { if (action === 'play') { setFocus(null); video.current.play().catch(() => {}) } else video.current.pause() },
      set_speed: ({ rate: r }) => setRate([0.25, 0.5, 1, 1.5, 2].reduce((a, b) => (Math.abs(b - r) < Math.abs(a - r) ? b : a))),
      show_view: ({ view: v }) => (v === 'road' && !(d.strip && survey.strip_tiles > 0) ? { error: 'this footage has no 3D road, because the camera did not move forward with a clear view' } : setView(v === 'road' ? 'road' : 'footage')),
    },
  }, !!d)

  if (detections.isError) return <Problem error={detections.error} retry={detections.refetch} />
  const mapped = d?.strip && survey.strip_tiles > 0
  return (
    <div className="desk">
      <div className="viewer">
        <div data-guide="footage" className={`stage ${view}`} style={{ viewTransitionName: `v-${survey.id}` }}>
          <img className="glow" src={fileUrl(survey.id, 'poster.webp')} alt="" />
          <Footage survey={survey} detections={d} frames={d?.frames || []} videoRef={video} focusRef={focusRef} onPlaying={setPlaying} />
          {view === 'road' && mapped && <Suspense fallback={<Skeleton className="cover" />}><Road3D survey={survey} detections={d} videoRef={video} focus={focus} onPick={pick} /></Suspense>}
        </div>
        <div className="controls">
          <button className="play" data-guide="play" onClick={toggle} aria-label={playing ? 'Pause' : 'Play'}>
            <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">{playing ? <path d="M5 3h4v14H5zM11 3h4v14h-4z" fill="currentColor" /> : <path d="M5 2.500v15l12-7.500z" fill="currentColor" />}</svg>
          </button>
          <span className="time"><span ref={clockEl}>0:00</span> / {clock(survey.duration)}</span>
          <label className="rate" data-guide="speed"><span className="sr">Speed</span><select value={rate} onChange={(e) => setRate(+e.target.value)}>{[0.25, 0.5, 1, 1.5, 2].map((r) => <option key={r} value={r}>{r}x</option>)}</select></label>
          <div className="seg" data-guide="view_switch" role="group" aria-label="View">
            <button aria-pressed={view === 'footage'} onClick={() => setView('footage')}>Footage</button>
            <button aria-pressed={view === 'road'} onClick={() => setView('road')} disabled={!mapped} title={d && !mapped ? 'Needs footage from a moving, forward-facing camera' : undefined}>Road in 3D</button>
          </div>
        </div>
      </div>
      <PotholeList survey={survey} canEdit={canEdit} focus={focus} onPick={pick} />
      <div className="under">
        {mapped ? <div data-guide="flat_road"><RoadStrip survey={survey} detections={d} videoRef={video} focus={focus} onPick={pick} /></div>
          : d ? <p className="note">There is no flat road photo for this survey. It needs a camera that moves forward with a clear view of the road ahead.</p>
            : <Skeleton className="strip-wait" />}
      </div>
    </div>
  )
}

function save(blob, name) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob); a.download = name; a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 60000)
}
function DeviceDownloads({ survey }) {
  const [made, setMade] = useState(null), toast = useToast(), name = survey.name.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'road'
  const film = async () => {
    setMade(0)
    try { save(await onDevice().film(survey.id, (p) => setMade(p)), `${name} potholes.mp4`) } catch { toast('This browser could not make the video.', 'bad') }
    setMade(null)
  }
  return (
    <div className="row">
      <button className="btn quiet" data-guide="download_csv" onClick={() => save(onDevice().csv(survey.id), `${name} potholes.csv`)}>Download CSV</button>
      <button className="btn quiet" data-guide="download_video" disabled={made != null} onClick={film}>{made == null ? 'Download video' : `Making video ${Math.round(made * 100)}%`}</button>
    </div>
  )
}

export default function Survey({ id, user }) {
  const q = useQuery({ queryKey: ['survey', id], queryFn: () => getSurvey(id) }), s = q.data
  useEffect(() => { if (s) document.title = `${s.name} | Potholes`; return () => { document.title = 'Potholes' } }, [s?.name])
  useOffer({ describe: () => (s.status === 'done' ? {} : { survey_id: s.id, note: s.status === 'error' ? 'this scan failed' : 'this scan is still running' }) }, !!s && id !== SAMPLE)
  if (q.isError) return <main className="page">{q.error.status === 404 ? <Empty title="This survey is gone" action={<Link to="/surveys" className="btn">Go to surveys</Link>}>It was deleted, or it belongs to someone else.</Empty> : <Problem error={q.error} retry={q.refetch} />}</main>
  if (!s) return (
    <main className="page"><div className="head survey-head"><Skeleton width={280} height={40} /></div>
      <div className="desk"><div className="viewer"><Skeleton className="stage" /><Skeleton height={48} /></div><section className="holes"><Skeleton height={36} />{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} height={68} />)}</section><div className="under"><Skeleton className="strip-wait" /></div></div></main>
  )
  const canEdit = user && (user.role === 'admin' || (user.role === 'inspector' && s.owner?.id === user.id)), done = s.status === 'done'
  return (
    <main className="page">
      <div className="head survey-head">
        <div>
          {id !== SAMPLE && <Link to="/surveys" className="back">All surveys</Link>}
          <Name survey={s} canEdit={canEdit} />
          {done && <p className="facts"><span data-guide="score"><Condition score={s.score} /></span><span data-guide="counts"><Counts counts={s.counts} /></span></p>}
        </div>
        {done && id !== SAMPLE && onDevice() ? <DeviceDownloads survey={s} /> : done && id !== SAMPLE && <div className="row">
          <a className="btn quiet" data-guide="download_csv" href={`/api/surveys/${id}/report.csv`}>Download CSV</a>
          {s.has_annotated ? <a className="btn quiet" data-guide="download_video" href={fileUrl(id, 'annotated.mp4')}>Download video</a> : <span className="btn quiet" aria-disabled="true">Preparing video</span>}
        </div>}
      </div>
      {done ? <Player survey={s} user={user} />
        : s.status === 'error' ? <Empty title="This scan failed" action={onDevice() ? <button className="btn" onClick={() => onDevice().retry(id)}>Try again</button> : <Link to="/surveys" className="btn">Go to surveys</Link>}>{s.error}</Empty>
          : <Scanning survey={s} />}
    </main>
  )
}
