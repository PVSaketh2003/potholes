class Tap extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Int16Array(1600); this.n = 0 }
  process(inputs) {
    const ch = inputs[0][0]
    if (ch) for (const s of ch) {
      this.buf[this.n++] = Math.max(-1, Math.min(1, s)) * 32767
      if (this.n === this.buf.length) { this.port.postMessage(this.buf.slice().buffer); this.n = 0 }
    }
    return true
  }
}
registerProcessor('tap', Tap)
