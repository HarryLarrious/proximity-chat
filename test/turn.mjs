// Stands in for Cloudflare's credentials service, for tests on this computer: gives out what `ice` says.
import { createServer } from "node:http";
export function turnApi(ice = [{ urls: ["turn:127.0.0.1:3478"], username: "u", credential: "c" }]) {
  const t = { calls: [] };
  const s = createServer((q, r) => { t.calls.push([q.method, q.url, q.headers.authorization]); q.resume(); q.on("end", () => { r.writeHead(q.url.endsWith("/revoke") ? 204 : 201, { "content-type": "application/json" }); r.end(q.url.endsWith("/revoke") ? "" : JSON.stringify({ iceServers: [{ urls: ["stun:127.0.0.1:3478"] }, ...ice] })); }); });
  return new Promise((done) => s.listen(0, "127.0.0.1", () => { t.url = `http://127.0.0.1:${s.address().port}`; t.close = () => { s.closeAllConnections(); s.close(); }; done(t); }));
}
