// A day in fast time: 20 posts a second, 12 players who run about, turn, talk, die, leave and come back, a relay
// that is started anew at noon and a minute without posts at six. Usage: node --expose-gc test/day.mjs [hours]
import assert from "node:assert/strict";
import { setting } from "./help.mjs";

const HOURS = +(process.argv[2] ?? 24), PLAYERS = 12, t = setting(), browsers = new Map(), max = {};
let messages = 0, bytes = 0, codes = 0, resumed = 0, joins = 0, unheard = 0, pieces = 0; const piece = new Uint8Array(80);
const heads = {}, start = performance.now(), used = process.cpuUsage();
t.all.push = () => 0;
function join(id) {
  codes++; joins++; t.at[id] ??= [Math.random() * 60, 64, Math.random() * 60, 0, 20]; heads[id] = [Math.random() * 360, 0];
  connect(id, (s, b) => { t.room.message(s, '{"t":"new"}', t.now); assert.deepEqual(t.post({ c: [[b.code, id]] }).no, []); });
}
function connect(id, enter) {
  const b = { ids: new Set(), hear: 0, open: true };
  b.s = t.room.open(id, (m) => { messages++; bytes += 60; if (m.t === "code") b.code = m.code; if (m.t === "hear") b.ids = new Set(Object.keys(m.l)); }, () => { b.open = false; }, t.now, (d) => { pieces++; if (!b.ids.has(Buffer.from(d.buffer, 0, 6).toString("hex"))) unheard++; });
  enter(b.s, b); browsers.set(id, b); assert.ok(b.open);
}
for (let i = 1; i <= PLAYERS; i++) join(String(i));
const mem = [], total = HOURS * 72000;
for (let k = 1; k <= total; k++) {
  t.now += 50;
  for (const id in t.at) { const q = t.at[id], h = heads[id]; if (Math.random() < .02) h[1] = Math.random() * 30 - 15; h[0] += h[1]; q[3] = h[0] % 360; q[0] += -Math.sin(h[0] / 57.3) * .28; q[2] += Math.cos(h[0] / 57.3) * .28; q[0] = Math.max(0, Math.min(120, q[0])); q[2] = Math.max(0, Math.min(120, q[2])); }
  const silent = k > total / 4 && k <= total / 4 + 1800;
  const { ask, every } = silent ? { ask: [], every: 1 } : t.post(); assert.equal(every, 1);
  if (ask.length) t.post({ w: [...ask, Math.random() < .3 ? 1 : 0] }), t.room.posts--;
  if (k % 20 === 0) t.room.tick(t.now);
  for (const id of [k >> 7, (k >> 8) + 5, (k >> 9) + 8]) { const b = browsers.get(String(1 + id % PLAYERS)); if (b.open) t.room.voice(b.s, piece, t.now); }        // three talk at a time
  if (silent && k === total / 4 + 1200) assert.ok([...browsers.values()].some((b) => b.ids.size), "a minute without the plot: still talking");
  if (silent && k === total / 4 + 1700) assert.equal(t.room.sessions.size, PLAYERS);          // then silent, but still there
  if (k % 6000 === 0) { const id = String(1 + Math.random() * PLAYERS | 0); delete t.at[id]; for (let i = 0; i < 80; i++) { t.now += 50; t.post(); if (i % 20 === 0) t.room.tick(t.now); } assert.ok(!browsers.get(id).open, "who left is let go"); join(id); for (let i = 0; i < 3; i++) { codes++; const s = t.room.open("n" + i, () => {}, () => {}, t.now); t.room.message(s, '{"t":"new"}', t.now); t.post({ c: [["wrong" + i, String(100 + i)]] }); } }
  if (k === total / 2) { const old = t.room; t.room = setting({ now: t.now }).room; t.room.hooks.ready = (s) => t.room.admit(s, t.now); t.room.posts = old.posts; for (const id of browsers.keys()) connect(id, (s) => { resumed++; t.room.enter(s, id, t.now); }); }
  for (const [n, v] of [["codes", t.room.codes.size], ["pairs", t.room.links.size], ["sessions", t.room.sessions.size], ["waiting", t.room.waiting.size]]) max[n] = Math.max(max[n] ?? 0, v);
  if (k % (total / 8) === 0) { globalThis.gc?.(); mem.push(+(process.memoryUsage().heapUsed / 1e6).toFixed(1)); }
}
const cpu = process.cpuUsage(used), s = (cpu.user + cpu.system) / 1e6;
assert.equal(t.room.sessions.size, PLAYERS); assert.ok(max.codes < 40 && max.pairs <= 66); assert.equal(unheard, 0); assert.ok(pieces > total); assert.equal(resumed, PLAYERS);
if (globalThis.gc) assert.ok(mem.at(-1) - mem[1] < 5, "memory grows: " + mem);
console.log(`${HOURS} hours: ${t.room.posts} posts, ${pieces} pieces of voices and ${messages} messages to browsers (${(messages / HOURS / 3600 / PLAYERS).toFixed(1)} a second each), ${joins} joins, ${codes} codes made, at most at once: ${JSON.stringify(max)}
heap in MB, eight times over the day: ${mem.join(" ")}
${s.toFixed(0)} s of processor time for it, ${(s / HOURS / 36).toFixed(2)}% of one processor (without network)`);
