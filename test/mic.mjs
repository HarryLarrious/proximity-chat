// The microphone's code (mic.js) with the model, without a browser.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import { mix, noise, rms, speech } from "./sounds.mjs";

const file = (name) => readFileSync(new URL("../" + name, import.meta.url));
const model = new Uint8Array(file("rnnoise.wasm")).buffer;

/** What comes out of mic.js for a sound: { sound, speech: how sure it is, piece by piece } */
function run(x, { rate = 48000, model: m = model } = {}) {
  const pieces = []; let Mic;
  vm.runInNewContext(file("mic.js").toString(), { WebAssembly, sampleRate: rate, registerProcessor: (_, c) => { Mic = c; }, AudioWorkletProcessor: class { port = { postMessage: (q) => pieces.push(structuredClone(q)) }; } });
  const mic = new Mic({ processorOptions: { model: m } });
  for (let i = 0; i + 128 <= x.length; i += 128) assert.equal(mic.process([[x.subarray(i, i + 128)]]), true);
  mic.process([[]]);                                                       // a microphone that gives nothing
  assert.ok(pieces.every((q) => q.piece.length === 960));
  return { sound: Float32Array.from(pieces.flatMap((q) => [...q.piece])), speech: pieces.map((q) => q.speech) };
}
const S = 48000, share = (q) => q.filter((v) => v > .5).length / q.length;

test("keys and a fan are not speech, and the fan is gone", () => {
  for (const kind of ["keys", "fan"]) for (const level of [.01, .05]) { const q = run(noise(kind, 3 * S, level)); assert.equal(share(q.speech.slice(25)), 0, kind + level); if (kind === "fan") assert.ok(rms(q.sound.subarray(S)) < level / 30); }
});

test("speech is speech, also in noise and when quiet, and stays as loud", () => {
  const x = speech(4 * S);
  for (const [name, q] of [["clean", x], ["quiet", speech(4 * S, S, .01)], ["keys", mix(x, noise("keys", 4 * S, .03))], ["fan", mix(x, noise("fan", 4 * S, .03))]]) assert.ok(share(run(q).speech) > .7, name);
  assert.ok(Math.abs(rms(run(x).sound) / rms(x) - 1) < .1);
});

test("a microphone at another rate", () => {
  for (const rate of [16000, 44100, 96000]) {
    const q = run(speech(4 * rate, rate), { rate }); assert.ok(Math.abs(q.speech.length - 200) <= 1, rate + ": as long as before"); assert.ok(share(q.speech) > .7, String(rate));
    const tone = run(Float32Array.from({ length: rate }, (_, i) => .3 * Math.sin(2 * Math.PI * 1000 * i / rate)), { rate, model: null }).sound.subarray(480);
    let ups = 0; for (let i = 1; i < tone.length; i++) if (tone[i - 1] < 0 && tone[i] >= 0) ups++;
    assert.ok(Math.abs(ups / (tone.length / S) - 1000) < 5, "same pitch"); assert.ok(Math.abs(rms(tone) / (.3 / Math.SQRT2) - 1) < .02, "same loudness");
  }
});

test("without the model, or with a broken one, the sound goes through as it is", () => {
  const x = speech(S);
  for (const m of [null, new Uint8Array(100).buffer]) { const q = run(x, { model: m }); assert.ok(q.speech.every((v) => v === 1)); assert.deepEqual(q.sound.subarray(2, 40000), x.subarray(0, 39998)); }
});
