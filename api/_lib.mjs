// Shared by the functions on the public site: accounts without a database. Nothing about a visitor is stored here. A signed
// cookie carries who they are, and it runs out after five minutes unless the page says they are still there.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { getCache } from '@vercel/functions'
import { SignJWT, jwtVerify } from 'jose'

export const IDLE = 300, LONGEST = 7 * 86400, CODE_LIFE = 600 // seconds
const { AUTH_SECRET = '', MAIL_USER = '', MAIL_PASSWORD = '' } = process.env
export const ready = AUTH_SECRET.length >= 32 && !!MAIL_USER && !!MAIL_PASSWORD
const key = new TextEncoder().encode(AUTH_SECRET), now = () => Math.floor(Date.now() / 1000)

export class Refuse extends Error { constructor(status, message, extra) { super(message); this.status = status; this.extra = extra } }

// ---- tokens and cookies
export const sign = (typ, claims, life) => new SignJWT({ ...claims, typ }).setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime(now() + life).sign(key)
export async function read(token, typ) {
  if (!token || !ready) return null
  try { const { payload } = await jwtVerify(token, key, { algorithms: ['HS256'], requiredClaims: ['exp', 'typ'] }); return payload.typ === typ ? payload : null } catch { return null }
}
export const cookie = (req, name) => (req.headers.cookie || '').split(/; */).find((c) => c.startsWith(`__Host-${name}=`))?.slice(name.length + 8) || ''
export const setCookie = (res, name, value, life) => res.appendHeader('Set-Cookie', `__Host-${name}=${value}; Path=/; Max-Age=${value ? life : 0}; HttpOnly; Secure; SameSite=Strict`)
export const keyed = (text) => createHmac('sha256', key).update(text).digest('hex')
export const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y) }

export const person = (c) => ({ id: createHash('sha256').update(`potholes-person|${c.em}`).digest('hex').slice(0, 32), name: c.nm, email: c.em, role: 'inspector' })
export async function signedIn(req) {
  const c = await read(cookie(req, 'session'), 'session')
  return c && c.until > now() ? c : null
}
export async function letIn(res, { em, nm, until = now() + LONGEST }) {
  setCookie(res, 'session', await sign('session', { em, nm, until }, Math.min(IDLE, until - now())), IDLE)
}

// ---- limits. The cache is shared by every copy of the functions in the region; the map catches bursts it has not seen yet.
const local = new Map(), cache = () => getCache({ namespace: 'limits' })
export async function count(name, window) {
  const slot = Math.floor(Date.now() / 1000 / window), id = `${createHash('sha256').update(name).digest('hex').slice(0, 40)}:${slot}`
  if (local.size > 20000) local.clear()
  const shared = Number(await cache().get(id).catch(() => 0)) || 0, n = Math.max(shared, local.get(id) || 0) + 1
  local.set(id, n)
  await cache().set(id, n, { ttl: window }).catch(() => {})
  return n
}
export async function limit(name, most, window, message = 'Too many requests. Try again later.') {
  if ((await count(name, window)) > most) throw new Refuse(429, message)
}
export const ip = (req) => String(req.headers['x-real-ip'] || req.socket?.remoteAddress || 'unknown')

// ---- one wrapper for every function: method, origin, size and errors are handled in one place
export const endpoint = (methods, work) => async (req, res) => {
  const say = (status, body) => { res.statusCode = status; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(body)) }
  try {
    if (!methods.includes(req.method)) { res.setHeader('Allow', methods.join(', ')); throw new Refuse(405, 'Method not allowed.') }
    if (req.method !== 'GET') {
      let from = ''
      try { from = new URL(req.headers.origin).host } catch { /* not a browser */ }
      if (!from || from !== req.headers.host) throw new Refuse(403, 'This only works from the site itself.')
    }
    await limit(`all:${ip(req)}`, 120, 60, 'Too many requests. Wait a minute.')
    say(200, await work(req, res))
  } catch (e) {
    if (e instanceof Refuse) return say(e.status, { error: e.message, ...e.extra })
    console.error('function failed', e?.name, e?.code || '')
    say(500, { error: 'Something went wrong. Try again.' })
  }
}
export const LANGUAGES = new Map(Object.entries({ 'te-IN': 'Telugu', 'ta-IN': 'Tamil', 'hi-IN': 'Hindi', 'kn-IN': 'Kannada', 'ml-IN': 'Malayalam', 'bn-IN': 'Bengali', 'gu-IN': 'Gujarati', 'pa-IN': 'Punjabi', 'or-IN': 'Odia' }))
export async function body(req, most = 4096) {
  if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) throw new Refuse(415, 'Send JSON.')
  if (Number(req.headers['content-length'] || 0) > most) throw new Refuse(413, 'That is too much data.')
  let data
  try { data = req.body } catch { throw new Refuse(400, 'That is not valid JSON.') } // Vercel parses it when first read
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Refuse(400, 'That is not valid JSON.')
  return data
}
export function address(data) {
  const email = typeof data.email === 'string' ? data.email.trim().toLowerCase() : ''
  if (email.length > 254 || !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(email)) throw new Refuse(400, 'Enter a valid email address.', { field: 'email' })
  return email
}
export const needMail = () => { if (!ready) throw new Refuse(503, 'Sign-in codes are not switched on here yet.') }
