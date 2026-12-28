import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react'
import { SAMPLE, api, fileUrl, getDetections, getPotholes, getSurvey } from '../api.js'
import { REPO } from '../parts/Credit.jsx'
import Footage from '../parts/Footage.jsx'
import RoadStrip from '../parts/RoadStrip.jsx'
import { PAINT, ringPath } from '../paint.js'
import { Link } from '../router.jsx'
import { useNear } from '../ui.jsx'

const Descent = lazy(() => import('../parts/Descent.jsx'))
const Cover = lazy(() => import('../parts/Cover.jsx'))
const LAYERS = ['Surface', 'Binder', 'Crushed stone', 'Sand and gravel', 'Soil']

const STORY = [
  ['It starts with a crack', 'Rain gets into the top few centimetres of the road and stays there.'],
  ['Every wheel pumps it', 'Tyres squeeze that water through the stone, and it carries the fine grains away.'],
  ['A gap opens underneath', 'The surface still looks fine. It is now a thin lid with nothing holding it up.'],
  ['Then the lid breaks', 'That is the hole you swerve around. Film the drive, and this app marks it for you.'],
]

function Account({ offline, open, onClose }) {
  const [mode, setMode] = useState('login'), [error, setError] = useState(null), [busy, setBusy] = useState(false), ref = useRef()
  const qc = useQueryClient(), isNew = mode === 'signup'
  useEffect(() => { if (open) ref.current.showModal(); else ref.current.close() }, [open])
  const submit = async (e) => {
    e.preventDefault()
    setBusy(true); setError(null)
    try {
      const { user } = await api(`/${mode}`, { method: 'POST', json: Object.fromEntries(new FormData(e.currentTarget)) })
      qc.setQueryData(['session'], (s) => ({ ...s, user }))
      qc.invalidateQueries({ queryKey: ['session'] })
    } catch (err) { setError(err); setBusy(false) }
  }
  return (
    <dialog ref={ref} className="account" onClose={onClose} onClick={(e) => e.target === ref.current && onClose()} aria-label="Sign in">
      {offline ? <div className="form">
        <h2>Accounts are not open here yet</h2>
        <p>Uploading and scanning need a server with a graphics card, and this site is not connected to one. The sample road works fully.</p>
        <div className="row"><Link to="/sample" className="btn">Explore the sample road</Link><button className="btn quiet" onClick={onClose}>Close</button></div>
      </div> : (
        <form className="form" onSubmit={submit} key={mode}>
          <h2>{isNew ? 'Create an account' : 'Sign in'}</h2>
          {isNew && <label>Name<input name="name" autoComplete="name" required maxLength="80" /></label>}
          <label>Email<input name="email" type="email" autoComplete="email" required aria-invalid={error?.field === 'email'} /></label>
          <label>Password<input name="password" type="password" autoComplete={isNew ? 'new-password' : 'current-password'} required minLength={isNew ? 10 : undefined} aria-invalid={error?.field === 'password'} />
            {isNew && <small>At least 10 characters</small>}</label>
          <p className="error" role="alert">{error?.message}</p>
          <button className="btn wide" disabled={busy}>{busy ? 'One moment' : isNew ? 'Create account' : 'Sign in'}</button>
          <p className="swap">{isNew ? 'Already have an account?' : 'New here?'} <button type="button" className="link" onClick={() => { setMode(isNew ? 'login' : 'signup'); setError(null) }}>{isNew ? 'Sign in' : 'Create an account'}</button></p>
        </form>
      )}
    </dialog>
  )
}

// Each pothole the app found, cut out of the footage like a core sample.
function Finds({ holes }) {
  return (
    <ul className="finds">
      {holes.map((p) => (
        <li key={p.number}>
          <Link to={`/sample#${p.number}`} aria-label={`Pothole ${p.number} in the sample road`}>
            <span className="core"><img src={fileUrl(SAMPLE, `thumbs/${p.number}.webp`)} alt="" loading="lazy" width="220" height="220" /></span>
            <svg viewBox="0 0 240 240" aria-hidden="true"><path d={ringPath(p.number, 10, 10, 220, 220)} pathLength="1" stroke={PAINT[p.severity]} /></svg>
            <b>{p.number}</b>
          </Link>
        </li>
      ))}
    </ul>
  )
}

export default function Welcome({ offline }) {
  const survey = useQuery({ queryKey: ['survey', SAMPLE], queryFn: () => getSurvey(SAMPLE), staleTime: Infinity })
  const detections = useQuery({ queryKey: ['detections', SAMPLE], queryFn: () => getDetections(SAMPLE), staleTime: Infinity })
  const holes = useQuery({ queryKey: ['finds'], queryFn: () => getPotholes(SAMPLE, { severity: '' }), staleTime: Infinity })
  const [asking, setAsking] = useState(location.hash === '#signin'), [ready, setReady] = useState(''), onFlat = useCallback(() => setReady('flat'), []), [iron, setIron] = useState(false)
  const section = useRef(), video = useRef(), veil = useRef(), gauge = useRef(), page = useRef()
  const s = survey.data, d = detections.data, end = useNear(() => setIron(true), !iron)

  const onDepth = useCallback((cm, layer) => {
    const g = gauge.current
    if (!g) return
    g.style.setProperty('--at', cm / 100)
    g.querySelector('b').textContent = cm < 10 ? cm.toFixed(1) : Math.round(cm)
    const name = g.querySelector('em'); if (name.textContent !== LAYERS[layer]) name.textContent = LAYERS[layer]
  }, [])
  const onVeil = useCallback((water, clay, below) => {
    if (!veil.current) return
    veil.current.style.opacity = Math.max(water, clay); veil.current.style.background = clay > water ? 'var(--clay)' : 'var(--deep)'
    gauge.current.style.opacity = below ? 1 - Math.max(water, clay) : 0
  }, [])
  const dive = () => { const el = section.current; scrollTo({ top: el.offsetTop + innerHeight * 2.05, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }) }

  // The sample plays while it is on screen.
  useEffect(() => {
    const v = video.current
    if (!v || !d || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    v.loop = true
    const io = new IntersectionObserver(([e]) => (e.isIntersecting ? v.play().catch(() => {}) : v.pause()), { threshold: 0.4 })
    io.observe(v)
    return () => io.disconnect()
  }, [d])
  // Words rise into place as they are reached.
  useEffect(() => {
    const io = new IntersectionObserver((l) => l.forEach((e) => e.isIntersecting && e.target.classList.add('in')), { threshold: 0.35 })
    page.current.querySelectorAll('.rise').forEach((e) => io.observe(e))
    return () => io.disconnect()
  }, [])

  return (
    <main className="land" ref={page}>
      <header className="gate">
        <Link to="/" className="brand"><img src="/icon.svg" alt="" width="34" height="34" />Potholes</Link>
        <button className="btn quiet" onClick={() => setAsking(true)}>Sign in</button>
      </header>

      <section className={`descent ${ready}`} ref={section}>
        <div className="scene">
          <Suspense fallback={null}><Descent section={section} onDepth={onDepth} onVeil={onVeil} onReady={() => setReady('ready')} onFlat={onFlat} /></Suspense>
          <div className="veil" ref={veil} />
          <div className="gauge-deep" ref={gauge} aria-hidden="true"><i /><p><span><b>0</b> cm down</span><em>Surface</em></p></div>
        </div>
        <div className="flow">
          <div className="hero">
            <h1><span className="sr">Potholes. </span>See what your road is hiding</h1>
            <p>Film a drive on your phone. Get back a map of its potholes.</p>
            <div className="row"><Link to="/sample" className="btn big">Explore a real road</Link><button className="btn big quiet" onClick={dive}>Go down the hole</button></div>
            <p className="tip-spray">Drag on the road to spray it</p>
          </div>
          <div className="gap" />
          {STORY.map(([title, text]) => <div className="chapter" key={title}><div className="rise"><h2>{title}</h2><p>{text}</p></div></div>)}
          <div className="gap short" />
        </div>
      </section>

      <section className="found">
        <div className="found-top">
          <div className="rise">
            <h2>{s ? <>{s.counts.total} potholes.<br />{Math.round(s.duration)} seconds of road.</> : <>One clip.<br />One marked road.</>}</h2>
            <p>This is a real clip, filmed from a motorbike. The app outlined each hole, then laid the whole road out flat below. Drag it.</p>
          </div>
          <div className="found-film">{s && d ? <Footage survey={s} detections={d} frames={d.frames} videoRef={video} /> : <span className="skeleton" style={{ aspectRatio: '1/1' }} />}</div>
        </div>
        {s && d ? <RoadStrip survey={s} detections={d} videoRef={video} /> : <span className="skeleton strip-wait" />}
      </section>

      <section className="shelf">
        <div className="rise"><h2>Pick one up</h2><p>Every hole gets a number, a size and its place on the road.</p></div>
        {holes.data ? <Finds holes={holes.data.items} /> : <div className="finds-wait" />}
        <Link to="/sample" className="btn big">Explore this road</Link>
      </section>

      <footer className="bottom" ref={end}>
        {iron ? <Suspense fallback={<div className="iron" />}><Cover /></Suspense> : <div className="iron" />}
        <p className="made">Designed and built by <b>PV Sairam Saketh</b></p>
        <a href={REPO}>Source code on GitHub</a>
      </footer>
      <Account offline={offline} open={asking} onClose={() => setAsking(false)} />
    </main>
  )
}
