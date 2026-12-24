// The relay as one Node process on this computer. It listens on 127.0.0.1 only: the tunnel is the one way in.
import { createServer } from "node:http";
import { WebSocketServer } from "ws";
import { HEADERS, POST_MOST, Relay } from "../relay/relay.js";
import { RULES } from "../relay/room.js";

/** options: as for Relay, and port. Resolves to { relay, port, close }. */
export function serve({ port, ...options }) {
  const relay = new Relay(options);
  // Cloudflare writes the visitor's address into this header, over whatever he sent, and only the tunnel gets here.
  const address = (q) => String(q.headers["cf-connecting-ip"] ?? "this computer").slice(0, 45);
  const say = (r, status, body, more) => { r.writeHead(status, { ...HEADERS, ...more }); r.end(JSON.stringify(body)); };

  const http = createServer({ maxHeaderSize: 8192, requestTimeout: 10e3, headersTimeout: 10e3, keepAliveTimeout: 95e3 }, (q, r) => {
    if (!relay.allowed(address(q))) return say(r, 429, { error: "too many" });
    if (q.method === "GET" && q.url === "/who") return say(r, 200, relay.who(), { "access-control-allow-origin": options.page });
    if (q.method !== "POST" || q.url !== "/plot") return say(r, 404, { error: "nothing here" });
    const parts = []; let n = 0;
    q.on("data", (d) => { n += d.length; if (n <= POST_MOST) parts.push(d); else { parts.length = 0; if (n > 1e6) q.destroy(); } });
    q.on("end", async () => { try { say(r, ...await relay.post(n > POST_MOST ? null : Buffer.concat(parts).toString())); } catch { r.destroy(); } });
    q.on("error", () => {});
  });

  const sockets = new WebSocketServer({ noServer: true, maxPayload: RULES.messageMost, perMessageDeflate: false });
  http.on("upgrade", (q, socket, head) => {
    const no = (status) => socket.end(`HTTP/1.1 ${status}\r\nconnection: close\r\ncontent-length: 0\r\n\r\n`);
    socket.on("error", () => {});
    if (!relay.allowed(address(q))) return no("429 Too Many Requests");
    if (q.url !== "/voice") return no("404 Not Found");
    if (!relay.welcome(q.headers.origin)) return no("403 Forbidden");
    sockets.handleUpgrade(q, socket, head, (ws) => {
      const send = (m) => { if (ws.readyState !== 1) return; if (ws.bufferedAmount > 1e6) ws.terminate(); else ws.send(JSON.stringify(m)); };       // one who does not read
      const play = (piece) => { if (ws.readyState === 1 && ws.bufferedAmount < 20e3) ws.send(piece, { binary: true }); };       // a slow line loses some rather than hear all of it late
      const c = relay.connect(address(q), send, () => ws.close(1000), play);
      if (!c) return ws.close(1013);
      ws.alive = true;
      ws.on("pong", () => { ws.alive = true; });
      ws.on("message", (d, binary) => binary ? c.voice(d) : c.message(d.toString()));
      ws.on("close", c.closed); ws.on("error", () => ws.terminate());
    });
  });

  const each = setInterval(() => relay.second(), 1000);
  const ping = setInterval(() => { for (const ws of sockets.clients) if (ws.alive) { ws.alive = false; ws.ping(); } else ws.terminate(); }, 30e3);     // Cloudflare closes what is silent
  return new Promise((done, fail) => http.once("error", fail).listen(port, "127.0.0.1", () => done({
    relay, port: http.address().port,
    close() { clearInterval(each); clearInterval(ping); for (const ws of sockets.clients) ws.terminate(); http.close(); http.closeAllConnections(); },
  })));
}
