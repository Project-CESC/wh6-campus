// 承重:先称出每层楼板和墙柱有多重,再每隔 0.4 米切一层,算这一层每根柱子、每段墙各扛多少。
// 柱子砸细了承载力就打折,压垮以后它那份重量转给邻居,邻居也扛不住就接着垮——楼就是这么一片连一片塌下去的。
// 柱子比墙顶用得多:截面是一圈封闭的小轮廓就算柱子,按面积算;别的按墙长算。
import { carve, dot, fan, sub, triNormal, unit, dress, along } from './cut.js';

const DH = 0.4, G = 2, REACH = 9, SPARE = 1.6, WARN = 0.76, SLAB = 5, SELF = 5, Q = 6; // SPARE:设计时留的余量;SLAB:楼板连同桌椅和人,千牛每平方米;SELF:墙柱自重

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
    // 楼板:躺平的面,上下两面各算一半
    b.F = new Float32Array(b.nh * b.nx * b.nz); for (const t of tris) { const e = triNormal(t.v), l = Math.hypot(...e); if (l < 1e-6 || Math.abs(e[1]) / l < 0.7) continue; const n = Math.min(60, Math.ceil(Math.sqrt(l / 2) / 0.8)), w = l / 2 * SLAB * 0.5 / (n * n); for (let u = 0; u < n; u++) for (let v = 0; v < n; v++) { let p = (u + 0.5) / n, q = (v + 0.5) / n; if (p + q > 1) { p = 1 - p; q = 1 - q; } const at = [0, 1, 2].map((k) => t.v[0][k] + (t.v[1][k] - t.v[0][k]) * p + (t.v[2][k] - t.v[0][k]) * q), i = Math.floor((at[0] - b.box[0]) / G), j = Math.floor((at[2] - b.box[2]) / G), k = Math.min(b.nh - 1, Math.floor((at[1] - b.y0) / DH)); if (i >= 0 && j >= 0 && k >= 0 && i < b.nx && j < b.nz) b.F[(k * b.nz + j) * b.nx + i] += w; } } return b;
  }
  // 一锤啃掉柱子的哪几成:截面分成 6×6 个点,落在坑里的算没了
  function bite(b, { P, N, R, D }, fallen) {
    const k0 = Math.max(0, Math.floor((P[1] - R - b.y0) / DH)), k1 = Math.min(b.nh - 1, Math.ceil((P[1] + R - b.y0) / DH));
    for (let k = k0; k <= k1; k++) for (const c of b.posts[k]) { if (P[0] < c.box[0] - 1.2 || P[0] > c.box[2] + 1.2 || P[2] < c.box[1] - 1.2 || P[2] > c.box[3] + 1.2) continue; for (let n = 0; n < Q * Q; n++) { if (c.gone[n]) continue; const e = [c.box[0] + (c.box[2] - c.box[0]) * ((n % Q) + 0.5) / Q - P[0], b.y0 + k * DH - P[1], c.box[1] + (c.box[3] - c.box[1]) * (Math.floor(n / Q) + 0.5) / Q - P[2]], h = -dot(e, N), r = Math.sqrt(Math.max(0, dot(e, e) - h * h)); if (h > -0.1 && h < D * 1.05 && r < R * 0.95) c.gone[n] = 1; } let g = 0; for (const v of c.gone) g += v; c.left = 1 - g / (Q * Q); }
    for (const f of fallen) for (let k = Math.max(0, Math.floor((f[1] - b.y0) / DH)); k <= Math.min(b.nh - 1, Math.ceil((f[4] - b.y0) / DH)); k++) for (const c of b.posts[k]) { const x = (c.box[0] + c.box[2]) / 2, z = (c.box[1] + c.box[3]) / 2; if (x > f[0] && x < f[3] && z > f[2] && z < f[5]) c.left = 0; }
  }
  // 削薄的柱子还能顶多少:按剩下的截面算,只剩一层皮就当断了
  const holds = (c) => (c.left < 0.12 ? 0 : c.w * c.left);
  // ---- 荷载(千牛)。第 k 层高度往上所有楼板、墙柱有多重,按平面位置记在每个 2 米格子里
  function above(b, k) {
    b.load ??= []; if (b.load[k]) return b.load[k]; const n = b.nx * b.nz, q = new Float32Array(n); for (let h = k + 1; h < b.nh; h++) for (let c = 0; c < n; c++) q[c] += b.F[h * n + c] + b.W0[h * n + c] * SELF; return (b.load[k] = q);
  }
  // 每一格的重量分给周围的柱子和墙:近的多分,粗的多分。返回每处支撑实际扛着多少
  function share(b, q, K, den) {
    const { nx, nz } = b, n = nx * nz, L = new Float32Array(n), R = Math.ceil(REACH / G), far = b.kern ??= (() => { const l = []; for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) { const d = Math.hypot(x, y) * G; if (d < REACH) l.push([x, y, (1 - (d / REACH) ** 2) ** 2]); } return l; })(); den.fill(0);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const k = K[j * nx + i]; if (k <= 0) continue; for (const [x, y, g] of far) { const u = i + x, v = j + y; if (u >= 0 && v >= 0 && u < nx && v < nz) den[v * nx + u] += k * g; } }
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const k = K[j * nx + i]; if (k <= 0) continue; let s = 0; for (const [x, y, g] of far) { const u = i + x, v = j + y; if (u >= 0 && v >= 0 && u < nx && v < nz) { const c = v * nx + u; if (q[c] > 0) s += g * q[c] / den[c]; } } L[j * nx + i] = s * k; }
    void n; return L;
  }
  /**
   * 第 k 层高度上算一遍受力。设计时每根柱子留了 SPARE 倍的余量;被削掉的按剩余截面打折,超了就压垮,它扛的重量立刻转给邻居,再看邻居扛不扛得住。
   * 返回最吃力的那根用掉了几成承载力、连带压垮了几处、每处第几轮垮的
   */
  function solve(b, k) {
    const n = b.nx * b.nz, o = k * n, q = above(b, k), den = new Float32Array(n), K = new Float32Array(n), left = new Float32Array(n); b.base ??= [];
    if (!b.base[k]) { for (let c = 0; c < n; c++) K[c] = b.W0[o + c] > 0.02 ? b.W0[o + c] : 0; const d0 = new Float32Array(n); b.base[k] = { L: share(b, q, K, d0), den: d0 }; }
    const { L: L0, den: d0 } = b.base[k], when = new Int16Array(n).fill(-1), sag = new Int16Array(n).fill(-1); let peak = 1 / SPARE, spot = -1, dragged = 0, turn = 0;
    for (let c = 0; c < n; c++) { const w = b.W0[o + c]; if (w <= 0.02) continue; left[c] = Math.min(1, b.W[o + c] / w); if (left[c] < 0.12) { left[c] = 0; when[c] = 0; } }
    for (; turn < 60; turn++) {
      for (let c = 0; c < n; c++) K[c] = left[c] > 0 ? b.W0[o + c] * Math.sqrt(left[c]) : 0; const L = share(b, q, K, den); for (let c = 0; c < n; c++) if (sag[c] < 0 && d0[c] > 0 && den[c] < d0[c] * 0.5) sag[c] = turn;
      let any = false; for (let c = 0; c < n; c++) { if (left[c] <= 0 || L0[c] < 4) continue; const use = L[c] / (L0[c] * SPARE * left[c]); if (!turn && left[c] > 0.6 && use > peak) { peak = use; spot = c; } if (use > 1) { if (left[c] > 0.6) dragged++; left[c] = 0; when[c] = turn + 1; any = true; } } if (!any) break;
    }
    return { peak, spot, dragged, when, sag, turns: turn };
  }

  /** 砸完一下:返回这栋楼最悬的地方 { b, left, at } */
  function check(P, B, blow, fallen = []) {
    let b = null; for (const x of all.values()) if (!x.down && P[0] > x.box[0] - 0.6 && P[0] < x.box[3] + 0.6 && P[1] > x.box[1] - 0.5 && P[1] < x.box[4] + 0.5 && P[2] > x.box[2] - 0.6 && P[2] < x.box[5] + 0.6 && (!b || x.sources.length < b.sources.length)) b = x; if (!b) return null; open(b);
    const r = [Math.floor((B[0] - b.box[0]) / G), Math.floor((B[2] - b.box[2]) / G), Math.floor((B[1] - b.y0) / DH), Math.floor((B[3] - b.box[0]) / G), Math.floor((B[5] - b.box[2]) / G), Math.floor((B[4] - b.y0) / DH)].map((v, i) => Math.max(0, Math.min(v, [b.nx, b.nz, b.nh][i % 3] - 1)));
    for (let k = r[2]; k <= r[5]; k++) for (let j = r[1]; j <= r[4]; j++) for (let i = r[0]; i <= r[3]; i++) b.W[(k * b.nz + j) * b.nx + i] = 0;
    bite(b, blow, fallen); weigh(b, soup.gather([b.box[0] + r[0] * G - 1.8, b.y0 + r[2] * DH - 0.1, b.box[2] + r[1] * G - 1.8, b.box[0] + (r[3] + 1) * G + 1.8, b.y0 + r[5] * DH + 0.2, b.box[2] + (r[4] + 1) * G + 1.8]).filter((t) => !t.rubble), b.W, r); for (let k = r[2]; k <= r[5]; k++) for (const c of b.posts[k]) { const i = Math.floor(((c.box[0] + c.box[2]) / 2 - b.box[0]) / G), j = Math.floor(((c.box[1] + c.box[3]) / 2 - b.box[2]) / G); if (i >= r[0] && i <= r[3] && j >= r[1] && j <= r[4]) b.W[(k * b.nz + j) * b.nx + i] += holds(c); }
    // 砸到的这几层里,挑剩下的支撑最少的两层来算
    const n = b.nx * b.nz, levels = []; for (let k = r[2]; k <= r[5]; k++) { let a = 0, c = 0; for (let j = r[1]; j <= r[4]; j++) for (let i = r[0]; i <= r[3]; i++) { const q = (k * b.nz + j) * b.nx + i; c += b.W0[q]; a += Math.min(b.W[q], b.W0[q]); } if (c > 0.05) levels.push([c - a, k]); } levels.sort((p, q) => q[0] - p[0]);
    let worst = null; for (const [, k] of levels.slice(0, 2)) { const v = solve(b, k); if (!worst || v.dragged > worst.dragged || (v.dragged === worst.dragged && v.peak > worst.peak)) worst = Object.assign(v, { k }); }
    const mid = [Math.floor((P[0] - b.box[0]) / G), Math.floor((P[2] - b.box[2]) / G)].map((v, i) => Math.max(0, Math.min(v, [b.nx, b.nz][i] - 1))); if (!worst) return { b, left: 1, use: 1 / SPARE, at: P, warn: false, fails: false };
    const c = worst.spot >= 0 ? worst.spot : mid[1] * b.nx + mid[0], use = Math.min(1, worst.peak); b.weak = [mid[0], mid[1], worst.k]; void n;
    return { b, use, left: 1 - (use - 1 / SPARE) / (1 - 1 / SPARE), dragged: worst.dragged, at: [b.box[0] + (c % b.nx + 0.5) * G, b.y0 + worst.k * DH, b.box[2] + (Math.floor(c / b.nx) + 0.5) * G], warn: use > WARN, fails: worst.dragged >= Math.min(4, b.posts[worst.k].length / 3) }; // 只压垮一两处,楼还站得住
  }

  /** 哪一片什么时候塌:照着受力一轮轮压垮的先后 */
  function plan(b) {
    const n = b.nx * b.nz, T = new Float32Array(n).fill(1e9), k = b.weak[2], v = solve(b, k), far = (i, j) => Math.hypot(i - b.weak[0], j - b.weak[1]) * G;
    for (let j = 0; j < b.nz; j++) for (let i = 0; i < b.nx; i++) { const c = j * b.nx + i; let t = v.sag[c] >= 0 ? v.sag[c] : 1e9; for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) { const a = i + x, d = j + y; if (a >= 0 && d >= 0 && a < b.nx && d < b.nz && v.when[d * b.nx + a] > 0) t = Math.min(t, v.when[d * b.nx + a]); } if (far(i, j) < 4.5) t = 0; if (t < 1e8) T[c] = Math.max(t * 0.16, far(i, j) * 0.07) + Math.random() * 0.12; }
    // 边上没有柱子也没有墙的格子,跟着最近的一起走
    return (x, y, z) => { const i = Math.floor((x - b.box[0]) / G), j = Math.floor((z - b.box[2]) / G); let t = 1e9; for (let q = -2; q <= 2; q++) for (let p = -2; p <= 2; p++) { const u = i + p, w = j + q; if (u >= 0 && w >= 0 && u < b.nx && w < b.nz) t = Math.min(t, T[w * b.nx + u] + Math.hypot(p, q) * 0.12); } const h0 = b.y0 + k * DH; return t > 1e8 ? null : t + (y < h0 - 0.8 ? 0.3 + (h0 - y) * 0.06 : Math.max(0, y - h0) * 0.014) + Math.random() * 0.07; };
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
    for (const s of soup.leaves) if (s.part === b.part && !s.gone) for (const t of soup.open(s)) if (!t.gone) near([0, 1, 2].map((q) => (t.v[0][q] + t.v[1][q] + t.v[2][q]) / 3)).tris.push({ v: t.v, m: t.m, kind: 'leaf' }); // 爬在楼上的藤和花跟着走
    b.pieces = seeds.filter((s) => s.tris.length > 0); b.list = list.map((x) => x[0]); return 1;
  }
  return { all, open, check, plan, solve, split, WARN, SPARE, clear() { for (const b of all.values()) { b.down = false; if (b.W0) { b.W = b.W0.slice(); for (const l of b.posts) for (const c of l) { c.left = 1; c.gone.fill(0); } } b.pieces = b.list = null; } } };
}
