import { Room } from "../relay/room.js";

export const SECRET = "0123456789abcdef".repeat(4);

/** A room with a clock that is moved by hand, and a plot that posts who is where. */
export function setting(options = {}) {
  const t = { now: 1e12, n: 0, at: {}, all: [], era: "1" };
  t.room = new Room({ now: t.now, ...options, hooks: { ready: (s) => t.room.admit(s, t.now) } });
  t.post = (more = {}) => t.room.plot({ e: t.era, n: ++t.n, p: Object.entries(t.at).map(([id, q]) => [id, ...q]), c: [], w: [], ...more }, t.now);
  t.pass = (ms) => { for (let i = 0; i < ms; i += 50) { t.now += 50; t.post(); if (t.now % 1000 === 0) t.room.tick(t.now); } };
  t.browser = (address = "x") => {
    const b = { got: [], played: [], open: true };
    b.s = t.room.open(address, (m) => { b.got.push(m); t.all.push(m); }, () => { b.open = false; }, t.now, (d) => b.played.push(d));
    b.talk = (d = [0, 1, 2, 3]) => t.room.voice(b.s, Uint8Array.from(d), t.now);
    b.say = (m) => t.room.message(b.s, typeof m === "string" ? m : JSON.stringify(m), t.now);
    b.last = (k) => b.got.filter((m) => m.t === k).at(-1);
    b.hears = () => Object.values(b.last("hear")?.l ?? {});
    return b;
  };
  t.join = (id, x, z = 0, yaw = 0) => {
    t.at[id] = [x, 64, z, yaw, 20];
    const b = t.browser(id); b.say({ t: "new" }); t.post({ c: [[b.last("code").code, id]] }); t.post();
    return b;
  };
  return t;
}
