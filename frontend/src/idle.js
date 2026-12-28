// Signs people out after five minutes without use. Every tab shares one clock, and the server enforces the same limit by itself.
import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useState } from 'react'
import { api, leaveAsGuest } from './api.js'
import { disconnect } from './live.js'

const LAST = 'potholes:last', OUT = 'potholes:out', WARN = 30, BEAT = 60000
const get = (k) => { try { return Number(localStorage.getItem(k)) || 0 } catch { return 0 } }
const put = (k, v) => { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k) } catch { /* storage is off: this tab still counts for itself */ } }
let last = 0, wrote = 0
const latest = () => Math.max(last, get(LAST))
export function touch() { last = Date.now(); if (last - wrote > 1000) { wrote = last; put(LAST, last) } }
export const wasAway = () => get(LAST) > 0 // cleared by signing out on purpose

// Things that count as use without a hand on the device: footage playing, a talk with the guide, an upload.
export function useAwake(on) {
  useEffect(() => { if (!on) return; touch(); const t = setInterval(touch, 10000); return () => clearInterval(t) }, [on])
}

export function useLeave() {
  const qc = useQueryClient()
  return useCallback(async (away = false) => {
    if (!away) { try { await api('/logout', { method: 'POST' }) } catch (e) { if (e.status !== 401) throw e } put(LAST, 0); last = 0 }
    else api('/logout', { method: 'POST' }).catch(() => {}) // the server has stopped, or is about to stop, accepting this session anyway
    leaveAsGuest(); disconnect(); put(OUT, Date.now())
    qc.setQueryData(['session'], (d) => ({ ...d, user: null, assistant: false }))
    qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'session' })
  }, [qc])
}

// Returns the seconds left once the end is near, otherwise 0.
export function useIdle(user, limit = 300) {
  const qc = useQueryClient(), leave = useLeave(), [left, setLeft] = useState(0)
  useEffect(() => {
    if (!user) return
    touch(); setLeft(0)
    let beat = Date.now(), over = false
    const end = () => { if (!over) { over = true; leave(true) } }
    const tick = () => {
      const now = Date.now(), idle = (now - latest()) / 1000
      if (idle >= limit) return end()
      setLeft(idle >= limit - WARN ? Math.ceil(limit - idle) : 0)
      if (latest() > beat && now - beat > BEAT) { beat = now; api('/session', { method: 'POST' }).then((s) => { if (!s.user && !user.guest) end() }).catch(() => {}) }
    }
    const active = () => { if ((Date.now() - latest()) / 1000 >= limit) end(); else touch() } // a laptop that slept is over the limit before any timer runs
    const seen = () => document.visibilityState === 'visible' && active()
    const other = (e) => { if (e.key === OUT) { over = true; qc.setQueryData(['session'], (d) => ({ ...d, user: null, assistant: false })); qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'session' }) } }
    const kinds = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'], t = setInterval(tick, 1000)
    kinds.forEach((k) => addEventListener(k, active, { passive: true })); document.addEventListener('visibilitychange', seen); addEventListener('storage', other)
    return () => { clearInterval(t); kinds.forEach((k) => removeEventListener(k, active)); document.removeEventListener('visibilitychange', seen); removeEventListener('storage', other) }
  }, [user?.id, limit])
  return left
}
