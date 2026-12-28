export class ApiError extends Error {
  constructor(message, status, extra = {}) {
    super(message)
    Object.assign(this, { status, ...extra })
  }
}

// The public site has accounts but no server for videos: there, this browser does that work (src/device). The pages cannot tell the difference.
let device = null
export const onDevice = () => device
const GUEST = 'potholes:guest', isGuest = () => { try { return !!sessionStorage.getItem(GUEST) } catch { return false } }
export const enterAsGuest = () => { try { sessionStorage.setItem(GUEST, '1') } catch { /* storage is off */ } }
export const leaveAsGuest = () => { try { sessionStorage.removeItem(GUEST) } catch { /* storage is off */ } }
export async function getSession() {
  const s = await api('/session')
  if (!s.device) return s
  if (!s.user && !s.mail && isGuest()) s.user = { id: 'guest', name: 'Guest', email: '', role: 'inspector', guest: true } // only until codes can be emailed
  if (s.user) { const d = await import('./device/api.js'); await d.enter(s.user); device = d }
  return s
}
const ACCOUNT = /^\/(session|code|verify|login|logout|caption)$/ // always answered by the site itself

const csrf = () => document.cookie.match(/(?:^|; )(?:__Host-)?csrftoken=([^;]+)/)?.[1] || ''

export async function api(path, { method = 'GET', json, signal } = {}) {
  if (device && !ACCOUNT.test(path)) return device.route(path, { method, json })
  let res
  try {
    res = await fetch(`/api${path}`, {
      method,
      credentials: 'same-origin',
      headers: { ...(json && { 'Content-Type': 'application/json' }), ...(method !== 'GET' && { 'X-CSRFToken': csrf() }) },
      body: json && JSON.stringify(json),
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000),
    })
  } catch (e) {
    if (e.name === 'AbortError') throw e
    throw new ApiError(e.name === 'TimeoutError' ? 'The server took too long to answer.' : 'Cannot reach the server.', 0)
  }
  const data = await res.json().catch(() => null)
  if (!res.ok || !data) throw new ApiError(data?.error || `The server answered with an error (${res.status}).`, res.status || 0, data || {})
  return data
}

// fetch() cannot report upload progress, so uploads use XMLHttpRequest.
export function upload(fields, onProgress) {
  if (device) return device.add(fields)
  return new Promise((resolve, reject) => {
    const form = new FormData(), xhr = new XMLHttpRequest()
    for (const [k, v] of Object.entries(fields)) form.append(k, v)
    xhr.open('POST', '/api/surveys')
    xhr.setRequestHeader('X-CSRFToken', csrf())
    xhr.responseType = 'json'
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total)
    xhr.onload = () => (xhr.status === 201 ? resolve(xhr.response) : reject(new ApiError(xhr.response?.error || 'The upload failed.', xhr.status)))
    xhr.onerror = () => reject(new ApiError('The connection dropped during the upload.', 0))
    xhr.send(form)
  })
}

// The public sample ships with the site, so it opens without an account or a server.
export const SAMPLE = 'sample'
export const fileUrl = (id, name) => (id === SAMPLE ? `/demo/${name}` : device ? device.url(id, name) : `/api/surveys/${id}/files/${name}`)
const json = async (url) => {
  const r = await fetch(url)
  if (!r.ok) throw new ApiError('Could not load this file.', r.status)
  return r.json()
}
export const getSurvey = (id) => (id === SAMPLE ? json('/demo/survey.json') : api(`/surveys/${id}`))
export const getDetections = async (id) => (device && id !== SAMPLE) ? device.detections(id) : json(fileUrl(id, 'detections.json'))
export async function getPotholes(id, { severity, cursor }) {
  if (id !== SAMPLE) return api(`/surveys/${id}/potholes?severity=${severity}&cursor=${cursor || ''}`)
  const all = (await json('/demo/potholes.json')).filter((p) => !severity || p.severity === severity)
  const from = Number(cursor || 0)
  return { items: all.slice(from, from + 40), next: all.length > from + 40 ? String(from + 40) : null }
}
