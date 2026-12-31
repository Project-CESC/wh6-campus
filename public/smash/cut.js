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
    planes.push({ n: N, d: pn + 0.45, nb: 'top' }, { n: [-N[0], -N[1], -N[2]], d: -(pn - s.deep), nb: 'cap' });
    out.push({ seed: s, planes, at: at(s.x, s.y), floor: pn - s.deep });
  });
  return out;
}

/** 断面:从切口的一条边 a→b 沿 −N 往里走(a 那头从 fa 到 ta,b 那头从 fb 到 tb),带坑洼。四边不动,和表面、坑底、隔壁都接得上 */
export function flank(a, b, N, fa, fb, ta, tb, amp, push) {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), T = Math.max(ta - fa, tb - fb); if (L < 1e-4 || T < 1e-4) return;
  const nl = Math.min(6, Math.max(1, Math.round(L / 0.11))), nt = Math.min(5, Math.max(L > 0.05 && T > 0.05 ? 2 : 1, Math.round(T / 0.09))), side = unit(cross(sub(b, a), N)), G = [];
  for (let j = 0; j <= nt; j++) for (let i = 0; i <= nl; i++) {
    const f = i / nl, g = j / nt, h = (fa + (ta - fa) * g) * (1 - f) + (fb + (tb - fb) * g) * f, x = a[0] + (b[0] - a[0]) * f - N[0] * h, y = a[1] + (b[1] - a[1]) * f - N[1] * h, z = a[2] + (b[2] - a[2]) * f - N[2] * h, k = i === 0 || i === nl || j === 0 || j === nt ? 0 : amp * (bump(x * 9, y * 9, z * 9) + 0.5 * bump(x * 23, y * 23, z * 23));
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
  const C = cells(P, N, R, D, rand, opt), dead = [], keep = [], core = [], rims = [], chunks = C.map((c) => ({ at: c.at, tris: [], area: 0 })), back = [-N[0], -N[1], -N[2]], pn = dot(P, N);
  // 墙常常是几层套着的(饰带、窗台嵌在砖墙里)。沿着一条线往里走,进一层加一、出一层减一,全出来了才算穿过去
  const walls = tris.filter((t) => t.kind !== 'skin' && t.kind !== 'core' && t.kind !== 'ground').map((t) => ({ t, f: dot(unit(triNormal(t.v)), N) })).filter((w) => Math.abs(w.f) > 0.2), one = [null], UP = 0.6;
  const through = (p) => { const o = along(p, N, UP), l = []; for (const w of walls) { one[0] = w.t; const h = ray(o, back, one, 2.4); if (h) l.push([h.d - UP, w.f]); } l.sort((x, y) => x[0] - y[0]); let n = 0, low = 1e9, at = null, coat = false, last = [-9, 0]; for (const [d, f] of l) { const twin = d - last[0] < 1e-4 && f * last[1] > 0; last = [d, f]; if (twin) continue; if (f > 0) { n++; if (d > 0.002 && d < 0.06 && f > 0.5) coat = true; } else { n = Math.max(0, n - 1); if (d > 0.002 && n < low) { low = n; at = d; } } if (low === 0) break; } return { d: at, coat }; };
  for (const c of C) { c.seen = new Map(); c.low = c.floor; }
  // 一格碎块在某个表面上挖多深、穿没穿。同一格、同一个平面只算一次,拼起来才没有台阶缝
  const probe = (c, t, nf, p, own) => {
    if (t.kind === 'ground') return { deep: dot(p, N) - c.floor, open: false }; // 土是实心的,往下挖时头顶上的也一起挖掉
    const key = `${Math.round(nf[0] * 12)},${Math.round(nf[1] * 12)},${Math.round(nf[2] * 12)},${Math.round(dot(nf, p) * 40)}`; let q = c.seen.get(key); if (q && !(own && q.sheet)) return q; const left = dot(p, N) - c.floor;
    { const w = through(p), h = w.d !== null && w; q = w.coat && !(h && h.d < 0.06) ? { coat: true, deep: 0 } : h && h.d <= left + 0.05 ? { deep: h.d, open: true } : h ? { deep: left, open: false } : { deep: 0.12, open: true, sheet: true }; }
    if (!own) return q; c.seen.set(key, q); if (q.open) c.low = Math.min(c.low, dot(p, N) - q.deep - 0.03); return q;
  };
  const faces = tris.map((t) => { const nf = unit(triNormal(t.v)); return { t, nf, face: dot(nf, N) }; }), front = (f) => f.face >= (f.t.kind === 'core' ? 0.3 : 0.06) && f.t.kind !== 'skin';
  // 先摸清每一格自己的面有多厚,再问隔壁的时候才不会拿窗洞里的空处当答案
  for (const f of faces) if (front(f)) for (const c of C) { const p = f.t.kind !== 'ground' && carve({ v: f.t.v, t: [-1, -1, -1] }, c.planes); if (p) probe(c, f.t, f.nf, [0, 1, 2].map((k) => p.v.reduce((s, v) => s + v[k], 0) / p.v.length), true); }
  // 先切朝外的面,知道每一格穿了多深,再切其余的:穿了的格子,里头的旧断面一起清掉,不留悬在半空的皮
  for (const pass of [true, false]) for (const f of faces) {
    if (front(f) !== pass) continue; const { t, nf } = f; let rest = [{ v: t.v, t: [-1, -1, -1] }], any = false;
    C.forEach((c, ci) => {
      if (!rest.length) return; const next = [], K = chunks[ci], planes = t.kind === 'ground' ? (c.tall ??= c.planes.map((q) => (q.nb === 'top' ? { ...q, d: q.d + 3.8 } : q))) : pass || c.low >= c.floor ? c.planes : (c.wide ??= [...c.planes.slice(0, -1), { ...c.planes.at(-1), d: -c.low }]);
      for (const poly of rest) {
        const outside = [], inside = carve(poly, planes, outside); if (!inside) { next.push(poly); continue; }
        any = true; next.push(...outside); if (t.kind === 'skin') continue;
        if (pass || t.kind !== 'ground') fan(inside, (v) => K.tris.push({ v, m: t.m })); if (!pass) continue; // 旧坑壁没了就没了,不算进碎块 K.area += area(inside);
        const mid = [0, 1, 2].map((k) => inside.v.reduce((s, p) => s + p[k], 0) / inside.v.length), q = probe(c, t, nf, mid); if (q.coat || q.deep < 0.004) continue;
        const { deep, open, sheet } = q, m = coreOf(t.m, t.kind, open), amp = Math.min(0.035, deep * 0.16), tuck = Math.min(0.006, Math.max(0, pn - dot(mid, N)) * 0.05), kind = t.kind === 'ground' ? 'ground' : 'core'; // tuck:叠在一起的几层错开几毫米,不打架
        const down = (p) => (open ? deep : dot(p, N) - c.floor), chip = (p) => (t.kind === 'ground' ? Math.min(0.42, down(p)) : down(p));
        for (let i = 0; i < inside.v.length; i++) {
          const tag = inside.t[i]; if (tag < 0 || tag >= c.planes.length - 2) continue; const a = inside.v[i], b = inside.v[(i + 1) % inside.v.length], nb = c.planes[tag].nb, n = c.planes[tag].n, da = down(a), db = down(b);
          flank(a, b, N, 0, 0, chip(a), chip(b), amp, (v) => K.tris.push({ v: dress(v, true), m }));
          let fa = 0, fb = 0; if (nb.in) { const o = C.find((x) => x.seed === nb), e = o && probe(o, t, nf, [0, 1, 2].map((k) => (a[k] + b[k]) / 2 + n[k] * 0.01)); if (e && !e.coat) { fa = e.open ? e.deep : dot(a, N) - o.floor; fb = e.open ? e.deep : dot(b, N) - o.floor; } } // 隔壁那格也没了:只露出它够不着的那一截
          if (fa >= da - 0.004 && fb >= db - 0.004) continue; const s = [-n[0] * tuck, -n[1] * tuck, -n[2] * tuck], sh = (p) => [p[0] + s[0], p[1] + s[1], p[2] + s[2]];
          flank(sh(a), sh(b), N, Math.min(fa, da), Math.min(fb, db), da, db, amp, (v) => core.push({ v: dress(v, false), m, kind })); if (!nb.in) rims.push({ a, b, deep: Math.min(da, db), open, out: n, m });
        }
        if (!open || sheet) bottom(inside, N, down, open ? 0 : Math.min(0.05, c.seed.deep * 0.16), tuck, (v) => { if (t.kind !== 'ground') K.tris.push({ v: dress(v, true), m }); if (!open) core.push({ v: dress(v, false), m, kind }); }); if (t.kind === 'ground') bottom(inside, N, chip, 0.04, 0, (v) => K.tris.push({ v: dress(v, true), m }));
      }
      rest = next;
    });
    if (!any) continue; dead.push(t); for (const p of rest) fan(p, (v) => keep.push({ ...t, v, patch: undefined, src: undefined, gone: false }));
  }
  return { dead, keep, core, rims, chunks: chunks.filter((k) => k.tris.length) };
}
// 坑底:中间鼓一点、凹一点,边上不动,和四周的断面接得上
function bottom(poly, N, down, amp, lift, push) {
  const L = poly.v.map((p) => along(p, N, -down(p) + lift)), n = L.length, mid = [0, 1, 2].map((k) => L.reduce((s, p) => s + p[k], 0) / n), size = Math.sqrt(area(poly)); if (amp < 0.004 || size < 0.07) { for (let i = 1; i + 1 < n; i++) push([L[0], L[i], L[i + 1]]); return; }
  const w = (p) => along(p, N, amp * (bump(p[0] * 11, p[1] * 11, p[2] * 11) + 0.4 * bump(p[0] * 27, p[1] * 27, p[2] * 27))), ring = L.map((p) => w([0, 1, 2].map((k) => mid[k] + (p[k] - mid[k]) * 0.55))), c = w(mid);
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; push([L[i], L[j], ring[j]]); push([L[i], ring[j], ring[i]]); push([ring[i], ring[j], c]); }
}

// 把长边对半切短。切不切只看这条边自己,两边共用一条边的面切得一样,弯过去以后不会裂成一缕一缕
function finer(list, long) {
  let work = list; for (let turn = 0; turn < 7; turn++) {
    const next = []; let any = false; for (const t of work) { const v = t.v, c = [0, 1, 2].map((i) => long(v[i], v[(i + 1) % 3])), n = c.filter(Boolean).length; if (!n) { next.push(t); continue; } any = true; const m = [0, 1, 2].map((i) => (c[i] ? v[i].map((x, k) => (x + v[(i + 1) % 3][k]) / 2) : null)), put = (a, b, d) => next.push({ ...t, v: [a, b, d] });
      if (n === 3) { put(v[0], m[0], m[2]); put(m[0], v[1], m[1]); put(m[2], m[1], v[2]); put(m[0], m[1], m[2]); continue; }
      const s = n === 1 ? c.indexOf(true) : (c.indexOf(false) + 1) % 3, a = v[s], b = v[(s + 1) % 3], d = v[(s + 2) % 3], p = m[s], q = m[(s + 1) % 3]; if (n === 1) { put(a, p, d); put(p, b, d); } else { put(p, b, q); put(a, p, q); put(a, q, d); } }
    work = next; if (!any) break;
  }
  return work;
}
/** 一堆铁件按“连在一起的”分成一根根。细长的认出中线,别的当整片 */
export function members(tris) {
  const id = new Map(), up = [], find = (i) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; }, node = (p) => { const k = `${Math.round(p[0] * 700)},${Math.round(p[1] * 700)},${Math.round(p[2] * 700)}`; let i = id.get(k); if (i === undefined) { i = up.length; up.push(i); id.set(k, i); } return i; };
  const f = tris.map((t) => { const a = find(node(t.v[0])), b = find(node(t.v[1])); if (a !== b) up[a] = b; const c = find(node(t.v[2])), d = find(b); if (c !== d) up[c] = d; return d; }), by = new Map(); tris.forEach((t, i) => { const r = find(f[i]); if (!by.has(r)) by.set(r, []); by.get(r).push(t); });
  return [...by.values()].map((list) => {
    const pts = list.flatMap((t) => t.v), n = pts.length, c = [0, 1, 2].map((k) => pts.reduce((s, p) => s + p[k], 0) / n), m = [0, 0, 0, 0, 0, 0]; for (const p of pts) { const x = p[0] - c[0], y = p[1] - c[1], z = p[2] - c[2]; m[0] += x * x; m[1] += x * y; m[2] += x * z; m[3] += y * y; m[4] += y * z; m[5] += z * z; }
    let T = m[0] >= m[3] && m[0] >= m[5] ? [1, 0.01, 0.02] : m[3] >= m[5] ? [0.01, 1, 0.02] : [0.02, 0.01, 1]; for (let i = 0; i < 24; i++) T = unit([m[0] * T[0] + m[1] * T[1] + m[2] * T[2], m[1] * T[0] + m[3] * T[1] + m[4] * T[2], m[2] * T[0] + m[4] * T[1] + m[5] * T[2]]);
    const s = (p) => dot(sub(p, c), T), bins = new Map(); let lo = 1e9, hi = -1e9; for (const p of pts) { const q = s(p), k = Math.round(q / 0.06); lo = Math.min(lo, q); hi = Math.max(hi, q); let b = bins.get(k); if (!b) bins.set(k, b = [q, 1e9, 1e9, 1e9, -1e9, -1e9, -1e9]); for (let i = 0; i < 3; i++) { b[i + 1] = Math.min(b[i + 1], p[i]); b[i + 4] = Math.max(b[i + 4], p[i]); } }
    const line = [...bins.values()].map((b) => ({ s: b[0], p: [0, 1, 2].map((k) => (b[k + 1] + b[k + 4]) / 2) })).sort((a, b) => a.s - b.s); // 每一小段截面的中心连起来就是中线,弯过的也认得
    const at = (q) => { if (line.length < 2) return line[0].p; let i = 0; while (i < line.length - 2 && line[i + 1].s < q) i++; const a = line[i], b = line[i + 1], g = (q - a.s) / Math.max(1e-6, b.s - a.s); return [0, 1, 2].map((k) => a.p[k] + (b.p[k] - a.p[k]) * g); };
    const wide = []; for (const p of pts) wide.push(Math.hypot(...sub(at(s(p)), p).slice(0, 3))); wide.sort((a, b) => a - b); const rad = wide[Math.floor(wide.length * 0.9)] || 0, was = list.find((t) => t.bar)?.bar;
    return { list, T, s, at, lo, hi, rad: was || rad, bar: !!was || (hi - lo > 0.12 && hi - lo > rad * 7 && rad < 0.2) };
  });
}
/** 悬空的皮:几锤之间切剩下的断面。跟原来的墙面、地面还挨着的都留,完全不挨着的一小片才算 */
export function orphans(list, all) {
  const E = 0.012, grid = new Map(), key = (i, j, k) => (i + 65536) * 131072 * 131072 + (j + 65536) * 131072 + (k + 65536), up = list.map((_, i) => i), find = (i) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
  const around = (p, fn) => { const c = p.slice(0, 3).map((v) => Math.floor(v / E)); for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let d = -1; d <= 1; d++) for (const q of grid.get(key(c[0] + a, c[1] + b, c[2] + d)) || []) if (Math.hypot(q[0][0] - p[0], q[0][1] - p[1], q[0][2] - p[2]) < E) fn(q[1]); };
  list.forEach((t, i) => { for (const p of t.v) { around(p, (o) => { const a = find(i), b = find(o); if (a !== b) up[a] = b; }); const k = key(...p.slice(0, 3).map((v) => Math.floor(v / E))); let l = grid.get(k); if (!l) grid.set(k, l = []); l.push([p, i]); } });
  const parts = new Map(), mine = new Set(list); list.forEach((t, i) => { const r = find(i); if (!parts.has(r)) parts.set(r, { list: [], area: 0, held: false }); const g = parts.get(r); g.list.push(t); g.area += Math.hypot(...triNormal(t.v)) / 2; });
  const walls = all.filter((t) => !mine.has(t) && t.kind !== 'skin' && t.kind !== 'metal' && t.kind !== 'glass'); for (const t of walls) for (const p of t.v) around(p, (o) => { parts.get(find(o)).held = true; });
  const out = []; for (const g of parts.values()) { if (g.held || g.area > 0.35) continue; // 顶点没对上的,再看有没有哪个角正贴在墙面中间
    const boxed = walls.map((t) => [t, unit(triNormal(t.v))]), on = g.list.some((t) => t.v.some((p) => boxed.some(([w, n]) => { const d = dot(sub(p, w.v[0]), n); if (Math.abs(d) > E) return false; const h = ray(along(p, n, 0.05), n.map((v) => -v), [w], 0.2); return !!h; }))); if (!on) out.push(...g.list); }
  return out;
}

/**
 * 掰弯。一根铁件整个截面一起走、跟着中线转,所以弯了还是那么粗;粗的弯得少,焊在粗的上面、砌在墙里的那一头不动。
 * fixed(p):这一点是不是砌死的
 */
export function bend(tris, P, dir, amp, reach, step, fixed = () => false) {
  const all = members(tris), out = [], thick = all.filter((m) => m.bar && m.rad > 0.055), dist = (m) => { let d = 1e9; for (let q = m.lo; q <= m.hi; q += 0.05) d = Math.min(d, Math.hypot(...sub(m.at(q), P))); return d; };
  const posts = thick.map((m) => { const l = []; for (let q = m.lo; q <= m.hi; q += 0.08) l.push(m.at(q)); return { m, l }; }), shape = (r) => { if (r >= 1) return 0; const a = Math.max(0, 1 - (Math.sqrt(r * r + 0.02) - 0.1414) / 0.8686), b = (1 - r * r) ** 2; return a * 0.5 + b * 0.5; }; // 中间折得急、两头直
  const push = (p, k) => { const f = amp * k * shape(Math.hypot(p[0] - P[0], p[1] - P[1], p[2] - P[2]) / reach); return [dir[0] * f, dir[1] * f - f * 0.12, dir[2] * f]; }, stiff = (m) => Math.min(1, 0.05 / Math.max(0.05, m.rad)) ** 1.5;
  for (const m of all) {
    if (!m.bar) { // 整片的铁皮、灯头:顺着一个平滑的坑凹进去
      const long = (a, b) => { const l = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); return l > step * 1.4 && Math.min(...[0, 0.25, 0.5, 0.75, 1].map((f) => Math.hypot(...[0, 1, 2].map((k) => a[k] + (b[k] - a[k]) * f - P[k])))) < reach + l * 0.13; };
      for (const t of finer(m.list, long)) { const to = t.v.map((p) => { const d = push(p, 0.6); return d[0] || d[1] || d[2] ? [p[0] + d[0], p[1] + d[1], p[2] + d[2], ...p.slice(3)] : p; }); if (to.some((p, i) => p !== t.v[i])) { const n = unit(triNormal(to)), was = unit(triNormal(t.v)); if (dot(n, was) < 0.995) to.forEach((p, i) => { if (p === t.v[i]) return; const g = dot([p[3], p[4], p[5]], was) < 0 ? -1 : 1; p[3] = n[0] * g; p[4] = n[1] * g; p[5] = n[2] * g; }); } out.push({ ...t, v: to, from: t.v, patch: undefined, src: undefined, gone: false }); }
      continue;
    }
    const me = stiff(m), own = dist(m) < m.rad + 0.12, seg = Math.max(0.035, Math.min(step, m.rad * 3)), n = Math.max(2, Math.ceil((m.hi - m.lo) / seg)), L = [];
    for (let i = 0; i <= n; i++) { // 中线上一个个点要挪多少
      const q = m.lo + (m.hi - m.lo) * i / n, c = m.at(q); let w = 1, base = [0, 0, 0]; if (m.rad <= 0.055) for (const o of posts) { let d = 1e9; for (const p of o.l) d = Math.min(d, Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2])); const k = Math.min(1, Math.max(0, (d - o.m.rad) / 0.3)); if (k < w) { w = k; base = push(c, stiff(o.m)); } } if (w > 0.2 && Math.hypot(...sub(c, P)) < reach && fixed(c)) { w = own ? 0.2 : 0; base = [0, 0, 0]; }
      L.push({ q, c, w, base });
    }
    for (let turn = 0; turn < 3; turn++) { const w = L.map((x) => x.w); L.forEach((x, i) => { if (i && i < n) x.w = Math.min(x.w, (w[i - 1] + w[i] * 2 + w[i + 1]) / 4 + 0.02); }); }
    for (const x of L) { let d = push(x.c, me); const a = dot(d, m.T); d = [0, 1, 2].map((k) => (d[k] - m.T[k] * a * 0.9) * x.w + x.base[k] * (1 - x.w)); x.d = d; } // 顺着杆子的方向几乎拉不长
    const get = (q) => { const f = Math.min(n - 1e-6, Math.max(0, (q - m.lo) / (m.hi - m.lo) * n)), i = Math.floor(f), g = f - i; return [L[i], L[i + 1], g]; }, lerp = (a, b, g) => [0, 1, 2].map((k) => a[k] + (b[k] - a[k]) * g);
    L.forEach((x, i) => { const a = L[Math.max(0, i - 1)], b = L[Math.min(n, i + 1)], t0 = unit(sub(b.c, a.c)), t1 = unit([0, 1, 2].map((k) => b.c[k] + b.d[k] - a.c[k] - a.d[k])), ax = cross(t0, t1), si = Math.hypot(...ax), an = Math.min(1.2, Math.atan2(si, dot(t0, t1))); x.rot = si > 1e-6 ? ax.map((v) => v / si * an) : [0, 0, 0]; });
    const turn = (v, r) => { const an = Math.hypot(...r); if (an < 1e-6) return v; const u = r.map((x) => x / an), c = Math.cos(an), s = Math.sin(an), k = cross(u, v), d = dot(u, v) * (1 - c); return [0, 1, 2].map((i) => v[i] * c + k[i] * s + u[i] * d); };
    const long = (a, b) => { const p = m.s(a), q = m.s(b); if (Math.abs(p - q) < seg * 1.5) return false; const lo = Math.min(p, q), hi = Math.max(p, q); return L.some((x) => x.q >= lo - seg && x.q <= hi + seg && Math.hypot(...x.d) > 0.0015); };
    for (const t of finer(m.list, long)) { const v = t.v.map((p) => { const [a, b, g] = get(m.s(p)), d = lerp(a.d, b.d, g), c = lerp(a.c, b.c, g), r = lerp(a.rot, b.rot, g), o = turn(sub(p, c), r), nn = turn([p[3], p[4], p[5]], r); return [c[0] + o[0] + d[0], c[1] + o[1] + d[1], c[2] + o[2] + d[2], nn[0], nn[1], nn[2], p[6], p[7]]; }); out.push({ ...t, v, from: t.v, bar: m.rad, patch: undefined, src: undefined, gone: false }); }
  }
  return out;
}
/** 敲断一根铁件:中间掉下一小截,两头封口。返回 { keep, bit },没够着就是 null */
export function snap(m, P, gap, coreOf) {
  let q = 0, d = 1e9; for (let s = m.lo; s <= m.hi; s += 0.02) { const l = Math.hypot(...sub(m.at(s), P)); if (l < d) { d = l; q = s; } } if (!m.bar || d > m.rad + 0.12) return null;
  const e = 0.04, T = unit(sub(m.at(q + e), m.at(q - e))), c = m.at(q), k = dot(c, T), half = Math.hypot(...sub(m.at(m.hi), m.at(m.lo))) / 2, near = (p) => Math.abs(m.s(p) - q) < Math.max(0.3, half * 4), keep = [], bit = [];
  for (const [s, side] of [[k + gap / 2, 1], [k - gap / 2, -1]]) { const n = T.map((v) => v * side), edge = [], part = []; for (const t of m.list) { if (!t.v.some(near)) continue; const r = slice({ v: t.v, t: [-1, -1, -1] }, n, s * side, 7); if (r.b) { fan(r.b, (v) => part.push({ ...t, v, bar: m.rad, patch: undefined, src: undefined, gone: false })); r.b.t.forEach((g, i) => { if (g === 7) edge.push([r.b.v[i], r.b.v[(i + 1) % r.b.v.length]]); }); } }
    const cap = (l, flip, to, extra) => { if (!l.length) return; const mid = [0, 1, 2].map((i) => l.reduce((x, [a, b]) => x + a[i] + b[i], 0) / l.length / 2); for (const [a, b] of l) { const v = [a, b, mid]; if (Math.hypot(...triNormal(v)) > 1e-9) to.push({ v: dress(v, dot(triNormal(v), n) * flip > 0), m: coreOf(null, 'cut'), ...extra }); } };
    cap(edge, 1, part, { kind: 'metal', bar: m.rad }); cap(edge, -1, bit, {}); keep.push(...part); }
  for (const t of m.list) { let p = { v: t.v, t: [-1, -1, -1] }; p = slice(p, T, k + gap / 2, 7).a; p = p && slice(p, T.map((v) => -v), -(k - gap / 2), 7).a; if (p) fan(p, (v) => bit.push({ v, m: t.m })); }
  return { keep, bit, at: c };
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
