import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { SAMPLE, api, getDetections, getSurvey } from '../api.js'
import { Rings } from '../parts/RoadStrip.jsx'
import Footage from '../parts/Footage.jsx'
import RoadStrip from '../parts/RoadStrip.jsx'
import { Link } from '../router.jsx'

// The opening picture is a real survey: the sample road, drifting past from above.
function DriftingRoad({ survey, detections }) {
  const road = useRef()
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const el = road.current, span = survey.strip_length
    const run = () => {
      const scale = el.parentElement.clientHeight / 480
      return el.animate([{ transform: `scale(${scale}) translate3d(0,0,0)` }, { transform: `scale(${scale}) translate3d(${-Math.max(span - innerWidth / scale, 0)}px,0,0)` }],
        { duration: span * 16, iterations: Infinity, direction: 'alternate', easing: 'linear' })
    }
    let a = run()
    const ro = new ResizeObserver(() => { const t = a.currentTime; a.cancel(); a = run(); a.currentTime = t })
    ro.observe(el.parentElement)
    return () => { a.cancel(); ro.disconnect() }
  }, [survey])
  return (
    <div className="drift" ref={road} style={{ width: survey.strip_length }} aria-hidden="true">
      {Array.from({ length: survey.strip_tiles }, (_, i) => <img key={i} src={`/demo/strip/${i}.webp`} alt="" style={{ left: i * 2048 }} />)}
      <svg width={survey.strip_length} height="480"><Rings marks={detections.marks} severity={detections.severity} /></svg>
    </div>
  )
}

function Account({ offline }) {
  const [mode, setMode] = useState('login'), [error, setError] = useState(null), [busy, setBusy] = useState(false)
  const qc = useQueryClient(), isNew = mode === 'signup'
  const submit = async (e) => {
    e.preventDefault()
    setBusy(true); setError(null)
    try {
      const { user } = await api(`/${mode}`, { method: 'POST', json: Object.fromEntries(new FormData(e.currentTarget)) })
      qc.setQueryData(['session'], (s) => ({ ...s, user }))
      qc.invalidateQueries({ queryKey: ['session'] })
    } catch (err) { setError(err); setBusy(false) }
  }
  if (offline) return (
    <div className="card account" id="account">
      <h2>Accounts are offline</h2>
      <p>This site cannot reach its survey server right now. You can still open the sample survey, which works without it.</p>
      <Link to="/sample" className="btn">Open the sample survey</Link>
    </div>
  )
  return (
    <form className="card account" id="account" onSubmit={submit} key={mode}>
      <h2>{isNew ? 'Create an account' : 'Sign in'}</h2>
      {isNew && <label>Name<input name="name" autoComplete="name" required maxLength="80" /></label>}
      <label>Email<input name="email" type="email" autoComplete="email" required aria-invalid={error?.field === 'email'} /></label>
      <label>Password<input name="password" type="password" autoComplete={isNew ? 'new-password' : 'current-password'} required minLength={isNew ? 10 : undefined} aria-invalid={error?.field === 'password'} />
        {isNew && <small>At least 10 characters</small>}</label>
      <p className="error" role="alert">{error?.message}</p>
      <button className="btn wide" disabled={busy}>{busy ? 'One moment' : isNew ? 'Create account' : 'Sign in'}</button>
      <p className="swap">{isNew ? 'Already have an account?' : 'New here?'} <button type="button" className="link" onClick={() => { setMode(isNew ? 'login' : 'signup'); setError(null) }}>{isNew ? 'Sign in' : 'Create an account'}</button></p>
    </form>
  )
}

export default function Welcome({ offline }) {
  const survey = useQuery({ queryKey: ['survey', SAMPLE], queryFn: () => getSurvey(SAMPLE), staleTime: Infinity })
  const detections = useQuery({ queryKey: ['detections', SAMPLE], queryFn: () => getDetections(SAMPLE), staleTime: Infinity })
  const video = useRef(), ready = survey.data && detections.data
  return (
    <main className="welcome">
      <section className="hero">
        <div className="hero-road">{ready && <DriftingRoad survey={survey.data} detections={detections.data} />}</div>
        <div className="hero-text">
          <span className="brand"><img src="/icon.svg" alt="" width="34" height="34" />Potholes</span>
          <h1>Find every pothole from a single drive</h1>
          <p>Upload dashcam footage. Each pothole is outlined, sized and placed on one flat photo of the road.</p>
          <div className="row"><Link to="/sample" className="btn big">Open a sample survey</Link></div>
        </div>
        <Account offline={offline} />
      </section>
      <section className="how">
        <div className="how-text">
          <h2>The strip below is the same road, seen from above</h2>
          <p>The app measures how far the camera moves between frames and lays each piece of road down in order. Play the clip or drag the strip, and both move together.</p>
        </div>
        <div className="how-demo">
          {ready ? <>
            <Footage survey={survey.data} detections={detections.data} frames={detections.data.frames} videoRef={video} />
            <RoadStrip survey={survey.data} detections={detections.data} videoRef={video} />
          </> : <span className="skeleton" style={{ aspectRatio: '16/9' }} />}
        </div>
      </section>
    </main>
  )
}
