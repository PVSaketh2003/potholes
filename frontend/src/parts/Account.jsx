import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { api } from '../api.js'
import { Link } from '../router.jsx'

// mode: 'register' or 'login' (both send a code by email), or 'password' for accounts that have one.
export default function Account({ offline, open, start, video, onClose }) {
  const [mode, setMode] = useState('login'), [sent, setSent] = useState(null), [error, setError] = useState(null), [busy, setBusy] = useState(false), [left, setLeft] = useState(0)
  const ref = useRef(), codeBox = useRef(), qc = useQueryClient(), isNew = mode === 'register'
  useEffect(() => {
    if (!open) return ref.current.close()
    setMode(start); setSent(null); setError(null); ref.current.showModal()
  }, [open, start])
  useEffect(() => { if (left > 0) { const t = setTimeout(() => setLeft(left - 1), 1000); return () => clearTimeout(t) } }, [left])
  useEffect(() => { if (sent) codeBox.current?.focus() }, [sent])

  const run = async (work) => {
    setBusy(true); setError(null)
    try { await work() } catch (e) { setError(e); if (e.wait) setLeft(e.wait) }
    setBusy(false)
  }
  const enter = (user) => { qc.setQueryData(['session'], (s) => ({ ...s, user })); qc.invalidateQueries({ queryKey: ['session'] }) }
  const ask = (who) => run(async () => { const r = await api('/code', { method: 'POST', json: who }); setSent(who); setLeft(r.wait) })
  const check = (code) => run(async () => {
    try { enter((await api('/verify', { method: 'POST', json: { email: sent.email, code } })).user) } catch (e) { codeBox.current.value = ''; codeBox.current.focus(); throw e }
  })
  const submit = (e) => {
    e.preventDefault()
    const form = Object.fromEntries(new FormData(e.currentTarget))
    if (busy) return
    if (sent) check(form.code)
    else if (mode === 'password') run(async () => enter((await api('/login', { method: 'POST', json: form })).user))
    else ask(form)
  }
  const turn = (to) => { setMode(to); setError(null) }

  return (
    <dialog ref={ref} className="account" onClose={onClose} onClick={(e) => e.target === ref.current && onClose()} aria-label={isNew ? 'Register' : 'Sign in'}>
      {offline ? <div className="form">
        <h2>Uploads are not open here yet</h2>
        <p>Accounts and scanning need the Potholes server, and this site cannot reach it right now. The sample road works fully.</p>
        <div className="row"><Link to="/sample" className="btn">Explore the sample road</Link><button className="btn quiet" onClick={onClose}>Close</button></div>
      </div> : sent ? (
        <form className="form" onSubmit={submit} key="code">
          <h2>Check your email</h2>
          <p>We sent a 6-digit code to <b className="address">{sent.email}</b>. It can take a minute, and may land in spam.</p>
          <label>Code<input ref={codeBox} className="code" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" maxLength="7" required aria-invalid={!!error}
            onInput={(e) => { const v = e.currentTarget.value.replace(/\D/g, '').slice(0, 6); e.currentTarget.value = v; if (v.length === 6 && !busy) check(v) }} /></label>
          <p className="error" role="alert">{error?.message}</p>
          <button className="btn wide" disabled={busy}>{busy ? 'One moment' : 'Continue'}</button>
          <p className="swap"><button type="button" className="link" disabled={left > 0 || busy} onClick={() => ask(sent)}>{left > 0 ? `Send another in ${left} s` : 'Send another code'}</button>
            <button type="button" className="link" onClick={() => { setSent(null); setError(null) }}>Change email</button></p>
        </form>
      ) : (
        <form className="form" onSubmit={submit} key={mode}>
          <h2>{isNew ? 'Register' : 'Sign in'}</h2>
          <p>{video ? <><b className="address">{video}</b> is ready. It uploads as soon as you are in.</> : mode === 'password' ? 'For accounts that have a password.' : 'We email you a code. There is no password to remember.'}</p>
          {isNew && <label>Name<input name="name" autoComplete="name" required maxLength="80" /></label>}
          <label>Email<input name="email" type="email" autoComplete="email" required maxLength="254" aria-invalid={error?.field === 'email'} /></label>
          {mode === 'password' && <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>}
          <p className="error" role="alert">{error?.message}</p>
          <button className="btn wide" disabled={busy}>{busy ? 'One moment' : mode === 'password' ? 'Sign in' : 'Email me a code'}</button>
          <p className="swap">{isNew ? <button type="button" className="link" onClick={() => turn('login')}>I already have an account</button> : <>
            <button type="button" className="link" onClick={() => turn('register')}>Register</button>
            <button type="button" className="link" onClick={() => turn(mode === 'password' ? 'login' : 'password')}>{mode === 'password' ? 'Use an email code' : 'Use a password'}</button></>}</p>
        </form>
      )}
    </dialog>
  )
}
