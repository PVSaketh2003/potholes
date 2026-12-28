// The road guide's words arrive as sound plus a transcript, and the transcript sometimes slips into the letters of a
// neighbouring language. This finds such slips and has the sound itself read again.
import { api } from './api.js'

const NAMES = { Telugu: 'te-IN', Tamil: 'ta-IN', Devanagari: 'hi-IN', Kannada: 'kn-IN', Malayalam: 'ml-IN', Bengali: 'bn-IN', Gujarati: 'gu-IN', Gurmukhi: 'pa-IN', Oriya: 'or-IN', Thai: 'th-TH', Arabic: 'ar', Cyrillic: 'ru', Greek: 'el', Hebrew: 'he', Sinhala: 'si' }
const FAMILIES = [...Object.entries(NAMES).map(([name, code]) => [code, new RegExp(`\\p{Script=${name}}`, 'gu')]), ['east-asia', /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu]]
const HINTS = new Set(['te-IN', 'ta-IN', 'hi-IN', 'kn-IN', 'ml-IN', 'bn-IN', 'gu-IN', 'pa-IN', 'or-IN']) // here the letters name the language well enough

// Which alphabets besides Latin a text uses, in order of appearance. English words are normal in any language.
export const alphabets = (text) => FAMILIES.map(([code, re]) => [code, text.search(re)]).filter(([, at]) => at >= 0).sort((a, b) => a[1] - b[1]).map(([code]) => code)

// While someone is still talking: only the part that is certainly right.
export function certain(text, own) {
  const used = alphabets(text)
  if (used.length < 2) return text
  const keep = used.includes(own) ? own : used[0], cut = Math.min(...FAMILIES.filter(([code]) => code !== keep).map(([, re]) => text.search(re)).filter((at) => at >= 0))
  return `${text.slice(0, cut).replace(/\S+$/, '').trimEnd()} …`.trimStart()
}

const KEY = 'potholes:speaks'
export const speaks = () => { try { const v = localStorage.getItem(KEY); return HINTS.has(v) ? v : null } catch { return null } }
export const remember = (code) => { if (HINTS.has(code)) try { localStorage.setItem(KEY, code) } catch { /* storage is off */ } }

// Sound as it came, in base64 pieces of 16-bit samples, to one piece at 16 kHz.
const RATE = 16000, MOST = 60 * RATE
export function join(pieces, rate) {
  const bytes = pieces.map((p) => Uint8Array.from(atob(p), (c) => c.charCodeAt(0))), all = new Uint8Array(bytes.reduce((n, b) => n + b.length, 0))
  let at = 0
  for (const b of bytes) { all.set(b, at); at += b.length }
  const from = new Int16Array(all.buffer, 0, all.length >> 1), step = rate / RATE, to = new Int16Array(Math.min(MOST, Math.floor(from.length / step)))
  for (let i = 0; i < to.length; i++) { const x = i * step, k = Math.floor(x), next = from[Math.min(k + 1, from.length - 1)]; to[i] = from[k] + (next - from[k]) * (x - k) }
  const out = new Uint8Array(to.buffer)
  let s = ''
  for (let i = 0; i < out.length; i += 32768) s += String.fromCharCode(...out.subarray(i, i + 32768))
  return btoa(s)
}
export async function readAgain(pieces, rate, languages) {
  const known = languages.filter((l) => HINTS.has(l))
  if (!pieces.length || !known.length) return null
  const { text } = await api('/caption', { method: 'POST', json: { audio: join(pieces, rate), languages: known.slice(0, 5) } })
  return text && alphabets(text).length === 1 ? text : null
}
