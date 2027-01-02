// 走位的快车道:浏览器和服务器之间另开一条 UDP(WebRTC 数据通道),丢一个包不会把后面的都堵住。
// 只连服务器,不让同学互相直连,所以谁也看不到别人的 IP。打不通、断了就照旧走 WebSocket,什么都不少。
import { RTCPeerConnection } from 'werift';

const env = process.env;
export const ON = env.FAST !== 'off';
const STUN = (env.STUN || 'stun:stun.cloudflare.com:3478,stun:stun.miwifi.com:3478').split(',').filter(Boolean).map((urls) => ({ urls }));
const PORTS = (env.FAST_PORTS || '').split('-').map(Number), MOST = Number(env.FAST_MAX || 120);
const all = new Map(); // ws -> 通道
// 对方报来的地址,服务器会去敲门,所以只认公网 IPv4 的 UDP 高位端口:不许拿它去碰内网,也不许乱敲别人的服务
const LAN = env.FAST_LAN === '1';
export function fine(c) {
  if (!c || typeof c !== 'object' || typeof c.candidate !== 'string' || c.candidate.length > 400) return false;
  const m = /^(?:a=)?candidate:\S+ 1 udp \d+ (\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3}) (\d+) typ (host|srflx)\b/i.exec(c.candidate); if (!m) return false;
  const [a, b, x, d] = m.slice(1, 5).map(Number), port = Number(m[5]); if (Math.max(a, b, x, d) > 255 || port < 1024 || port > 65535) return false;
  return LAN || !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && (b === 168 || (b === 0 && (x === 0 || x === 2)))) || (a === 198 && (b === 18 || b === 19 || (b === 51 && x === 100))) || (a === 203 && b === 0 && x === 113));
}

export async function offer(ws, sdp, send, got) {
  if (!ON || typeof sdp !== 'string' || sdp.length > 5000 || !/^v=0/.test(sdp) || /^m=(audio|video)/m.test(sdp)) return;
  const early = [...sdp.matchAll(/^a=(candidate:.*?)\r?$/gm)].map((m) => ({ candidate: m[1] })).concat(ws.fastEarly || []).filter(fine).slice(0, 12); ws.fastEarly = null;
  sdp = sdp.replace(/^a=(candidate|end-of-candidates|remote-candidates).*\r?\n?/gm, ''); // 地址一律走下面 candidate 那道检查
  close(ws); if (all.size >= MOST) return;
  ws.fastTries = (ws.fastTries || 0) + 1; if (ws.fastTries > 12) return;
  const pc = new RTCPeerConnection({ iceServers: STUN, ...(PORTS.length === 2 && PORTS[0] && { icePortRange: PORTS }) });
  const c = { pc, dc: null, heard: 0, waiting: early, ready: false }; all.set(ws, c);
  const late = setTimeout(() => { if (!c.dc) drop(ws, c); }, 20000); late.unref(); c.late = late;
  pc.onIceCandidate.subscribe((x) => { if (x?.candidate && (LAN || / typ srflx /.test(x.candidate)) && all.get(ws) === c) send(ws, { t: 'rtc', c: { candidate: LAN ? x.candidate : x.candidate.replace(/raddr \S+ rport \d+/, 'raddr 0.0.0.0 rport 0'), sdpMid: x.sdpMid ?? '0', sdpMLineIndex: x.sdpMLineIndex ?? 0 } }); });
  pc.connectionStateChange.subscribe((s) => { if (s === 'failed' || s === 'closed' || s === 'disconnected') drop(ws, c); });
  pc.onDataChannel.subscribe((dc) => {
    if (c.dc || dc.label !== 'moves') return dc.close();
    c.dc = dc; clearTimeout(late); c.heard = performance.now();
    dc.onMessage.subscribe((d) => { if (all.get(ws) !== c || typeof d === 'string' || d.length > 64) return; c.heard = performance.now(); try { got(ws, d); } catch (e) { console.error('fast', e.message); } });
  });
  try {
    await pc.setRemoteDescription({ type: 'offer', sdp }); const answer = await pc.createAnswer();
    if (all.get(ws) !== c) return; c.ready = true;
    send(ws, { t: 'rtc', sdp: answer.sdp.replace(/^a=(candidate|end-of-candidates).*\r?\n?/gm, '') }); // 不等地址收集完,先答应,地址随后一个个补
    pc.setLocalDescription(answer).catch(() => drop(ws, c));
    c.cands = c.waiting.length; for (const x of c.waiting.splice(0)) await add(pc, x);
  } catch { drop(ws, c); }
}
export async function candidate(ws, x) { const c = all.get(ws); if (!fine(x)) return; if (!c) { ws.fastEarly ??= []; if (ws.fastEarly.length < 12) ws.fastEarly.push({ candidate: x.candidate }); return; } if (!c.ready) { if (c.waiting.length < 12) c.waiting.push(x); return; } if ((c.cands = (c.cands || 0) + 1) <= 12) await add(c.pc, x); }
const add = (pc, x) => pc.addIceCandidate({ candidate: x.candidate, sdpMid: '0', sdpMLineIndex: 0 }).catch(() => {});
function drop(ws, c) { if (all.get(ws) === c) all.delete(ws); clearTimeout(c.late); if (!c.gone) { c.gone = true; Promise.resolve(c.pc.close()).catch(() => {}); } }
export function close(ws) { const c = all.get(ws); if (c) drop(ws, c); }
// 最近两秒半还听得到对方,才从这条发;不然让 WebSocket 发
export function push(ws, buf) { const c = all.get(ws); if (!c?.dc || c.dc.readyState !== 'open' || performance.now() - c.heard > 2500 || c.dc.bufferedAmount > 20000) return false; try { c.dc.send(buf); return true; } catch { return false; } }
export const count = () => [...all.values()].filter((c) => c.dc).length;
