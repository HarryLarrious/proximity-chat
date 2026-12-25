// The server round the relay, over real HTTP and WebSockets: who gets in, the voices, the address it listens on, and its command.
import test from "node:test";
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { cpSync, chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { networkInterfaces, tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import net from "node:net";
import WebSocket from "ws";
import { serve } from "../home/server.js";
import { SECRET } from "./help.mjs";

const PAGE = "https://page.example", HERE = fileURLToPath(new URL("..", import.meta.url));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms = 5000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await f(); if (v) return v; await wait(20); } throw new Error("waited in vain for " + f); };
const free = () => new Promise((r) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => r(port)); }); });

async function common(base) {
  let n = 0; const all = { 1: [0, 64, 0, 0, 20], 2: [9, 64, 0, 0, 20] };
  const raw = (body, o = {}) => fetch(base + "/plot", { method: "POST", body, ...o });
  const post = async (more = {}, k = SECRET) => { const r = await raw(JSON.stringify({ k, e: "a", n: ++n, p: Object.entries(all).map(([i, q]) => [i, ...q]), c: [], w: [], ...more })); return [r.status, await r.json(), r]; };
  const open = (origin = PAGE, path = "/voice") => new Promise((done) => {
    const ws = new WebSocket(base.replace("http", "ws") + path, { origin }), b = { ws, got: [], played: [], open: true, status: 101 };
    ws.on("message", (d, binary) => binary ? b.played.push(d) : b.got.push(JSON.parse(d))); ws.on("close", () => { b.open = false; }); ws.on("error", () => {});
    ws.on("unexpected-response", (_, r) => { b.status = r.statusCode; b.open = false; done(b); }); ws.on("open", () => done(b));
    b.say = (m) => ws.send(typeof m === "string" || Buffer.isBuffer(m) ? m : JSON.stringify(m)); b.last = (k) => b.got.filter((m) => m.t === k).at(-1);
  });
  const [status, , r] = await post(); assert.equal(status, 200); assert.equal(r.headers.get("x-hypercube-response"), "1");
  const bad = await post({}, SECRET.replace("0", "1")); assert.equal(bad[0], 401); assert.equal(bad[2].headers.get("x-hypercube-response"), "1"); assert.equal((await post({}, ""))[0], 401);
  assert.equal((await raw("{")).status, 400); assert.equal((await raw("x".repeat(20000))).status, 413); assert.equal((await fetch(base + "/plot")).status, 404); assert.equal((await fetch(base + "/")).status, 404);
  for (const o of ["https://evil.example", PAGE + ".evil.example", "http://page.example", "null", undefined]) assert.equal((await open(o ?? "")).status, 403, o);
  const wrong = await open(); wrong.say({ t: "join", code: "123456" }); await until(() => !wrong.open); assert.equal(wrong.last("bye").why, "rules");
  const a = await open(), b = await open(); a.say({ t: "new" }); b.say({ t: "new" }); await until(() => a.last("code") && b.last("code"));
  assert.deepEqual((await post({ c: [[a.last("code").code, "1"], ["nope00", "3"], [b.last("code").code, "2"]] }))[1].no, ["nope00"]);
  await until(() => a.last("in") && b.last("in")); const told = (await post())[1]; assert.deepEqual(told.on.sort(), ["1", "2"]); assert.equal(told.every, 1);
  await until(() => a.last("hear") && b.last("hear")); assert.equal(Object.values(a.last("hear").l)[0][1] < -.8, true);
  a.say(Buffer.from([1, 9, 9])); await until(() => b.played.length === 1); assert.equal(b.played[0].toString("hex"), Object.keys(b.last("hear").l)[0] + "010909"); assert.equal(a.played.length, 0);
  all[1][3] = 180; await post(); await until(() => Object.values(a.last("hear").l)[0]?.[1] > .8);
  const big = await open(); big.say("x".repeat(20000)); await until(() => !big.open); const early = await open(); early.say(Buffer.from([1, 2])); await wait(100); assert.equal(b.played.length, 1);
  b.say(Buffer.alloc(501));  await until(() => !b.open); assert.deepEqual((await post())[1].on, ["1"]);
  delete all[1]; for (let i = 0; i < 8 && a.open; i++) { await post(); await wait(500); } await until(() => !a.open); assert.equal(a.last("bye").why, "left");
  return { post, open, all, a };
}

test("the Node process", async () => {
  const options = { port: 0, hear: 48, page: PAGE, secret: SECRET };
  let s = await serve(options); const base = `http://127.0.0.1:${s.port}`;
  await common(base);
  for (const q of Object.values(networkInterfaces()).flat().filter((i) => !i.internal && i.family === "IPv4")) {
    await assert.rejects(new Promise((ok, no) => net.connect(s.port, q.address, ok).on("error", no)), /ECONNREFUSED/);
  }
  const from = (ip) => fetch(base + "/plot", { method: "POST", body: "{}", headers: { "cf-connecting-ip": ip, "x-forwarded-for": String(Math.random()) } }).then((r) => r.status);
  const l = await fetch(base + "/who"); assert.equal(l.status, 200); assert.equal(l.headers.get("access-control-allow-origin"), PAGE); assert.deepEqual(await l.json(), []); assert.equal((await fetch(base + "/who", { method: "POST" })).status, 404);
  const many = await Promise.all(Array.from({ length: 150 }, () => from("198.51.100.1"))); assert.ok(many.includes(429)); assert.equal(await from("198.51.100.2"), 401);
  s.close();
});

test("the page", () => {
  const page = readFileSync(HERE + "voice.js", "utf8"), frame = readFileSync(HERE + "index.html", "utf8");
  assert.ok(!/RTCPeerConnection|localhost|127\.0|debug|location\.search/.test(page)); assert.match(page, /wss:\/\/\$\{RELAY\}/); assert.match(frame, /default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src wss: https: 'self'; img-src https:\/\/textures\.minecraft\.net;/); assert.ok(!/innerHTML/.test(page));
});

test("./voice: one command for the relay and the tunnel", { timeout: 60e3 }, async () => {
  const d = mkdtempSync(tmpdir() + "/m4-voice-"), port = await free();
  for (const f of ["relay", "home", "voice", "settings.mjs", "package.json"]) cpSync(HERE + f, `${d}/${f}`, { recursive: true });
  symlinkSync(HERE + "node_modules", d + "/node_modules");
  writeFileSync(d + "/settings.json", JSON.stringify({ relay: "voice.example.com", page: PAGE + "/", hear: 48, every: 1, port }));
  writeFileSync(d + "/fake", `#!/bin/sh\necho "$@" > ${d}/args; echo "$TUNNEL_TOKEN" > ${d}/token; echo $$ > ${d}/tunnelpid\necho "2026 INF Registered tunnel connection connIndex=0" >&2\necho "2026 ERR lost 203.0.113.9 and 2001:db8:1:2::9" >&2\nexec sleep 100\n`); chmodSync(d + "/fake", 0o755);
  const go = (...a) => new Promise((r) => execFile(d + "/voice", a, { env: { ...process.env, CLOUDFLARED: d + "/fake" } }, (e, out, err) => r([e?.code ?? 0, out + err])));
  const gone = (pid) => { try { process.kill(pid, 0); return false; } catch { return true; } };
  try {
    assert.match((await go("start"))[1], /\.\/voice setup/); await go("setup"); assert.equal(statSync(d + "/secrets.json").mode & 0o777, 0o600);
    const q = JSON.parse(readFileSync(d + "/secrets.json", "utf8")); assert.match(q.plotSecret, /^[0-9a-f]{64}$/); assert.match((await go("start"))[1], /tunnelToken is missing/);
    writeFileSync(d + "/secrets.json", JSON.stringify({ ...q, tunnelToken: "T".repeat(90) }));
    chmodSync(d + "/secrets.json", 0o644); assert.match((await go("start"))[1], /chmod 600/); chmodSync(d + "/secrets.json", 0o600);
    const [ok, text] = await go("start"); assert.equal(ok, 0, text); assert.match(text, /127\.0\.0\.1.*\n.*tunnel: connected[\s\S]*Started/); assert.ok(!text.includes("203.0.113") && !text.includes("2001:db8"));
    assert.ok(!readFileSync(d + "/args", "utf8").includes("TTT")); assert.match(readFileSync(d + "/token", "utf8"), /T{90}/); assert.ok(!text.includes("TTT") && !text.includes(q.plotSecret));
    assert.equal((await fetch(`http://127.0.0.1:${port}/`)).status, 404);
    await fetch(`http://127.0.0.1:${port}/plot`, { method: "POST", body: JSON.stringify({ k: q.plotSecret, e: "1", n: 1 }) }); await until(() => existsSync(d + "/run/state.json"), 8000);
    assert.match((await go("status"))[1], /tunnel +connected[\s\S]*0\.2 posts a second/); assert.match((await go("start"))[1], /is running/);
    const pid = +readFileSync(d + "/run/pid", "utf8"), t = +readFileSync(d + "/tunnelpid", "utf8"); process.kill(t, "SIGKILL"); await until(() => +readFileSync(d + "/tunnelpid", "utf8") !== t, 6000);        // it is started again
    assert.match((await go("stop"))[1], /Stopped/); assert.ok(gone(pid)); await until(() => gone(+readFileSync(d + "/tunnelpid", "utf8"))); assert.match((await go("status"))[1], /not running/);
    assert.match((await go("service"))[1], /Nothing is turned on yet/);
  } finally { await go("stop"); rmSync(d, { recursive: true, force: true }); }
});
