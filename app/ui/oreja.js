// Entrega el micrófono en trozos de 100 ms.
class Oreja extends AudioWorkletProcessor {
  constructor() { super(); this.b = new Float32Array(1600); this.n = 0; }
  process([[ch]]) {
    if (ch) for (const v of ch) { this.b[this.n++] = v; if (this.n === 1600) { this.port.postMessage(this.b, [this.b.buffer]); this.b = new Float32Array(1600); this.n = 0; } }
    return true;
  }
}
registerProcessor('oreja', Oreja);
