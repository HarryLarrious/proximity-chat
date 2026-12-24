// Runs in the sound thread: cuts the microphone into pieces of 20 ms and hands them to voice.js.
registerProcessor("mic", class extends AudioWorkletProcessor {
  piece = new Float32Array(Math.round(sampleRate / 50)); n = 0;
  process([[sound]]) {
    for (let i = 0; sound && i < sound.length;) {
      const part = sound.subarray(i, i + this.piece.length - this.n);
      this.piece.set(part, this.n); this.n += part.length; i += part.length;
      if (this.n === this.piece.length) { this.port.postMessage(this.piece); this.n = 0; }
    }
    return true;
  }
});
