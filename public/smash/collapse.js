// 承重:一栋楼每隔 0.4 米切一层,数这一层还剩多少柱子和墙。砸得撑不住了,就从那儿开始一片连一片塌下去。
// 柱子比墙顶用得多:截面是一圈封闭的小轮廓就算柱子,按面积算;别的按墙长算。
import { carve, dot, fan, sub, triNormal, unit, dress, along } from './cut.js';

const DH = 0.4, G = 2, REACH = 11, WARN = 0.75, BREAK = 0.4, SPREAD = 0.8, Q = 6;

export function createCollapse({ soup, coreOf }) {
  const all = new Map(); // 楼的代号 -> { box, sources }
  for (const s of soup.sources) { if (!s.part) continue; let b = all.get(s.part); if (!b) all.set(s.part, b = { part: s.part, box: [1e9, 1e9, 1e9, -1e9, -1e9, -1e9], sources: [], down: false }); b.sources.push(s); if (s.kind === 'stone') for (let k = 0; k < 3; k++) { b.box[k] = Math.min(b.box[k], s.box[k]); b.box[k + 3] = Math.max(b.box[k + 3], s.box[k + 3]); } }
  for (const [k, b] of all) if (b.box[4] - b.box[1] < 3.2 || !b.sources.some((s) => s.kind === 'stone')) all.delete(k);

  // 一批三角面在每层高度上切出来的线段 → 每个 2 米见方的格子有多少承重
  function weigh(b, tris, W, only) {
    const lines = new Map();
    for (const t of tris) {
      if (t.kind !== 'stone' && t.kind !== 'core') continue; const n = triNormal(t.v), l = Math.hypot(...n); if (l < 1e-9 || Math.abs(n[1]) / l > 0.5) continue;
      const y = t.v.map((p) => p[1]), k0 = Math.max(only ? only[2] : 0, Math.ceil((Math.min(...y) - b.y0) / DH)), k1 = Math.min(only ? only[5] : b.nh - 1, Math.floor((Math.max(...y) - b.y0) / DH));
      for (let k = k0; k <= k1; k++) { const h = b.y0 + k * DH + 0.0137, q = []; for (let i = 0; i < 3; i++) { const p = t.v[i], r = t.v[(i + 1) % 3]; if ((p[1] > h) !== (r[1] > h)) { const f = (h - p[1]) / (r[1] - p[1]); q.push([p[0] + (r[0] - p[0]) * f, p[2] + (r[2] - p[2]) * f]); } } if (q.length === 2) { let L = lines.get(k); if (!L) lines.set(k, L = []); L.push(q); } }
    }
    const put = (k, x, z, w) => { const i = Math.floor((x - b.box[0]) / G), j = Math.floor((z - b.box[2]) / G); if (i < 0 || j < 0 || i >= b.nx || j >= b.nz || (only && (i < only[0] || i > only[3] || j < only[1] || j > only[4]))) return; W[(k * b.nz + j) * b.nx + i] += w; };
    for (const [k, L] of lines) {
      const id = new Map(), up = [], find = (i) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; }, node = (p) => { const key = Math.round(p[0] * 80) * 1e6 + Math.round(p[1] * 80); let i = id.get(key); if (i === undefined) { i = up.length; up.push(i); id.set(key, i); } return i; }, e = L.map(([p, q]) => { const a = find(node(p)), c = find(node(q)); if (a !== c) up[a] = c; return c; }), box = new Map();
      L.forEach(([p, q], i) => { const r = find(e[i]); let x = box.get(r); if (!x) box.set(r, x = [1e9, 1e9, -1e9, -1e9, 0]); for (const v of [p, q]) { x[0] = Math.min(x[0], v[0]); x[1] = Math.min(x[1], v[1]); x[2] = Math.max(x[2], v[0]); x[3] = Math.max(x[3], v[1]); } x[4]++; });
      if (b.posts?.[k]) { for (const [p, q] of L) { const x = (p[0] + q[0]) / 2, z = (p[1] + q[1]) / 2; if (b.posts[k].some((c) => x > c.box[0] - 0.08 && x < c.box[2] + 0.08 && z > c.box[1] - 0.08 && z < c.box[3] + 0.08)) continue; const l = Math.hypot(q[0] - p[0], q[1] - p[1]), n = Math.ceil(l); for (let s = 0; s < n; s++) { const f = (s + 0.5) / n; put(k, p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f, l / n * 0.13); } } continue; } // 柱子另外记着砸掉了几成,见 bite
      const post = new Set(); for (const [r, x] of box) { const w = x[2] - x[0], d = x[3] - x[1]; if (x[4] > 3 && w > 0.28 && d > 0.28 && w < 1.7 && d < 1.7) { post.add(r); (b.found[k] ??= []).push({ box: x, w: w * d * 6, gone: new Uint8Array(Q * Q), left: 1 }); put(k, (x[0] + x[2]) / 2, (x[1] + x[3]) / 2, w * d * 6); } }
      L.forEach(([p, q], i) => { if (post.has(find(e[i]))) return; const l = Math.hypot(q[0] - p[0], q[1] - p[1]), n = Math.ceil(l / 1); for (let s = 0; s < n; s++) { const f = (s + 0.5) / n; put(k, p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f, l / n * 0.13); } });
    }
  }
  function open(b) {
    if (b.W0) return b; b.y0 = b.box[1] + 0.3; b.nh = Math.ceil((b.box[4] - b.y0) / DH); b.nx = Math.ceil((b.box[3] - b.box[0]) / G) + 1; b.nz = Math.ceil((b.box[5] - b.box[2]) / G) + 1; b.W0 = new Float32Array(b.nh * b.nx * b.nz); b.found = Array.from({ length: b.nh }, () => []); b.posts = null;
    const tris = []; for (const s of b.sources) if (s.kind === 'stone') for (const t of soup.open(s)) tris.push(t); weigh(b, tris, b.W0); b.W = b.W0.slice(); b.posts = b.found;
    b.roof = new Int16Array(b.nx * b.nz).fill(-1); for (let k = 0; k < b.nh; k++) for (let i = 0; i < b.nx * b.nz; i++) if (b.W0[k * b.nx * b.nz + i] > 0.02) b.roof[i] = k; return b;
  }
  // 一锤啃掉柱子的哪几成:截面分成 6×6 个点,落在坑里的算没了
  function bite(b, { P, N, R, D }, fallen) {
    const k0 = Math.max(0, Math.floor((P[1] - R - b.y0) / DH)), k1 = Math.min(b.nh - 1, Math.ceil((P[1] + R - b.y0) / DH));
    for (let k = k0; k <= k1; k++) for (const c of b.posts[k]) { if (P[0] < c.box[0] - 1.2 || P[0] > c.box[2] + 1.2 || P[2] < c.box[1] - 1.2 || P[2] > c.box[3] + 1.2) continue; for (let n = 0; n < Q * Q; n++) { if (c.gone[n]) continue; const e = [c.box[0] + (c.box[2] - c.box[0]) * ((n % Q) + 0.5) / Q - P[0], b.y0 + k * DH - P[1], c.box[1] + (c.box[3] - c.box[1]) * (Math.floor(n / Q) + 0.5) / Q - P[2]], h = -dot(e, N), r = Math.sqrt(Math.max(0, dot(e, e) - h * h)); if (h > -0.1 && h < D * 1.05 && r < R * 0.95) c.gone[n] = 1; } let g = 0; for (const v of c.gone) g += v; c.left = 1 - g / (Q * Q); }
    for (const f of fallen) for (let k = Math.max(0, Math.floor((f[1] - b.y0) / DH)); k <= Math.min(b.nh - 1, Math.ceil((f[4] - b.y0) / DH)); k++) for (const c of b.posts[k]) { const x = (c.box[0] + c.box[2]) / 2, z = (c.box[1] + c.box[3]) / 2; if (x > f[0] && x < f[3] && z > f[2] && z < f[5]) c.left = 0; }
  }
  // 每 5 根里断一两根没事,断多了才塌:剩不到三成的柱子就当断了
  const holds = (c) => (c.left < 0.3 ? 0 : c.w * Math.min(1, c.left * 1.15));
  // (i,j) 这一格在第 k 层高度上还剩几成支撑,附近的柱子和墙一起分担
  function left(b, i, j, k, out) { let a = 0, c = 0; const R = Math.ceil(REACH / G); for (let q = -R; q <= R; q++) for (let p = -R; p <= R; p++) { const x = i + p, z = j + q; if (x < 0 || z < 0 || x >= b.nx || z >= b.nz) continue; const d = Math.hypot(p, q) * G; if (d > REACH) continue; const g = (1 - (d / REACH) ** 2) ** 2, n = (k * b.nz + z) * b.nx + x; c += b.W0[n] * g; if (!out?.[z * b.nx + x]) a += Math.min(b.W[n], b.W0[n]) * g; } return c > 0.12 ? a / c : 1; }

  /** 砸完一下:返回这栋楼最悬的地方 { b, left, at } */
  function check(P, B, blow, fallen = []) {
    let b = null; for (const x of all.values()) if (!x.down && P[0] > x.box[0] - 0.6 && P[0] < x.box[3] + 0.6 && P[1] > x.box[1] - 0.5 && P[1] < x.box[4] + 0.5 && P[2] > x.box[2] - 0.6 && P[2] < x.box[5] + 0.6 && (!b || x.sources.length < b.sources.length)) b = x; if (!b) return null; open(b);
    const r = [Math.floor((B[0] - b.box[0]) / G), Math.floor((B[2] - b.box[2]) / G), Math.floor((B[1] - b.y0) / DH), Math.floor((B[3] - b.box[0]) / G), Math.floor((B[5] - b.box[2]) / G), Math.floor((B[4] - b.y0) / DH)].map((v, i) => Math.max(0, Math.min(v, [b.nx, b.nz, b.nh][i % 3] - 1)));
    for (let k = r[2]; k <= r[5]; k++) for (let j = r[1]; j <= r[4]; j++) for (let i = r[0]; i <= r[3]; i++) b.W[(k * b.nz + j) * b.nx + i] = 0;
    bite(b, blow, fallen); weigh(b, soup.gather([b.box[0] + r[0] * G - 1.8, b.y0 + r[2] * DH - 0.1, b.box[2] + r[1] * G - 1.8, b.box[0] + (r[3] + 1) * G + 1.8, b.y0 + r[5] * DH + 0.2, b.box[2] + (r[4] + 1) * G + 1.8]).filter((t) => !t.rubble), b.W, r); for (let k = r[2]; k <= r[5]; k++) for (const c of b.posts[k]) { const i = Math.floor(((c.box[0] + c.box[2]) / 2 - b.box[0]) / G), j = Math.floor(((c.box[1] + c.box[3]) / 2 - b.box[2]) / G); if (i >= r[0] && i <= r[3] && j >= r[1] && j <= r[4]) b.W[(k * b.nz + j) * b.nx + i] += holds(c); }
    let worst = 1, at = null; for (let k = r[2]; k <= r[5]; k++) for (let j = Math.max(0, r[1] - 2); j <= Math.min(b.nz - 1, r[4] + 2); j++) for (let i = Math.max(0, r[0] - 2); i <= Math.min(b.nx - 1, r[3] + 2); i++) { let top = -1; for (let q = -1; q <= 1; q++) for (let p = -1; p <= 1; p++) top = Math.max(top, b.roof[(j + q) * b.nx + i + p] ?? -1); if ((top - k) * DH < 2.4) continue; const v = left(b, i, j, k); if (v < worst) { worst = v; at = [b.box[0] + (i + 0.5) * G, b.y0 + k * DH, b.box[2] + (j + 0.5) * G]; b.weak = [i, j, k]; } }
    return { b, left: worst, at, warn: worst < WARN, fails: worst < BREAK };
  }

  /** 哪一片什么时候塌:从最先撑不住的地方往外传 */
  function plan(b) {
    const n = b.nx * b.nz, T = new Float32Array(n).fill(1e9), k = b.weak[2], out = new Uint8Array(n), i0 = b.weak[1] * b.nx + b.weak[0]; for (let j = 0; j < b.nz; j++) for (let i = 0; i < b.nx; i++) if (Math.hypot(i - b.weak[0], j - b.weak[1]) * G < 5) { T[j * b.nx + i] = Math.hypot(i - b.weak[0], j - b.weak[1]) * 0.07; out[j * b.nx + i] = 1; } T[i0] = 0;
    for (let turn = 0; turn < 80; turn++) { let any = false; const add = []; for (let j = 0; j < b.nz; j++) for (let i = 0; i < b.nx; i++) { const c = j * b.nx + i; if (out[c]) continue; let near = 1e9; for (let q = -2; q <= 2; q++) for (let p = -2; p <= 2; p++) { const x = i + p, z = j + q; if (x >= 0 && z >= 0 && x < b.nx && z < b.nz && out[z * b.nx + x]) near = Math.min(near, T[z * b.nx + x] + Math.hypot(p, q) * G * 0.13); } if (near < 1e8 && left(b, i, j, k, out) < SPREAD) add.push([c, near + Math.random() * 0.14]); } for (const [c, t] of add) { T[c] = t; out[c] = 1; any = true; } if (!any) break; }
    // 边上没有柱子也没有墙的格子,跟着最近的一起走
    return (x, y, z) => { const i = Math.floor((x - b.box[0]) / G), j = Math.floor((z - b.box[2]) / G); let t = 1e9; for (let q = -2; q <= 2; q++) for (let p = -2; p <= 2; p++) { const u = i + p, v = j + q; if (u >= 0 && v >= 0 && u < b.nx && v < b.nz) t = Math.min(t, T[v * b.nx + u] + Math.hypot(p, q) * 0.12); } const h0 = b.y0 + k * DH; return t > 1e8 ? null : t + (y < h0 - 0.8 ? 0.3 + (h0 - y) * 0.06 : Math.max(0, y - h0) * 0.014) + Math.random() * 0.07; };
  }

  /** 把整栋楼切成一两百到四百块。是个生成器,分几十帧做完,趁着楼在吱呀作响的那两秒 */
  function* split(b, room = 300) {
    // 门窗、栏杆、空调这些小件是全校共用的,没写属于哪栋:挨着这栋楼的就算它的,一层一层认(墙→窗框→玻璃)
    if (!b.kin) { const mine = new Set(b.sources), rest = soup.sources.filter((s) => s.inst >= 0 && !s.part && s.kind !== 'ground' && s.kind !== 'skin' && [0, 1, 2].every((k) => s.box[k] < b.box[k + 3] + 0.6 && s.box[k + 3] > b.box[k] - 0.6)); let c = 0; for (let turn = 0; turn < 3; turn++) { const add = []; for (const s of rest) { if (mine.has(s)) continue; if (++c % 40 === 0) yield 0; let hit = false; soup.query([s.box[0] - 0.12, s.box[1] - 0.12, s.box[2] - 0.12, s.box[3] + 0.12, s.box[4] + 0.12, s.box[5] + 0.12], (t) => { if (t.src && mine.has(t.src)) hit = true; }); if (hit) add.push(s); } for (const s of add) { mine.add(s); b.sources.push(s); } if (!add.length) break; } b.kin = true; }
    const V = (b.box[3] - b.box[0]) * (b.box[4] - b.box[1]) * (b.box[5] - b.box[2]), k = Math.max(0.72, Math.min(1.7, Math.cbrt(V / (room * 1.25 * 48)))), S = [3.9 * k, 3.2 * k, 3.9 * k], N = S.map((s, q) => Math.ceil((b.box[q + 3] - b.box[q]) / s) + 2), seeds = [], at = (i, j, l) => (i < 0 || j < 0 || l < 0 || i >= N[0] || j >= N[1] || l >= N[2] ? null : seeds[(l * N[1] + j) * N[0] + i]);
    for (let l = 0; l < N[2]; l++) for (let j = 0; j < N[1]; j++) for (let i = 0; i < N[0]; i++) seeds.push({ p: [b.box[0] + (i - 0.5 + (Math.random() - 0.5) * 0.72 + (j % 2) * 0.35) * S[0], b.box[1] + (j - 0.5 + (Math.random() - 0.5) * 0.6) * S[1], b.box[2] + (l - 0.5 + (Math.random() - 0.5) * 0.72 + (j % 2) * 0.35) * S[2]], g: [i, j, l], tris: [], planes: null });
    const cellOf = (p) => p.map((v, q) => Math.max(0, Math.min(N[q] - 1, Math.floor((v - b.box[q]) / S[q] + 1)))), hood = (g, r, fn) => { for (let l = -r; l <= r; l++) for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) { const s = at(g[0] + i, g[1] + j, g[2] + l); if (s) fn(s); } };
    const near = (p) => { let best = null, d = 1e18; hood(cellOf(p), 1, (s) => { const q = (s.p[0] - p[0]) ** 2 + (s.p[1] - p[1]) ** 2 + (s.p[2] - p[2]) ** 2; if (q < d) { d = q; best = s; } }); return best; };
    const planes = (s) => { if (s.planes) return s.planes; s.planes = []; hood(s.g, 2, (q) => { if (q === s) return; const e = sub(q.p, s.p), l = Math.hypot(e[0], e[1], e[2]); if (l < 3.1 * Math.max(...S)) s.planes.push({ n: unit(e), d: dot(unit(e), [0, 1, 2].map((x) => (s.p[x] + q.p[x]) / 2)), l }); }); s.planes.sort((x, y) => x.l - y.l); return s.planes; };
    const list = []; for (const s of b.sources) { if (s.gone || s.kind === 'glass' || s.kind === 'skin') continue; soup.open(s); let small = null; if (s.inst >= 0 || s.n < 90) { const c = [0, 1, 2].map((q) => (s.box[q] + s.box[q + 3]) / 2); if (Math.max(s.box[3] - s.box[0], s.box[4] - s.box[1], s.box[5] - s.box[2]) < 2.4) small = near(c); } for (const t of s.tris) if (!t.gone) list.push([t, small]); } // 小件不切,整件跟着最近的那块走
    const pad = [b.box[0] - 0.3, b.box[1] - 0.2, b.box[2] - 0.3, b.box[3] + 0.3, b.box[4] + 0.3, b.box[5] + 0.3]; soup.query(pad, (t) => { if (t.patch && t.kind !== 'skin' && t.kind !== 'ground' && !t.rubble) list.push([t, null]); }); let n = 0;
    for (const [t, own] of list) {
      if (++n % 260 === 0) yield n / list.length; const keep = { m: t.m, kind: t.kind }; if (own) { own.tris.push({ v: t.v, ...keep }); continue; }
      const a = t.v.map(near); if (a[0] === a[1] && a[1] === a[2]) { a[0].tris.push({ v: t.v, ...keep }); continue; }
      const lo = cellOf([0, 1, 2].map((q) => t.box[q])), hi = cellOf([0, 1, 2].map((q) => t.box[q + 3])), nf = unit(triNormal(t.v)), thick = t.kind === 'stone' ? 0.22 : 0; let rest = 0;
      for (let l = lo[2] - 1; l <= hi[2] + 1; l++) for (let j = lo[1] - 1; j <= hi[1] + 1; j++) for (let i = lo[0] - 1; i <= hi[0] + 1; i++) { const s = at(i, j, l); if (!s) continue; if (++rest % 200 === 0) yield n / list.length; const p = carve({ v: t.v, t: [-1, -1, -1] }, planes(s)); if (!p) continue; fan(p, (v) => s.tris.push({ v, ...keep })); if (!thick) continue; const m = coreOf(t.m, 'stone'); p.t.forEach((tag, e) => { if (tag < 0) return; const x = p.v[e], y = p.v[(e + 1) % p.v.length], c = along(y, nf, -thick), d = along(x, nf, -thick); if (Math.hypot(...sub(y, x).slice(0, 3)) < 0.02) return; s.tris.push({ v: dress([x, y, c], true), m, kind: 'core' }, { v: dress([x, c, d], true), m, kind: 'core' }); }); }
    }
    b.pieces = seeds.filter((s) => s.tris.length > 0); b.list = list.map((x) => x[0]); return 1;
  }
  return { all, open, check, plan, split, WARN, BREAK, clear() { for (const b of all.values()) { b.down = false; if (b.W0) { b.W = b.W0.slice(); for (const l of b.posts) for (const c of l) { c.left = 1; c.gone.fill(0); } } b.pieces = b.list = null; } } };
}
