// 建模指令:查一遍写得对不对,把“一面带门窗的墙”“一间房”“一段楼梯”拆成最基本的几何。真正动模型的是 sculpt.js。
// 坐标都是地图坐标 [x, y, h],单位米,绝对位置。
export const MAX_OPS = 6000, MAX_RECIPE = 10e6;
export const PART = /^[a-z][a-z0-9_]{1,19}$/;
const num = (v, lo, hi) => { if (typeof v !== 'number' && typeof v !== 'string') return undefined; v = Number(v); return Number.isFinite(v) ? Math.round(Math.min(hi, Math.max(lo, v)) * 1e4) / 1e4 : undefined; };
const N = (lo, hi) => (v) => num(v, lo, hi), T = (n) => (v) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : undefined), B = (v) => (typeof v === 'boolean' ? v : undefined);
const vec = (n, lo = -500, hi = 500, min = n) => (v) => { if (!Array.isArray(v) || v.length < min || v.length > n) return undefined; const o = v.map((x) => num(x, lo, hi)); return o.includes(undefined) ? undefined : o; };
const size = (v) => (typeof v === 'number' ? N(0.001, 500)(v) : vec(3, 0.001, 500)(v));
const box = (v) => { if (!Array.isArray(v) || v.length !== 2) return undefined; const [a, b] = v.map(vec(3)); return a && b ? [a.map((x, i) => Math.min(x, b[i])), a.map((x, i) => Math.max(x, b[i]))] : undefined; };
const pts = (max) => (v) => { if (!Array.isArray(v) || v.length < 2 || v.length > max) return undefined; const o = v.map(vec(3, -500, 500, 2)); return o.includes(undefined) ? undefined : o; };
const hex = (v) => (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v) ? v : undefined);
const FILE = (v) => (/^files\/[^/\\]{1,60}\.(png|jpe?g|webp)$/i.test(v) ? v : undefined);
const mat = (v) => (v === false ? false : T(60)(v));
const SKIN = { material: T(60), color: hex, metal: N(0, 1), rough: N(0, 1), glow: N(0, 20), opacity: N(0, 1), texture: FILE, repeat: N(0.02, 200), fit: B };
const PICK = { name: T(40), material: T(60), box };
const TURN = { rot: N(-3600, 3600), tilt: vec(2, -360, 360) };
const list = (rule, max) => (v) => (Array.isArray(v) && v.length <= max ? v.map((o) => Object.fromEntries(Object.entries(rule).filter(([k]) => o?.[k] !== undefined).map(([k, f]) => [k, f(o[k])]).filter(([, x]) => x !== undefined))) : undefined);
const HOLE = { at: N(-500, 500), w: N(0.05, 200), h: N(0.05, 100), sill: N(0, 100), glass: B, side: (v) => (['n', 's', 'e', 'w'].includes(v) ? v : undefined) };
const array = (v) => { if (!v || typeof v !== 'object') return undefined; const n = Array.isArray(v.n) ? v.n.slice(0, 3).map((x) => num(x, 1, 2000) || 1) : num(v.n, 1, 2000) || 1; const o = { n }; if (v.step) o.step = vec(3, -300, 300, 2)(v.step); if (v.ring) o.ring = num(v.ring, 0.01, 300); return (o.step || o.ring) && [].concat(n).reduce((a, b) => a * b, 1) <= 4000 ? o : undefined; };
const SHAPES = ['box', 'cylinder', 'cone', 'sphere', 'capsule', 'torus', 'poly', 'path', 'lathe'];
// 每种指令:能写哪些字段、哪些必须有
const OPS = {
  add: [{ shape: (v) => (SHAPES.includes(v) ? v : undefined), name: T(40), at: vec(3), size, ...TURN, array, points: pts(400), profile: pts(200), height: N(0.001, 200), radius: N(0.002, 50), closed: B, tube: N(0.005, 0.24), sides: N(3, 64), bevel: N(0, 5), ...SKIN }, ['at']],
  mesh: [{ name: T(40), points: pts(40000), faces: (v) => (Array.isArray(v) && v.length && v.length <= 40000 && v.every((f) => Array.isArray(f) && f.length >= 3 && f.length <= 64 && f.every((i) => Number.isInteger(i) && i >= 0)) ? v : undefined), at: vec(3), size: N(0.001, 1000), ...TURN, ...SKIN }, ['points', 'faces']],
  wall: [{ name: T(40), from: vec(3), to: vec(3, -500, 500, 2), height: N(0.05, 100), thick: N(0.02, 5), openings: list(HOLE, 80), ...SKIN }, ['from', 'to', 'height']],
  room: [{ name: T(40), at: vec(3), size: vec(3, 0.5, 300), rot: N(-3600, 3600), thick: N(0.02, 5), openings: list(HOLE, 120), open: (v) => (Array.isArray(v) ? v.filter((x) => ['n', 's', 'e', 'w'].includes(x)) : undefined), floor: mat, ceiling: mat, ...SKIN }, ['at', 'size']],
  stairs: [{ name: T(40), from: vec(3), to: vec(3), width: N(0.3, 60), ...SKIN }, ['from', 'to']],
  cut: [{ box, at: vec(3), size: vec(3, 0.001, 500), rot: N(-3600, 3600), name: T(40), material: T(60) }, []],
  remove: [PICK, []],
  move: [{ ...PICK, by: vec(3), rot: N(-3600, 3600), scale: size, about: vec(3) }, []],
  copy: [{ ...PICK, as: T(40), by: vec(3), rot: N(-3600, 3600), scale: size, about: vec(3), n: N(1, 500) }, []],
  pull: [{ ...PICK, by: vec(3) }, ['box', 'by']],
  paint: [{ name: T(40), was: T(60), box, ...SKIN }, []], // was:只刷原来是这种材质的;material:刷成哪种
  clear: [{}, []],
};
export const OP_NAMES = Object.keys(OPS);

/** 查一批指令。写错的字段、缺的东西一条条说出来,不悄悄吞掉 */
export function vetOps(raw, tag) {
  const ok = [], odd = [];
  raw.forEach((o, i) => {
    const at = `第 ${i + 1} 条`; if (!o || typeof o !== 'object' || !Object.hasOwn(OPS, o.op)) { odd.push(`${at}: 没有 ${String(o?.op).slice(0, 20)} 这种操作,有:${OP_NAMES.join('、')}`); return; }
    const [rule, need] = OPS[o.op], out = { op: o.op, k: `${tag}.${i}` }; let bad = false;
    for (const [k, v] of Object.entries(o)) {
      if (k === 'op' || v === undefined || v === null) continue; if (!Object.hasOwn(rule, k)) { odd.push(`${at} ${o.op}: 没有 ${k} 这个字段,有:${Object.keys(rule).join('、')}`); continue; }
      const x = rule[k](v); if (x === undefined) { odd.push(`${at} ${o.op}: ${k} 的值用不了`); if (['box', 'name', 'material', 'at', 'size', 'rot', 'points', 'faces', 'array'].includes(k)) bad = true; } else out[k] = x; // 位置、范围写错了还照做,多半会动错地方
    }
    if (out.at === undefined && Array.isArray(out.points)) out.at = [0, 0, 0]; // 点已经是地图坐标了,不用再说摆哪
    const miss = need.filter((k) => out[k] === undefined); if (miss.length) { odd.push(`${at} ${o.op}: 缺 ${miss.join('、')}`); return; } if (bad) return;
    if (['remove', 'move', 'copy', 'paint'].includes(o.op) && !out.name && !out.box && !(o.op === 'paint' ? out.was : out.material)) { odd.push(`${at} ${o.op}: 说清楚动哪些,给 box、name 或 material(paint 用 was)。要全部拆掉用 clear`); return; }
    if (o.op === 'cut' && !out.box && !(out.at && out.size)) { odd.push(`${at} cut: 给 box,或者 at 加 size`); return; }
    if (o.op === 'mesh' && out.faces.some((f) => f.some((n) => n >= out.points.length))) { odd.push(`${at} mesh: faces 里有的序号超出了 points`); return; }
    if (o.op === 'add' && ['poly', 'path'].includes(out.shape) && !out.points) { odd.push(`${at} add: ${out.shape} 要有 points`); return; }
    if (o.op === 'add' && out.shape === 'lathe' && !out.profile) { odd.push(`${at} add: lathe 要有 profile`); return; }
    ok.push(out);
  });
  return { ok, odd };
}

const skinOf = (o) => Object.fromEntries(Object.keys(SKIN).filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));
// 一面墙:沿着长度方向按门窗的边切成几段,每段洞的下面、上面各补一块
function wall(o, more = {}) {
  const [x0, y0, h] = o.from, [x1, y1] = o.to, len = Math.hypot(x1 - x0, y1 - y0), thick = o.thick || 0.24, rot = Math.atan2(y1 - y0, x1 - x0) * 180 / Math.PI, out = []; if (len < 0.01) return out;
  const put = (a, b, z0, z1, skin, t = thick) => { if (b - a < 0.005 || z1 - z0 < 0.005) return; const m = (a + b) / 2 / len; out.push({ op: 'add', shape: 'box', k: o.k, name: o.name, at: [x0 + (x1 - x0) * m, y0 + (y1 - y0) * m, h + z0], size: [b - a, t, z1 - z0], rot, ...skin, ...more }); };
  const holes = (o.openings || []).map((q) => ({ a: Math.max(0, (q.at ?? len / 2) - (q.w ?? 1) / 2), b: Math.min(len, (q.at ?? len / 2) + (q.w ?? 1) / 2), lo: q.sill ?? 0, hi: Math.min(o.height, (q.sill ?? 0) + (q.h ?? 2.1)), glass: q.glass })).filter((q) => q.b > q.a && q.hi > q.lo);
  const cuts = [...new Set([0, len, ...holes.flatMap((q) => [q.a, q.b])])].sort((a, b) => a - b), skin = skinOf(o);
  for (let i = 0; i + 1 < cuts.length; i++) { const a = cuts[i], b = cuts[i + 1], mid = (a + b) / 2, here = holes.filter((q) => q.a < mid && q.b > mid).sort((p, q) => p.lo - q.lo); let z = 0; for (const q of here) { put(a, b, z, q.lo, skin); z = Math.max(z, q.hi); } put(a, b, z, o.height, skin); }
  for (const q of holes) if (q.glass) put(q.a, q.b, q.lo, q.hi, { material: 'glass' }, 0.03);
  return out;
}
/** 拆成 add / mesh / cut / remove / move / copy / pull / paint / clear 这几种 */
export function expand(o) {
  if (o.op === 'wall') return wall(o);
  if (o.op === 'stairs') {
    const [x0, y0, h0] = o.from, [x1, y1, h1] = o.to, run = Math.hypot(x1 - x0, y1 - y0), up = h1 - h0, n = Math.max(1, Math.min(400, Math.ceil(Math.abs(up) / 0.17))), rot = Math.atan2(y1 - y0, x1 - x0) * 180 / Math.PI, w = o.width || 1.6;
    return Array.from({ length: n }, (_, i) => { const m = (i + 0.5) / n, top = up > 0 ? h0 + up * (i + 1) / n : h0 + up * i / n, t = Math.abs(up) / n + 0.12; return { op: 'add', shape: 'box', k: o.k, name: o.name, at: [x0 + (x1 - x0) * m, y0 + (y1 - y0) * m, top - t], size: [run / n + 0.01, w, t], rot, ...skinOf(o) }; });
  }
  if (o.op === 'room') { // at 是地面中心,size 是净空 [东西, 南北, 高]
    const [cx, cy, h] = o.at, [w, d, tall] = o.size, t = o.thick || 0.2, a = (o.rot || 0) * Math.PI / 180, P = (x, y) => [cx + x * Math.cos(a) - y * Math.sin(a), cy + x * Math.sin(a) + y * Math.cos(a)], X = w / 2 + t / 2, Y = d / 2 + t / 2, out = [], skin = skinOf(o);
    const sides = { s: [[-X - t / 2, -Y], [X + t / 2, -Y]], n: [[-X - t / 2, Y], [X + t / 2, Y]], w: [[-X, -Y + t / 2], [-X, Y - t / 2]], e: [[X, -Y + t / 2], [X, Y - t / 2]] };
    for (const [s, [p, q]] of Object.entries(sides)) { if (o.open?.includes(s)) continue; const len = Math.hypot(q[0] - p[0], q[1] - p[1]); out.push(...wall({ ...o, from: [...P(...p), h], to: P(...q), height: tall, thick: t, openings: (o.openings || []).filter((x) => (x.side || 's') === s).map((x) => ({ ...x, at: len / 2 + (x.at || 0) })) })); }
    const slab = (z, m) => out.push({ op: 'add', shape: 'box', k: o.k, name: o.name, at: [cx, cy, z], size: [w + t * 2, d + t * 2, 0.12], rot: o.rot || 0, ...(typeof m === 'string' ? { material: m } : skin) });
    if (o.floor !== false) slab(h - 0.12, o.floor); if (o.ceiling !== false) slab(h + tall, o.ceiling);
    return out;
  }
  return [o];
}
