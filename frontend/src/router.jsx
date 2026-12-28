import { useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'

const subs = new Set()
const subscribe = (fn) => { subs.add(fn); return () => subs.delete(fn) }
const notify = () => subs.forEach((fn) => fn())

// Pages cross-fade, and a survey's picture glides from its card into the player.
const change = (update) => {
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches
  if (!document.startViewTransition || still) { update(); notify(); scrollTo(0, 0); return }
  document.startViewTransition(() => { update(); flushSync(notify); scrollTo(0, 0) })
}
addEventListener('popstate', () => change(() => {}))

export const go = (to) => { if (to !== location.pathname + location.hash) change(() => history.pushState(null, '', to)) }
export const usePath = () => useSyncExternalStore(subscribe, () => location.pathname)

export function Link({ to, ...props }) {
  return <a href={to} {...props} onClick={(e) => {
    props.onClick?.(e)
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return
    e.preventDefault()
    go(to)
  }} />
}
