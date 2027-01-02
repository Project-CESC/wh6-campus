// 走位的近路:大家的位置在内地一个现成的消息转发服务(MQTT)里直接互传,不用绕香港。说明见 server/relay.js。
// 只管走位。香港那份照常发,当备用,也用来核对:近路上说的和香港差太远,就不信它。断了、额度用完了,自动只用香港的。
import { packUp, readUp, heard2 } from './moves2.js';

const enc = new TextEncoder(), dec = new TextDecoder();
const str = (s) => { const b = typeof s === 'string' ? enc.encode(s) : s; return [b.length >> 8, b.length & 255, ...b]; };
const len = (n) => { const o = []; do { let b = n & 127; n >>= 7; if (n) b |= 128; o.push(b); } while (n); return o; };
const frame = (head, body) => new Uint8Array([head, ...len(body.length), ...body]);
// 只写用得到的几种 MQTT 5 消息
export const connect = (id, user, pass) => frame(0x10, [...str('MQTT'), 5, 0xc2, 0, 30, 0, ...str(id), ...str(user), ...str(pass)]);
export const subscribe = (topic) => frame(0x82, [0, 1, 0, ...str(topic), 4]); // 4:自己发的不用转回来
export const publish = (topic, data) => frame(0x30, [...str(topic), 0, ...data]);
export const PING = new Uint8Array([0xc0, 0]), BYE = new Uint8Array([0xe0, 0]);
// 一次可能来半条,也可能来好几条
export function reader(each) {
  let buf = new Uint8Array(0);
  return (chunk) => {
    const c = new Uint8Array(chunk); if (buf.length) { const n = new Uint8Array(buf.length + c.length); n.set(buf); n.set(c, buf.length); buf = n; } else buf = c;
    for (;;) {
      let at = 1, n = 0, m = 0, b = 128; while (b & 128) { if (at >= buf.length) return; if (m > 21) throw new Error('乱的'); b = buf[at++]; n |= (b & 127) << m; m += 7; }
      if (n > 65536) throw new Error('太长'); if (buf.length < at + n) return;
      const head = buf[0], body = buf.subarray(at, at + n); buf = buf.slice(at + n); each(head, body);
    }
  };
}
export function payload(body, qos = 0) { let at = 2 + (body[0] << 8 | body[1]); const topic = dec.decode(body.subarray(2, at)); if (qos) at += 2; let n = 0, m = 0, b = 128; while (b & 128 && at < body.length) { b = body[at++]; n |= (b & 127) << m; m += 7; } return { topic, data: body.subarray(at + n) }; }

// 每个人的钟不一样,也不知道差多少。但路上最快的那几条用时都差不多,拿它当准,就知道每条晚了多少
function delays() { let off = null; return (sent, got, way) => { const d = got - sent; off = off === null || Math.abs(d - off) > 3000 ? d : Math.min(off + 0.05, d); return Math.max(0, d - off) + way; }; }

const LAG = 0.02, SPRING = 12, LIVE = 1000, QUICK = 350, FAR = 9; // 画面多留的余量(秒)、收差距的快慢;多久没声音就听香港的(毫秒),走着的人本来就一直有声音,更早认定断了;和香港差几米算不对
export function createRelay({ id, now, find, conf, other = () => null, Socket = globalThis.WebSocket }) {
  let sock = null, up = false, over = false, timer = 0, fails = 0, rtt = null, asked = 0, miss = 0, hz = 0, topic = conf.topic, room = 3, filled = performance.now(), seq = 0;
  const seen = new Map(), me = () => (rtt ?? 40) / 2;
  // 开着代理的人,近路会绕出国再回来,比香港还慢,那就不用。other 是到香港的来回;好坏之间留一点距离,免得来回跳
  let slow = false; const judge = () => { const h = other(); slow = rtt !== null && h > 0 && rtt > h * (slow ? 0.7 : 0.9); };
  const write = (b) => { if (sock?.readyState === 1 && sock.bufferedAmount < 4000) sock.send(b); };
  function open() {
    clearTimeout(timer); if (over || sock || !hz) return;
    let s; try { s = sock = new Socket(conf.url, 'mqtt'); } catch { return lost(); }
    s.binaryType = 'arraybuffer'; const late = setTimeout(() => s === sock && !up && lost(), 8000);
    const take = reader((head, body) => {
      const kind = head >> 4;
      if (kind === 2) { if (body[1]) { console.info('走位近路不让进', body[1]); return lost(true); } write(subscribe(topic)); ping(); }
      else if (kind === 9) { if (body[body.length - 1] >= 128) return lost(true); up = true; fails = 0; clearTimeout(late); setTimeout(ping, 200); setTimeout(ping, 500); }
      else if (kind === 13) { if (asked) { const r = performance.now() - asked; rtt = rtt === null ? r : Math.min(rtt + (r - rtt) * 0.2, r + 15); } asked = 0; miss = 0; judge(); }
      else if (kind === 14) lost(body[0] >= 128);
      else if (kind === 3) hear(payload(body, head >> 1 & 3));
    });
    s.onopen = () => s.send(connect(`wh6-${Math.random().toString(36).slice(2, 12)}${Date.now().toString(36)}`, conf.user, conf.pass));
    s.onmessage = (e) => { if (s === sock && typeof e.data !== 'string') try { take(e.data); } catch { lost(); } };
    s.onerror = () => {}; s.onclose = () => { clearTimeout(late); if (s === sock) lost(); };
  }
  function shut() { const s = sock; sock = null; up = false; rtt = null; asked = miss = 0; if (s) { s.onclose = null; try { if (s.readyState === 1) s.send(BYE); s.close(); } catch {} } }
  function lost(refused) { shut(); clearTimeout(timer); if (!over && hz) timer = setTimeout(open, Math.min(600e3, (refused ? 60e3 : 3000) * 2 ** fails++) * (0.8 + Math.random() * 0.4)); } // 额度用完、不让进的,隔久一点再试
  function ping() { if (!sock || asked) return; asked = performance.now(); write(PING); }
  const beat = setInterval(() => { if (!up) return; if (asked && ++miss >= 2) return lost(); ping(); }, 3000);
  function hear({ topic: t, data }) {
    if (slow || rtt === null || t !== topic || data.length !== 20) return; const d = new DataView(data.buffer, data.byteOffset, 20), who = d.getUint16(0, true); if (who === id) return;
    const o = find(who), s = readUp(new DataView(data.buffer, data.byteOffset + 3, 17)), t1 = now(); if (!o || !s || t1 == null) return;
    let k = seen.get(who); if (!k || k.o !== o) seen.set(who, k = { o, late: delays(), at: -1e9, last: null, bad: 0, until: 0 });
    const t0 = performance.now(), age = k.late(s.at, t0, me() + d.getUint8(2)); if (t0 < k.until || age > 1500) return;
    k.at = t0; k.last = s; o.lag = LAG; o.spring = SPRING; heard2(o, { ...s, at: Math.max(t1 - age, s.at === k.sent ? 0 : o.near ? o.at + 1 : 0) }, t1, !o.near); o.near = true; k.sent = s.at;
  }
  return {
    // 香港来的那份:近路正通着就只拿来核对,返回 true 表示不用再画它
    check(who, o, s) {
      const k = seen.get(who); if (!k || k.o !== o || performance.now() - k.at > (k.last?.goal > 0.2 || k.last?.v > 0.2 ? QUICK : LIVE)) { if (o.near) { o.near = false; o.lag = o.spring = undefined; o.at = -1e9; } return false; }
      if (Math.hypot(k.last.x - s.x, k.last.y - s.y) > FAR) { if (++k.bad >= 4) { k.until = performance.now() + 30e3; k.at = -1e9; k.bad = 0; } } else k.bad = 0;
      return true;
    },
    set(m) { hz = m.hz || 0; if (m.topic && m.topic !== topic) { topic = m.topic; shut(); } if (!hz) { clearTimeout(timer); shut(); } else if (!sock) { fails = 0; open(); } }, // 一个人在、或者人太多,就不用近路
    get on() { return up && !slow; }, get slow() { return up && slow; }, get rtt() { return rtt; },
    // 免费的转发服务每人每秒只让发 10 条,留一点余量;刚起步、拐弯时可以连着发两三条
    ready() { const t = performance.now(); room = Math.min(3, room + (t - filled) / 1000 * hz); filled = t; return up && rtt !== null && !slow && room >= 1; },
    send(s) { room--; const b = new Uint8Array(20), d = new DataView(b.buffer); d.setUint16(0, id, true); d.setUint8(2, Math.min(255, Math.round(me()))); b.set(new Uint8Array(packUp({ ...s, at: performance.now() }, seq++)), 3); write(publish(topic, b)); },
    close() { over = true; clearInterval(beat); clearTimeout(timer); shut(); },
  };
}
