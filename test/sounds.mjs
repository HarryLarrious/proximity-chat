// Sounds for the tests of the microphone: speech.wav (made with espeak-ng), keys, a fan, and measures for them.
import { readFileSync, writeFileSync } from "node:fs";

export const rms = (x) => Math.sqrt(x.reduce((a, v) => a + v * v, 0) / x.length);
export const loud = (x, level) => { const k = level / rms(x); return x.map((v) => v * k); };
export const mix = (a, b) => a.map((v, i) => v + b[i]);

/** The speech, over and over, at a rate and a loudness. */
export function speech(n, rate = 48000, level = .1) {
  const b = readFileSync(new URL("speech.wav", import.meta.url)), at = b.indexOf("data") + 8, m = (b.length - at) >> 1, x = new Float32Array(n);
  for (let i = 0; i < n; i++) { const q = i * 16000 / rate % (m - 1), k = q | 0; x[i] = b.readInt16LE(at + 2 * k) * (1 - q + k) + b.readInt16LE(at + 2 * k + 2) * (q - k); }
  return loud(x, level);
}

/** "keys": a keyboard, five strokes a second or so. "fan": steady and dull. */
export function noise(kind, n, level, rate = 48000) {
  let s = 1; const random = () => ((s = Math.imul(s, 1103515245) + 12345 | 0) >>> 1) / 2 ** 30 - 1, x = new Float32Array(n);
  if (kind === "fan") for (let i = 0, y = 0; i < n; i++) { y = .98 * y + .02 * random(); x[i] = y + .05 * random(); }
  if (kind === "keys") for (let t = .06; t * rate < n; t += .15 + Math.abs(random()) * .1) for (let i = 0; i < .05 * rate && (t * rate | 0) + i < n; i++) { const q = i / rate; x[(t * rate | 0) + i] += random() * Math.exp(-q * 160) + .5 * Math.sin(q * 12000) * Math.exp(-q * 96); }
  return loud(x, level);
}

export function wav(path, x, rate = 48000) {
  const b = Buffer.alloc(44 + x.length * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + x.length * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(x.length * 2, 40);
  x.forEach((v, i) => b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(v * 32767))), 44 + i * 2));
  writeFileSync(path, b);
}
