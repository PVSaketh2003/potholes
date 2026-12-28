// Gemini Live audio: 16 kHz PCM16 up, 24 kHz PCM16 down.
const meter = (ctx) => {
  const an = ctx.createAnalyser()
  an.fftSize = 256
  const data = new Uint8Array(an.fftSize)
  return [an, () => {
    an.getByteTimeDomainData(data)
    let sum = 0
    for (const v of data) sum += ((v - 128) / 128) ** 2
    return Math.min(1, Math.sqrt(sum / data.length) * 3)
  }]
}

export async function startMic(onChunk) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } })
  const ctx = new AudioContext({ sampleRate: 16000 })
  await ctx.audioWorklet.addModule('/tap.js')
  const src = ctx.createMediaStreamSource(stream)
  const tap = new AudioWorkletNode(ctx, 'tap')
  const [an, level] = meter(ctx)
  tap.port.onmessage = (e) => onChunk(btoa(String.fromCharCode(...new Uint8Array(e.data))))
  src.connect(an)
  src.connect(tap)
  return { level, stop: () => { stream.getTracks().forEach((t) => t.stop()); ctx.close() } }
}

export function createSpeaker() {
  const ctx = new AudioContext({ sampleRate: 24000 })
  const [an, level] = meter(ctx)
  an.connect(ctx.destination)
  const live = new Set()
  let next = 0
  return {
    level,
    busy: () => live.size > 0,
    play(b64) {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
      const pcm = new Int16Array(bytes.buffer, 0, bytes.length >> 1)
      const buf = ctx.createBuffer(1, pcm.length, 24000)
      const out = buf.getChannelData(0)
      for (let i = 0; i < pcm.length; i++) out[i] = pcm[i] / 32768
      const node = ctx.createBufferSource()
      node.buffer = buf
      node.connect(an)
      next = Math.max(next, ctx.currentTime + 0.05)
      node.start(next)
      next += buf.duration
      live.add(node)
      node.onended = () => live.delete(node)
    },
    flush() { live.forEach((n) => n.stop()); live.clear(); next = 0 },
    close() { ctx.close() },
  }
}
