// The real page in a real browser, with a microphone that plays speech or noise: what it would send to the relay, which
// is only pretended here. Needs Chrome or Chromium.
//   CHROME=/path/to/chrome node test/isolation.mjs
import { createServer } from "node:http";
import { existsSync, globSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { mix, noise, speech, wav } from "./sounds.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const chrome = process.env.CHROME ?? ["/usr/bin/google-chrome", "/usr/bin/chromium", ...globSync(homedir() + "/.cache/ms-playwright/chromium-*/chrome-linux64/chrome").sort().reverse()].find(existsSync);
const TYPES = { "index.html": "text/html", "voice.js": "text/javascript", "mic.js": "text/javascript", "rnnoise.wasm": "application/wasm" };

const probe = (ask) => {
  const W = window.W = { sent: 0, sound: [], scores: [], errors: [] };
  addEventListener("securitypolicyviolation", (e) => W.errors.push(e.violatedDirective + " " + e.blockedURI));
  window.WebSocket = class { readyState = 1; bufferedAmount = 0; constructor() { setTimeout(() => this.onopen()); } close() {} send(d) { if (typeof d === "string") setTimeout(() => this.onmessage({ data: JSON.stringify({ t: "in", pass: "x", first: true }) })); else W.sent++; } };
  const Node = AudioWorkletNode; window.AudioWorkletNode = class extends Node { constructor(...q) { super(...q); this.port.addEventListener("message", ({ data: { piece, speech } }) => { W.scores.push(speech); W.sound.push(...piece); }); } };
  const gum = MediaDevices.prototype.getUserMedia; MediaDevices.prototype.getUserMedia = function (q) { W.asked = q; return gum.call(this, ask ? { audio: ask } : q); };
};

/** Plays a sound to the page for some seconds: 8 is speech.wav twice. sound: all that comes out of mic.js, sent or not. model: false: the file is missing. ask: other filters of the browser than the page wants. */
export async function play(sound, { seconds = 8, model = true, ask = null } = {}) {
  const dir = mkdtempSync(tmpdir() + "/m4-mic-"); wav(dir + "/mic.wav", sound);
  const pages = createServer((q, r) => { const f = q.url === "/" ? "index.html" : q.url.slice(1); if (!TYPES[f] || f === "rnnoise.wasm" && !model) { r.writeHead(404); return r.end(); } r.writeHead(200, { "content-type": TYPES[f] }); r.end(readFileSync(ROOT + f)); });
  await new Promise((r) => pages.listen(0, "127.0.0.1", r));
  const b = await chromium.launch({ executablePath: chrome, args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${dir}/mic.wav`] });
  try {
    const p = await b.newPage(), errors = []; p.on("pageerror", (e) => errors.push(e.message)); await p.route(/voice\.harrylarrious\.com/, (r) => r.abort()); await p.addInitScript(probe, ask);
    await p.goto(`http://localhost:${pages.address().port}/`); await p.click("#connect"); await p.waitForFunction(() => /^Connected/.test(document.getElementById("status").textContent), null, { timeout: 15000 });
    const count = () => p.evaluate(() => [W.sent, performance.now()]), [n0, t0] = await count(); await p.waitForTimeout(seconds * 1000); const [n1, t1] = await count();
    const q = await p.evaluate(() => ({ sound: W.sound, scores: W.scores, errors: W.errors, asked: W.asked.audio, status: document.getElementById("status").textContent }));
    return { share: (n1 - n0) / ((t1 - t0) / 20), sound: Float32Array.from(q.sound), scores: q.scores, errors: [...errors, ...q.errors.filter((e) => !/voice\.harrylarrious\.com/.test(e))], status: q.status, asked: q.asked };
  } finally { await b.close(); pages.closeAllConnections(); pages.close(); rmSync(dir, { recursive: true, force: true }); }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let bad = 0; const check = (what, ok, more = "") => { bad += !ok; console.log(ok ? "ok  " : "BAD ", what, more); }, pc = (q) => (q.share * 100).toFixed(0) + "% of the time something is sent";
  const n = 48000 * 8, keys = noise("keys", n, .05), talk = speech(n);
  const [k, k0, t, both, t0] = await Promise.all([play(keys), play(keys, { model: false }), play(talk), play(mix(talk, keys)), play(talk, { model: false })]);
  check("only a keyboard: nothing is sent", k.share < .01, pc(k)); check("  without the model it would be", k0.share > .5, pc(k0));
  check("speech is sent", t.share > .8 && /microphone works/.test(t.status), pc(t)); check("  also over the keyboard", both.share > .8, pc(both)); check("  and without the model", t0.share > .8, pc(t0));
  check("the browser's own filter is on only without the model", t.asked.noiseSuppression === false && t0.asked.noiseSuppression === true);
  const all = [k, k0, t, both, t0].flatMap((q) => q.errors); check("no error in the page, nothing blocked", !all.length, all.join("; "));
  process.exit(bad ? 1 : 0);
}
