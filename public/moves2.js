// 第二版走位同步。和 moves.js 比:
//  1. 每条位置都带“是什么时候的”(统一用服务器的钟),收到的人知道它真正过了多久,按实际延迟往前推,不再固定推 0.1 秒
//  2. 直接报走的方向和转弯快慢,不用拿前后两点去猜,拐弯时不会先冲出去
//  3. 新消息和画面对不上时,把差距在零点几秒里匀掉,不瞬移
// 这里只有算术,没有网络和画面,网页、服务器、测试都用它。
export const tune = (o) => { SPRING = o.spring ?? SPRING; MOST = o.most ?? MOST; TURN = o.turn ?? TURN; LAG = o.lag ?? LAG; }; // 只给仿真调参数用
let TURN = 0.3, LAG = 0.08;
export const ACCEL = 10;            // 速度追上目标的快慢,和 main.js 里走路的手感一致
export let MOST = 0.45;           // 最多往前推多久(秒)。再久就猜不准了
export const STALE = 1.0;           // 这么久没消息:停在最后推到的地方,不再走
export let SPRING = 11;             // 对不上的差距收得多快,越大越快、越容易看出来
export const SNAP = 6;              // 差这么远(米)就直接过去:传送、换世界
const TAU = Math.PI * 2, wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// 从一条消息往后推 t 秒:目标速度 goal 朝 dir 走,当前速度 v 逐渐追上 goal,边走边按 w 转
export function ahead(s, t) {
  let { x, y } = s, { dir, a, v } = s; const n = Math.max(1, Math.ceil(t / 0.03)), h = t / n;
  for (let i = 0; i < n; i++) { v += (s.goal - v) * (1 - Math.exp(-ACCEL * h)); const turn = s.w * Math.exp(-i * h / TURN); dir += turn * h; a += turn * h; x += Math.cos(dir) * v * h; y += Math.sin(dir) * v * h; } // 转弯越往后越不可信,慢慢收掉
  return { x, y, a, v };
}
export function spawn(x, y, a) { return { x, y, a, v: 0, ex: 0, ey: 0, ea: 0, fx: 0, fy: 0, fa: 0, last: null, at: -1e9, seen: null }; }
// 收到一条。now、s.at 都是服务器钟(毫秒)。比手里的还旧就不要
export function heard2(o, s, now, anew) { // anew:换了一条路来的,时间对不齐,直接接着走
  if (o.last && s.at <= o.at && !anew) return false;
  const t = o.seen ?? now, old = o.last ? speed(o, t) : null, was = { x: o.x, y: o.y, a: o.a, vx: (old?.x || 0) + o.fx, vy: (old?.y || 0) + o.fy, va: (old?.a || 0) + o.fa }; // 差距按上一次画的那一刻算,位置和速度都接得上
  o.last = s; o.at = s.at;
  const g = where(o, t), n = speed(o, t); o.ex = was.x - g.x; o.ey = was.y - g.y; o.ea = wrap(was.a - g.a); o.fx = was.vx - n.x; o.fy = was.vy - n.y; o.fa = was.va - n.a;
  if (!old || Math.hypot(o.ex, o.ey) > SNAP) o.ex = o.ey = o.ea = o.fx = o.fy = o.fa = 0;
  return true;
}
function where(o, now) { const age = (now - o.at) / 1000 - (o.lag ?? LAG); return ahead(o.last, Math.min(MOST, Math.max(0, age))); }
function speed(o, now) { const a = where(o, now), b = where(o, now + 8); return { x: (b.x - a.x) / 0.008, y: (b.y - a.y) / 0.008, a: wrap(b.a - a.a) / 0.008 }; }
// 像一根没有回弹的弹簧,把差距收掉
function ease(o, e, f, dt) { const S = o.spring ?? SPRING, k = Math.exp(-S * dt), c = o[f] + S * o[e]; o[e] = (o[e] + c * dt) * k; o[f] = (o[f] - S * c * dt) * k; }
// 每帧调一次,算出现在该画在哪
export function draw(o, now, dt) {
  if (!o.last) return o;
  const g = where(o, now); ease(o, 'ex', 'fx', dt); ease(o, 'ey', 'fy', dt); ease(o, 'ea', 'fa', dt); o.seen = now;
  o.x = g.x + o.ex; o.y = g.y + o.ey; o.a = g.a + o.ea; o.v = now - o.at > STALE * 1000 ? 0 : g.v; return o;
}

// 服务器的钟。用来回最快的那几次估,网络抖的时候不会被带偏
export function makeClock() {
  const l = []; let off = null, rtt = null;
  return { add(sent, server, got) { l.push({ r: got - sent, o: server - (sent + got) / 2 }); if (l.length > 12) l.shift(); const b = l.reduce((m, x) => (x.r < m.r ? x : m)); rtt = b.r; off = off === null || Math.abs(b.o - off) > 250 ? b.o : off + (b.o - off) * 0.3; },
    now: (local) => (off === null ? null : local + off), get rtt() { return rtt; }, get ready() { return off !== null; } };
}

// ---------------------------------------------------------------- 写法
// 上行 16 字节:1=走位、序号、时间(服务器钟,毫秒,低 32 位)、x、y(厘米)、朝向、走的方向、目标速度、当前速度、转速
const B = (a) => Math.round((wrap(a) / TAU + 1) * 256) & 255, UB = (b) => wrap(b / 256 * TAU), sp = (v) => Math.min(255, Math.max(0, Math.round(v * 20))), tw = (w) => Math.min(127, Math.max(-127, Math.round(w * 16)));
const px = (x) => Math.min(65535, Math.max(0, Math.round((x + 200) * 100))), py = (y) => Math.min(65535, Math.max(0, Math.round((y + 50) * 100)));
export const UP = 17, EACH = 13, HEAD = 5;
export function packUp(s, seq) { const d = new DataView(new ArrayBuffer(UP)); d.setUint8(0, 1); d.setUint16(1, seq & 65535, true); d.setUint32(3, s.at >>> 0, true); d.setUint16(7, px(s.x), true); d.setUint16(9, py(s.y), true); d.setUint8(11, B(s.a)); d.setUint8(12, B(s.dir)); d.setUint8(13, sp(s.goal)); d.setUint8(14, sp(s.v)); d.setInt8(15, tw(s.w)); d.setUint8(16, s.flag | 0); return d.buffer; }
export function readUp(d) { if (d.byteLength !== UP || d.getUint8(0) !== 1) return null; return { seq: d.getUint16(1, true), at: d.getUint32(3, true), x: d.getUint16(7, true) / 100 - 200, y: d.getUint16(9, true) / 100 - 50, a: UB(d.getUint8(11)), dir: UB(d.getUint8(12)), goal: d.getUint8(13) / 20, v: d.getUint8(14) / 20, w: d.getInt8(15) / 16 }; }
// 下行:2、服务器时间,后面每人 13 字节:编号、多久以前的(4 毫秒一格)、x、y……
export function packDown(list, now) { const d = new DataView(new ArrayBuffer(HEAD + list.length * EACH)); d.setUint8(0, 2); d.setUint32(1, now >>> 0, true); list.forEach((p, i) => { const o = HEAD + i * EACH; d.setUint16(o, p.id, true); d.setUint8(o + 2, Math.min(255, Math.max(0, Math.round((now - p.at) / 4)))); d.setUint16(o + 3, px(p.x), true); d.setUint16(o + 5, py(p.y), true); d.setUint8(o + 7, B(p.a)); d.setUint8(o + 8, B(p.dir)); d.setUint8(o + 9, sp(p.goal)); d.setUint8(o + 10, sp(p.v)); d.setInt8(o + 11, tw(p.w)); d.setUint8(o + 12, 0); }); return d.buffer; }
export function readDown(d, each) { if (d.byteLength < HEAD || d.getUint8(0) !== 2 || (d.byteLength - HEAD) % EACH) return false; const t = d.getUint32(1, true); for (let o = HEAD; o < d.byteLength; o += EACH) each(d.getUint16(o, true), { at: t - d.getUint8(o + 2) * 4, x: d.getUint16(o + 3, true) / 100 - 200, y: d.getUint16(o + 5, true) / 100 - 50, a: UB(d.getUint8(o + 7)), dir: UB(d.getUint8(o + 8)), goal: d.getUint8(o + 9) / 20, v: d.getUint8(o + 10) / 20, w: d.getInt8(o + 11) / 16 }); return true; }

// 什么时候该发:走着的时候按固定间隔,一起步、一停、一拐弯马上发;停下以后再补两次,免得最后那条丢了
export function makeSender(every) {
  let last = null, t = -1e9, tail = 0;
  return (s, now, gap = every) => {
    const turned = !last || Math.abs(s.goal - last.goal) > 0.3 || (s.goal > 0.2 && Math.abs(wrap(s.dir - last.dir)) > 0.25), moved = !last || Math.hypot(s.x - last.x, s.y - last.y) > 0.004 || Math.abs(wrap(s.a - last.a)) > 0.02;
    if (!moved && !turned && tail <= 0) return false;
    if (now - t < (turned ? Math.min(16, gap) : moved ? gap : 90)) return false;
    tail = moved || turned ? 2 : tail - 1; last = { ...s }; t = now; return true;
  };
}
