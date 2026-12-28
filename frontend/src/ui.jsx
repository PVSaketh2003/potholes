import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { PAINT, condition } from './paint.js'

export const Skeleton = ({ className = '', ...style }) => <span className={`skeleton ${className}`} style={style} aria-hidden="true" />

export const Dot = ({ severity }) => <i className={`dot ${severity}`} style={{ background: PAINT[severity] }} aria-hidden="true" />
export const SEVERITY = { high: 'Large', medium: 'Medium', low: 'Small' }

export function Counts({ counts }) {
  return (
    <span className="counts">
      {['high', 'medium', 'low'].map((s) => <span key={s} title={`${SEVERITY[s]} potholes`}><Dot severity={s} />{counts[s]}<span className="sr"> {SEVERITY[s]}</span></span>)}
    </span>
  )
}

export function Condition({ score }) {
  return (
    <span className="condition" title={`Estimated condition ${score} out of 100`}>
      <span className="gauge"><i style={{ left: `${score}%` }} /></span>
      <b>{condition(score)}</b> <span className="muted">{score}/100</span>
    </span>
  )
}

export function Empty({ title, children, action }) {
  return (
    <div className="empty">
      <svg viewBox="0 0 220 92" aria-hidden="true">
        <path d="M0 92 86 8h48l86 84z" fill="var(--asphalt)" />
        <path d="M110 14v8M110 31v11M110 53v15M110 80v12" stroke="#e9ecea" strokeWidth="3.500" />
        <path d="M132 58c3-6 26-7 31 0 4 7-6 11-17 11s-17-4-14-11z" fill="none" stroke="var(--paint)" strokeWidth="2.500" strokeDasharray="5 5" />
      </svg>
      <h2>{title}</h2>
      <p>{children}</p>
      {action}
    </div>
  )
}

export function Problem({ error, retry }) {
  return (
    <Empty title="This did not load" action={retry && <button className="btn" onClick={retry}>Try again</button>}>
      {error.message}{error.request_id && <><br /><small className="muted">Reference {error.request_id}</small></>}
    </Empty>
  )
}

const Toasts = createContext(() => {})
export const useToast = () => useContext(Toasts)
export function ToastProvider({ children }) {
  const [items, setItems] = useState([])
  const id = useRef(0)
  const push = useCallback((text, kind = 'info') => {
    const key = ++id.current
    setItems((l) => [...l.slice(-2), { key, text, kind }])
    setTimeout(() => setItems((l) => l.filter((t) => t.key !== key)), 5000)
  }, [])
  return (
    <Toasts.Provider value={push}>
      {children}
      <div className="toasts" role="status">{items.map((t) => <div key={t.key} className={`toast ${t.kind}`}>{t.text}</div>)}</div>
    </Toasts.Provider>
  )
}

export function useDebounced(value, ms = 300) {
  const [slow, setSlow] = useState(value)
  useEffect(() => { const t = setTimeout(() => setSlow(value), ms); return () => clearTimeout(t) }, [value, ms])
  return slow
}

// Calls onSeen when the element scrolls near the screen: lazy loading and endless lists.
export function useNear(onSeen, on = true) {
  const ref = useRef(), fn = useRef(onSeen)
  fn.current = onSeen
  useEffect(() => {
    if (!on || !ref.current) return
    const io = new IntersectionObserver(([e]) => e.isIntersecting && fn.current(), { rootMargin: '300px' })
    io.observe(ref.current)
    return () => io.disconnect()
  }, [on])
  return ref
}
