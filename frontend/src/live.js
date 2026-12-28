// One WebSocket for the whole app. The server pushes changes, so nothing polls.
import { useEffect } from 'react'
import { api, onDevice } from './api.js'

const listeners = new Set(), watched = new Set()
let socket, tries = 0, timer, wanted = false

export const wsBase = () => import.meta.env.VITE_WS_URL || `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`
export const emit = (m) => listeners.forEach((fn) => fn(m))

async function open() {
  clearTimeout(timer)
  if (!wanted || socket) return
  try {
    const { ticket } = await api('/ws-ticket', { method: 'POST' })
    if (!wanted) return
    const ws = (socket = new WebSocket(`${wsBase()}/ws/live?ticket=${ticket}`))
    ws.onopen = () => {
      watched.forEach((id) => ws.send(JSON.stringify({ watch: id })))
      if (tries) emit({ event: 'reconnected' }) // refetch once, in case something changed meanwhile
      tries = 0
    }
    ws.onmessage = (e) => emit(JSON.parse(e.data))
    ws.onclose = () => { if (socket === ws) { socket = null; retry() } }
  } catch (e) {
    if (e.status !== 401) retry()
  }
}
const retry = () => { if (wanted) timer = setTimeout(open, Math.min(1000 * 2 ** tries++, 20000) * (0.7 + Math.random() * 0.6)) }

export function connect() { wanted = true; open() }
export function disconnect() { wanted = false; clearTimeout(timer); socket?.close(); socket = null; watched.clear() }

export function useLive(handler) {
  useEffect(() => { listeners.add(handler); return () => listeners.delete(handler) }, [handler])
}
export function useWatch(id, on) {
  useEffect(() => {
    if (!on) return
    if (onDevice()) { onDevice().replay(id); return }
    watched.add(id)
    if (socket?.readyState === 1) socket.send(JSON.stringify({ watch: id }))
    return () => watched.delete(id)
  }, [id, on])
}
