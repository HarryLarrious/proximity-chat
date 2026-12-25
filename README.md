# Proximity chat

Voice chat for a game on DiamondFire: you hear the players near you, from the side they stand on, quieter and duller with distance and
gone at 48 blocks. Walls muffle, the dead are silent. The plot's code (`tc-m4a1`) is not public. Its resource pack is on the branch `pack-dist` here.

**To join:** open [the page](https://harrylarrious.github.io/proximity-chat/), press Connect, and type `@voice` in the game with the code it shows,
for example `@voice 123456`.

## How it works

- **The page** (`index.html`, `voice.js`, `mic.js`) is on GitHub Pages. No framework, nothing from elsewhere.
- **Noise** is taken out in the speaker's own browser, before anything is sent: `mic.js` runs RNNoise (`rnnoise.wasm`) in the sound thread, about 10 ms
  of delay. It also says whether somebody speaks, and only then is anything sent, so a keyboard alone stays unheard. Other people talking in the room do not.
  Without the model the page goes on with the browser's own filter. Whose work it is: `rnnoise.txt`.
- **The plot** (`src/voice.tc` in tc-m4a1) posts where the connected players are, every tick once there are two: one web request a tick for the
  whole plot, as many as DiamondFire takes. It also tells everybody in chat when the relay comes or goes.
- **The relay** (`relay/`, and `home/` round it) runs on one's own computer behind a Cloudflare Tunnel, so no port is open and nobody sees its
  address. It works out what each hears and tells the browsers that and nothing else: no names, places, distances or numbers. It stores
  nothing. For the list on the page the plot tells it once which Minecraft account a player is, and it asks Mojang for name and skin; everybody who
  opens the page sees who is connected, not where.
- **The voices** go through the relay too, as Opus in pieces of 20 ms, and only to those who hear them just now. Browsers never connect to each
  other, so nobody sees another's address. Without speech nothing is sent. About 30 kbit/s for each voice and each who hears it, plus what the network adds.

## Setting it up, once

1. A tunnel of its own, for a host on a domain in the Cloudflare account. The empty configuration matters: with one in `~/.cloudflared`,
   the host is given to the tunnel named there.
   `cloudflared tunnel --credentials-file tunnel.json create m4-voice`, then
   `cloudflared tunnel --config <a file with {}> route dns <the new tunnel's id> <host>`.
   (Or make it in the dashboard, service `http://127.0.0.1:8377`, and give its token to `./voice keys`.)
2. `npm ci --omit=dev && ./voice setup` makes `secrets.json` with the secret the plot shows.
3. Put the host into `settings.json` and run `node settings.mjs`. It writes it into the page and into `src/voice.tc` of tc-m4a1, which it
   looks for next to this folder (or where `PLOT` says). Commit and push both.
4. GitHub: Settings, Pages, deploy from the branch `main`, folder `/`.
5. `./voice start`, then `tools/send.py` in tc-m4a1, which puts the secret into the code on its way to the plot.

After that `./voice start`, `./voice stop` and `./voice status` are all it takes. `./voice service` says how to have it start at login.
Git ignores `secrets.json`, `tunnel.json` and `run/`: never add them, all else here is public.

## Tests

```bash
npm i && npm test                       # the relay, its server and the microphone's code
npm run day                             # a day in fast time
node test/load.mjs                      # what it costs
npm run e2e                             # noise isolation, then all of it with real browsers on this computer; needs tc-m4a1 next to this folder
```

## Good to know

- Whoever has developer access to the plot can read the relay's secret there. `secrets.json` with a new `plotSecret`, a restart of the relay and
  `tools/send.py` replace it.
- A changed page could show from where and how loud the connected players within 48 blocks are heard, also those who say nothing.
