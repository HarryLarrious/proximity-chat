"use strict";
const RELAY = "voice.harrylarrious.com";        // from settings.json
const WHY = {
  code: "Disconnected. Press Connect for a new code.",
  late: "Nobody typed the code in the game. Press Connect for a new one.",
  elsewhere: "Connected somewhere else.",
  left: "Disconnected: you left the game.",
  rules: "Disconnected. Press Connect to try again.",
  plot: "Disconnected: the game stopped answering.",
  full: "Voice chat is full. Try again later.",
};

const connect = document.getElementById("connect"), mute = document.getElementById("mute"), line = document.getElementById("status");
const say = (text) => { line.textContent = text; };
let call = null;                                             // the call going on: { socket, mic, sound, coder, peers }
if (window.top !== window) { connect.disabled = true; say("Open this page by itself."); }

connect.onclick = () => call ? stop("Disconnected.") : start();
mute.onclick = () => {
  const track = call.mic.getAudioTracks()[0];
  track.enabled = !track.enabled;
  mute.textContent = track.enabled ? "Mute" : "Unmute";
};

const OPUS = { codec: "opus", sampleRate: 48000, numberOfChannels: 1, bitrate: 32000, opus: { frameDuration: 20000, application: "voip", signal: "voice" } };

async function start() {
  const c = call = { peers: new Map(), last: 0, pass: "", tries: 0, in: false };
  connect.textContent = "Disconnect";
  try { c.sound = new AudioContext({ latencyHint: "interactive", sampleRate: 48000 }); } catch { c.sound = new AudioContext({ latencyHint: "interactive" }); }       // now, while the click counts
  const can = window.AudioEncoder && window.AudioDecoder && c.sound.audioWorklet && (await AudioEncoder.isConfigSupported(OPUS).catch(() => ({}))).supported;
  if (call !== c) return;
  if (!can) return stop("This browser is too old for it. Use a current Chrome, Edge or Firefox.");
  say("Waiting for the microphone.");
  const model = await fetch("rnnoise.wasm", { signal: AbortSignal.timeout(8000) }).then((r) => r.arrayBuffer()).then((m) => WebAssembly.validate(m) ? m : null).catch(() => null);
  if (call !== c) return;
  try {                                                                   // the model does better without the browser's filter before it; that is for when it is missing
    c.mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: !model, autoGainControl: true } });
  } catch {
    return call === c && stop("The browser did not allow the microphone.");
  }
  if (call !== c) return c.mic.getTracks().forEach((t) => t.stop());
  try { await listen(c, model); } catch { return call === c && stop("The microphone could not be used."); }
  if (call !== c) return;
  say("Connecting.");
  open(c);
}

// ---- one's own voice
/** From the microphone to the relay, in pieces of 20 ms: 1 at the start of a word, else 0, and the sound as Opus. Without speech nothing is sent. */
async function listen(c, model) {
  let from;
  try { from = c.sound.createMediaStreamSource(c.mic); } catch {          // Firefox: only at the microphone's own rate
    c.sound.close(); c.sound = new AudioContext({ latencyHint: "interactive" }); from = c.sound.createMediaStreamSource(c.mic);
  }
  c.sound.resume();
  await c.sound.audioWorklet.addModule("mic.js");
  if (call !== c) return;
  const tap = new AudioWorkletNode(c.sound, "mic", { channelCount: 1, channelCountMode: "explicit", processorOptions: { model } });
  let first = 0, at = 0, open = 0; const before = [];                     // the last pieces of silence: a word starts before it is loud
  c.coder = new AudioEncoder({
    output: (q) => { const d = new Uint8Array(1 + q.byteLength); d[0] = first; first = 0; q.copyTo(d.subarray(1)); if (ready(c)) c.socket.send(d); },
    error: () => call === c && stop("The browser could not go on. Press Connect to try again."),
  });
  c.coder.configure(OPUS);
  const code = (piece) => { const d = new AudioData({ format: "f32-planar", sampleRate: 48000, numberOfFrames: piece.length, numberOfChannels: 1, timestamp: at, data: piece }); at += 20000; c.coder.encode(d); d.close(); };
  tap.port.onmessage = ({ data: { piece, speech } }) => {
    if (call !== c || c.coder.state !== "configured") return;
    if (open && !c.talked) { c.talked = 1; tell(c); }
    if (speech > (open ? .5 : .8) && Math.sqrt(piece.reduce((a, x) => a + x * x, 0) / piece.length) > .002) { if (!open) first = 1; open = 20; } else if (open) open--;
    if (!open || !ready(c)) { before.push(piece); if (before.length > 3) before.shift(); return; }
    while (before.length) code(before.shift());
    code(piece);
  };
  from.connect(tap).connect(c.sound.destination);                         // (it gives out silence, but is only run when it leads somewhere)
}
/** Says how far it carries, as with nobody near all is silent, and whether the microphone gives anything. Not how many are near: that would give them away. */
function tell(c) {
  if (c.in) say("Connected. You hear the players within 48 blocks of you in the game who are connected too, and they hear you. " + (c.talked ? "Your microphone works." : "Say something to test your microphone."));
}
const ready = (c) => c.in && c.socket.readyState === 1 && c.socket.bufferedAmount < 16000;       // a slow line: rather leave some out than be late

function open(c) {
  const socket = c.socket = new WebSocket(`wss://${RELAY}/voice`);
  socket.binaryType = "arraybuffer";
  socket.onopen = () => { socket.send(JSON.stringify(c.pass ? { t: "back", pass: c.pass } : { t: "new" })); };
  socket.onmessage = (e) => call === c && c.socket === socket && (typeof e.data === "string" ? hear(c, JSON.parse(e.data)) : voice(c, new Uint8Array(e.data)));
  socket.onclose = () => {
    if (call !== c || c.socket !== socket) return;
    if (!c.pass) return stop("Could not connect. Voice chat may be off right now.");
    c.in = false;
    if (!c.tries++) { c.lost = Date.now(); say("Connection lost, trying again."); for (const id of [...c.peers.keys()]) drop(c, id); }
    if (Date.now() - c.lost > 600e3) return stop("Voice chat is off right now. Try again later.");
    setTimeout(() => call === c && open(c), Math.min(30e3, 1000 * 2 ** c.tries) * (.7 + Math.random() * .6));
  };
}

function stop(why) {
  const c = call; call = null;
  if (c.socket) { c.socket.onclose = null; c.socket.close(); }
  for (const id of [...c.peers.keys()]) drop(c, id);
  c.mic?.getTracks().forEach((t) => t.stop());
  if (c.coder?.state === "configured") c.coder.close();
  c.sound.close();
  connect.textContent = "Connect"; mute.hidden = true; mute.textContent = "Mute";
  say(why);
}

function hear(c, m) {
  if (m.t === "bye") return stop(WHY[m.why] ?? WHY.rules);
  if (m.t === "code") say(`Now type this in the game:  @voice ${m.code}`);           // whoever does is who this browser belongs to
  if (m.t === "in") {
    c.pass = m.pass; c.tries = 0;
    if (m.first) { c.in = true; mute.hidden = false; c.talked = 0; tell(c); }
  }
  if (m.t === "gone") drop(c, m.p);
  if (m.t === "hear") {
    // glide over about as long as the next message takes to come: no steps, no clicks
    const now = c.sound.currentTime, glide = Math.min(.18, Math.max(.05, (now - c.last) * .7));
    c.last = now;
    for (const id in m.l) if (!c.peers.has(id)) meet(c, id);
    for (const [id, p] of c.peers) place(p, m.l[id], now, glide);
  }
}

// ---- one other player
function meet(c, id) {
  const p = { next: 0, wait: .06, id };
  c.peers.set(id, p);
  p.low = new BiquadFilterNode(c.sound, { type: "lowpass", frequency: 16000, Q: .5 });
  p.gain = new GainNode(c.sound, { gain: 0 });
  p.pan = new StereoPannerNode(c.sound);
  p.low.connect(p.gain).connect(p.pan).connect(c.sound.destination);
}

/** A piece of somebody's voice: 6 bytes say whose, 1 or 0 whether a word starts, the rest is Opus. */
function voice(c, d) {
  const p = c.peers.get([...d.subarray(0, 6)].map((x) => x.toString(16).padStart(2, "0")).join(""));
  if (!p) return;
  if (p.coder?.state !== "configured") {
    p.coder = new AudioDecoder({ output: (q) => play(c, p, q), error: () => {} });        // after nonsense from the other side: a new one
    p.coder.configure({ codec: "opus", sampleRate: 48000, numberOfChannels: 1 });
    p.starts = []; p.n = 0;
  }
  p.starts.push(d[6]);
  p.coder.decode(new EncodedAudioChunk({ type: "key", timestamp: 20000 * p.n++, data: d.subarray(7) }));
}

/** Puts it right behind the one before. What starts a word waits a little, so that later pieces may be late: longer after it has run dry, then less again. */
function play(c, p, q) {
  const starts = p.starts.shift(), n = q.numberOfFrames, rate = q.sampleRate, b = c.sound.createBuffer(1, n, rate), x = b.getChannelData(0);
  q.copyTo(x, { planeIndex: 0, format: "f32-planar" }); q.close();
  if (call !== c || c.peers.get(p.id) !== p) return;
  const now = c.sound.currentTime;
  if (p.next < now + .005) {
    p.wait = starts ? Math.max(.06, p.wait - .02) : Math.min(.3, p.wait + .04);
    p.next = now + p.wait;
    for (let i = 0; i < 240 && i < n; i++) x[i] *= i / 240;                 // no click
  } else if (p.next - now > p.wait + .2) return;                            // piled up: rather leave some out than stay late
  const s = c.sound.createBufferSource(); s.buffer = b; s.connect(p.low); s.start(p.next);
  p.next += n / rate;
}

/** h: loudness, side, muffling; nothing: not in earshot. */
function place(p, h, now, glide) {
  const to = (param, v) => { param.cancelScheduledValues(now); param.setTargetAtTime(v, now, glide); };
  to(p.gain.gain, h ? h[0] : 0);
  if (!h) return;
  to(p.pan.pan, h[1] * .85);                                  // the far ear still hears a little
  to(p.low.frequency, 16000 * Math.pow(500 / 16000, h[2]));
}

function drop(c, id) {
  const p = c.peers.get(id);
  if (!p) return;
  c.peers.delete(id);
  if (p.coder?.state === "configured") p.coder.close();
  p.gain.gain.cancelScheduledValues(0); p.gain.gain.setTargetAtTime(0, c.sound.currentTime, .02);
  setTimeout(() => p.pan.disconnect(), 200);
}

// ---- who is connected
let told = "";
/** Names and faces of all who are in voice chat, also for who is not. A face is cut out of the skin: 8 by 8 pixels of 64, and the hat over it. */
async function who() {
  if (document.hidden) return;
  const title = document.getElementById("title"), list = document.getElementById("who");
  let all; try { const r = await fetch(`https://${RELAY}/who`); all = r.ok ? await r.json() : null; } catch { all = null; }
  if (JSON.stringify(all) === told) return;
  told = JSON.stringify(all); title.hidden = !all;
  if (all) title.textContent = all.length ? `In voice chat now: ${all.length}` : "Nobody is in voice chat right now.";
  list.replaceChildren(...(all ?? []).filter((x) => x.name).map(({ name, skin }) => {
    const row = document.createElement("li"), face = document.createElement("i");
    if (skin) {
      face.style.backgroundImage = `url("${skin}"), url("${skin}")`; face.style.backgroundSize = "256px auto"; face.style.backgroundPosition = "-160px -32px, -32px -32px";
      const whole = new Image();                              // the oldest skins, half as high, have a black square for a hat: without it, as in the game
      whole.onload = () => { if (whole.naturalHeight < whole.naturalWidth) { face.style.backgroundImage = `url("${skin}")`; face.style.backgroundPosition = "-32px -32px"; } };
      whole.src = skin;
    }
    row.append(face, name);
    return row;
  }));
}
who(); setInterval(who, 5000); document.addEventListener("visibilitychange", who);
