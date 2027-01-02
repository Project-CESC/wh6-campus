// 走位的快车道,网页这一头。说明见 server/fast.js。
// 打得通就走 UDP,打不通或者几秒没动静就走 WebSocket,过一会儿再试;两条路写法一样,调用的人不用管走的是哪条。
import { makeClock } from './moves2.js';

const num = (t) => { const d = new DataView(new ArrayBuffer(9)); d.setUint8(0, 3); d.setFloat64(1, t, true); return d.buffer; };
export function createFast({ sock, signal, got, dead, patience = 10, stun = ['stun:stun.miwifi.com:3478', 'stun:stun.cloudflare.com:3478'] }) {
  const clock = makeClock(); let pc = null, dc = null, heard = 0, timer = 0, again = 0, tries = 0, over = false, n = 0, asked = 0; // asked:WebSocket 上问了没回音,已经过了几秒。数次数不看钟,电脑卡住或睡着一会儿不算断
  const open = () => dc?.readyState === 'open' && performance.now() - heard < 2500, usable = typeof RTCPeerConnection === 'function' && !/[?&]fast=off/.test(location.search);
  const ws = (b) => { if (sock.readyState === 1 && sock.bufferedAmount < 4000) sock.send(b); };
  function read(data, udp) { // 两条路来的都到这里
    if (!udp) asked = 0; const d = new DataView(data);
    if (d.byteLength === 17 && d.getUint8(0) === 3) { clock.add(d.getFloat64(1, true), d.getFloat64(9, true), performance.now()); return; }
    got(d, clock);
  }
  function stop() { clearTimeout(again); const p = pc; pc = dc = null; if (p) try { p.close(); } catch {} }
  function retry() { stop(); if (!over && usable && ++tries < 8) again = setTimeout(start, Math.min(60000, 4000 * 2 ** tries)); }
  async function start() {
    if (over || !usable) return; stop();
    try {
      const p = pc = new RTCPeerConnection({ iceServers: [{ urls: stun }] }), c = p.createDataChannel('moves', { ordered: false, maxRetransmits: 0 });
      c.binaryType = 'arraybuffer';
      c.onopen = () => { if (pc !== p) return; dc = c; heard = performance.now(); tries = 0; for (let i = 0; i < 4; i++) setTimeout(() => ping(), i * 60); };
      c.onmessage = (e) => { heard = performance.now(); if (typeof e.data !== 'string') read(e.data, true); };
      c.onclose = () => { if (pc === p) retry(); };
      p.onicecandidate = (e) => { if (pc === p && e.candidate?.candidate) signal({ t: 'rtc', c: { candidate: e.candidate.candidate } }); };
      p.onconnectionstatechange = () => { if (pc === p && p.connectionState === 'failed') retry(); };
      await p.setLocalDescription(await p.createOffer()); if (pc === p) signal({ t: 'rtc', sdp: p.localDescription.sdp });
      again = setTimeout(() => { if (pc === p && !dc) retry(); }, 15000);
    } catch { retry(); }
  }
  function ping() { const b = num(performance.now()); if (dc?.readyState === 'open') try { dc.send(b); } catch {} if (!open() || n++ % 4 === 0) { asked ||= 1; ws(b.slice(0)); } }
  ping(); setTimeout(ping, 150); setTimeout(ping, 400); timer = setInterval(() => { if (asked && asked++ > patience) { over = true; clearInterval(timer); stop(); dead?.(); return; } ping(); if (dc && performance.now() - heard > 6000) retry(); }, 1000); start();
  return {
    clock, read,
    message(m) { asked = 0; if (m.t !== 'rtc') return false; const p = pc; if (p && m.sdp) p.setRemoteDescription({ type: 'answer', sdp: m.sdp }).catch(() => { if (pc === p) retry(); }); else if (p && m.c) p.addIceCandidate(m.c).catch(() => {}); return true; },
    send(b) { if (open() && dc.bufferedAmount < 4000) try { dc.send(b); return; } catch {} ws(b); },
    get on() { return open(); }, get every() { return open() ? 32 : 48; },
    close() { over = true; clearInterval(timer); stop(); },
  };
}
