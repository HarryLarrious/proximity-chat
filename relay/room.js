// Who is connected, who is near whom, and what each may know. In memory only, and no calls to any platform.
//
// The plot calls a player by a number it made up, and says once which Minecraft account that is: for the list of who is
// connected (relay.js), which has names and faces but nothing of where anybody is. About the voices a browser learns
// even less: for each voice in earshot a random id made for that pair, loudness, side and muffling. A voice goes only to those
// who hear it: from here to there, kept nowhere.
import { distance, hearing } from "./hearing.js";

const ID = /^\d{1,12}$/, UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export const RULES = {
  codeLife: 180e3,        // ms from the code on the page to @voice in the game
  joinWithin: 10e3,       // an open socket that asks for none
  link: 1.15, drop: 1.4,  // times the hearing distance: a pair is made before it is audible, and let go later
  hold: 3e3,              // and not before this long out there
  soon: 20, idle: 60,     // ticks between posts while fewer than two are connected: somebody has just come, nobody has
  fadeFrom: 6e3, fadeTo: 66e3,      // no posts: loudness stays, then goes down to nothing, and the pairs are taken apart
  gone: 2e3,              // connected, but no longer in the plot's posts
  unseen: 30e3,           // connected, but never was
  quiet: 600e3,           // no posts for so long: everybody is let go
  most: 40, waiting: 200, perAddress: 4,
  messageMost: 1000,
  clipMost: 500, clips: 55, clipBurst: 60,          // a voice: bytes in a piece of 20 ms, pieces a second and at once
};
const random = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, "0")).join("");
const pair = (a, b) => a < b ? a + "|" + b : b + "|" + a;
const number = (x) => typeof x === "number" && Number.isFinite(x) && Math.abs(x) < 1e6;
const row = (q) => Array.isArray(q) && q.length === 6 && ID.test(q[0]) && number(q[1]) && number(q[2]) && number(q[3]) && number(q[4]) && number(q[5]);

export class Room {
  /** hooks.ready(s) is called for somebody let in, and has to call admit(s) when s may have peers; hooks.left(s) after. */
  constructor({ hear = 48, hooks = {}, now = 0 } = {}) {
    this.hear = hear; this.hooks = hooks;
    this.codes = new Map();       // code -> { s, id, until }: shown by the browser s, typed in the game by id
    this.people = new Map();      // id -> { x, y, z, yaw, alive }
    this.sessions = new Map();    // id -> socket's record, let in
    this.waiting = new Set();     // and not yet
    this.links = new Map();       // "a|b" -> { id, raw, key, a, b, outside, shut, looked, toA, toB }: a pair; toA: a hears b
    this.era = this.eraBefore = null; this.seq = 0; this.postAt = now; this.posts = this.missed = 0;
    this.pace = { every: 1, way: 1 };     // once two are connected: ticks between posts; way 1: the plot asks for every answer. Of posts
                                          // whose answer it does not ask for, DiamondFire loses most (seen 2026-12-24)
    this.bad = [0, 0];            // what the plot says went wrong on its side
  }

  // ---------------------------------------------------------------- the plot
  /** { e: which run of the plot's loop, n: count, p: [[id, x, y, z, yaw, health]], c: [[code, id]] typed in the game, w: [id, id, 1 if walled], i: [[id, uuid]] }
   * Posts overtake each other: an older one only gets the answer. Returns null for nonsense. */
  plot(b, now) {
    if (!b || typeof b !== "object" || !Number.isSafeInteger(b.n) || !["string", "number"].includes(typeof b.e)) return null;
    const p = b.p ?? [], c = b.c ?? [], w = b.w ?? [], i = b.i ?? [];
    if (![p, c, w, i].every(Array.isArray) || p.length > 100 || c.length > 100 || i.length > 100 || !p.every(row)) return null;
    if (!c.every((q) => Array.isArray(q) && typeof q[0] === "string" && q[0].length <= 40 && ID.test(q[1]))) return null;
    this.posts++; if (Array.isArray(b.x) && b.x.length === 2 && b.x.every(number)) this.bad = b.x;
    const no = c.filter(([code, id]) => !this.claim(code, String(id), now)).map((q) => q[0]);      // sent again until answered, so from any post
    for (const q of i) { const s = Array.isArray(q) && this.sessions.get(String(q[0])); if (s && !s.uuid && UUID.test(q[1])) { s.uuid = q[1]; this.hooks.known?.(s); } }
    if (b.e !== this.era && b.e !== this.eraBefore) { this.eraBefore = this.era; this.era = b.e; this.seq = b.n - 1; }
    if (b.e === this.era && b.n > this.seq) {
      this.missed += b.n - this.seq - 1; this.seq = b.n; this.postAt = now;
      this.people = new Map(); for (const [id, x, y, z, yaw, health] of p) this.people.set(String(id), { x, y, z, yaw, alive: health > 0 });
      const l = w.length === 3 && this.links.get(pair(String(w[0]), String(w[1]))); if (l) { l.shut = w[2] === 1; l.looked = now; }
      this.move(now);
    } else if (b.e === this.era) this.missed--;                            // late, not lost
    return { e: b.e, n: this.seq, on: [...this.sessions.keys()], every: this.every(now), ask: this.ask(), no, yes: c.map((q) => q[0]).filter((x) => !no.includes(x)), way: this.pace.way, who: [...this.sessions.values()].filter((s) => !s.uuid).map((s) => s.id).slice(0, 10) };
  }

  /** That player has typed the code: the browser showing it is his. True also when it already was, as posts repeat it. */
  claim(code, id, now) {
    const c = this.codes.get(code);
    if (!c || c.until < now) return false;
    if (c.id) return c.id === id;
    if (!this.enter(c.s, id, now)) return false;
    c.id = id; c.s = null;
    return true;
  }

  /** Ticks to the next post: every one as soon as two are connected. */
  every(now) {
    if (this.sessions.size >= 2 || this.pace.always) return this.pace.every;       // always: to measure with nobody connected
    for (const id of this.sessions.keys()) if (!this.people.has(id)) return RULES.soon;
    return RULES.idle;
  }

  /** The pair in earshot whose wall was looked for longest ago. */
  ask() {
    let best = null;
    for (const l of this.links.values()) if (l.near && (!best || l.looked < best.looked)) best = l;
    return best ? [best.a, best.b] : [];
  }

  // ---------------------------------------------------------------- pairs
  move(now) {
    const on = [];
    for (const s of this.sessions.values()) {
      const at = this.people.get(s.id);
      if (at) { s.seen = true; s.lostAt = 0; } else if (s.seen) s.lostAt ||= now;
      if (s.ready) on.push([s, at]);
    }
    for (let i = 1; i < on.length; i++) for (let j = 0; j < i; j++) {
      const [a, pa] = on[i], [b, pb] = on[j], d = pa && pb ? distance(pa, pb) : Infinity;
      const l = this.links.get(pair(a.id, b.id));
      if (l) {
        l.near = d < this.hear;
        if (d <= this.hear * RULES.drop) l.outside = 0;
        else if (now - (l.outside ||= now) >= RULES.hold) this.unlink(l);
      } else if (d <= this.hear * RULES.link) {
        const id = random(6), q = { id, raw: id.match(/../g).map((x) => parseInt(x, 16)), key: pair(a.id, b.id), a: a.id, b: b.id, outside: 0, near: d < this.hear, shut: false, looked: 0, toA: false, toB: false };
        this.links.set(q.key, q);
      }
    }
    this.sound();
  }

  unlink(l) {
    this.links.delete(l.key);
    for (const id of [l.a, l.b]) this.sessions.get(id)?.send({ t: "gone", p: l.id });
  }

  /** Tells each what it hears now, if that has changed: { pair's id: [gain, pan, muffle] }. Whoever is not in it is silent. */
  sound(fade = 1) {
    const out = new Map();
    for (const l of this.links.values()) {
      const a = this.people.get(l.a), b = this.people.get(l.b);
      l.toA = l.toB = false;
      if (!a || !b) continue;
      for (const [me, from, to] of [[l.a, b, a], [l.b, a, b]]) {
        const h = hearing(to, from, l.shut, this.hear);
        if (!h) continue;
        if (me === l.a) l.toA = true; else l.toB = true;
        if (fade < 1) h[0] = Math.round(h[0] * fade * 200) / 200;
        const q = out.get(me); if (q) q[l.id] = h; else out.set(me, { [l.id]: h });
      }
    }
    for (const s of this.sessions.values()) if (s.ready) {
      const l = out.get(s.id) ?? {}, text = JSON.stringify(l);
      if (text !== s.said) { s.said = text; s.send({ t: "hear", l }); }
    }
  }

  /** A piece of somebody's voice, to everybody who hears him now: 6 bytes for the pair's id, then what he sent, which is
   * 1 at the start of a word, else 0, and 20 ms of Opus. */
  voice(s, piece, now) {
    if (s.over || !s.ready) return;
    s.clips = Math.min(RULES.clipBurst, s.clips + (now - s.clipAt) / 1000 * RULES.clips); s.clipAt = now;
    if (piece.length < 2 || piece.length > RULES.clipMost || piece[0] > 1) return this.end(s, "rules");
    if (s.clips < 1) return;                                               // too many: the rest is lost
    s.clips--; s.talked = (s.talked ?? 0) + 1;
    for (const l of this.links.values()) {
      const to = l.a === s.id && l.toB ? l.b : l.b === s.id && l.toA ? l.a : null;
      if (!to) continue;
      const out = new Uint8Array(6 + piece.length); out.set(l.raw); out.set(piece, 6);
      const who = this.sessions.get(to); if (who) { who.play(out); who.heard = (who.heard ?? 0) + 1; }
    }
  }

  /** For ./voice status: one line for each who is connected, without saying who. Pieces of voices sent and got, how many are in earshot. */
  lines() {
    return [...this.sessions.values()].map((s) => {
      const at = this.people.get(s.id); let near = 0, best = Infinity;
      for (const o of this.sessions.values()) if (o !== s && at && this.people.has(o.id)) { const d = distance(at, this.people.get(o.id)); if (d < best) best = d; }
      for (const l of this.links.values()) if ((l.a === s.id && l.toA) || (l.b === s.id && l.toB)) near++;
      return { sent: s.talked ?? 0, got: s.heard ?? 0, near, best: Number.isFinite(best) ? Math.round(best) : null, onPlot: !!at, alive: !!at?.alive };
    });
  }

  // ---------------------------------------------------------------- browsers
  /** `send` takes an object, `play` a piece of a voice, `shut` ends the connection. Returns its record, or null when there is no room. */
  open(address, send, shut, now, play = () => {}) {
    let same = 0; for (const s of this.waiting) if (s.address === address) same++;
    if (this.waiting.size >= RULES.waiting || same >= RULES.perAddress) return null;
    const s = { id: null, address, send, play, shut, born: now, ready: false, seen: false, lostAt: 0, said: "{}", clips: RULES.clipBurst, clipAt: now, asked: false, code: null, over: false };
    this.waiting.add(s);
    return s;
  }

  /** A browser's message. Returns a pass if it shows one: the caller checks it and calls enter or end. */
  message(s, text, now) {
    if (s.over) return;
    if (s.id || typeof text !== "string" || text.length > RULES.messageMost) return this.end(s, "rules");
    let m; try { m = JSON.parse(text); } catch { return this.end(s, "rules"); }
    if (!m || typeof m !== "object") return this.end(s, "rules");
    if (s.asked) return;                                                   // one try
    s.asked = true;
    if (m.t === "back" && typeof m.pass === "string") return m.pass;
    if (m.t !== "new") return this.end(s, "rules");
    do s.code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1e6).padStart(6, "0"); while (this.codes.has(s.code));
    this.codes.set(s.code, { s, id: null, until: now + RULES.codeLife });
    s.send({ t: "code", code: s.code });
  }

  /** Lets a socket in as that player. */
  enter(s, id, now) {
    if (s.over || s.id) return false;
    if (this.sessions.size >= RULES.most && !this.sessions.has(id)) { this.end(s, "full"); return false; }
    const old = this.sessions.get(id); if (old) this.end(old, "elsewhere");
    this.waiting.delete(s); s.id = id; s.address = null; s.born = now;
    this.sessions.set(id, s);
    this.hooks.ready?.(s);
    return true;
  }

  admit(s, now) {
    if (s.over) return;
    s.ready = true;
    if (now - this.postAt < RULES.fadeFrom) this.move(now);
  }

  /** `why` is all a browser is told. */
  end(s, why) {
    if (s.over) return;
    s.over = true;
    this.waiting.delete(s);
    if (s.code && !this.codes.get(s.code)?.id) this.codes.delete(s.code);
    if (s.id && this.sessions.get(s.id) === s) {
      for (const l of [...this.links.values()]) if (l.a === s.id || l.b === s.id) this.unlink(l);
      this.sessions.delete(s.id);
      this.hooks.left?.(s);
    }
    if (why) s.send({ t: "bye", why });
    s.shut();
  }

  /** Once a second. */
  tick(now) {
    const silent = now - this.postAt;
    for (const [k, c] of this.codes) if (c.until < now) this.codes.delete(k);
    for (const s of [...this.waiting]) if (s.code ? !this.codes.has(s.code) : now - s.born > RULES.joinWithin) this.end(s, "late");
    for (const s of [...this.sessions.values()]) {
      if (silent > RULES.quiet && now - s.born > RULES.quiet) this.end(s, "plot");
      else if (silent < RULES.fadeFrom && (s.lostAt ? now - s.lostAt > RULES.gone : !s.seen && now - s.born > RULES.unseen)) this.end(s, "left");
    }
    if (silent >= RULES.fadeTo) for (const l of [...this.links.values()]) this.unlink(l);
    else if (silent >= RULES.fadeFrom) this.sound((RULES.fadeTo - silent) / (RULES.fadeTo - RULES.fadeFrom));
  }
}
