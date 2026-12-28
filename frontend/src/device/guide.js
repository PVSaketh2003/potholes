// Talks to Gemini Live straight from the browser with a one-conversation pass from /api/guide. To the page it looks like
// the WebSocket that backend/surveys/assistant.py offers: the same messages in and out.
import { ApiError } from '../api.js'
import { compare, hole, road } from '../facts.js'
import { route } from './api.js'

const URL_ = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained?access_token='
const STATES = ['open', 'reported', 'repaired', 'dismissed']

const ask = async (options) => { const r = await fetch('/api/guide', { signal: AbortSignal.timeout(12000), ...options }), d = await r.json().catch(() => ({})); if (!r.ok) throw new ApiError(d.error || 'The guide is not available right now.', r.status); return d }

const here = {
  async list_surveys({ search = '' }) {
    const all = []
    for (let cursor = ''; cursor != null && all.length < 500;) { const page = await route(`/surveys?q=${encodeURIComponent(search)}&cursor=${cursor}`); all.push(...page.items); cursor = page.next }
    return compare(all)
  },
  async read_survey({ survey_id }) {
    const s = await route(`/surveys/${survey_id}`), holes = []
    for (let cursor = 0; cursor != null;) { const page = await route(`/surveys/${survey_id}/potholes?cursor=${cursor}`); holes.push(...page.items); cursor = page.next }
    return road(s, holes)
  },
  async mark_pothole({ survey_id, number, state }) {
    if (!STATES.includes(state)) return { error: 'there is no such state' }
    const p = await route(`/surveys/${survey_id}/potholes/${number}`, { method: 'PATCH', json: { state } })
    return p ? hole(p) : { error: 'there is no such pothole' }
  },
}

export async function talk(language) {
  const { pass, model } = await ask({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ language }) }), ws = new WebSocket(URL_ + encodeURIComponent(pass)), waiting = new Map()
  const line = { readyState: 0, close() { line.readyState = 3; ws.close() } }
  const out = (m) => { if (ws.readyState === 1) ws.send(JSON.stringify(m)) }, tell = (type, data) => line.onmessage?.({ data: JSON.stringify({ type, ...data }) })
  let ready = false, early = []

  const use = async ({ name, args = {} }) => {
    try {
      if (here[name]) { tell('doing', { name, args }); return { result: await here[name](args) } }
      const id = crypto.randomUUID(), answer = new Promise((ok) => { waiting.set(id, ok); setTimeout(() => ok({ error: 'the page did not answer in time' }), 9000) })
      tell('tool', { id, name, args })
      const result = await answer
      if (result?.survey_id && ['what_is_on_screen', 'open_survey'].includes(name)) result.survey = await here.read_survey(result)
      return { result }
    } catch { return { error: 'that did not work: it may not exist' } }
  }
  line.send = (text) => {
    const m = JSON.parse(text)
    if (m.type === 'result') { waiting.get(m.id)?.(m.result); waiting.delete(m.id); return }
    const input = m.type === 'audio' ? { audio: { data: m.data, mimeType: 'audio/pcm;rate=16000' } } : m.type === 'frame' ? { video: { data: m.data, mimeType: 'image/jpeg' } } : m.type === 'audio_end' ? { audioStreamEnd: true } : { text: m.text }
    if (ready) out({ realtimeInput: input }); else if (m.type === 'text') early.push(input)
  }
  ws.binaryType = 'arraybuffer'
  ws.onopen = () => { line.readyState = 1; out({ setup: { model } }); line.onopen?.() }
  ws.onmessage = async (e) => {
    const m = JSON.parse(typeof e.data === 'string' ? e.data : new TextDecoder().decode(e.data)), c = m.serverContent
    if (m.setupComplete) { ready = true; tell('ready'); early.forEach((input) => out({ realtimeInput: input })); early = [] }
    if (c?.interrupted) tell('interrupted')
    if (c?.inputTranscription?.text) tell('transcript', { role: 'you', text: c.inputTranscription.text })
    if (c?.outputTranscription?.text) tell('transcript', { role: 'guide', text: c.outputTranscription.text })
    for (const p of c?.modelTurn?.parts || []) if (p.inlineData) tell('audio', { data: p.inlineData.data })
    if (c?.generationComplete) tell('said')
    if (c?.turnComplete) tell('turn_complete')
    if (m.toolCall) {
      const functionResponses = []
      for (const call of m.toolCall.functionCalls) functionResponses.push({ id: call.id, name: call.name, response: await use(call) })
      out({ toolResponse: { functionResponses } })
    }
  }
  ws.onclose = (e) => {
    if (line.readyState !== 3) tell('error', { message: ready && e.code === 1000 ? 'The guide rests after ten minutes. Start it again to carry on.' : 'The guide lost its connection. Start it again.' })
    line.readyState = 3; line.onclose?.()
  }
  return line
}
