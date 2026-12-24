// What the relay's Node process costs with 12 players next to each other, all moving, four of them talking, 20 posts a second for 30 seconds.
import { fork } from "node:child_process";
import { readFileSync } from "node:fs";
import WebSocket from "ws";
import { serve } from "../home/server.js";
import { SECRET } from "./help.mjs";

if (process.argv[2] === "child") {
  const s = await serve({ port: 0, hear: 48, page: "https://page.example", secret: SECRET });
  process.send(s.port);
} else {
  const N = +(process.argv[2] ?? 12), c = fork(import.meta.filename, ["child"]), socks = [], port = await new Promise((r) => c.once("message", r));
  const all = Array.from({ length: N }, (_, i) => [String(i + 1), 5 * (i % 4), 64, 5 * (i >> 2), 0, 20]); let n = 0, bytes = 0, got = 0, slow = [], sent = 0;
  const post = async (more = {}) => { const body = JSON.stringify({ k: SECRET, e: "1", n: ++n, p: all, c: [], w: [], ...more }), t = performance.now(); sent += body.length; await (await fetch(`http://127.0.0.1:${port}/plot`, { method: "POST", body })).text(); slow.push(performance.now() - t); };
  await Promise.all(all.map((_, i) => new Promise((r) => { const ws = new WebSocket(`ws://127.0.0.1:${port}/voice`, { origin: "https://page.example", headers: { "cf-connecting-ip": "a" + i } }); ws.on("open", () => ws.send('{"t":"new"}')); socks[i] = ws; ws.on("message", (d, binary) => { bytes += d.length + 4; got++; if (binary) return; const m = JSON.parse(d); if (m.t === "code") post({ c: [[m.code, all[i][0]]] }); if (m.t === "in") r(); }); })));
  const stat = () => { const f = readFileSync(`/proc/${c.pid}/stat`, "utf8").split(") ")[1].split(" "); return (+f[11] + +f[12]) / 100; };
  await new Promise((r) => setTimeout(r, 1000)); const t0 = Date.now(), c0 = stat(); bytes = got = sent = 0; slow = [];
  await new Promise((done) => { const t = setInterval(() => { for (const q of all) { q[1] += Math.random() * .6 - .3; q[4] = (q[4] + Math.random() * 20) % 360; } post(); for (const ws of socks.slice(0, 4)) for (let k = 0; k < 2.5; k++) ws.send(new Uint8Array(81)); if (Date.now() - t0 > 30e3) { clearInterval(t); done(); } }, 50); });
  const s = (Date.now() - t0) / 1000; slow.sort((a, b) => a - b);
  console.log(`${N} players, ${(slow.length / s).toFixed(1)} posts a second: ${((stat() - c0) / s * 100).toFixed(1)}% of one processor, ${(+/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${c.pid}/status`, "utf8"))[1] / 1024).toFixed(0)} MB; to the browsers ${(got / s / N).toFixed(1)} messages a second each, ${(bytes * 8 / s / 1e6).toFixed(2)} Mbit/s in all; from the plot ${(sent * 8 / s / 1e6).toFixed(2)} Mbit/s; a post is answered in ${slow[slow.length >> 1].toFixed(1)} ms, 99 of 100 in ${slow[Math.floor(slow.length * .99)].toFixed(1)}`);
  c.kill(); process.exit();
}
