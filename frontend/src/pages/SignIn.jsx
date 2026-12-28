import { useQueryClient } from '@tanstack/react-query'
import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react'
import { api, enterAsGuest } from '../api.js'
import { wasAway } from '../idle.js'
import { solve } from '../proof.js'

const Descent = lazy(() => import('../parts/Descent.jsx'))
const nothing = () => {}

// The first page anyone sees. mode: 'login' or 'register' (both send a code by email), or 'password' for server accounts that have one.
export default function SignIn({ session }) {
  const [mode, setMode] = useState('login'), [sent, setSent] = useState(null), [error, setError] = useState(null), [busy, setBusy] = useState(false), [left, setLeft] = useState(0), [ready, setReady] = useState('')
  const [away] = useState(wasAway), codeBox = useRef(), scene = useRef(), qc = useQueryClient(), isNew = mode === 'register', s = session.data
  const onReady = useCallback(() => setReady('ready'), []), onFlat = useCallback(() => setReady('flat'), [])
  useEffect(() => { if (left > 0) { const t = setTimeout(() => setLeft(left - 1), 1000); return () => clearTimeout(t) } }, [left])
  useEffect(() => { if (sent) codeBox.current?.focus() }, [sent])

  const run = async (work) => {
    setBusy(true); setError(null)
    try { await work() } catch (e) { setError(e); if (e.wait) setLeft(e.wait) }
    setBusy(false)
  }
  const enter = () => qc.refetchQueries({ queryKey: ['session'] })
  const ask = (who) => run(async () => {
    const send = (more) => api('/code', { method: 'POST', json: { ...who, ...more } })
    const r = await send().catch(async (e) => { if (e.status !== 428) throw e; return send({ puzzle: e.puzzle, answer: await solve(e.puzzle, e.bits) }) })
    setSent(who); setLeft(r.wait)
  })
  const check = (code) => run(async () => {
    try { await api('/verify', { method: 'POST', json: { email: sent.email, code } }) } catch (e) { if (codeBox.current) { codeBox.current.value = ''; codeBox.current.focus() } throw e }
    await enter()
  })
  const submit = (e) => {
    e.preventDefault()
    const form = Object.fromEntries(new FormData(e.currentTarget))
    if (busy) return
    if (sent) check(form.code)
    else if (mode === 'password') run(async () => { await api('/login', { method: 'POST', json: form }); await enter() })
    else ask(form)
  }
  const turn = (to) => { setMode(to); setError(null) }

  return (
    <main className="door">
      <section className={`descent ${ready}`} ref={scene}>
        <div className="scene"><Suspense fallback={null}><Descent section={scene} onDepth={nothing} onVeil={nothing} onReady={onReady} onFlat={onFlat} /></Suspense></div>
        <div className="door-words"><h1><span className="sr">Potholes. </span>See what your road is hiding</h1></div>
      </section>
      <div className="door-side">
        <span className="brand"><img src="/icon.svg" alt="" width="34" height="34" />Potholes</span>
        {session.isError ? <div className="form">
          <h2>Sign-in is out of reach</h2>
          <p>{session.error.message} Check your connection, then try again.</p>
          <button className="btn wide" onClick={() => session.refetch()}>Try again</button>
        </div> : sent ? (
          <form className="form" onSubmit={submit} key="code">
            <h2>Check your email</h2>
            <p>We sent a 6-digit code to <b className="address">{sent.email}</b>. It can take a minute, and may land in spam.</p>
            <label>Code<input ref={codeBox} className="code" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" maxLength="7" required aria-invalid={!!error}
              onInput={(e) => { const v = e.currentTarget.value.replace(/\D/g, '').slice(0, 6); e.currentTarget.value = v; if (v.length === 6 && !busy) check(v) }} /></label>
            <p className="error" role="alert">{error?.message}</p>
            <button className="btn big wide" disabled={busy}>{busy ? 'One moment' : 'Continue'}</button>
            <p className="swap"><button type="button" className="link" disabled={left > 0 || busy} onClick={() => ask(sent)}>{left > 0 ? `Send another in ${left} s` : 'Send another code'}</button>
              <button type="button" className="link" onClick={() => { setSent(null); setError(null) }}>Change email</button></p>
          </form>
        ) : (
          <form className="form" onSubmit={submit} key={mode}>
            <h2>{isNew ? 'Register' : 'Sign in'}</h2>
            <p>{mode === 'password' ? 'For accounts that have a password.' : away && !isNew ? 'You were signed out after 5 minutes away. Sign in to carry on where you left off.' : 'We email you a code. There is no password to remember.'}</p>
            {isNew && <label>Name<input name="name" autoComplete="name" required maxLength="80" /></label>}
            <label>Email<input name="email" type="email" autoComplete="email" required maxLength="254" aria-invalid={error?.field === 'email'} /></label>
            {mode === 'password' && <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>}
            <p className="error" role="alert">{error?.message}</p>
            <button className="btn big wide" disabled={busy || session.isPending}>{busy ? 'One moment' : mode === 'password' ? 'Sign in' : 'Email me a code'}</button>
            <p className="swap">{isNew ? <button type="button" className="link" onClick={() => turn('login')}>I already have an account</button> : <>
              <span>New here? <button type="button" className="link" onClick={() => turn('register')}>Register</button></span>
              {s && !s.device && <button type="button" className="link" onClick={() => turn(mode === 'password' ? 'login' : 'password')}>{mode === 'password' ? 'Use an email code' : 'Use a password'}</button>}</>}</p>
            {s?.device && !s.mail && <p className="note">Emailed codes are not switched on here yet. <button type="button" className="link" onClick={() => { enterAsGuest(); enter() }}>Look around as a guest</button></p>}
          </form>
        )}
        <p className="made-by">Designed and built by <b>PV Sairam Saketh</b></p>
      </div>
    </main>
  )
}
