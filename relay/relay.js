// The relay between the plot and the browsers, without the server round it: home/server.js runs it on one's own
// computer, cloudflare/worker.js on Cloudflare. Nothing is stored, and nothing logged about anybody.
import { Room } from "./room.js";

export const POST_MOST = 16384;
const TURN = "https://rtc.live.cloudflare.com";
const TTL = 3600;                                    // seconds that a player's way through TURN is good for
const PASS = 24 * 3600e3;                            // how long a browser whose connection broke may come back
const PER_SECOND = 40, BURST = 80;                   // requests from one address; the plot makes 20 a second

const enc = new TextEncoder();
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
/** Takes as long whatever is wrong. */
export async function same(a, b) {
  const [x, y] = (await Promise.all([a, b].map((s) => crypto.subtle.digest("SHA-256", enc.encode(s))))).map((q) => new Uint8Array(q));
  let off = 0; for (let i = 0; i < 32; i++) off |= x[i] ^ y[i];
  return off === 0;
}

export const HEADERS = { "content-type": "application/json", "cache-control": "no-store", "x-hypercube-response": "1" };     // the last: DiamondFire then takes one request a tick
export const badSecrets = (s) => !/^[A-Za-z0-9]{32,128}$/.test(s.plot ?? "") ? "the plot's secret has to be 32 to 128 letters and digits"
  : !s.turnId || !s.turnToken ? "the TURN key is missing" : "";

export class Relay {
  /** secrets: { plot, turnId, turnToken }; page: the page's origin. turnApi is for tests. */
  constructor({ hear, page, secrets, turnApi = TURN, clock = Date.now }) {
    Object.assign(this, { page, secrets, turnApi, clock });
    this.room = new Room({ hear, now: clock(), hooks: { ready: (s) => this.ice(s), left: (s) => this.revoke(s) } });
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
    if (typeof b?.k !== "string" || !await same(b.k, this.secrets.plot)) return [401, { error: "no" }];
    const answer = this.room.plot(b, this.clock());
    return answer ? [200, answer] : [400, { error: "not a post" }];
  }

  welcome(origin) { return origin === this.page; }

  /** A browser's socket. Returns { message(text), closed() }, or null when there is no room. */
  connect(address, send, shut) {
    const s = this.room.open(address, send, shut, this.clock());
    return s && {
      message: async (text) => {
        const pass = this.room.message(s, text, this.clock());
        if (pass === undefined) return;
        const id = await this.passed(pass);
        if (id) this.room.enter(s, id, this.clock()); else this.room.end(s, "code");
      },
      closed: () => this.room.end(s),
    };
  }

  /** To be called once a second. */
  second() {
    const now = this.clock();
    this.room.tick(now);
    for (const s of this.room.sessions.values()) if (s.renewAt && now > s.renewAt) { s.renewAt = 0; this.ice(s); }
    for (const [k, q] of this.seen) if (now - q[1] > 10e3) this.seen.delete(k);
  }

  // A pass brings back a browser whose connection broke, also when the relay was started anew meanwhile and has forgotten
  // everybody. Nothing is kept for it: it is the player's number and an end, signed.
  async sign(text) {
    this.key ??= await crypto.subtle.importKey("raw", enc.encode("pass " + this.secrets.plot), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    return hex(await crypto.subtle.sign("HMAC", this.key, enc.encode(text)));
  }
  async pass(id) { const text = `${id}.${this.clock() + PASS}`; return `${text}.${await this.sign(text)}`; }
  async passed(pass) {
    const m = /^((\d{1,12})\.(\d{13}))\.([0-9a-f]{64})$/.exec(pass);
    return m && await same(m[4], await this.sign(m[1])) && +m[3] > this.clock() ? m[2] : null;
  }

  turn(path, body) {
    return fetch(`${this.turnApi}/v1/turn/keys/${this.secrets.turnId}/credentials/${path}`, {
      method: "POST", headers: { authorization: `Bearer ${this.secrets.turnToken}`, "content-type": "application/json" }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(8000),
    });
  }

  /** Lets somebody in, or gives who is in a fresh way through TURN before the old one runs out. */
  async ice(s) {
    try {
      const r = await this.turn("generate-ice-servers", { ttl: TTL });
      if (!r.ok) throw 0;
      const ice = (await r.json()).iceServers.filter((q) => q.username)           // without STUN: nobody needs his own address
        .map(({ urls, username, credential }) => ({ urls, username, credential }));
      if (!ice.length) throw 0;
      s.turnUsers = [...(s.turnUsers ?? []).slice(-1), ...ice.map((q) => q.username)];
      if (s.over) return this.revoke(s);
      s.renewAt = this.clock() + TTL * 750;
      s.send({ t: "ice", ice, pass: await this.pass(s.id), first: !s.ready });
      if (!s.ready) this.room.admit(s, this.clock());
    } catch {
      if (s.ready) s.renewAt = this.clock() + 60e3; else this.room.end(s, "turn");
    }
  }

  revoke(s) { for (const u of s.turnUsers ?? []) this.turn(`${encodeURIComponent(u)}/revoke`).catch(() => {}); s.turnUsers = []; }
}
