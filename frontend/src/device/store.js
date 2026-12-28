// Surveys kept in this browser. Everything also lives in memory, so a full disk or a private window still works until the tab closes.
const memory = { surveys: new Map(), files: new Map() }
let db

const done = (r) => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error) })
async function disk(name, mode, work) {
  if (!db) return
  const t = db.transaction(name, mode), result = await done(work(t.objectStore(name)))
  if (mode === 'readwrite') await new Promise((ok, no) => { t.oncomplete = ok; t.onabort = t.onerror = () => no(t.error) })
  return result
}

export async function begin() {
  try {
    const open = indexedDB.open('potholes', 1)
    open.onupgradeneeded = () => { open.result.createObjectStore('surveys'); open.result.createObjectStore('files') }
    db = await done(open)
    for (const s of await disk('surveys', 'readonly', (o) => o.getAll())) memory.surveys.set(s.id, s)
  } catch { db = null }
}
export const surveys = () => [...memory.surveys.values()].sort((a, b) => (a.created < b.created ? 1 : -1))
export const survey = (id) => memory.surveys.get(id)
export async function save(s) { memory.surveys.set(s.id, s); await disk('surveys', 'readwrite', (o) => o.put(s, s.id)).catch(() => {}) }
export async function keep(id, name, blob) {
  try { await disk('files', 'readwrite', (o) => o.put(blob, `${id}/${name}`)); if (!db) throw 0 } catch { memory.files.set(`${id}/${name}`, blob); return false }
  return true
}
export async function file(id, name) { return memory.files.get(`${id}/${name}`) || (await disk('files', 'readonly', (o) => o.get(`${id}/${name}`)).catch(() => {})) }
export async function forget(id, name = '') {
  const start = `${id}/${name}`
  for (const k of memory.files.keys()) if (k.startsWith(start)) memory.files.delete(k)
  await disk('files', 'readwrite', (o) => o.delete(IDBKeyRange.bound(start, `${start}\uffff`))).catch(() => {})
  if (!name) { memory.surveys.delete(id); await disk('surveys', 'readwrite', (o) => o.delete(id)).catch(() => {}) }
}
