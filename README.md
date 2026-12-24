# Proximity chat

Voice chat for a game on DiamondFire: you hear the players near you, from the side they stand on, quieter and duller with distance and
gone at 48 blocks. Walls muffle, the dead are silent. Made for [tc-m4a1](https://github.com/HarryLarrious/tc-m4a1).

**To join:** open [the page](https://harrylarrious.github.io/proximity-chat/), press Connect, and type `@voice` in the game with the code it shows,
for example `@voice 123456`.

## How it works

- **The page** (`index.html`, `voice.js`) is on GitHub Pages. No framework, nothing from elsewhere.
- **The plot** (`src/voice.tc` in tc-m4a1) posts where the connected players are, every tick once there are two: one web request a tick for the
  whole plot, as many as DiamondFire takes. It also tells everybody in chat when the relay comes or goes.
- **The relay** (`relay/`) works out what each hears and tells the browsers that and nothing else: no names, places, distances or
  numbers. It runs on one's own computer (`home/`) behind a Cloudflare Tunnel, or as a Worker (`cloudflare/`; at 20 posts a second that takes
  the paid plan). It stores nothing and knows players only by a random number.
- **The voices** go from browser to browser through Cloudflare's TURN servers only, so that nobody sees another's address.

## Setting it up, once

1. A tunnel of its own, for a host on a domain in the Cloudflare account. The empty configuration matters: with one in `~/.cloudflared`,
   the host is given to the tunnel named there.
   `cloudflared tunnel --credentials-file tunnel.json create m4-voice`, then
   `cloudflared tunnel --config <a file with {}> route dns <the new tunnel's id> <host>`.
   (Or make it in the dashboard, service `http://127.0.0.1:8377`, and give its token to `./voice keys`.)
2. Cloudflare dashboard, Realtime, TURN: create a key. `npm ci --omit=dev && ./voice keys` asks for its id and token and keeps them in
   `secrets.json`.
3. Put the host into `settings.json` and run `node settings.mjs`. It writes it into the page and into `src/voice.tc` of tc-m4a1, which it
   looks for next to this folder (or where `PLOT` says). Commit and push both.
4. GitHub: Settings, Pages, deploy from the branch `main`, folder `/`.
5. `./voice start`, then `tools/send.py` in tc-m4a1, which puts the secret into the code on its way to the plot.

After that `./voice start`, `./voice stop` and `./voice status` are all it takes. `./voice service` says how to have it start at login.
Git ignores `secrets.json`, `tunnel.json` and `run/`: never add them, all else here is public.

## Tests

```bash
npm i && npm test                       # the relay, both ways of running it
npm run day                             # a day in fast time
node test/load.mjs                      # what it costs
npm i --no-save node-turn && npm run e2e   # all of it with real browsers on this computer; needs tc-m4a1 next to this folder
```

## Good to know

- Whoever has developer access to the plot can read the relay's secret there. `secrets.json` with a new `plotSecret`, a restart of the relay and
  `tools/send.py` replace it.
- A changed page could show from where and how loud the connected players within 48 blocks are heard, also those who say nothing.
