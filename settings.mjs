// Writes settings.json into the places that need it: the page, the Worker, and the plot's src/voice.tc, which is in another
// repository, tc-m4a1, looked for next to this one (or where PLOT says). Run it after a change there.
//   relay   host at which browsers and the plot reach the relay: a subdomain given to the tunnel, such as
//           "voice.example.com". For the Worker in cloudflare/: "m4-voice.<your subdomain>.workers.dev", or
//           again a host on a domain of the account (wrangler then makes the DNS record). Players can see it in their
//           browser's network traffic, and it is in this public repository.
//   page    where GitHub Pages serves the page. Browsers from any other origin are refused.
//   hear    blocks at which a voice has faded to nothing.
//   every   ticks between the plot's posts once two are connected. 1: 20 a second, as many as DiamondFire takes.
//   port    of the relay on this computer, 127.0.0.1 only. The tunnel's service is http://127.0.0.1:<port>.
// --check changes nothing and fails if a file is out of step; --ready also fails on the placeholder.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const NAME = "m4-voice";
const at = (p) => p.startsWith("/") ? p : fileURLToPath(new URL(p, import.meta.url));
export const PLOT = process.env.PLOT ?? at("../tc-m4a1");

export function settings() {
  const s = JSON.parse(readFileSync(at("settings.json"), "utf8"));
  if (!/^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+$/.test(s.relay)) throw new Error("relay: only the host, no https:// and no path");
  if (!/^https:\/\/[^\s'"#?]+\/$/.test(s.page)) throw new Error("page: an https address that ends in /");
  if (!(s.hear > 4 && s.hear <= 200)) throw new Error("hear: 4 to 200");
  if (!Number.isInteger(s.every) || s.every < 1 || s.every > 20) throw new Error("every: 1 to 20 ticks");
  if (!Number.isInteger(s.port) || s.port < 1024 || s.port > 65535) throw new Error("port: 1024 to 65535");
  return s;
}

export function wrangler(s) {
  const dev = s.relay.endsWith(".workers.dev");
  return {
    name: NAME, main: "worker.js", compatibility_date: "2026-12-01",
    workers_dev: dev, preview_urls: false,
    ...(dev ? {} : { routes: [{ pattern: s.relay, custom_domain: true }] }),
    durable_objects: { bindings: [{ name: "ROOM", class_name: "VoiceRoom" }] },
    migrations: [{ tag: "v1", new_sqlite_classes: ["VoiceRoom"] }],
    vars: { PAGE_ORIGIN: new URL(s.page).origin, HEAR: String(s.hear) },
    observability: { enabled: false }, send_metrics: false,
  };
}

export function files(s) {
  const change = (path, ...lines) => {
    let text = readFileSync(at(path), "utf8");
    for (const [find, line] of lines) {
      if (!find.test(text)) throw new Error(`${path}: no line like ${find}`);
      text = text.replace(find, () => line);
    }
    return [at(path), text];
  };
  return [
    [at("cloudflare/wrangler.json"), JSON.stringify(wrangler(s), null, 2) + "\n"],
    change("voice.js", [/^const RELAY = .*$/m, `const RELAY = "${s.relay}";        // from settings.json`]),
    ...(existsSync(PLOT + "/src/voice.tc") ? [change(PLOT + "/src/voice.tc",
      [/^    global voiceUrl = .*$/m, `    global voiceUrl = "https://${s.relay}/plot";`],
      [/^    global voicePage = .*$/m, `    global voicePage = "${s.page}";`],
      [/^    global voiceEvery = .*$/m, `    global voiceEvery = ${s.every};`])] : []),
  ];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const s = settings(), check = process.argv.includes("--check");
  if (process.argv.includes("--ready") && s.relay.includes("YOUR-")) { console.error("settings.json still has the placeholder for the relay's host"); process.exit(1); }
  let off = 0;
  for (const [path, text] of files(s)) {
    let now = ""; try { now = readFileSync(path, "utf8"); } catch {}
    if (now === text) continue;
    if (check) { console.error("out of step with settings.json:", path); off = 1; } else { writeFileSync(path, text); console.log("written:", path); }
  }
  process.exit(off);
}
