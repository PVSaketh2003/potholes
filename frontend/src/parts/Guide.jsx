import { useEffect, useRef, useState } from 'react'
import { api, onDevice } from '../api.js'
import { createSpeaker, startMic } from '../audio.js'
import { act, video } from '../guide.js'
import { useAwake } from '../idle.js'
import { wsBase } from '../live.js'
import { ringPath } from '../paint.js'
import { Link, go, usePath } from '../router.jsx'
import { alphabets, certain, readAgain, remember, speaks } from '../script.js'
import Pool from './Pool.jsx'

const SIZE = { all: 'every size', large: 'large ones', medium: 'medium ones', small: 'small ones' }
const DID = {
  what_is_on_screen: () => 'Looked at your screen', open_page: (a) => `Opened ${a.page}`, open_survey: () => 'Opened a survey',
  point_at: (a) => `Pointed at ${a.target.replaceAll('_', ' ')}`, search_surveys: () => 'Searched your surveys', jump_to_pothole: (a) => `Went to pothole ${a.number}`,
  filter_potholes: (a) => `Showed ${SIZE[a.size]}`, seek_to: (a) => `Moved to ${Math.round(a.seconds)} s`, set_playback: (a) => (a.action === 'play' ? 'Played the video' : 'Paused the video'),
  set_speed: (a) => `Speed ${a.rate}x`, show_view: (a) => (a.view === 'road' ? 'Opened the 3D road' : 'Opened the footage'), list_surveys: () => 'Looked through your surveys',
  read_survey: () => 'Read the survey', mark_pothole: (a) => `Marked pothole ${a.number} as ${a.state === 'dismissed' ? 'not a pothole' : a.state}`, system_health: () => 'Checked the system',
}
const ASK = {
  home: ['Give me a tour', 'Which of my roads is worst?', 'How do I upload a video?', 'How sure is the detector?'],
  road: ['Show me the largest pothole', 'What am I looking at?', 'How bad is this road?', 'Show it in 3D'],
  system: ['Is everything healthy?', 'What is a circuit breaker?'], people: ['What can each role do?'],
}
const WORD = { off: 'Ask the road', connecting: 'Waking up', ready: 'Ready', listening: 'Listening', thinking: 'Thinking', speaking: 'Speaking' }

const Icon = ({ d }) => <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d={d} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
const MIC = 'M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM5 11a7 7 0 0 0 14 0M12 18v3'

// Pink paint around the thing being explained. It follows the thing if the page moves.
function Spray({ mark, onDone }) {
  const svg = useRef(), path = useRef()
  useEffect(() => {
    let raf
    const follow = () => {
      raf = requestAnimationFrame(follow)
      const b = mark.el.getBoundingClientRect(), pad = 12
      if (!mark.el.isConnected || !b.width) return
      path.current.setAttribute('d', ringPath(mark.key, b.left - pad, b.top - pad, b.width + pad * 2, b.height + pad * 2))
    }
    follow()
    const t = setTimeout(onDone, 5000)
    return () => { cancelAnimationFrame(raf); clearTimeout(t) }
  }, [mark, onDone])
  return <svg className="spray" ref={svg} aria-hidden="true"><path ref={path} pathLength="1" /></svg>
}

// Gemini Live, on every page. The browser only ever talks to our own server, which holds the key.
export default function Guide({ user, enabled }) {
  const path = usePath(), [open, setOpen] = useState(false), [state, setState] = useState('off'), [mic, setMic] = useState(false)
  const [log, setLog] = useState([]), [text, setText] = useState(''), [error, setError] = useState(''), [mark, setMark] = useState(null)
  const ws = useRef(), speaker = useRef(), micRef = useRef(), box = useRef(), thinking = useRef(false), chain = useRef(Promise.resolve()), role = useRef(), opener = useRef()
  role.current = user?.role
  useAwake(state === 'speaking' || state === 'thinking')
  const live = !['off', 'connecting'].includes(state), can = enabled

  const send = (m) => { if (ws.current?.readyState === 1) ws.current.send(JSON.stringify(m)) }
  const turn = useRef(null), newTurn = (mic = []) => { turn.current = { id: Math.random(), you: '', typed: '', guide: '', mic, next: [], voice: [], tried: {}, over: false } }
  const append = (who, chunk) => {
    const { id } = turn.current
    turn.current[who] += chunk
    setLog((l) => {
      const i = l.findLastIndex((x) => x.who === who && !x.done), later = l.slice(i + 1).some((x) => x.who !== 'did')
      return i >= 0 && !later ? l.map((x, k) => (k === i ? { ...x, text: x.text + chunk } : x)) : [...l.slice(-60), { who, text: chunk, turn: id }]
    })
  }
  // The voice is right even when its transcript is not. If the letters of two languages got mixed, read the sound again.
  const check = async (t) => {
    const you = alphabets(t.you || t.typed), guide = alphabets(t.guide), differ = you.length === 1 && guide.length === 1 && you[0] !== guide[0]
    if (you.length === 1 && guide.length === 1 && !differ) return remember(you[0])
    const languages = [...new Set([speaks(), ...you, ...guide].filter(Boolean))]
    await Promise.all([['you', t.mic, 16000, you], ['guide', t.voice, 24000, guide]].map(async ([who, sound, rate, used]) => {
      if (!t[who] || !(used.length > 1 || differ) || t.tried[who] === t[who]) return
      t.tried[who] = t[who]
      const text = await readAgain(sound, rate, languages).catch(() => null)
      if (text && who === 'guide') remember(alphabets(text)[0])
      if (!text && !t.over) { t.tried[who] = ''; return } // once more when the answer is over
      setLog((l) => { // if that did not work either, show what we have
        const first = l.findIndex((x) => x.who === who && x.turn === t.id)
        return l.flatMap((x, i) => (x.who !== who || x.turn !== t.id ? [x] : !text ? [{ ...x, plain: true }] : i === first ? [{ ...x, text, whole: text }] : []))
      })
    }))
  }
  const shown = (m) => m.whole || (m.plain || !m.turn ? m.text : certain(m.text, speaks()))
  const did = (name, a) => { try { const t = DID[name]?.(a); if (t && name !== 'what_is_on_screen') setLog((l) => [...l, { who: 'did', text: t }]) } catch { /* odd arguments: nothing worth showing */ } }
  const stop = () => {
    const s = ws.current
    ws.current = null; s?.close()
    micRef.current?.stop(); micRef.current = null
    speaker.current?.close(); speaker.current = null
    thinking.current = false; setMic(false); setState('off')
  }
  useEffect(() => stop, [user?.id])
  useEffect(() => { box.current?.scrollTo({ top: box.current.scrollHeight }) }, [log, open])
  useEffect(() => { // the word under the pool follows the sound itself
    if (!live) return
    const t = setInterval(() => setState((s) => (s === 'off' || s === 'connecting' ? s : speaker.current?.busy() ? 'speaking' : thinking.current ? 'thinking' : mic ? 'listening' : 'ready')), 120)
    return () => clearInterval(t)
  }, [live, mic])

  const spray = async (target) => {
    const el = [...document.querySelectorAll(`[data-guide="${CSS.escape(target)}"]`)].find((e) => e.getClientRects().length)
    if (!el) return false
    const b = el.getBoundingClientRect()
    if (b.top < 70 || b.bottom > innerHeight - 20) { el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); await new Promise((r) => setTimeout(r, 550)) }
    setMark({ el, key: Date.now() % 997 })
    return true
  }
  const clearMark = useRef(() => setMark(null)).current

  const hear = (data) => { // the question, and while the guide talks, the start of what may be an interruption
    const t = turn.current, [m, most] = t.voice.length ? [t.next, 4] : [t.mic, 25]
    m.push(data)
    for (let n = m.reduce((a, b) => a + b.length, 0); n > most * 32000 * 4 / 3; n -= m.shift().length);
  }
  const listen = async () => {
    try { micRef.current = await startMic((data) => { if (ws.current?.readyState !== 1) return; send({ type: 'audio', data }); hear(data) }); if (!ws.current) { micRef.current.stop(); micRef.current = null } else setMic(true) } catch { setError('The microphone is blocked. Allow it in your browser, or type instead.') }
  }
  const mute = () => { micRef.current?.stop(); micRef.current = null; setMic(false); send({ type: 'audio_end' }) }
  const start = async (first) => {
    setError(''); setLog([]); newTurn(); setState('connecting'); speaker.current = createSpeaker()
    try {
      const line = onDevice() ? await onDevice().talk(speaks()) : new WebSocket(`${wsBase()}/ws/assistant?ticket=${(await api('/ws-ticket', { method: 'POST' })).ticket}&language=${speaks() || ''}`)
      if (!speaker.current) return line.close() // ended while connecting
      const s = (ws.current = line)
      s.onopen = () => { if (first) say(first); else listen() }
      s.onmessage = (e) => {
        const m = JSON.parse(e.data)
        if (m.type === 'ready') setState('ready')
        if (m.type === 'audio') { thinking.current = false; turn.current.voice.push(m.data); speaker.current?.play(m.data) }
        if (m.type === 'interrupted') speaker.current?.flush()
        if (m.type === 'transcript') { if (m.role === 'you') thinking.current = true; append(m.role, m.text) }
        if (m.type === 'said') check(turn.current)
        if (m.type === 'turn_complete') { thinking.current = false; turn.current.over = true; check(turn.current); newTurn(turn.current.next); setLog((l) => l.map((x) => ({ ...x, done: true }))) }
        if (m.type === 'doing') { thinking.current = true; did(m.name, m.args) }
        if (m.type === 'tool') chain.current = chain.current.then(async () => { // one at a time, in order
          if (innerWidth < 760 && !['what_is_on_screen', 'search_surveys'].includes(m.name)) setOpen(false) // the page is what matters now, and captions carry on
          const result = await act(m.name, m.args, { go, spray, role: role.current }).catch(() => ({ error: 'that did not work' }))
          if (!result?.error) did(m.name, m.args)
          send({ type: 'result', id: m.id, result })
        })
        if (m.type === 'error') setError(m.message)
      }
      s.onclose = () => { if (ws.current === s) stop() }
    } catch (e) { setError(e.message); stop() }
  }
  const say = (words) => { thinking.current = true; turn.current.typed = words; const [one, more] = alphabets(words); if (one && !more) remember(one); speaker.current?.flush(); send({ type: 'text', text: words }); setLog((l) => [...l.map((x) => ({ ...x, done: true })), { who: 'you', text: words, done: true }]) }
  const ask = (words) => (live ? say(words) : start(words))

  // One frame a second with the outlines on it, so it can see what you are looking at.
  useEffect(() => {
    if (!live) return
    const c = document.createElement('canvas')
    let last = ''
    const t = setInterval(() => {
      const v = video(), key = v && `${v.src}|${v.currentTime}`
      if (!v || v.readyState < 2 || v.seeking || key === last) return
      last = key; c.width = 768; c.height = Math.round((768 * v.videoHeight) / v.videoWidth)
      const g = c.getContext('2d'), rings = v.parentElement.querySelector('canvas')
      g.drawImage(v, 0, 0, c.width, c.height)
      if (rings?.width) g.drawImage(rings, 0, 0, c.width, c.height)
      send({ type: 'frame', data: c.toDataURL('image/jpeg', 0.7).split(',')[1] })
    }, 1000)
    return () => clearInterval(t)
  }, [live])

  const level = () => ({ mic: micRef.current && !speaker.current?.busy() ? micRef.current.level() : 0, voice: speaker.current?.busy() ? speaker.current.level() : 0, think: thinking.current || state === 'connecting' ? 1 : 0, live: live ? 1 : 0 })
  const last = log[log.length - 1], caption = live && last && (last.who === 'guide' && (state === 'speaking' || !last.done) ? shown(last).slice(-170) : error)
  const shut = () => { setOpen(false); setTimeout(() => opener.current?.focus()) }
  const ideas = path === '/system' ? ASK.system : path === '/people' ? ASK.people : path === '/' || path === '/surveys' ? ASK.home : ASK.road

  return (
    <div className="road-guide">
      {mark && <Spray key={mark.key} mark={mark} onDone={clearMark} />}
      {!open && caption && <p className="caption" role="status">{caption}</p>}
      {!open ? (
        <button ref={opener} className={`ask-road ${live ? 'live' : ''}`} onClick={() => setOpen(true)} aria-label={live ? `Road guide, ${WORD[state]}` : 'Ask the road guide'}>
          <Pool level={level} slow={!live} /><span>{WORD[state]}</span>
        </button>
      ) : (
        <aside className={`panel ${state}`} aria-label="Road guide" onKeyDown={(e) => e.key === 'Escape' && shut()}>
          <div className="face">
            <Pool level={level} />
            <div className="tabs">
              {live && <button className="btn quiet" onClick={stop}>End</button>}
              <button className="btn quiet round" onClick={shut} aria-label={live ? 'Hide the guide. It keeps listening.' : 'Close the guide'} autoFocus><Icon d="M6 9l6 6 6-6" /></button>
            </div>
            <h2 aria-live="polite">{WORD[state]}</h2>
          </div>
          {!can ? (
            <div className="intro">
              <p>{user.guest ? 'I know every road you upload and everything in this app. Sign in with your email, then talk to me.' : 'I am not switched on here yet. Everything else works: upload a video and the scan starts by itself.'}</p>
            </div>
          ) : (
            <>
              {log.length ? (
                <ol className="talk" ref={box} aria-live="polite">{log.map((m, i) => <li key={i} className={m.who === 'guide' ? 'says' : m.who}>{shown(m)}</li>)}</ol>
              ) : (
                <div className="intro"><p>{live ? 'I am here. Just talk, or type below.' : state === 'connecting' ? 'One moment.' : 'I know your roads and this whole app. I can open things, play the footage and show you where to click.'}</p>
                  {state === 'off' && <button className="btn big wide" onClick={() => start()}><Icon d={MIC} />Start talking</button>}</div>
              )}
              <p className="error" role="alert">{error}</p>
              {(state === 'off' || state === 'ready' || state === 'listening') && <div className="ideas">{ideas.map((q) => <button key={q} onClick={() => ask(q)}>{q}</button>)}</div>}
              <form onSubmit={(e) => { e.preventDefault(); if (text.trim() && state !== 'connecting') { ask(text.trim()); setText('') } }}>
                {live && <button type="button" className={`btn round ${mic ? 'on' : 'quiet'}`} aria-pressed={mic} aria-label={mic ? 'Mute microphone' : 'Turn on microphone'} onClick={mic ? mute : listen}><Icon d={MIC + (mic ? '' : 'M4 4l16 16')} /></button>}
                <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Or type here" aria-label="Message to the road guide" maxLength="1000" />
                <button className="btn round" aria-label="Send" disabled={!text.trim() || state === 'connecting'}><Icon d="M5 12h14M13 6l6 6-6 6" /></button>
              </form>
              <p className="fine">While it is on, your voice and the video on screen go to Google.</p>
            </>
          )}
        </aside>
      )}
    </div>
  )
}
