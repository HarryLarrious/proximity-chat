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
  turn: "Voice chat is not available right now. Try again later.",
};

const connect = document.getElementById("connect"), mute = document.getElementById("mute"), line = document.getElementById("status");
const say = (text) => { line.textContent = text; };
let call = null;                                             // the call going on: { socket, mic, sound, ice, peers }
if (window.top !== window) { connect.disabled = true; say("Open this page by itself."); }

connect.onclick = () => call ? stop("Disconnected.") : start();
mute.onclick = () => {
  const track = call.mic.getAudioTracks()[0];
  track.enabled = !track.enabled;
  mute.textContent = track.enabled ? "Mute" : "Unmute";
};

async function start() {
  const c = call = { peers: new Map(), last: 0, pass: "", tries: 0 };
  connect.textContent = "Disconnect";
  say("Waiting for the microphone.");
  c.sound = new AudioContext({ latencyHint: "interactive" });       // now, while the click counts
  try {
    c.mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch {
    return call === c && stop("The browser did not allow the microphone.");
  }
  if (call !== c) return c.mic.getTracks().forEach((t) => t.stop());
  say("Connecting.");
  open(c);
}

function open(c) {
  const socket = c.socket = new WebSocket(`wss://${RELAY}/voice`);
  socket.onopen = () => { socket.send(JSON.stringify(c.pass ? { t: "back", pass: c.pass } : { t: "new" })); };
  socket.onmessage = (e) => call === c && c.socket === socket && hear(c, JSON.parse(e.data));
  socket.onclose = () => {
    if (call !== c || c.socket !== socket) return;
    if (!c.pass) return stop("Could not connect. Voice chat may be off right now.");
    // voices do not go through the relay: they stay, and grow quiet over a minute if it does not come back
    if (!c.tries++) { c.lost = Date.now(); say("Connection lost, trying again."); for (const p of c.peers.values()) fade(c, p, 60); }
    if (Date.now() - c.lost > 600e3) return stop("Voice chat is off right now. Try again later.");
    setTimeout(() => call === c && open(c), Math.min(30e3, 1000 * 2 ** c.tries) * (.7 + Math.random() * .6));
  };
}

function stop(why) {
  const c = call; call = null;
  if (c.socket) { c.socket.onclose = null; c.socket.close(); }
  for (const id of [...c.peers.keys()]) drop(c, id);
  c.mic?.getTracks().forEach((t) => t.stop());
  c.sound.close();
  connect.textContent = "Connect"; mute.hidden = true; mute.textContent = "Mute";
  say(why);
}

function hear(c, m) {
  if (m.t === "bye") return stop(WHY[m.why] ?? WHY.rules);
  if (m.t === "code") say(`Now type this in the game:  @voice ${m.code}`);           // whoever does is who this browser belongs to
  if (m.t === "ice") {
    if (m.first) {
      for (const id of [...c.peers.keys()]) drop(c, id);
      mute.hidden = false; say("Connected. Players near you in the game hear you.");
    }
    c.ice = m.ice; c.pass = m.pass; c.tries = 0;
    for (const p of c.peers.values()) { p.pc.setConfiguration(setup(c)); if (p.call) p.pc.restartIce(); }
  }
  if (m.t === "peer") meet(c, m.p, m.call);
  if (m.t === "gone") drop(c, m.p);
  if (m.t === "sig") signal(c, c.peers.get(m.p), m.d);
  if (m.t === "hear") {
    // glide over about as long as the next message takes to come: no steps, no clicks
    const now = c.sound.currentTime, glide = Math.min(.18, Math.max(.05, (now - c.last) * .7));
    c.last = now;
    for (const [id, p] of c.peers) place(p, m.l[id], now, glide);
  }
}

// ---- one other player
const setup = (c) => ({ iceServers: c.ice, iceTransportPolicy: "relay", bundlePolicy: "max-bundle" });       // relay: never shows an address

function meet(c, id, calls) {
  const pc = new RTCPeerConnection(setup(c)), send = (d) => c.socket.readyState === 1 && c.socket.send(JSON.stringify({ t: "sig", p: id, d }));
  const p = { pc, call: calls, send, turn: Promise.resolve(), tries: 0 };
  c.peers.set(id, p);
  p.low = new BiquadFilterNode(c.sound, { type: "lowpass", frequency: 16000, Q: .5 });
  p.gain = new GainNode(c.sound, { gain: 0 });
  p.pan = new StereoPannerNode(c.sound);
  p.low.connect(p.gain).connect(p.pan).connect(c.sound.destination);
  pc.ontrack = (e) => {
    if (p.from) return;
    const stream = new MediaStream([e.track]);
    p.pull = new Audio(); p.pull.muted = true; p.pull.srcObject = stream; p.pull.play().catch(() => {});        // Chrome decodes only what an element plays
    p.from = c.sound.createMediaStreamSource(stream); p.from.connect(p.low);
  };
  pc.onconnectionstatechange = () => { if (pc.connectionState === "failed" && p.call && p.tries++ < 5) pc.restartIce(); };
  if (calls) pc.onnegotiationneeded = async () => { try { send(await whole(pc, pc.createOffer())); } catch {} };
  pc.addTrack(c.mic.getAudioTracks()[0], c.mic);
}

/** Speech: 32 kbit/s, and next to nothing sent in silence. */
const tuned = (d) => ({ type: d.type, sdp: d.sdp.replace(/(a=fmtp:\d+ [^\r\n]*useinbandfec=1)/, "$1;usedtx=1;maxaveragebitrate=32000") });

/** An offer or answer with its ways through TURN in it: one message instead of ten. Waits for all of them, or half a second from the first. */
async function whole(pc, made) {
  let first;
  const found = new Promise((done) => {
    pc.onicecandidate = (e) => { if (!e.candidate) done(); else first ??= setTimeout(done, 500); };
    setTimeout(done, 5000);
  });
  await pc.setLocalDescription(tuned(await made));
  if (pc.iceGatheringState !== "complete") await found;
  return { type: pc.localDescription.type, sdp: pc.localDescription.sdp };
}

function signal(c, p, d) {
  if (!p || d.type === (p.call ? "offer" : "answer")) return;          // only the one told to calls
  p.turn = p.turn.then(async () => {                                    // one after another
    await p.pc.setRemoteDescription(d);
    if (d.type === "offer") p.send(await whole(p.pc, p.pc.createAnswer()));
  }).catch(() => {});
}

/** h: loudness, side, muffling; nothing: not in earshot. */
function place(p, h, now, glide) {
  const to = (param, v) => { param.cancelScheduledValues(now); param.setTargetAtTime(v, now, glide); };
  to(p.gain.gain, h ? h[0] : 0);
  if (!h) return;
  to(p.pan.pan, h[1] * .85);                                  // the far ear still hears a little
  to(p.low.frequency, 16000 * Math.pow(500 / 16000, h[2]));
}

/** To nothing over so many seconds. */
function fade(c, p, seconds) { p.gain.gain.cancelScheduledValues(c.sound.currentTime); p.gain.gain.setTargetAtTime(0, c.sound.currentTime + 3, seconds / 4); }

function drop(c, id) {
  const p = c.peers.get(id);
  if (!p) return;
  c.peers.delete(id);
  p.pc.onconnectionstatechange = null; p.pc.close();
  if (p.pull) p.pull.srcObject = null;
  p.from?.disconnect(); p.pan.disconnect();
}
