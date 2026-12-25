// Everything together on this computer: the plot's own code (tools/voice_test.py serve, in the repository tc-m4a1 next to this one), the relay's Node process and
// three headless browsers with the real page, each with a microphone that plays another tone. What
// comes out of a page is measured in it. The page does not get rnnoise.wasm here, which would take a tone for noise: isolation.mjs is for that. Needs Chrome or Chromium.
//   CHROME=/path/to/chrome node test/e2e.mjs
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, globSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, networkInterfaces, tmpdir } from "node:os";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { serve } from "../home/server.js";
import { SECRET } from "./help.mjs";
import { PLOT } from "../settings.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url)), TMP = mkdtempSync(tmpdir() + "/m4-voice-"), TONES = [440, 700, 1100];
const chrome = process.env.CHROME ?? ["/usr/bin/google-chrome", "/usr/bin/chromium", ...globSync(homedir() + "/.cache/ms-playwright/chromium-*/chrome-linux64/chrome").sort().reverse()].find(existsSync);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const results = []; const check = (what, ok, more = "") => { results.push(!!ok); console.log(ok ? "ok  " : "BAD ", what, more); };
const f2 = (x) => x.toFixed(3);

// ---- microphones: a tone each
function wav(path, hz) {
  const n = 48000 * 2, b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(48000, 24); b.writeUInt32LE(96000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(9000 * Math.sin(2 * Math.PI * hz * i / 48000)), 44 + i * 2);
  writeFileSync(path, b);
}

// ---- what is put round the page, which itself is as published but for the relay's address
const probe = () => {
  if (!window.MediaDevices) return;
  const gum = MediaDevices.prototype.getUserMedia;                  // the filters against noise would take a tone for noise
  MediaDevices.prototype.getUserMedia = function () { return gum.call(this, { audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }); };
  const connect = AudioNode.prototype.connect, W = window.W = { pcs: [], got: [], sent: [], in: 0, out: 0, bytes: 0, bytesOut: 0 };
  AudioNode.prototype.connect = function (to, ...a) {
    if (to instanceof AudioDestinationNode) {
      if (!W.ears || W.ctx !== this.context) {
        W.ctx = this.context; W.sum = new GainNode(W.ctx, { channelCount: 2, channelCountMode: "explicit" }); const s = new ChannelSplitterNode(W.ctx, { numberOfOutputs: 2 }); connect.call(W.sum, s);
        W.ears = [0, 1].map((i) => { const slow = new AnalyserNode(W.ctx, { fftSize: 8192, smoothingTimeConstant: 0 }), quick = new AnalyserNode(W.ctx, { fftSize: 1024 }); connect.call(s, slow, i); connect.call(s, quick, i); return { slow, quick }; });
      }
      connect.call(this, W.sum);
    }
    return connect.call(this, to, ...a);
  };
  const PC = RTCPeerConnection; window.RTCPeerConnection = class extends PC { constructor(c) { super(c); W.pcs.push(this); } };
  const WS = WebSocket; window.WebSocket = class extends WS { constructor(u) { super(u); this.addEventListener("message", (e) => { if (typeof e.data === "string") W.got.push(e.data); else { W.in++; W.bytes += e.data.byteLength; } }); } send(d) { if (typeof d === "string") W.sent.push(d); else { W.out++; W.bytesOut += d.length; } super.send(d); } };
  W.tone = (hz) => W.ears.map(({ slow }) => { const d = new Float32Array(slow.frequencyBinCount); slow.getFloatFrequencyData(d); const k = Math.round(hz / W.ctx.sampleRate * slow.fftSize); return 10 ** (Math.max(...d.slice(k - 2, k + 3)) / 20); });
  W.follow = (ms) => new Promise((done) => { const out = [], t0 = performance.now(), t = setInterval(() => { out.push([performance.now() - t0, ...W.ears.map(({ quick }) => { const d = new Float32Array(1024); quick.getFloatTimeDomainData(d); return Math.sqrt(d.reduce((a, x) => a + x * x, 0) / 1024); })]); if (performance.now() - t0 > ms) { clearInterval(t); done(out); } }, 10); });
};

const ends = [];
async function main() {
  for (let i = 0; i < 3; i++) wav(`${TMP}/${i}.wav`, TONES[i]);
  let base; const pages = createServer((q, r) => {
    const f = { "/voice/": ["index.html", "text/html"], "/voice/voice.js": ["voice.js", "text/javascript"], "/voice/mic.js": ["mic.js", "text/javascript"] }[q.url]; if (!f) { r.writeHead(404); return r.end(); }
    r.writeHead(200, { "content-type": f[1] }); r.end(readFileSync(ROOT + f[0], "utf8").replace("wss://${RELAY}", `ws://127.0.0.1:${relay.port}`).replace("https://${RELAY}", `http://127.0.0.1:${relay.port}`).replace("connect-src wss: https:", "connect-src ws: http:"));
  });
  await new Promise((r) => pages.listen(0, "127.0.0.1", r)); base = `http://localhost:${pages.address().port}`; ends.push(() => { pages.closeAllConnections(); pages.close(); });
  const mojang = createServer((q, r) => { const i = +q.url.at(-1); r.end(JSON.stringify({ name: ["Anna", "Ben", "Cleo"][i], properties: [{ name: "textures", value: btoa(JSON.stringify({ textures: { SKIN: { url: "http://textures.minecraft.net/texture/" + String(i).repeat(64) } } })) }] })); });
  await new Promise((r) => mojang.listen(0, "127.0.0.1", r)); ends.push(() => { mojang.closeAllConnections(); mojang.close(); });
  const options = { profiles: `http://127.0.0.1:${mojang.address().port}/`, hear: 48, page: base, secret: SECRET };
  let relay = await serve({ ...options, port: 0 }); const port = relay.port; ends.push(() => relay.close());

  const plot = spawn("python3", [PLOT + "/tools/voice_test.py", "serve"], { stdio: ["pipe", "pipe", "inherit"] }); ends.push(() => plot.kill());
  const lines = [], takers = []; createInterface(plot.stdout).on("line", (l) => { const t = takers.shift(); if (t) t(l); else lines.push(l); });
  const line = () => lines.length ? lines.shift() : new Promise((done) => takers.push(done)), tell = (q) => plot.stdin.write(JSON.stringify(q) + "\n"), ask = async (q) => { tell(q); return JSON.parse(await line()); };
  tell({ people: 3, relay: `http://127.0.0.1:${port}/plot`, lag: 60 });
  const put = async (i, x, z, yaw = 0, ms = 900) => { tell({ at: [i, x, 64, z, yaw] }); await wait(ms); };

  const P = await Promise.all([0, 1, 2].map(async (i) => {
    const b = await chromium.launch({ executablePath: chrome, args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${TMP}/${i}.wav`, "--autoplay-policy=user-gesture-required"] }); ends.push(() => b.close());
    const p = await b.newPage(); p.on("pageerror", (e) => check("no error in the page", false, e.message)); await p.addInitScript(probe); return p;
  }));
  const code = [], show = async (i) => { await P[i].goto("about:blank"); await P[i].goto(base + "/voice/"); await P[i].click("#connect"); await P[i].waitForFunction(() => /@voice \d{6}$/.test(document.getElementById("status").textContent), null, { timeout: 8000 }); return (await status(i)).slice(-6); };
  const join = async (i) => { code[i] = await show(i); check(`${i} types the code from the page`, /connected/.test((await ask({ voice: i, code: code[i] })).told), code[i]); await P[i].waitForFunction(() => /^Connected/.test(document.getElementById("status").textContent), null, { timeout: 8000 }); };
  const status = (i) => P[i].textContent("#status"), tone = (i, j) => P[i].evaluate((hz) => W.tone(hz), TONES[j]), sum = (q) => q[0] + q[1];

  tell({ at: [0, 0, 64, 0, 0] }); tell({ at: [1, -5, 64, 0, 0] }); await join(0);
  await join(1); await join(2); await P[0].waitForFunction(() => W.in > 20, null, { timeout: 10000 }); await wait(1500);
  const list = (i) => P[i].evaluate(() => [document.getElementById("title").textContent, ...[...document.querySelectorAll("#who li")].map((x) => x.textContent + " " + /texture\/(\d)/.exec(x.firstChild.style.backgroundImage)?.[1])]);
  await P[0].waitForFunction(() => document.querySelectorAll("#who li").length === 3, null, { timeout: 12000 }).catch(() => {}); check("the list: names and faces of all three, also of who is far off", JSON.stringify(await list(0)) === JSON.stringify(["In voice chat now: 3", "Anna 0", "Ben 1", "Cleo 2"]), await list(0));
  const n0 = await ask({ count: 1 }); await wait(5000); const n1 = await ask({ count: 1 });
  check("20 posts a second, none failed", Math.abs((n1.posts - n0.posts) / (n1.ticks - n0.ticks) - 1) < .02 && n1.failed === 0, `${n1.posts - n0.posts} in ${n1.ticks - n0.ticks} ticks, ${relay.relay.room.missed} missing`);
  const near = await tone(0, 1); check("1 stands 5 blocks to the right of 0: his tone, on the right", near[1] > .01 && near[1] > 2.5 * near[0], near.map(f2));
  check("  1 hears 0 on the left (they look the same way)", await tone(1, 0).then((q) => q[0] > 2.5 * q[1]));
  check("  2, a thousand blocks off, hears nobody and is not told of anybody", await P[2].evaluate(() => W.in === 0 && W.got.length === 2));
  const levels = [sum(near)]; for (const x of [10, 20, 36, 46]) { await put(1, -x, 0); levels.push(sum(await tone(0, 1))); } await put(1, -52, 0); const out = sum(await tone(0, 1));
  check("quieter with distance: 5, 10, 20, 36, 46, 52 blocks", levels.every((v, i) => !i || v < levels[i - 1] * .75) && out < 1e-4, [...levels, out].map((v) => (20 * Math.log10(v / levels[0])).toFixed(0) + " dB"));
  await put(1, -5, 0); check("  and louder again", Math.abs(sum(await tone(0, 1)) / levels[0] - 1) < .15);

  const lag = []; for (let k = 0; k < 6; k++) {                       // a flick of the head, from the plot's tick to the ear
    const q = P[0].evaluate(() => W.follow(700)); await wait(100 + 7 * k); const t0 = Date.now(); tell({ at: [0, 0, 64, 0, k % 2 ? 0 : 180] }); const s = await q, a = k % 2 ? 2 : 1; lag.push(s.find((v) => v[0] > 100 && v[a] > 1.2 * v[3 - a])?.[0] - 100 - 7 * k); if (k === 0) lag.steps = Math.max(...s.slice(1).map((v, i) => Math.abs(v[1] - s[i][1]))) / Math.max(...s.map((v) => v[1]));
  }
  check("0 turns round: the other ear, within a third of a second (30 ms each way to the plot put in)", lag.every((v) => v < 350), lag.map((v) => Math.round(v) + " ms")); check("  gliding, without a jump", lag.steps < .35, `largest change in 10 ms: ${(lag.steps * 100).toFixed(0)}%`);
  await put(0, 0, 0, 180); const turned = await tone(0, 1); check("  right has become left", turned[0] > 2.5 * turned[1], turned.map(f2)); await put(0, 0, 0, 90); const ahead = await tone(0, 1); check("  straight ahead: both ears", Math.abs(ahead[0] / ahead[1] - 1) < .1, ahead.map(f2)); await put(0, 0, 0, 0);

  await put(2, 6, 0, 0, 4000); const [t1, t2] = [await tone(0, 1), await tone(0, 2)]; check("2 comes, 6 blocks to the left: two voices, one in each ear", t1[1] > 2.5 * t1[0] && t2[0] > 2.5 * t2[1], [t1, t2].map((q) => q.map(f2).join(" ")).join(" | "));
  const before = sum(await tone(0, 1)), other = sum(await tone(0, 2)); tell({ wall: -3 }); await wait(2500); const after = sum(await tone(0, 1)); check("a wall between 0 and 1: duller and quieter, 2 as before", after < before * .55 && after > before * .1 && Math.abs(sum(await tone(0, 2)) / other - 1) < .15, `${(20 * Math.log10(after / before)).toFixed(0)} dB`); tell({ wall: null }); await wait(2000);
  tell({ health: [1, 0] }); await wait(900); const dead = sum(await tone(0, 1)); check("1 is dead: silent (but for what 2's tone spills over)", dead < before * .02, f2(dead)); check("  others are still heard", sum(await tone(0, 2)) > other * .8); tell({ health: [1, 20] }); await wait(900); check("  respawned: heard", sum(await tone(0, 1)) > before * .8);
  await P[1].click("#mute"); await wait(1200); check("1 presses Mute: silent", sum(await tone(0, 1)) < before * .02 && await P[1].textContent("#mute") === "Unmute");
  const o0 = await P[1].evaluate(() => W.out); await wait(1500); check("  and sends nothing at all", await P[1].evaluate(() => W.out) === o0);
  await put(2, 1000, 0, 0, 600); const delays = []; for (let k = 0; k < 6; k++) {        // from the mouth to the ear, all on this computer
    const q = P[0].evaluate(() => W.follow(900)), t0 = performance.now(); await wait(150); await P[1].click("#mute"); const at = performance.now() - t0; const s = await q, top = Math.max(...s.map((v) => v[2])); delays.push(s.find((v) => v[0] > 100 && v[2] > top * .3)[0] - at); await P[1].click("#mute"); await wait(700);
  }
  await P[1].click("#mute"); await wait(900); check("  and back: from the mouth to the ear (no network in it)", sum(await tone(0, 1)) > before * .8 && delays.every((v) => v < 300), delays.map((v) => Math.round(v) + " ms"));
  const gaps = await P[0].evaluate(() => W.follow(4000)), level = gaps.map((v) => v[2]).sort((x, y) => x - y); check("  no holes in four seconds of it", level[0] > level[level.length >> 1] * .6, `quietest 10 ms at ${(level[0] / level[level.length >> 1] * 100).toFixed(0)}%`);
  const b0 = await P[0].evaluate(() => [W.in, W.bytes]); await wait(4000); const b1 = await P[0].evaluate(() => [W.in, W.bytes]); console.log(`     one voice without a pause: ${((b1[0] - b0[0]) / 4).toFixed(0)} pieces, ${((b1[1] - b0[1]) * 8 / 4000).toFixed(0)} kbit/s to each listener`);
  await put(2, 6, 0); check("no direct connection between browsers anywhere", (await Promise.all(P.map((p) => p.evaluate(() => W.pcs.length)))).every((n) => n === 0));
  const said = (await Promise.all(P.map((p) => p.evaluate(() => W.got)))).flat().join("\n"), sent = (await Promise.all(P.map((p) => p.evaluate(() => W.sent)))).flat().join("\n"), mine = Object.values(networkInterfaces()).flat().filter((q) => !q.internal).map((q) => q.address.split("%")[0]);
  check("no message to a browser has an address of this computer, a uuid, a player's number or a place", mine.length && [...mine, "uuid", ...relay.relay.room.sessions.keys()].every((q) => !said.replace(/"pass":"[^"]*"/g, "").includes(q))); check("  nor does a browser send one", mine.every((q) => !sent.includes(q)));

  // the relay stops, and starts again
  relay.close(); await wait(8000); check("relay off for eight seconds: silent, and it says so", sum(await tone(0, 1)) < 1e-4 && /trying again/.test(await status(0)), await status(0));
  check("  @voice says that it is off", /off right now/.test((await ask({ voice: 2, code: "123456" })).told)); relay = await serve({ ...options, port });
  await P[0].waitForFunction(() => /^Connected/.test(document.getElementById("status").textContent), null, { timeout: 25000 }); await wait(9000); const n2 = await ask({ count: 1 }); await wait(2000); const n3 = await ask({ count: 1 });
  check("  back: connected by themselves, as loud as before, 20 posts a second", Math.abs(sum(await tone(0, 1)) / before - 1) < .2 && Math.abs((n3.posts - n2.posts) / (n3.ticks - n2.ticks) - 1) < .05, `${f2(sum(await tone(0, 1)))} of ${f2(before)}`);

  const fresh = await show(1); await wait(1200); check("a used code gets nobody in", fresh !== code[1] && /wrong or too old/.test((await ask({ voice: 1, code: code[1] })).told) && /@voice/.test(await status(1))); check("  and 0 no longer hears 1, who has closed the page", sum(await tone(0, 1)) < 1e-4);
  tell({ leave: 2 }); await wait(5000); await P[0].waitForFunction(() => !/Cleo/.test(document.getElementById("who").textContent), null, { timeout: 8000 }).catch(() => {}); check("  and is off the list", !/Cleo/.test((await list(0)).join())); check("2 leaves the plot: disconnected, microphone off", /you left the game/.test(await status(2)) && await P[2].textContent("#connect") === "Connect", await status(2));
  await P[0].click("#connect"); check("Disconnect", /^Disconnected/.test(await status(0)) && await P[0].evaluate(() => W.ctx.state === "closed" && W.pcs.length === 0));
}
const limit = setTimeout(() => { console.log("BAD  took too long"); process.exit(1); }, 150e3);
try { await main(); } catch (e) { check("ran to its end", false, e.stack); }
clearTimeout(limit);
for (const f of ends.reverse()) await Promise.race([Promise.resolve().then(f).catch(() => {}), wait(3000)]);
rmSync(TMP, { recursive: true, force: true });
console.log(`${results.filter(Boolean).length} of ${results.length}`); process.exit(results.every(Boolean) ? 0 : 1);
