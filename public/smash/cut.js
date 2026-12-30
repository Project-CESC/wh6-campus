// 砸碎:在砸的那一点周围排出一片不规则的碎裂单元,拿它们去切真实的三角面。
// 洞和碎块是同一刀切出来的,所以严丝合缝;切口往里长出断面(砖芯、混凝土、土)。
// 只算数,不碰画面。坐标是 three 的 (x 东, y 上, z 南)。
// 顶点写成 [x,y,z, nx,ny,nz, u,v];多边形是 { v: 顶点, t: 每条边的记号 },记号 ≥ 0 就是哪一刀切出来的边。

export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const unit = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const along = (p, d, k) => [p[0] + d[0] * k, p[1] + d[1] * k, p[2] + d[2] * k];
export const triNormal = (v) => cross(sub(v[1], v[0]), sub(v[2], v[0]));

// 同一个种子永远砸出同一个样子,别人那边重放也一样
export function rng(seed) { let s = (seed >>> 0) || 1; return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// 空间里的平滑随机,断面的坑洼靠它。洞那边和碎块那边算出来是同一个值
const h3 = (x, y, z) => { let n = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1274126177); n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
export function bump(x, y, z) {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z); let a = x - i, b = y - j, c = z - k; a = a * a * (3 - 2 * a); b = b * b * (3 - 2 * b); c = c * c * (3 - 2 * c);
  const m = (p, q, t) => p + (q - p) * t, e = (dy, dz) => m(h3(i, j + dy, k + dz), h3(i + 1, j + dy, k + dz), a);
  return m(m(e(0, 0), e(1, 0), b), m(e(0, 1), e(1, 1), b), c) * 2 - 1;
}

// 一刀:n·x <= d 那边是里面。返回 { a: 里面, b: 外面 }
export function slice(poly, n, d, tag) {
  const V = poly.v, T = poly.t, c = V.length, D = new Array(c); let pos = false, neg = false;
  for (let i = 0; i < c; i++) { const q = V[i][0] * n[0] + V[i][1] * n[1] + V[i][2] * n[2] - d; D[i] = Math.abs(q) < 1e-6 ? 0 : q; if (D[i] > 0) pos = true; else if (D[i] < 0) neg = true; }
  if (!pos) return { a: poly, b: null }; if (!neg) return { a: null, b: poly };
  const a = { v: [], t: [] }, b = { v: [], t: [] };
  for (let i = 0; i < c; i++) {
    const j = (i + 1) % c, p = V[i], r = V[j], dp = D[i], dr = D[j];
    if (dp <= 0) { a.v.push(p); a.t.push(T[i]); } else { b.v.push(p); b.t.push(T[i]); }
    if ((dp <= 0) !== (dr <= 0)) {
      const f = dp / (dp - dr), x = new Array(8); for (let k = 0; k < 8; k++) x[k] = p[k] + (r[k] - p[k]) * f;
      a.v.push(x); b.v.push(x); if (dp <= 0) { a.t.push(tag); b.t.push(T[i]); } else { a.t.push(T[i]); b.t.push(tag); }
    }
  }
  return { a: a.v.length > 2 ? a : null, b: b.v.length > 2 ? b : null };
}
// 拿一个凸的单元去切:里面剩一块,外面剩几块
export function carve(poly, planes, outside) { let p = poly; const out = []; for (let k = 0; k < planes.length; k++) { const r = slice(p, planes[k].n, planes[k].d, k); if (r.b) out.push(r.b); if (!r.a) { return null; } p = r.a; } if (outside) outside.push(...out); return p; }
export function area(poly) { let s = [0, 0, 0]; const o = poly.v[0]; for (let i = 1; i + 1 < poly.v.length; i++) { const c = cross(sub(poly.v[i], o), sub(poly.v[i + 1], o)); s = [s[0] + c[0], s[1] + c[1], s[2] + c[2]]; } return Math.hypot(...s) / 2; }
export function fan(poly, fn) { for (let i = 1; i + 1 < poly.v.length; i++) { const t = [poly.v[0], poly.v[i], poly.v[i + 1]], n = triNormal(t); if (n[0] * n[0] + n[1] * n[1] + n[2] * n[2] > 1e-11) fn(t); } }

export function basis(N) { const u = unit(Math.abs(N[1]) < 0.9 ? cross([0, 1, 0], N) : cross([1, 0, 0], N)); return [u, cross(N, u)]; }

/** 碎裂单元:P 砸在哪,N 表面朝哪,R 洞多大,D 最深多深。中间碎得细,越往外越大块 */
export function cells(P, N, R, D, rand, { stretch = 1 } = {}) {
  const [U, W] = basis(N), S = [], want = Math.max(6, Math.min(20, Math.round(5 + R * 15)));
  for (let k = 0; k < 400 && S.length < want; k++) { const r = R * 0.86 * Math.pow(rand(), 0.62), a = rand() * 6.2832, x = Math.cos(a) * r, y = Math.sin(a) * r * stretch, gap = R * (0.16 + 0.24 * (r / R)); if (S.every((s) => Math.hypot(s.x - x, s.y - y) > gap)) S.push({ x, y, r, in: true }); }
  const ring = 11 + Math.floor(rand() * 4), a0 = rand() * 6.28; for (let i = 0; i < ring; i++) { const a = a0 + (i + (rand() - 0.5) * 0.7) / ring * 6.2832, r = R * (1.12 + rand() * 0.34); S.push({ x: Math.cos(a) * r, y: Math.sin(a) * r * stretch, r, in: false }); }
  for (const s of S) s.deep = D * (1 - 0.5 * Math.min(1, s.r / R) ** 2) * (0.72 + rand() * 0.5);
  const at = (x, y, h = 0) => [P[0] + U[0] * x + W[0] * y + N[0] * h, P[1] + U[1] * x + W[1] * y + N[1] * h, P[2] + U[2] * x + W[2] * y + N[2] * h], pn = dot(P, N), out = [];
  S.forEach((s, i) => {
    if (!s.in) return; const far = S.map((q, j) => [Math.hypot(q.x - s.x, q.y - s.y), j]).filter(([, j]) => j !== i).sort((a, b) => a[0] - b[0]).slice(0, 14), planes = [];
    // 先在平面上算出这一格的轮廓,碰不到的邻居不算,少切几刀
    let ring2 = [[-3 * R, -3 * R], [3 * R, -3 * R], [3 * R, 3 * R], [-3 * R, 3 * R]].map(([x, y]) => [s.x + x, s.y + y]);
    for (const [d, j] of far) { const q = S[j], nx = (q.x - s.x) / d, ny = (q.y - s.y) / d, m = nx * (q.x + s.x) / 2 + ny * (q.y + s.y) / 2, l = []; let hit = false; for (let k = 0; k < ring2.length; k++) { const a = ring2[k], b = ring2[(k + 1) % ring2.length], da = nx * a[0] + ny * a[1] - m, db = nx * b[0] + ny * b[1] - m; if (da <= 0) l.push(a); else hit = true; if ((da <= 0) !== (db <= 0)) { const f = da / (da - db); l.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]); } } if (!hit) continue; ring2 = l; const n = [U[0] * nx + W[0] * ny, U[1] * nx + W[1] * ny, U[2] * nx + W[2] * ny]; planes.push({ n, d: dot(n, at(s.x + (q.x - s.x) / 2, s.y + (q.y - s.y) / 2)), nb: S[j] }); }
    planes.push({ n: N, d: pn + 0.22, nb: 'top' }, { n: [-N[0], -N[1], -N[2]], d: -(pn - s.deep), nb: 'cap' });
    out.push({ seed: s, planes, at: at(s.x, s.y), floor: pn - s.deep });
  });
  return out;
}

/** 断面:从切口的一条边 a→b 沿 −N 往里走 ta / tb 米(from 是从多深开始),带坑洼。两头不动,和表面、和底接得上 */
export function flank(a, b, N, from, to, amp, push) {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), T = to - from; if (L < 1e-4 || T < 1e-4) return;
  const nl = Math.min(6, Math.max(1, Math.round(L / 0.13))), nt = Math.min(4, Math.max(1, Math.round(T / 0.1))), side = unit(cross(sub(b, a), N)), G = [];
  for (let j = 0; j <= nt; j++) for (let i = 0; i <= nl; i++) {
    const f = i / nl, h = from + T * j / nt, x = a[0] + (b[0] - a[0]) * f - N[0] * h, y = a[1] + (b[1] - a[1]) * f - N[1] * h, z = a[2] + (b[2] - a[2]) * f - N[2] * h, edge = Math.min(1, j / nt * 4, i === 0 || i === nl ? 0.0 : 1), k = amp * edge * (bump(x * 9, y * 9, z * 9) + 0.5 * bump(x * 23, y * 23, z * 23));
    G.push([x + side[0] * k, y + side[1] * k, z + side[2] * k]);
  }
  for (let j = 0; j < nt; j++) for (let i = 0; i < nl; i++) { const k = j * (nl + 1) + i, p = G[k], q = G[k + 1], r = G[k + nl + 2], s = G[k + nl + 1]; push([p, q, r]); push([p, r, s]); }
}

// 断面和碎块用的贴图坐标:看这个面大致朝哪,就从哪个方向按米铺
export function dress(tri, flip) { const t = flip ? [tri[0], tri[2], tri[1]] : tri, n = unit(triNormal(t)), a = Math.abs(n[0]), b = Math.abs(n[1]), c = Math.abs(n[2]); return t.map((p) => [p[0], p[1], p[2], n[0], n[1], n[2], ...(b >= a && b >= c ? [p[0], p[2]] : a >= c ? [p[2], p[1]] : [p[0], p[1]])]); }

// 射线碰三角面,返回距离和那个面朝不朝着射线
export function ray(o, d, tris, max, skip) {
  let best = max, hit = null;
  for (const t of tris) {
    if (t === skip) continue; const a = t.v[0], e1 = sub(t.v[1], a), e2 = sub(t.v[2], a), p = cross(d, e2), det = dot(e1, p); if (Math.abs(det) < 1e-10) continue;
    const s = sub(o, a), u = dot(s, p) / det; if (u < -1e-5 || u > 1.00001) continue; const q = cross(s, e1), v = dot(d, q) / det; if (v < -1e-5 || u + v > 1.00001) continue; const k = dot(e2, q) / det;
    if (k > 0.002 && k < best) { best = k; hit = t; }
  }
  return hit && { d: best, tri: hit, faces: dot(triNormal(hit.v), d) < 0 };
}

/**
 * 砸一下。tris 是附近的三角面 { v, m 材质, kind }。返回:
 *  dead 要拿掉的面、keep 剩在墙上的面、core 断面、chunks 掉下来的碎块、rims 切口的边(钢筋从这里长出来)
 * kind:'ground' 下面是实心的土;'skin' 贴在表面的薄皮(划线、字、裂纹);别的按碰到的背面算厚度,没有背面就当一堵薄墙
 */
export function shatter(tris, P, N, R, D, rand, coreOf, opt) {
  const C = cells(P, N, R, D, rand, opt), dead = [], keep = [], core = [], rims = [], chunks = C.map((c) => ({ at: c.at, tris: [], area: 0 })), back = [-N[0], -N[1], -N[2]];
  const solidRay = tris.filter((t) => t.kind !== 'skin'), reach = R * 1.6;
  for (const t of tris) {
    let rest = [{ v: t.v, t: [-1, -1, -1] }], any = false; const nf = unit(triNormal(t.v)), face = dot(nf, N);
    C.forEach((c, ci) => {
      if (!rest.length) return; const next = [], K = chunks[ci];
      for (const poly of rest) {
        const outside = [], inside = carve(poly, c.planes, outside); if (!inside) { next.push(poly); continue; }
        any = true; next.push(...outside); if (t.kind === 'skin') continue;
        fan(inside, (v) => K.tris.push({ v, m: t.m })); if (face < 0.3) continue; K.area += area(inside);
        // 这一片下面有多厚
        const mid = [0, 1, 2].map((k) => inside.v.reduce((s, p) => s + p[k], 0) / inside.v.length), left = dot(mid, N) - c.floor, h = t.kind === 'ground' ? null : ray(mid, back, solidRay, 1.6, t);
        let deep, open; // deep 断面走多深;open 是不是打穿了
        if (t.kind === 'ground') { deep = left; open = false; } else if (h && h.faces && h.d < 0.06) { continue; } else if (h && h.d <= left + 0.02) { deep = h.d; open = true; } else if (h && !h.faces && h.d < 1.6) { deep = left; open = false; } else { deep = Math.min(0.24, h ? h.d : 1); open = true; }
        if (deep < 0.004) continue; const m = coreOf(t.m, t.kind, open), sheet = open && !(h && !h.faces), amp = Math.min(0.035, deep * 0.16);
        for (let i = 0; i < inside.v.length; i++) {
          const tag = inside.t[i]; if (tag < 0 || tag >= c.planes.length - 2) continue; const a = inside.v[i], b = inside.v[(i + 1) % inside.v.length], nb = c.planes[tag].nb;
          flank(a, b, N, 0, deep, amp, (q) => K.tris.push({ v: dress(q, true), m }));
          const from = nb.in ? (open ? deep : Math.max(0, deep - Math.max(0, c.seed.deep - nb.deep))) : 0; if (from >= deep - 0.004) continue;
          flank(a, b, N, from, deep, amp, (q) => core.push({ v: dress(q, false), m, kind: t.kind === 'ground' ? 'ground' : 'core' })); if (!nb.in) rims.push({ a, b, deep, open, out: c.planes[tag].n, m });
        }
        if (!open || sheet) fan(inside, (v) => { const q = v.map((p) => { const k = open ? deep : dot(p, N) - c.floor; return along(p, N, -k); }); K.tris.push({ v: dress(q, true), m }); if (!open) core.push({ v: dress(q, false), m, kind: t.kind === 'ground' ? 'ground' : 'core' }); });
      }
      rest = next;
    });
    if (!any) continue; dead.push(t); for (const p of rest) fan(p, (v) => keep.push({ v, m: t.m, kind: t.kind }));
  }
  void reach; return { dead, keep, core, rims, chunks: chunks.filter((k) => k.tris.length) };
}

/** 掰弯:离砸的地方越近挪得越多。先把长条切短,不然只有两头的点能动 */
export function bend(tris, P, dir, amp, reach, step) {
  const out = [], cut = (v, n) => { let k = 0, l = 0; for (let i = 0; i < 3; i++) { const a = v[i], b = v[(i + 1) % 3], q = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); if (q > l) { l = q; k = i; } } if (l < step || n > 9 || Math.min(...v.map((p) => Math.hypot(p[0] - P[0], p[1] - P[1], p[2] - P[2]))) > reach + l) { out.push(v); return; } const a = v[k], b = v[(k + 1) % 3], c = v[(k + 2) % 3], m = a.map((x, i) => (x + b[i]) / 2); cut([a, m, c], n + 1); cut([m, b, c], n + 1); };
  return tris.map((t) => { out.length = 0; cut(t.v, 0); return out.map((v) => { const from = v, to = v.map((p) => { const r = Math.hypot(p[0] - P[0], p[1] - P[1], p[2] - P[2]) / reach; if (r >= 1) return p; const k = amp * (1 - r * r) ** 2, w = 0.28 * k * bump(p[0] * 3.1, p[1] * 3.1, p[2] * 3.1), s = [p[0] + dir[0] * k + w, p[1] + dir[1] * k - Math.abs(w) * 0.6 - k * 0.22, p[2] + dir[2] * k - w]; return [...s, ...p.slice(3)]; }), n = unit(triNormal(to)), was = unit(triNormal(from)); for (const [i, p] of to.entries()) if (p !== from[i]) { const q = [p[3], p[4], p[5]], turn = dot(q, was) < 0 ? -1 : 1; if (dot(n, was) < 0.995) { p[3] = n[0] * turn; p[4] = n[1] * turn; p[5] = n[2] * turn; } } return { v: to, from, m: t.m, kind: t.kind }; }); }).flat();
}

/** 一整块东西(倒下来的柱子)再摔碎:按立体的单元切,每块都封口 */
export function crumble(tris, seeds, coreOf) {
  return seeds.map((s, i) => {
    const planes = seeds.map((q, j) => ({ q, j, d: Math.hypot(q[0] - s[0], q[1] - s[1], q[2] - s[2]) })).filter((x) => x.j !== i).sort((a, b) => a.d - b.d).slice(0, 12).map(({ q }) => { const n = unit(sub(q, s)); return { n, d: dot(n, [(s[0] + q[0]) / 2, (s[1] + q[1]) / 2, (s[2] + q[2]) / 2]) }; }), out = [], cuts = new Map(); let big = 0, m = null;
    for (const t of tris) { const p = carve({ v: t.v, t: [-1, -1, -1] }, planes); if (!p) continue; fan(p, (v) => out.push({ v, m: t.m })); const a = area(p); if (a > big && t.kind !== 'skin') { big = a; m = t.m; } p.t.forEach((tag, k) => { if (tag >= 0) { if (!cuts.has(tag)) cuts.set(tag, []); cuts.get(tag).push([p.v[k], p.v[(k + 1) % p.v.length]]); } }); }
    if (!out.length) return null; const c = coreOf(m, 'body');
    for (const [k, l] of cuts) { const mid = [0, 0, 0]; for (const [a, b] of l) for (let q = 0; q < 3; q++) mid[q] += (a[q] + b[q]) / 2 / l.length; for (const [a, b] of l) { const t = [a, b, mid], n = triNormal(t); if (Math.hypot(...n) > 1e-6) out.push({ v: dress(t, dot(n, planes[k].n) < 0), m: c }); } } // 切面上的边围着中心补成一张面
    return { tris: out, at: s };
  }).filter(Boolean);
}
