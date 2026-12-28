import { useEffect, useRef, useState } from 'react'
import { api } from '../api.js'
import { createSpeaker, startMic } from '../audio.js'
import { wsBase } from '../live.js'

// Voice and text help from Gemini. The browser only ever talks to our server, which holds the key.
export default function Assistant({ surveyId, videoRef, onControl }) {
  const [state, setState] = useState('off'), [mic, setMic] = useState(false), [log, setLog] = useState([]), [text, setText] = useState(''), [error, setError] = useState('')
  const ws = useRef(), speaker = useRef(), micRef = useRef(), box = useRef(), control = useRef(onControl)
  control.current = onControl
  const send = (m) => { if (ws.current?.readyState === 1) ws.current.send(JSON.stringify(m)) }
  const append = (role, chunk) => setLog((l) => {
    const last = l[l.length - 1]
    return last && last.role === role && !last.done ? [...l.slice(0, -1), { role, text: last.text + chunk }] : [...l.slice(-30), { role, text: chunk }]
  })
  const stop = () => {
    const s = ws.current
    ws.current = null; s?.close()
    micRef.current?.stop(); micRef.current = null
    speaker.current?.close(); speaker.current = null
    setMic(false); setState('off')
  }
  useEffect(() => stop, [])
  useEffect(() => { box.current?.scrollTo(0, box.current.scrollHeight) }, [log])

  const start = async () => {
    setError(''); setState('connecting'); speaker.current = createSpeaker()
    try {
      const { ticket } = await api('/ws-ticket', { method: 'POST' })
      const s = (ws.current = new WebSocket(`${wsBase()}/ws/assistant/${surveyId}?ticket=${ticket}`))
      s.onmessage = (e) => {
        const m = JSON.parse(e.data)
        if (m.type === 'ready') setState('live')
        if (m.type === 'audio') speaker.current?.play(m.data)
        if (m.type === 'interrupted') speaker.current?.flush()
        if (m.type === 'transcript') append(m.role, m.text)
        if (m.type === 'turn_complete') setLog((l) => l.map((x) => ({ ...x, done: true })))
        if (m.type === 'tool') control.current(m.name, m.args)
        if (m.type === 'error') setError(m.message)
      }
      s.onclose = () => { if (ws.current === s) stop() }
    } catch (e) { setError(e.message); stop() }
  }
  const talk = async () => {
    if (mic) { micRef.current?.stop(); micRef.current = null; setMic(false); send({ type: 'audio_end' }); return }
    try { micRef.current = await startMic((data) => send({ type: 'audio', data })); setMic(true) } catch { setError('The microphone is blocked. Allow it in your browser, or type instead.') }
  }

  // One frame a second, so it can see what you are looking at.
  useEffect(() => {
    if (state !== 'live') return
    const c = document.createElement('canvas')
    let last = -1
    const t = setInterval(() => {
      const v = videoRef.current
      if (!v || v.readyState < 2 || v.currentTime === last) return
      last = v.currentTime; c.width = 768; c.height = Math.round((768 * v.videoHeight) / v.videoWidth)
      c.getContext('2d').drawImage(v, 0, 0, c.width, c.height)
      send({ type: 'frame', data: c.toDataURL('image/jpeg', 0.7).split(',')[1] })
    }, 1000)
    return () => clearInterval(t)
  }, [state, videoRef])

  return (
    <section className="assistant card" aria-label="Assistant">
      <div className="row between">
        <div><h2>Ask about this road</h2>{state === 'off' && <p className="muted">Speak or type, for example “show me the largest pothole”. Video frames and your voice go to Google while it is on.</p>}</div>
        {state === 'off' ? <button className="btn quiet" onClick={start}>Start</button>
          : <div className="row"><button className="btn quiet" onClick={talk} disabled={state !== 'live'} aria-pressed={mic}>{mic ? 'Mute' : 'Talk'}</button><button className="btn quiet" onClick={stop}>Stop</button></div>}
      </div>
      <p className="error" role="alert">{error}</p>
      {state !== 'off' && <>
        <div className="log" ref={box} aria-live="polite">{log.length ? log.map((m, i) => <p key={i} className={m.role}>{m.text}</p>) : <p className="muted">{state === 'connecting' ? 'Connecting' : 'Ready. Ask anything about this survey.'}</p>}</div>
        <form className="row" onSubmit={(e) => { e.preventDefault(); if (text.trim()) { send({ type: 'text', text }); setLog((l) => [...l, { role: 'you', text, done: true }]); setText('') } }}>
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Type a question" aria-label="Question" disabled={state !== 'live'} /><button className="btn" disabled={state !== 'live'}>Send</button>
        </form>
      </>}
    </section>
  )
}
