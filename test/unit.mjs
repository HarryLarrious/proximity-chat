import test from "node:test";
import assert from "node:assert/strict";
import { hearing, loudness, side } from "../relay/hearing.js";
import { cleanCandidate, cleanSignal } from "../relay/signal.js";
import { Relay } from "../relay/relay.js";
import { RELAYED, sdp, SECRET, setting } from "./help.mjs";

const at = (x, z, yaw = 0, y = 64, alive = true) => ({ x, y, z, yaw, alive });

test("loudness: full near by, half at twice the distance, smoothly nothing at the edge", () => {
  assert.equal(loudness(0, 48), 1); assert.equal(loudness(2, 48), 1);
  assert.ok(Math.abs(loudness(8, 48) / loudness(16, 48) - 2) < 1e-9);
  assert.equal(loudness(48, 48), 0); assert.equal(loudness(500, 48), 0);
  let before = 1; for (let d = 0; d <= 48; d += .1) { const g = loudness(d, 48); assert.ok(g <= before && before - g < .06, `at ${d}`); before = g; }
  assert.ok(loudness(47, 48) < .001);
});

test("sides: Minecraft's yaw, and looking around", () => {
  // yaw 0 looks along +z; then -x is to the right
  assert.ok(side(at(0, 0, 0), at(-10, 0)) > .9); assert.ok(side(at(0, 0, 0), at(10, 0)) < -.9);
  assert.ok(Math.abs(side(at(0, 0, 0), at(0, 10))) < 1e-9); assert.ok(Math.abs(side(at(0, 0, 0), at(0, -10))) < 1e-9);
  assert.ok(side(at(0, 0, 90), at(0, -10)) > .9);       // looks along -x: north is to the right
  assert.ok(side(at(0, 0, -90), at(0, -10)) < -.9); assert.ok(side(at(0, 0, 180), at(10, 0)) > .9);
  let before = side(at(0, 0, -360), at(7, 3));
  for (let a = -360; a <= 360; a++) { const s = side(at(0, 0, a), at(7, 3)); assert.ok(Math.abs(s - before) < .02); before = s; }
  assert.ok(Math.abs(side(at(0, 0), at(.1, 0))) < .2);  // on top of each other: in the middle
  assert.ok(Math.abs(side(at(0, 0), at(1, 0, 0, 90))) < .1);    // far above
});

test("what is heard: farther, behind and behind a wall is duller; the dead are silent", () => {
  const me = at(0, 0), near = hearing(me, at(0, 5), false, 48), far = hearing(me, at(0, 40), false, 48);
  assert.ok(near[0] > far[0] && near[2] < far[2]);
  const wall = hearing(me, at(0, 5), true, 48); assert.ok(wall[0] < near[0] && wall[2] > near[2] + .3);
  assert.ok(hearing(me, at(0, -5), false, 48)[2] > near[2]);
  assert.equal(hearing(me, at(0, 5, 0, 64, false), false, 48), null); assert.equal(hearing(me, at(0, 48), false, 48), null);
});

test("codes: made for a browser, one use, three minutes, no guessing", () => {
  const t = setting(); t.at["7"] = [0, 64, 0, 0, 20];
  const show = () => { const b = t.browser(); b.say({ t: "new" }); return [b, b.last("code").code]; }, type = (c, id) => t.post({ c: [[c, id]] }).no;
  const [a, ca] = show(); assert.match(ca, /^\d{6}$/); assert.ok(a.open && !a.s.ready && !a.s.id); assert.deepEqual(a.got.map((m) => m.t), ["code"]);
  const wrong = ca === "000000" ? "000001" : "000000"; assert.deepEqual(type(wrong, "7"), [wrong]); assert.deepEqual(type("", "7"), [""]); assert.deepEqual(type("__proto__", "7"), ["__proto__"]); assert.ok(!a.s.ready);
  assert.deepEqual(type(ca, "7"), []); assert.ok(a.open && a.s.ready && a.s.id === "7");
  assert.deepEqual(type(ca, "7"), []); assert.equal(t.room.sessions.size, 1); assert.ok(a.open);                // the plot repeats it
  assert.deepEqual(type(ca, "8"), [ca]); assert.equal(a.s.id, "7");                                               // somebody else types it too
  a.say({ t: "new" }); assert.equal(a.last("bye").why, "rules"); assert.deepEqual(type(ca, "8"), [ca]);
  const [b, cb] = show(); t.now += 180001; assert.deepEqual(type(cb, "7"), [cb]); t.room.tick(t.now); assert.equal(b.last("bye").why, "late"); assert.equal(t.room.codes.size, 0);
  const [c, cc] = show(); t.room.end(c.s); assert.deepEqual(type(cc, "7"), [cc]); assert.equal(t.room.codes.size, 0);            // the page was closed
  const [d, cd] = show(), [e, ce] = show(); assert.notEqual(cd, ce); type(cd, "7"); type(ce, "7"); assert.equal(d.last("bye").why, "elsewhere"); assert.ok(e.open); assert.equal(t.room.sessions.size, 1);
  const f = t.browser(); f.say({ t: "join", code: ce }); assert.equal(f.open, false);
  const g = t.browser(); g.say({ t: "new" }); g.say({ t: "new" }); assert.equal(g.got.length, 1);                 // one each
});

test("pairs: only near ones, and no flapping at the edge", () => {
  const t = setting(), a = t.join("1", 0), b = t.join("2", 300);
  assert.equal(a.last("peer"), undefined);
  t.at["2"][0] = 54; t.post(); assert.equal(a.last("peer").p, b.last("peer").p); assert.notEqual(a.last("peer").call, b.last("peer").call);
  assert.deepEqual(a.hears(), []);                                    // connected, not yet audible
  const n = t.all.length; for (let i = 0; i < 200; i++) { t.at["2"][0] = i % 2 ? 60 : 50; t.now += 50; t.post(); } assert.equal(t.all.length, n);
  t.at["2"][0] = 70; t.pass(2000); assert.equal(a.last("gone"), undefined); t.pass(1500); assert.equal(a.last("gone").p, a.last("peer").p); assert.ok(b.last("gone"));
  const old = a.last("peer").p; t.at["2"][0] = 20; t.post(); assert.notEqual(a.last("peer").p, old);        // a new id each time
});

test("every post counts: a step or a turn is heard at once", () => {
  const t = setting(), a = t.join("1", 0), b = t.join("2", 10);
  assert.ok(a.hears()[0][1] < -.8);
  t.at["1"][3] = 180; t.post(); assert.ok(a.hears()[0][1] > .8);
  const g = a.hears()[0][0]; t.at["2"][0] = 20; t.post(); assert.ok(a.hears()[0][0] < g);
  t.at["2"][4] = 0; t.post(); assert.deepEqual(a.hears(), []); assert.equal(b.hears().length, 1);          // dead: silent, but hears
  t.at["2"][4] = 20; t.post(); assert.equal(a.hears().length, 1);
  const n = a.got.length; t.post(); assert.equal(a.got.length, n);                                          // nothing new: nothing sent
});

test("walls: asked for in turn, and heard", () => {
  const t = setting(), a = t.join("1", 0); t.join("2", 10); t.join("3", 0, 10); t.at["4"] = [9, 64, 9, 0, 20];
  const seen = new Set(), clear = a.hears().map((h) => h[0]);
  for (let i = 0; i < 3; i++) { t.now += 50; const { ask } = t.post(); assert.equal(ask.length, 2); seen.add(ask.join()); t.now += 50; t.post({ w: [...ask, 1] }); }
  assert.equal(seen.size, 3); assert.ok(a.hears().every((h, i) => h[0] < clear[i] * .6));
});

test("how often the plot is told to post", () => {
  const t = setting(); assert.equal(t.post().every, 60);
  const b = t.browser(); b.say({ t: "new" }); assert.equal(t.post().every, 60); assert.equal(t.post({ c: [[b.last("code").code, "9"]] }).every, 20); t.room.end(b.s); assert.equal(t.post().every, 60);
  t.join("1", 0); assert.equal(t.post().every, 60); t.join("2", 900); assert.equal(t.post().every, 1);
});

test("posts that overtake each other, a loop that starts anew, and nonsense", () => {
  const t = setting(), a = t.join("1", 0); t.join("2", 10); const g = a.hears()[0][0];
  const p = (x) => [["1", 0, 64, 0, 0, 20], ["2", x, 64, 0, 0, 20]];
  assert.equal(t.room.plot({ e: "1", n: t.n - 1, p: p(40) }, t.now).n, t.n); assert.equal(a.hears()[0][0], g);
  t.room.plot({ e: "2", n: 1, p: p(30) }, t.now); assert.ok(a.hears()[0][0] < g);
  t.room.plot({ e: "1", n: 9999, p: p(3) }, t.now); assert.ok(a.hears()[0][0] < g);                         // the old one, late
  assert.equal(t.room.plot({ e: "2", n: 5e6, p: p(30) }, t.now).n, 5e6); t.room.seq = 1;                    // three days at 20 a second
  for (const b of [null, 1, [], {}, { e: 1 }, { e: "1", n: "x" }, { e: "2", n: 5, p: [["1", 0]] }, { e: "2", n: 5, p: [["1", 0, NaN, 0, 0, 0]] }, { e: "2", n: 5, p: [["1", 0, "7", 0, 0, 0]] },
    { e: "2", n: 5, p: [["__proto__", 0, 0, 0, 0, 0]] }, { e: "2", n: 5, c: [[123456, "1"]] }, { e: "2", n: 5, c: [["9".repeat(41), "1"]] }, { e: "2", n: 5, c: [["123456", "x"]] }, { e: "2", n: 5, p: Array(101).fill(p(1)[0]) }]) assert.equal(t.room.plot(b, t.now), null, JSON.stringify(b));
});

test("leaving the plot ends it; never coming does too", () => {
  const t = setting(), a = t.join("1", 0), b = t.join("2", 10);
  delete t.at["2"]; t.pass(1000); assert.ok(b.open); assert.deepEqual(a.hears(), []); t.pass(3000);
  assert.equal(b.last("bye").why, "left"); assert.ok(!b.open && a.open && a.last("gone")); assert.equal(t.room.links.size, 0); assert.equal(t.room.byId.size, 0);
  const c = t.join("5", 0); c.s.seen = false; delete t.at["5"]; t.pass(29e3); assert.ok(c.open); t.pass(3000); assert.equal(c.last("bye").why, "left");
});

test("the plot goes quiet: voices stay, fade out within a minute, and come back by themselves", () => {
  const t = setting(), a = t.join("1", 0), b = t.join("2", 4), g = a.hears()[0][0];
  const quiet = (s) => { for (let i = 0; i < s; i++) { t.now += 1000; t.room.tick(t.now); } };
  quiet(5); assert.equal(a.hears()[0][0], g);
  let before = g; for (let i = 0; i < 60; i++) { quiet(1); const h = a.hears()[0]?.[0] ?? 0; assert.ok(h <= before && before - h < .02); before = h; }
  assert.ok(before < .02); quiet(5); assert.ok(a.last("gone") && b.last("gone")); assert.ok(a.open && b.open);
  t.era = "2"; t.n = 0; t.pass(1000); assert.equal(a.hears()[0][0], g);
  quiet(700); assert.equal(a.last("bye").why, "plot"); assert.equal(t.room.sessions.size, 0);
});

test("hostile browsers", () => {
  const t = setting(), a = t.join("1", 0), b = t.join("2", 10); t.join("3", 500); const p = a.last("peer").p;
  const s = (m) => { const x = t.join("4", 505); const n = b.got.length; x.say(m); return [x, b.got.length - n]; };
  assert.deepEqual(s({ t: "sig", p, d: { type: "offer", sdp: sdp([RELAYED]) } })[1], 0);                     // not his pair
  for (const m of ["", "x", "[]", "null", "1", "{}", '{"t":"hear"}', '{"t":"sig"}', "y".repeat(14001), "[".repeat(9000)]) { const [x, n] = s(m); assert.ok(!x.open, m.slice(0, 20)); assert.equal(n, 0); }
  { const x = t.join("4", 505); t.room.message(x.s, null, t.now); assert.ok(!x.open); }                      // binary
  { const x = t.join("4", 505); for (let i = 0; i < 100; i++) x.say({ t: "sig", p: "0" }); assert.equal(x.last("bye").why, "rules"); }
  for (let i = 0; i < 4; i++) assert.ok(t.browser("one").s); assert.equal(t.browser("one").s, null);
  for (let i = 0; i < 250; i++) t.browser("n" + i); assert.equal(t.room.waiting.size, 200);
  t.now += 11e3; t.post(); t.room.tick(t.now); assert.equal(t.room.waiting.size, 0);
});

test("signalling: no address but the relay's gets through", () => {
  const HOME = "203.0.113.9";
  const d = cleanSignal({ type: "offer", extra: HOME, sdp: sdp([RELAYED, `candidate:2 1 udp 2122260223 ${HOME} 5000 typ host`, `candidate:3 1 udp 1686052607 ${HOME} 5000 typ srflx raddr 192.168.0.9 rport 5000`, "candidate:4 1 udp 1 abc.local 5000 typ host"], [`a=x-secret:${HOME}`, "b=AS:30", `a=ssrc:5 cname:abc`]) });
  assert.ok(!JSON.stringify(d).includes(HOME) && !JSON.stringify(d).includes("192.168") && !JSON.stringify(d).includes(".local") && !d.sdp.includes("my pc"));
  assert.equal(d.sdp.match(/a=candidate/g).length, 1); assert.ok(d.sdp.includes("198.51.100.7 55555 typ relay raddr 0.0.0.0 rport 0")); assert.ok(d.sdp.includes("a=ice-pwd:")); assert.deepEqual(Object.keys(d), ["type", "sdp"]);
  assert.equal(cleanCandidate("candidate:1 1 udp 1 1.2.3.4 5 typ host typ relay"), null); assert.equal(cleanCandidate(RELAYED + "\r\na=x"), null);
  for (const bad of [null, 5, {}, { type: "offer" }, { type: "rollback", sdp: sdp() }, { type: "offer", sdp: "x".repeat(20000) }, { type: "offer", sdp: sdp([], ["m=video 9 UDP/TLS/RTP/SAVPF 96"]) },
    { type: "offer", sdp: sdp([], ["m=application 9 UDP/DTLS/SCTP webrtc-datachannel"]) }, { type: "offer", sdp: sdp().replace("audio", "video") }, { type: "offer", sdp: sdp() + "é" }]) assert.equal(cleanSignal(bad), null);
  const t = setting(), a = t.join("1", 0), b = t.join("2", 10);
  a.say({ t: "sig", p: a.last("peer").p, d: { type: "offer", sdp: sdp([RELAYED]) }, from: "1" }); assert.deepEqual(Object.keys(b.last("sig")), ["t", "p", "d"]);
});

test("no browser is ever told a place, a player's number, a distance or how many there are", () => {
  const t = setting(), ids = ["111111111111", "222222222222", "333333333333", "444444444444"], b = ids.map((id, i) => t.join(id, 1234.567 + 9 * i, 765.432, 77.7));
  for (let i = 0; i < 400; i++) { for (const id of ids) { t.at[id][0] += Math.random() * 4 - 2; t.at[id][3] += 9; } t.now += 50; t.post(); }
  b[0].say({ t: "sig", p: b[0].last("peer").p, d: { type: "offer", sdp: sdp([RELAYED]) } }); delete t.at[ids[3]]; t.pass(4000);
  assert.ok(t.all.length > 500);
  for (const m of t.all) {
    assert.ok(["code", "peer", "gone", "hear", "sig", "bye"].includes(m.t)); const text = JSON.stringify(m);
    for (const id of ids) assert.ok(!text.includes(id)); assert.ok(!/1[12]\d\d\.\d|76\d\.\d/.test(text), text);
    if (m.t === "hear") { assert.deepEqual(Object.keys(m), ["t", "l"]); for (const [k, h] of Object.entries(m.l)) { assert.match(k, /^[0-9a-f]{12}$/); assert.equal(h.length, 3); assert.ok(h[0] > 0 && h[0] <= 1 && Math.abs(h[1]) <= 1 && h[2] >= 0 && h[2] <= 1); } }
    if (m.t === "peer") assert.deepEqual(Object.keys(m), ["t", "p", "call"]);
  }
  t.at[ids[3]] = [9e3, 64, 0, 0, 20]; const far = t.join("555555555555", 9e3 + 200); t.pass(500); assert.deepEqual(far.got.map((m) => m.t), ["code"]);       // alone: not a word about the others
});

test("the relay round it: secret, passes, TURN, and a restart", async (q) => {
  const calls = []; let down = false; q.mock.method(globalThis, "fetch", async (url, o) => {
    calls.push([url, o]); if (down) throw new Error("down");
    return new Response(JSON.stringify({ iceServers: [{ urls: ["stun:x"] }, { urls: ["turn:x"], username: "u" + calls.length, credential: "c", home: "203.0.113.9" }] }), { status: 201 });
  });
  let now = 1e12; const make = () => new Relay({ hear: 48, page: "https://a.b", secrets: { plot: SECRET, turnId: "i", turnToken: "t" }, clock: () => now });
  const settle = () => new Promise((r) => setTimeout(r, 20));
  let r = make(), n = 0, all = {}; const post = (more) => r.post(JSON.stringify({ k: SECRET, e: "1", n: ++n, p: Object.entries(all).map(([i, x]) => [i, x, 64, 0, 0, 20]), ...more }));
  assert.equal((await r.post("{}"))[0], 401); assert.equal((await r.post(JSON.stringify({ k: SECRET.slice(1) + "x", e: "1", n: 1 })))[0], 401); assert.equal((await r.post(JSON.stringify({ k: [SECRET] })))[0], 401);
  assert.equal((await r.post("nope"))[0], 400); assert.equal((await r.post(JSON.stringify({ k: SECRET })))[0], 400); assert.equal((await r.post("x".repeat(16385)))[0], 413);
  assert.ok(r.welcome("https://a.b") && !r.welcome("https://a.b.c") && !r.welcome(undefined) && !r.welcome("null"));
  all = { 1: 0, 2: 5 };
  const open = () => { const b = { got: [], open: true }; b.c = r.connect("x", (m) => b.got.push(m), () => { b.open = false; }); b.last = (k) => b.got.filter((m) => m.t === k).at(-1); return b; };
  const a = open(), b = open(); const show = async (x) => { await x.c.message(JSON.stringify({ t: "new" })); return x.last("code").code; }; await post({ c: [[await show(a), "1"], [await show(b), "2"]] }); await settle(); await post();
  assert.deepEqual(a.last("ice").ice.map((x) => Object.keys(x)), [["urls", "username", "credential"]]); assert.ok(a.last("ice").first && a.last("peer") && a.last("hear"));
  assert.equal(JSON.parse(calls[0][1].body).ttl, 3600); now += 2701e3; await post(); r.second(); await settle(); assert.equal(a.last("ice").first, false); assert.equal(a.got.filter((m) => m.t === "ice").length, 2);
  // the relay is started anew and has forgotten everybody
  const pass = a.last("ice").pass; r = make(); n = 0;
  const back = async (p) => { const x = open(); await x.c.message(JSON.stringify({ t: "back", pass: p })); await settle(); return x; };
  const a2 = await back(pass), b2 = await back(b.last("ice").pass); await post({ e: "2" }); assert.ok(a2.last("peer") && b2.last("hear"));
  for (const bad of ["", pass + "0", pass.replace(/^1/, "2"), pass.replace(/\.(\d)/, (_, d) => "." + (+d + 1) % 10), "1." + (now + 1e6) + "." + "0".repeat(64)]) assert.equal((await back(bad)).open, false, bad);
  now += 24 * 3600e3 + 1; assert.equal((await back(pass)).last("bye").why, "code");
  down = true; const c = open(); await post({ e: "2", c: [[await show(c), "3"]] }); await settle(); assert.equal(c.last("bye").why, "turn");
  let ok = 0; for (let i = 0; i < 200; i++) ok += r.allowed("y"); assert.equal(ok, 80); assert.ok(r.allowed("z")); now += 1000; assert.ok(r.allowed("y")); now += 11e3; r.second(); assert.equal(r.seen.size, 0);
});
