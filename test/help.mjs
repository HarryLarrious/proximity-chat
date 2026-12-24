import { Room } from "../relay/room.js";

export const SECRET = "0123456789abcdef".repeat(4);

/** A room with a clock that is moved by hand, and a plot that posts who is where. */
export function setting(options = {}) {
  const t = { now: 1e12, n: 0, at: {}, all: [], era: "1" };
  t.room = new Room({ now: t.now, ...options, hooks: { ready: (s) => t.room.admit(s, t.now) } });
  t.post = (more = {}) => t.room.plot({ e: t.era, n: ++t.n, p: Object.entries(t.at).map(([id, q]) => [id, ...q]), c: [], w: [], ...more }, t.now);
  t.pass = (ms) => { for (let i = 0; i < ms; i += 50) { t.now += 50; t.post(); if (t.now % 1000 === 0) t.room.tick(t.now); } };
  t.browser = (address = "x") => {
    const b = { got: [], open: true };
    b.s = t.room.open(address, (m) => { b.got.push(m); t.all.push(m); }, () => { b.open = false; }, t.now);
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

export const sdp = (candidates = [], more = []) => ["v=0", "o=someone 46117317 2 IN IP4 203.0.113.9", "s=my pc", "t=0 0", "a=group:BUNDLE 0", "m=audio 50000 UDP/TLS/RTP/SAVPF 111 63", "c=IN IP4 203.0.113.9",
  "a=rtcp:9 IN IP4 203.0.113.9", ...candidates.map((c) => "a=" + c), "a=ice-ufrag:abcd", "a=ice-pwd:abcdefghijklmnopqrstuvwx", "a=fingerprint:sha-256 AA:BB", "a=setup:actpass", "a=mid:0", "a=sendrecv", "a=rtcp-mux", "a=rtpmap:111 opus/48000/2", ...more].join("\r\n") + "\r\n";
export const RELAYED = "candidate:1 1 udp 41885695 198.51.100.7 55555 typ relay raddr 203.0.113.9 rport 40000 generation 0 ufrag abcd network-cost 999";
