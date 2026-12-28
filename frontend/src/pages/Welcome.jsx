import { useQuery } from '@tanstack/react-query'
import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react'
import { SAMPLE, fileUrl, getDetections, getPotholes, getSurvey } from '../api.js'
import { VIDEOS, hold, problemWith } from '../files.js'
import Account from '../parts/Account.jsx'
import { REPO } from '../parts/Credit.jsx'
import Footage from '../parts/Footage.jsx'
import RoadStrip from '../parts/RoadStrip.jsx'
import { PAINT, ringPath } from '../paint.js'
import { Link, go } from '../router.jsx'
import { useNear, useToast } from '../ui.jsx'

const Descent = lazy(() => import('../parts/Descent.jsx'))
const Cover = lazy(() => import('../parts/Cover.jsx'))
const LAYERS = ['Surface', 'Binder', 'Crushed stone', 'Sand and gravel', 'Soil']

const STORY = [
  ['It starts with a crack', 'Rain gets into the top few centimetres of the road and stays there.'],
  ['Every wheel pumps it', 'Tyres squeeze that water through the stone, and it carries the fine grains away.'],
  ['A gap opens underneath', 'The surface still looks fine. It is now a thin lid with nothing holding it up.'],
  ['Then the lid breaks', 'That is the hole you swerve around. Film the drive, and this app marks it for you.'],
]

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

export default function Welcome({ offline, device, maxMb }) {
  const survey = useQuery({ queryKey: ['survey', SAMPLE], queryFn: () => getSurvey(SAMPLE), staleTime: Infinity })
  const detections = useQuery({ queryKey: ['detections', SAMPLE], queryFn: () => getDetections(SAMPLE), staleTime: Infinity })
  const holes = useQuery({ queryKey: ['finds'], queryFn: () => getPotholes(SAMPLE, { severity: '' }), staleTime: Infinity })
  const [asking, setAsking] = useState(location.hash === '#signin' && 'login'), [video, setVideo] = useState(''), picker = useRef(), toast = useToast(), [ready, setReady] = useState(''), onFlat = useCallback(() => setReady('flat'), []), [iron, setIron] = useState(false)
  const section = useRef(), film = useRef(), veil = useRef(), gauge = useRef(), page = useRef()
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
  const choose = () => (offline ? setAsking('register') : picker.current.click())
  const picked = (e) => {
    const files = [...e.target.files], wrong = files.map((f) => problemWith(f, maxMb)).find(Boolean)
    e.target.value = ''
    if (wrong) return toast(wrong, 'bad')
    if (files.length && device) { hold(files); go('/surveys') } // no account needed: the scan runs right here
    else if (files.length) { hold(files); setVideo(files.length > 1 ? `${files.length} videos` : files[0].name); setAsking('register') }
  }
  const close = () => { setAsking(false); setVideo(''); hold([]) }
  const dive = () => { const el = section.current; scrollTo({ top: el.offsetTop + innerHeight * 2.05, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }) }

  useEffect(() => { const ask = () => setAsking('login'); addEventListener('signin', ask); return () => removeEventListener('signin', ask) }, [])
  // The sample plays while it is on screen.
  useEffect(() => {
    const v = film.current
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
        <div className="row">{device ? <Link to="/surveys" className="btn quiet">Your surveys</Link> : <><button className="btn quiet" onClick={() => setAsking('login')}>Sign in</button><button className="btn quiet" onClick={() => setAsking('register')}>Register</button></>}</div>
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
            <p>Film a drive on your phone, upload it, and get back a map of its potholes.</p>
            <div className="row"><button className="btn big" data-guide="upload" onClick={choose}>Upload your video</button><Link to="/sample" className="btn big quiet">Explore a real road</Link><button className="link dive" onClick={dive}>Go down the hole</button></div>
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
          <div className="found-film">{s && d ? <Footage survey={s} detections={d} frames={d.frames} videoRef={film} /> : <span className="skeleton" style={{ aspectRatio: '1/1' }} />}</div>
        </div>
        {s && d ? <RoadStrip survey={s} detections={d} videoRef={film} /> : <span className="skeleton strip-wait" />}
      </section>

      <section className="shelf">
        <div className="rise"><h2>Pick one up</h2><p>Every hole gets a number, a size and its place on the road.</p></div>
        {holes.data ? <Finds holes={holes.data.items} /> : <div className="finds-wait" />}
        <div className="row"><button className="btn big" onClick={choose}>Upload your video</button><Link to="/sample" className="btn big quiet">Explore this road</Link></div>
      </section>

      <footer className="bottom" ref={end}>
        {iron ? <Suspense fallback={<div className="iron" />}><Cover /></Suspense> : <div className="iron" />}
        <p className="made">Designed and built by <b>PV Sairam Saketh</b></p>
        <a href={REPO}>Source code on GitHub</a>
      </footer>
      <input ref={picker} type="file" accept={VIDEOS} multiple hidden onChange={picked} />
      <Account offline={offline} open={!!asking} start={asking || 'login'} video={video} onClose={close} />
    </main>
  )
}
