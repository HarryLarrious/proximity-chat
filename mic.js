// Runs in the sound thread: takes the noise out of the microphone, cuts it into pieces of 20 ms at 48000 a second and
// hands them to voice.js, each with how sure it is that somebody speaks (0 to 1). Without the model the sound stays as it is, and that is 1.

/** RNNoise (rnnoise.wasm, from @sapphi-red/web-noise-suppressor 0.4.2): takes 10 ms, 480 samples, changes them in place and returns how much they are speech. */
function isolation(model) {
  const { exports: e } = new WebAssembly.Instance(new WebAssembly.Module(model), { env: {
    emscripten_memcpy_big: (to, from, n) => { new Uint8Array(e.memory.buffer).copyWithin(to, from, from + n); },
    emscripten_resize_heap: () => 0, __assert_fail: () => { throw new Error("rnnoise"); },
  } });
  e.__wasm_call_ctors();
  const state = e.rnnoise_create(0), at = e.malloc(480 * 4);
  if (!state || !at) throw new Error("rnnoise");
  return (x) => {
    const heap = new Float32Array(e.memory.buffer, at, 480);              // it counts in whole numbers of 16 bits
    for (let i = 0; i < 480; i++) heap[i] = x[i] * 32768;
    const speech = e.rnnoise_process_frame(state, at, at);
    for (let i = 0; i < 480; i++) x[i] = heap[i] / 32768;
    return speech;
  };
}

registerProcessor("mic", class extends AudioWorkletProcessor {
  piece = new Float32Array(960); n = 0; speech = 0;
  a = 0; b = 0; c = 0; d = 0; t = 0; step = sampleRate / 48000;           // the last four samples, and where between b and c the next one lies
  constructor({ processorOptions: { model } }) { super(); try { this.clean = isolation(model); } catch { this.clean = null; } }
  process([[sound]]) {
    for (const x of sound ?? []) {
      this.a = this.b; this.b = this.c; this.c = this.d; this.d = x;
      for (; this.t < 1; this.t += this.step) this.put(this.between(this.t));      // the model knows only 48000, and in Firefox a microphone may have another rate
      this.t -= 1;
    }
    return true;
  }
  /** A smooth curve through the four; at 48000 always b itself. */
  between(t) {
    const { a, b, c, d } = this;
    return b + t / 2 * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
  }
  put(x) {
    this.piece[this.n++] = x;
    if (this.n % 480) return;
    let speech = 1;
    if (this.clean) try { speech = this.clean(this.piece.subarray(this.n - 480, this.n)); } catch { this.clean = null; }
    this.speech = Math.max(this.speech, speech);
    if (this.n === 960) { this.port.postMessage({ piece: this.piece, speech: this.speech }); this.n = this.speech = 0; }
  }
});
