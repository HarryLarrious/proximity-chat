// The same checks, over real HTTP and WebSockets, against both servers round the relay: the Node process and the Worker
// (wrangler dev, all on this computer, no login). Then what only the Node process has: its command, and the address it listens on.
import test from "node:test";
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { cpSync, chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { networkInterfaces, tmpdir } from "node:os";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import net from "node:net";
import WebSocket from "ws";
import { serve } from "../home/server.js";
import { settings, wrangler } from "../settings.mjs";
import { turnApi } from "./turn.mjs";
import { RELAYED, sdp, SECRET } from "./help.mjs";

const PAGE = "https://page.example", HERE = fileURLToPath(new URL("..", import.meta.url));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms = 5000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await f(); if (v) return v; await wait(20); } throw new Error("waited in vain for " + f); };
const free = () => new Promise((r) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => r(port)); }); });

async function common(base) {
  let n = 0; const all = { 1: [0, 64, 0, 0, 20], 2: [9, 64, 0, 0, 20] };
  const raw = (body, o = {}) => fetch(base + "/plot", { method: "POST", body, ...o });
  const post = async (more = {}, k = SECRET) => { const r = await raw(JSON.stringify({ k, e: "a", n: ++n, p: Object.entries(all).map(([i, q]) => [i, ...q]), c: [], w: [], ...more })); return [r.status, await r.json(), r]; };
  const open = (origin = PAGE, path = "/voice") => new Promise((done) => {
    const ws = new WebSocket(base.replace("http", "ws") + path, { origin }), b = { ws, got: [], open: true, status: 101 };
    ws.on("message", (d) => b.got.push(JSON.parse(d))); ws.on("close", () => { b.open = false; }); ws.on("error", () => {});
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
  await until(() => a.last("ice") && b.last("ice")); const told = (await post())[1]; assert.deepEqual(told.on.sort(), ["1", "2"]); assert.equal(told.every, 1);
  await until(() => a.last("hear") && b.last("peer")); assert.equal(Object.values(a.last("hear").l)[0][1] < -.8, true);
  a.say({ t: "sig", p: a.last("peer").p, d: { type: "offer", sdp: sdp([RELAYED, "candidate:2 1 udp 2122260223 203.0.113.9 5000 typ host"]) } });
  const s = await until(() => b.last("sig")); assert.ok(!JSON.stringify(s).includes("203.0.113.9") && s.d.sdp.includes("198.51.100.7"));
  all[1][3] = 180; await post(); await until(() => Object.values(a.last("hear").l)[0]?.[1] > .8);
  const big = await open(); big.say("x".repeat(20000)); await until(() => !big.open); const binary = await open(); binary.say(Buffer.from([1, 2])); await until(() => !binary.open);
  b.say("{nonsense"); await until(() => !b.open); assert.deepEqual((await post())[1].on, ["1"]);
  delete all[1]; for (let i = 0; i < 8 && a.open; i++) { await post(); await wait(500); } await until(() => !a.open); assert.equal(a.last("bye").why, "left");
  return { post, open, all, a };
}

test("the Node process", async () => {
  const api = await turnApi(), options = { port: 0, hear: 48, page: PAGE, secrets: { plot: SECRET, turnId: "id", turnToken: "token" }, turnApi: api.url };
  let s = await serve(options); const base = `http://127.0.0.1:${s.port}`;
  await common(base);
  assert.deepEqual(api.calls[0], ["POST", "/v1/turn/keys/id/credentials/generate-ice-servers", "Bearer token"]); assert.ok(api.calls.some((c) => c[1].endsWith("/u/revoke")));
  for (const q of Object.values(networkInterfaces()).flat().filter((i) => !i.internal && i.family === "IPv4")) {
    await assert.rejects(new Promise((ok, no) => net.connect(s.port, q.address, ok).on("error", no)), /ECONNREFUSED/);
  }
  const from = (ip) => fetch(base + "/plot", { method: "POST", body: "{}", headers: { "cf-connecting-ip": ip, "x-forwarded-for": String(Math.random()) } }).then((r) => r.status);
  const many = await Promise.all(Array.from({ length: 150 }, () => from("198.51.100.1"))); assert.ok(many.includes(429)); assert.equal(await from("198.51.100.2"), 401);
  s.close(); api.close();
});

test("the Worker", { timeout: 60e3 }, async () => {
  const api = await turnApi(), port = await free(), keep = mkdtempSync(tmpdir() + "/m4-voice-");
  // (with the address of a custom domain wrangler lets the Worker see that one, and it refuses the test's setting, as it should)
  writeFileSync(keep + "/wrangler.json", JSON.stringify({ ...wrangler({ ...settings(), relay: "m4-voice.x.workers.dev" }), main: HERE + "cloudflare/worker.js" }));
  const vars = { PLOT_SECRET: SECRET, TURN_KEY_ID: "id", TURN_KEY_TOKEN: "token", TURN_API: api.url, PAGE_ORIGIN: PAGE };
  const c = spawn(process.execPath, [HERE + "node_modules/wrangler/bin/wrangler.js", "dev", "--local", "--ip", "127.0.0.1", "--port", String(port), "--inspector-port", String(await free()), "--config", keep + "/wrangler.json", "--persist-to", keep, "--show-interactive-dev-session=false", ...Object.entries(vars).flatMap(([k, v]) => ["--var", `${k}:${v}`])],
    { env: { PATH: process.env.PATH, HOME: keep, WRANGLER_SEND_METRICS: "false", CI: "1" }, stdio: "pipe", detached: true });
  let log = ""; c.stdout.on("data", (d) => { log += d; }); c.stderr.on("data", (d) => { log += d; });
  try {
    await until(() => fetch(`http://127.0.0.1:${port}/`).then((r) => r.status === 404, () => false), 40e3).catch(() => { throw new Error(log); });
    await common(`http://127.0.0.1:${port}`);
  } finally { process.kill(-c.pid, "SIGKILL"); api.close(); rmSync(keep, { recursive: true, force: true }); }
});

test("the Worker's test setting does nothing but harm anywhere else", async () => {
  registerHooks({ resolve: (s, c, next) => s === "cloudflare:workers" ? { url: "data:text/javascript,export class DurableObject {}", shortCircuit: true } : next(s, c) });
  const { default: w } = await import("../cloudflare/worker.js"), env = { PLOT_SECRET: SECRET, TURN_KEY_ID: "i", TURN_KEY_TOKEN: "t", PAGE_ORIGIN: PAGE };
  const get = (host, e) => w.fetch(new Request(`https://${host}/`), e).then((r) => r.status);
  assert.equal(await get("m4-voice.x.workers.dev", env), 404); assert.equal(await get("m4-voice.x.workers.dev", { ...env, TURN_API: "http://127.0.0.1:1" }), 500); assert.equal(await get("localhost.evil.example", { ...env, TURN_API: "x" }), 500);
  assert.equal(await get("m4-voice.x.workers.dev", { ...env, PLOT_SECRET: "short" }), 503);
  const page = readFileSync(HERE + "voice.js", "utf8"); assert.equal(page.match(/iceTransportPolicy/g).length, 1); assert.ok(page.includes('iceTransportPolicy: "relay"') && !/localhost|127\.0|debug|location\.search/.test(page));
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
    const q = JSON.parse(readFileSync(d + "/secrets.json", "utf8")); assert.match(q.plotSecret, /^[0-9a-f]{64}$/); assert.match((await go("start"))[1], /turnKeyId is missing/);
    writeFileSync(d + "/secrets.json", JSON.stringify({ ...q, turnKeyId: "i".repeat(32), turnKeyToken: "t".repeat(64), tunnelToken: "T".repeat(90) }));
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
