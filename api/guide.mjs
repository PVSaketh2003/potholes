// Vercel function. Hands a visitor a pass for one conversation with the road guide, so the Gemini key stays here.
// The pass works once, for ten minutes, and only with this app's own instructions and tools.
import { setup } from './_guide.mjs'

const MODEL = process.env.GEMINI_LIVE_MODEL || 'gemini-4-live', HOUR = 3600e3, PER_HOUR = 12
const asked = new Map() // per running copy of this function, so it slows abuse down but is not a hard limit

export default async function handler(req, res) {
  const key = process.env.GEMINI_API_KEY, say = (status, body) => { res.setHeader('Cache-Control', 'no-store'); res.statusCode = status; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(body)) }
  if (req.method === 'GET') return say(200, { on: !!key })
  if (req.method !== 'POST') return say(405, { error: 'Method not allowed.' })
  let from = ''
  try { from = new URL(req.headers.origin).host } catch { /* not a browser */ }
  if (from !== req.headers.host) return say(403, { error: 'The guide only works on its own site.' })
  if (!key) return say(503, { error: 'The guide is not switched on here yet.' })
  const who = req.headers['x-real-ip'] || 'unknown', now = Date.now(), recent = (asked.get(who) || []).filter((t) => now - t < HOUR)
  if (recent.length >= PER_HOUR) return say(429, { error: 'You have started the guide many times this hour. Try again later.' })
  if (asked.size > 5000) asked.clear()
  asked.set(who, [...recent, now])
  const at = (ms) => new Date(now + ms).toISOString()
  try {
    const r = await fetch('https://generativelanguage.googleapis.com/v1beta/auth_tokens', {
      method: 'POST', signal: AbortSignal.timeout(10000), headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({ uses: 1, expireTime: at(600e3), newSessionExpireTime: at(60e3), bidiGenerateContentSetup: { model: `models/${MODEL}`, ...setup } }),
    })
    if (!r.ok) { console.error('token refused', r.status); return say(502, { error: 'The guide is not available right now.' }) }
    say(200, { pass: (await r.json()).name, model: `models/${MODEL}` })
  } catch (e) { console.error('token failed', e.name); say(502, { error: 'The guide is not available right now.' }) }
}
