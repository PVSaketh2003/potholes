// Reads a short recording from the road guide again, when its live transcript mixed up the letters of two languages.
import { LANGUAGES, Refuse, body, endpoint, ip, limit, person, signedIn } from './_lib.mjs'

const MODELS = (process.env.GEMINI_CAPTION_MODELS || 'gemini-3.5-transcribe,gemini-transcribe-1,gemini-3.1-flash-lite').split(','), MOST = 2_700_000 // characters: a minute at 16 kHz
const wav = (pcm) => { const h = Buffer.alloc(44); h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(16000, 24); h.writeUInt32LE(32000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40); return Buffer.concat([h, pcm]) }
// The same words as in backend/surveys/assistant.py
const task = (names) => `Write down exactly what is said in this recording, word for word. It is one of these languages, most likely the first: ${names.join(', ')}. English words may be mixed in. Decide by the sound which one it is, and write everything in the letters of that one language; only abbreviations may stay in Latin letters. Reply with the words only.`

export default endpoint(['POST'], async (req) => {
  const c = await signedIn(req), key = process.env.GEMINI_API_KEY
  if (!c) throw new Refuse(401, 'Sign in to talk to the guide.')
  if (!key) throw new Refuse(503, 'The guide is not switched on here yet.')
  const data = await body(req, MOST + 1000), names = Array.isArray(data.languages) ? data.languages.slice(0, 5).map((l) => LANGUAGES.get(l)) : []
  if (!names.length || names.includes(undefined)) throw new Refuse(400, 'Unknown language.')
  if (typeof data.audio !== 'string' || data.audio.length > MOST || !/^[A-Za-z0-9+/]+={0,2}$/.test(data.audio)) throw new Refuse(400, 'That is not a recording.')
  await limit(`caption:${person(c).id}`, 90, 3600)
  await limit(`caption-ip:${ip(req)}`, 180, 3600)
  await limit('caption', 1500, 86400) // protects the key's quota
  const contents = [{ parts: [{ inlineData: { mimeType: 'audio/wav', data: wav(Buffer.from(data.audio, 'base64')).toString('base64') } }, { text: task(names) }] }]
  for (const model of MODELS) { // the next one steps in when a quota runs out, or when Telugu comes back in English letters
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST', signal: AbortSignal.timeout(8000), headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify({ contents, generationConfig: { temperature: 0, maxOutputTokens: 2000 } }),
      })
      if (!r.ok) { console.error('caption refused', model, r.status); continue }
      const text = ((await r.json()).candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim()
      if (/[\u0900-\u0d7f]/.test(text)) return { text }
    } catch (e) { console.error('caption failed', model, e?.name) }
  }
  throw new Refuse(502, 'The words could not be read again.')
})
