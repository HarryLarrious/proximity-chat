// WebRTC signalling between two strangers. Whatever a browser sends is taken apart and only the known parts
// are put together again, so that no address of a player gets through: only relay candidates, and without
// the "raddr" they carry, which is the player's own public address.

const CANDIDATE = /^candidate:([\w+/]{1,32}) ([12]) (udp|tcp) (\d{1,10}) ([0-9a-fA-F.:]{3,45}) (\d{1,5}) typ relay( .*)?$/i;
const KEEP = new Set(["group", "extmap", "extmap-allow-mixed", "msid-semantic", "ice-ufrag", "ice-pwd", "ice-options", "fingerprint", "setup", "mid",
  "sendrecv", "sendonly", "recvonly", "inactive", "rtcp-mux", "rtcp-rsize", "rtpmap", "fmtp", "rtcp-fb", "ssrc", "msid", "ptime", "maxptime", "end-of-candidates"]);
export const SDP_MOST = 12000;

export function cleanCandidate(text) {
  if (typeof text !== "string" || text.length > 400) return null;
  const m = CANDIDATE.exec(text);
  if (!m || +m[6] < 1 || +m[6] > 65535) return null;
  const ufrag = / ufrag ([\w+/]{4,64})(?: |$)/.exec(m[7] ?? "");
  return `candidate:${m[1]} ${m[2]} ${m[3]} ${m[4]} ${m[5]} ${m[6]} typ relay raddr 0.0.0.0 rport 0` + (ufrag ? ` ufrag ${ufrag[1]}` : "");
}

function cleanSdp(text) {
  if (typeof text !== "string" || text.length > SDP_MOST || /[^\x20-\x7e\r\n]/.test(text)) return null;
  const out = []; let media = 0, prints = 0;
  for (const line of text.split(/\r?\n/)) {
    if (!line) continue;
    if (line[1] !== "=") return null;
    const v = line.slice(2);
    switch (line[0]) {
      case "v": out.push("v=0"); break;
      case "o": { const m = /^\S+ (\d{1,20}) (\d{1,10}) /.exec(v); if (!m) return null; out.push(`o=- ${m[1]} ${m[2]} IN IP4 0.0.0.0`); break; }
      case "s": out.push("s=-"); break;
      case "t": out.push("t=0 0"); break;
      case "c": out.push("c=IN IP4 0.0.0.0"); break;
      case "m": {                                               // one sound, nothing else
        const m = /^audio \d{1,5} (UDP\/TLS\/RTP\/SAVPF(?: \d{1,3}){1,40})$/.exec(v);
        if (!m || ++media > 1) return null;
        out.push(`m=audio 9 ${m[1]}`); break;
      }
      case "a": {
        const key = v.split(":", 1)[0];
        if (key === "candidate") { const c = cleanCandidate(v); if (c) out.push("a=" + c); } else if (KEEP.has(key)) out.push(line);
        if (key === "fingerprint") prints++;
        break;
      }
      case "b": break;
      default: return null;
    }
  }
  return media === 1 && prints ? out.join("\r\n") + "\r\n" : null;
}

/** What may go on to the other side, or null. An offer or answer has its candidates in it: a message each would
 * cost requests (the relay pays one for every 20 messages it gets). */
export function cleanSignal(d) {
  if (d?.type !== "offer" && d?.type !== "answer") return null;
  const sdp = cleanSdp(d.sdp);
  return sdp && { type: d.type, sdp };
}
