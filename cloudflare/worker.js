// The same relay on Cloudflare, as a Worker with one Durable Object. At 20 posts a second this needs the paid plan.
// Secrets (wrangler secret put): PLOT_SECRET, TURN_KEY_ID, TURN_KEY_TOKEN.
import { DurableObject } from "cloudflare:workers";
import { badSecrets, HEADERS, POST_MOST, Relay } from "../relay/relay.js";

const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]"]);
const say = (status, body) => new Response(JSON.stringify(body), { status, headers: HEADERS });
const secrets = (env) => ({ plot: env.PLOT_SECRET, turnId: env.TURN_KEY_ID, turnToken: env.TURN_KEY_TOKEN });

async function read(request) {
  const parts = []; let n = 0;
  for await (const q of request.body ?? []) { n += q.length; if (n > POST_MOST) return null; parts.push(q); }
  return new Response(new Blob(parts)).text();
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    // TURN_API is for tests on one's own computer. Anywhere else nothing works with it.
    if (env.TURN_API && !LOCAL.has(url.hostname)) return say(500, { error: "test settings outside a test" });
    if (badSecrets(secrets(env))) return say(503, { error: "not set up" });
    const room = () => env.ROOM.get(env.ROOM.idFromName("plot"));
    if (url.pathname === "/plot" && request.method === "POST") return say(...await room().post(await read(request)));
    if (url.pathname === "/voice" && request.headers.get("upgrade")?.toLowerCase() === "websocket") {
      return request.headers.get("origin") === env.PAGE_ORIGIN ? room().fetch(request) : say(403, { error: "no" });
    }
    return say(404, { error: "nothing here" });
  },
};

export class VoiceRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.relay = new Relay({ hear: +env.HEAR, page: env.PAGE_ORIGIN, secrets: secrets(env), turnApi: env.TURN_API });
  }

  post(text) { return this.relay.post(text); }

  fetch(request) {
    const [theirs, ours] = Object.values(new WebSocketPair());
    ours.accept();
    const shut = () => { try { ours.close(1000); } catch {} };
    const c = this.relay.connect(request.headers.get("cf-connecting-ip") ?? "", (m) => { try { ours.send(JSON.stringify(m)); } catch {} }, shut);
    if (!c) return say(503, { error: "full" });
    ours.addEventListener("message", (e) => c.message(e.data));
    ours.addEventListener("close", c.closed); ours.addEventListener("error", c.closed);
    this.each ??= setInterval(() => {
      this.relay.second();
      if (!this.relay.room.sessions.size && !this.relay.room.waiting.size) { clearInterval(this.each); this.each = null; }       // or it would never sleep
    }, 1000);
    return new Response(null, { status: 101, webSocket: theirs });
  }
}
