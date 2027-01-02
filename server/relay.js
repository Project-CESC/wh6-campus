// 走位近路的管理:告诉网页去哪连、用哪个频道、每秒发几次。转发本身由现成的 MQTT 服务做(EMQX 免费版),这里不经手。
// 免费版每秒一共只转 1000 条、每人只能发 10 条,人多了就发慢一点,再多就停,大家回到香港这条。
// 频道名是每次启动随机取的,密码只在进场以后才给,外人光看网页代码拿不到。位置是谁发的没法验,所以网页会拿香港这份核对。
import crypto from 'node:crypto';

const env = process.env;
export const URL_ = /^wss:\/\/[\w.-]+:\d+\/mqtt$/.test(env.RELAY_URL || '') ? env.RELAY_URL : '';
export const ON = !!(URL_ && env.RELAY_USER && env.RELAY_PASS);
export const ORIGIN = ON ? URL_.replace(/\/mqtt$/, '') : '';
const TOTAL = Number(env.RELAY_TPS || 900), salt = crypto.randomBytes(12).toString('hex');
const topicOf = (world) => `wh6/${crypto.createHash('sha256').update(`${salt}|${world}`).digest('hex').slice(0, 24)}`;
export const conf = (world) => (ON ? { url: URL_, user: env.RELAY_USER, pass: env.RELAY_PASS, topic: topicOf(world) } : undefined);
// rooms: 世界 -> 会用近路的人数。每人发一条,要转给房间里其他人,所以总量按人数平方涨
export function rate(rooms) { let sum = 0; for (const n of rooms.values()) if (n > 1) sum += n * n; return sum ? Math.min(9.5, TOTAL / sum) : 0; }
export const hzOf = (n, hz) => (n > 1 && hz >= 5 ? Math.floor(hz * 10) / 10 : 0);
let told = new Map(), timer = null;
export function changed(sockets, send) {
  if (!ON) return; timer ??= setTimeout(() => {
    timer = null; const rooms = new Map(); for (const p of sockets.values()) if (p.near) rooms.set(p.world, (rooms.get(p.world) || 0) + 1); const hz = rate(rooms), now = new Map();
    for (const [ws, p] of sockets) if (p.near) { const h = hzOf(rooms.get(p.world), hz), k = `${h}|${p.world}`; now.set(ws, k); if (told.get(ws) !== k) send(ws, { t: 'near', hz: h, topic: topicOf(p.world) }); }
    told = now;
  }, 100);
}
