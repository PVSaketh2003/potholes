// Hands a signed-in visitor a pass for one conversation with the road guide, so the Gemini key stays here.
// The pass works once, for ten minutes, and only with this app's own instructions and tools.
import { setup } from './_guide.mjs'
import { LANGUAGES, Refuse, body, endpoint, ip, limit, person, signedIn } from './_lib.mjs'

const MODEL = process.env.GEMINI_LIVE_MODEL || 'gemini-4-live'
export default endpoint(['POST'], async (req) => {
  const c = await signedIn(req), key = process.env.GEMINI_API_KEY
  if (!c) throw new Refuse(401, 'Sign in to talk to the guide.')
  if (!key) throw new Refuse(503, 'The guide is not switched on here yet.')
  const often = 'You have started the guide many times this hour. Try again later.'
  await limit(`guide:${person(c).id}`, 12, 3600, often)
  await limit(`guide-ip:${ip(req)}`, 24, 3600, often)
  await limit('guide', 300, 86400, 'The guide has had a busy day. Try again tomorrow.') // protects the key's quota
  const { language } = await body(req), heard = LANGUAGES.has(language) ? { languageCodes: [language, 'en-IN'] } : {} // only a nudge: other languages still work
  const at = (seconds) => new Date(Date.now() + seconds * 1000).toISOString(), sorry = () => new Refuse(502, 'The guide is not available right now.')
  const r = await fetch('https://generativelanguage.googleapis.com/v1beta/auth_tokens', {
    method: 'POST', signal: AbortSignal.timeout(10000), headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({ uses: 1, expireTime: at(600), newSessionExpireTime: at(60), bidiGenerateContentSetup: { model: `models/${MODEL}`, ...setup, inputAudioTranscription: heard, outputAudioTranscription: heard } }),
  }).catch(() => { throw sorry() })
  if (!r.ok) { console.error('pass refused', r.status); throw sorry() }
  return { pass: (await r.json()).name, model: `models/${MODEL}` }
})
