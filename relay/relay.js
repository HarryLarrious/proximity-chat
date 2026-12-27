// The relay between the plot and the browsers, without the server round it: that is home/server.js. The voices go through
// here too. Nothing is stored, and nothing logged about anybody.
import { Room } from "./room.js";

export const POST_MOST = 16384;
const PASS = 24 * 3600e3;                            // how long a browser whose connection broke may come back
const RENEW = 3600e3;                                // how often it gets a new pass for that
const PROFILES = "https://sessionserver.mojang.com/session/minecraft/profile/", FRESH = 600e3, AGAIN = 60e3;     // names and skins: how long one is good, when to try again
const SKIN = /^https?:(\/\/textures\.minecraft\.net\/texture\/[0-9a-f]{20,80})$/;
const PER_SECOND = 100, BURST = 200;                 // requests from one address; a plot makes 20 a second, and several may share one

const enc = new TextEncoder();
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
/** Takes as long whatever is wrong. */
export async function same(a, b) {
  const [x, y] = (await Promise.all([a, b].map((s) => crypto.subtle.digest("SHA-256", enc.encode(s))))).map((q) => new Uint8Array(q));
  let off = 0; for (let i = 0; i < 32; i++) off |= x[i] ^ y[i];
  return off === 0;
}

export const HEADERS = { "content-type": "application/json", "cache-control": "no-store", "x-hypercube-response": "1" };     // the last: DiamondFire then takes one request a tick

export class Relay {
  /** secret: the plot's; page: the page's origin. */
  constructor({ hear, page, secret, profiles = PROFILES, clock = Date.now }) {
    Object.assign(this, { page, secret, profiles, clock });
    this.faces = new Map();                          // uuid -> { name, skin, at, tried }
    this.room = new Room({ hear, now: clock(), hooks: { ready: (s) => this.letIn(s), known: (s) => this.look(s.uuid) } });
    this.seen = new Map();                           // address -> [requests left, since]: only while it is asking
  }

  /** False: too many requests from there. */
  allowed(address) {
    const now = this.clock(), q = this.seen.get(address) ?? [BURST, now];
    q[0] = Math.min(BURST, q[0] + (now - q[1]) / 1000 * PER_SECOND); q[1] = now;
    if (!this.seen.has(address) && this.seen.size < 10000) this.seen.set(address, q);
    if (q[0] < 1) return false;
    q[0]--;
    return true;
  }

  /** The plot's post. Returns [status, answer]. */
  async post(text) {
    if (text === null || text.length > POST_MOST) return [413, { error: "too long" }];
    let b; try { b = JSON.parse(text); } catch { return [400, { error: "not JSON" }]; }
    if (typeof b?.k !== "string" || !await same(b.k, this.secret)) return [401, { error: "no" }];
    const answer = this.room.plot(b, this.clock());
    return answer ? [200, answer] : [400, { error: "not a post" }];
  }

  welcome(origin) { return origin === this.page; }

  /** A browser's socket. Returns { message(text), voice(bytes), closed() }, or null when there is no room. */
  connect(address, send, shut, play) {
    const s = this.room.open(address, send, shut, this.clock(), play);
    return s && {
      message: async (text) => {
        const pass = this.room.message(s, text, this.clock());
        if (pass === undefined) return;
        const id = await this.passed(pass);
        if (id) this.room.enter(s, id, this.clock()); else this.room.end(s, "code");
      },
      voice: (piece) => this.room.voice(s, piece, this.clock()),
      closed: () => this.room.end(s),
    };
  }

  /** To be called once a second. */
  second() {
    const now = this.clock();
    this.room.tick(now);
    for (const s of this.room.sessions.values()) if (s.renewAt && now > s.renewAt) { s.renewAt = 0; this.letIn(s); }
    const here = new Set(); for (const s of this.room.sessions.values()) if (s.uuid) { here.add(s.uuid); this.look(s.uuid); }
    for (const k of this.faces.keys()) if (!here.has(k) && now - this.faces.get(k).tried > FRESH) this.faces.delete(k);
    for (const [k, q] of this.seen) if (now - q[1] > 10e3) this.seen.delete(k);
  }

  /** Asks Mojang for somebody's name and skin, unless that is known and fresh, or has just been tried. */
  async look(uuid) {
    const now = this.clock(), q = this.faces.get(uuid) ?? { name: "", skin: "", at: -Infinity, tried: -Infinity };
    if (now - q.at < FRESH || now - q.tried < AGAIN) return;
    q.tried = now; this.faces.set(uuid, q);
    try {
      const r = await fetch(this.profiles + uuid.replaceAll("-", ""), { signal: AbortSignal.timeout(8000) });
      if (r.status !== 200) return;
      const a = await r.json(), t = a.properties?.find((x) => x.name === "textures"), skin = t && JSON.parse(atob(t.value)).textures?.SKIN?.url;
      if (!/^\w{1,16}$/.test(a.name)) return;
      q.name = a.name; q.skin = SKIN.exec(skin ?? "")?.[1] ?? ""; q.at = now;
    } catch {}
  }

  /** For anybody who opens the page: name and skin of all who are connected, in the order of the alphabet; empty for who is not known yet. */
  who() {
    const all = []; for (const s of this.room.sessions.values()) if (s.ready) { const q = this.faces.get(s.uuid); all.push({ name: q?.name ?? "", skin: q?.skin ? "https:" + q.skin : "" }); }
    return all.sort((a, b) => a.name.localeCompare(b.name, "en"));
  }

  // A pass brings back a browser whose connection broke, also when the relay was started anew meanwhile and has forgotten
  // everybody. Nothing is kept for it: it is the player's number and an end, signed.
  async sign(text) {
    this.key ??= await crypto.subtle.importKey("raw", enc.encode("pass " + this.secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    return hex(await crypto.subtle.sign("HMAC", this.key, enc.encode(text)));
  }
  async pass(id) { const text = `${id}.${this.clock() + PASS}`; return `${text}.${await this.sign(text)}`; }
  async passed(pass) {
    const m = /^((\d{1,12})\.(\d{13}))\.([0-9a-f]{64})$/.exec(pass);
    return m && await same(m[4], await this.sign(m[1])) && +m[3] > this.clock() ? m[2] : null;
  }

  /** Lets somebody in, or gives who is in a fresh pass. */
  async letIn(s) {
    const pass = await this.pass(s.id);
    if (s.over) return;
    s.renewAt = this.clock() + RENEW;
    s.send({ t: "in", pass, first: !s.ready });
    if (!s.ready) this.room.admit(s, this.clock());
  }
}
