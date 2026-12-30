// 别人走到哪了。位置隔一会儿才来一次,丢包时还会断大半秒,所以照他刚才走的方向往前推一点,看着才跟得上、不顿。
const LEAD = 0.1, MOST = 0.45, STALE = 0.9; // 平时往前推的秒数(抵掉画面追赶的滞后)/ 断了最多推多久 / 这么久没消息就回到最后报的位置

export function heard(o, x, y, a, v, now) {
  const dx = x - o.tx, dy = y - o.ty, d = Math.hypot(dx, dy), on = v > 0 && d > 0.02 && d < 8; // 顶着墙、一下跳很远的都不推
  Object.assign(o, { tx: x, ty: y, ta: a, v, vx: on ? dx / d * v : 0, vy: on ? dy / d * v : 0, at: now });
}
export function guess(o, now) {
  const age = (now - o.at) / 1000, t = age > STALE ? 0 : Math.min(MOST, age + LEAD);
  return { x: o.tx + o.vx * t, y: o.ty + o.vy * t, v: age > STALE ? 0 : o.v };
}
