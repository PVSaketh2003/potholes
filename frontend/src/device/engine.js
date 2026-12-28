// The detector's engine, picked for the browser. Every browser on an iPhone or iPad is Safari inside, and Safari 26 has a bug
// (WebKit 304810) that makes the graphics-card build leak memory until the phone closes the page. The plain build has no such
// trouble, and with a few threads it is quick enough.
import plainModule from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs?url'
import plainWasm from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm?url'
import graphicsWasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url'
import objectsUrl from '../../models/objects.onnx?url'
import potholesUrl from '../../models/potholes.onnx?url'

export const isSafari = (ua) => /AppleWebKit/.test(ua) && !/Chrome\/|Chromium\//.test(ua)
export class Bad extends Error {}

// Kept in the browser's cache by us as well: phones like to forget files this large.
async function fetchKept(url, onBytes) {
  const box = await self.caches?.open('detector').catch(() => null), kept = await box?.match(url).catch(() => null)
  if (kept) return new Uint8Array(await kept.arrayBuffer())
  const r = await fetch(url).catch(() => null)
  if (!r?.ok) throw new Bad('The detector could not be downloaded. Check your connection and try again.')
  const parts = [], reader = r.body.getReader()
  try { for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); onBytes(value.length) } } catch { throw new Bad('The download of the detector was cut off. Check your connection and try again.') }
  const blob = new Blob(parts)
  if (box) try { for (const old of await box.keys()) if (![potholesUrl, objectsUrl].some((u) => old.url.endsWith(u))) await box.delete(old); await box.put(url, new Response(blob)) } catch { /* no room: it is downloaded again next time */ }
  return new Uint8Array(await blob.arrayBuffer())
}

// `careful` counts the times this scan was cut off without getting anywhere. Each time it asks less of the device.
export async function load(careful, onStage) {
  let got = 0
  const files = []
  for (const url of [potholesUrl, objectsUrl]) files.push(await fetchKept(url, (n) => { got += n; onStage('Getting the detector ready', Math.min(got / 38.2e6, 1) * 0.04) }))
  onStage('Warming up the detector', 0.04)
  const start = async (ort, on) => {
    const made = []
    for (const bytes of files) made.push(await ort.InferenceSession.create(bytes, { executionProviders: [on] }))
    return { ort, on, potholes: made[0], objects: made[1] }
  }
  if (!careful && !isSafari(navigator.userAgent) && await navigator.gpu?.requestAdapter().catch(() => null)) {
    try {
      const ort = await import('onnxruntime-web/webgpu')
      ort.env.wasm.wasmPaths = { wasm: graphicsWasm }; ort.env.wasm.numThreads = 1; ort.env.logLevel = 'error'
      return await start(ort, 'webgpu')
    } catch (e) { console.warn('no graphics card for this', e) }
  }
  const ort = await import('../../node_modules/onnxruntime-web/dist/ort.wasm.min.mjs')
  ort.env.wasm.wasmPaths = { mjs: new URL(plainModule, self.location.href).href, wasm: new URL(plainWasm, self.location.href).href }
  ort.env.wasm.numThreads = self.crossOriginIsolated && careful < 2 ? Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1)) : 1
  ort.env.logLevel = 'error'
  return start(ort, 'wasm')
}
