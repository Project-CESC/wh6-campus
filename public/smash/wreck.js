// 一锤下去发生什么:砖石碎、铁弯、玻璃炸、地面塌坑,失去支撑的整块掉下来。
// 只改模型(soup),把该掉的碎块、该冒的灰交回去,由别处去演。
import { shatter, bend, crumble, flank, rng, bump, dot, sub, cross, unit, along, triNormal, dress, slice, fan, basis } from './cut.js';

const VOX = 0.2, LIMIT = 2600, vk = (i, j, k) => (i + 4096) * 67108864 + (j + 4096) * 8192 + (k + 4096);
export function kindOf(name, mesh) {
  const tag = mesh.userData.el?.tag || mesh.name || ''; if (/^(leaf_|ent_blade|b3_azalea|taro|straw|membrane)/.test(name)) return null;
  if (/^(ground|street)/.test(tag)) return /^(field_line|field_logo|paintwhite|field_slot)/.test(name) ? 'skin' : 'ground'; if (/^text/.test(tag)) return 'skin';
  if (/^(glass|atrium|lifesky|stairglass|lampglass|field_backboard)/.test(name)) return 'glass';
  if (/iron|frame|steel|bronze|fence|castbrown|gold|louvre|mast|metal|gutter|wiremesh|grate|manhole|rust|treeplate|hoop|jetpaint|rebar|ent_lampblack|lifewin|pipe/.test(name)) return 'metal';
  if (/bark|wood|b3_bench|bamboo|stake/.test(name)) return 'wood';
  return 'stone';
}

export function createWreck({ soup, mats, groundAt }) {
  const strain = new Map(), sk = (p) => `${Math.round(p[0] * 3)},${Math.round(p[1] * 3)},${Math.round(p[2] * 3)}`;
  const cores = new Map(), coreOf = (m, kind) => { if (kind === 'ground') return mats.soil; if (Object.values(mats).includes(m)) return m; const k = m?.name || ''; if (!cores.has(k)) cores.set(k, /brick(?!paver)|terracotta|pinktile/.test(k) ? mats.brick : /gran|marble|stone|rock|bust/.test(k) ? mats.stone : /bark|wood|bench|bamboo|door/.test(k) ? mats.wood : /iron|frame|steel|bronze|metal|lamp|gold/.test(k) ? mats.metal : mats.concrete); return cores.get(k); };

  // 一根从断面里伸出来的钢筋
  function rebar(from, dir, len, r, rand, push) {
    const S = 5, K = 5, sag = [(rand() - 0.5) * 0.9, -0.25 - rand() * 0.5, (rand() - 0.5) * 0.9], P = [], ring = []; for (let i = 0; i <= S; i++) { const f = i / S; P.push([0, 1, 2].map((k) => from[k] + dir[k] * len * f + sag[k] * len * f * f * 0.7)); }
    for (let i = 0; i <= S; i++) { const d = unit(sub(P[Math.min(S, i + 1)], P[Math.max(0, i - 1)])), [u, w] = basis(d); ring.push(Array.from({ length: K }, (_, k) => { const a = k / K * 6.2832, c = Math.cos(a), s = Math.sin(a), n = [u[0] * c + w[0] * s, u[1] * c + w[1] * s, u[2] * c + w[2] * s]; return [P[i][0] + n[0] * r, P[i][1] + n[1] * r, P[i][2] + n[2] * r, ...n, k / K, i * len / S * 6]; })); }
    for (let i = 0; i < S; i++) for (let k = 0; k < K; k++) { const a = ring[i][k], b = ring[i][(k + 1) % K], c = ring[i + 1][(k + 1) % K], d = ring[i + 1][k]; push([a, b, c]); push([a, c, d]); }
  }

  // 裂纹:贴着还在的表面,从洞口往外散
  function cracks(P, N, R, rand) {
    const [U, W] = basis(N), a = rand() * 6.28, c = Math.cos(a), s = Math.sin(a), X = [0, 1, 2].map((k) => U[k] * c + W[k] * s), Y = [0, 1, 2].map((k) => W[k] * c - U[k] * s), L = R * 2.3, planes = [[X, 1], [X, -1], [Y, 1], [Y, -1], [N, 1], [N, -1]].map(([n, q], i) => { const m = n.map((v) => v * q); return [m, dot(m, P) + (i > 3 ? 0.3 : L)]; }), m = mats.crack[Math.floor(rand() * mats.crack.length)];
    for (const t of soup.gather([P[0] - L, P[1] - L, P[2] - L, P[0] + L, P[1] + L, P[2] + L])) { if (t.kind !== 'stone' && t.kind !== 'ground') continue; const n = unit(triNormal(t.v)); if (dot(n, N) < 0.75) continue; let p = { v: t.v, t: [0, 0, 0] }; for (const [n2, d] of planes) { p = slice(p, n2, d, 0).a; if (!p) break; } if (p) fan(p, (v) => soup.put({ v: v.map((q) => { const e = sub(q, P); return [q[0] + n[0] * 0.004, q[1] + n[1] * 0.004, q[2] + n[2] * 0.004, q[3], q[4], q[5], 0.5 + dot(e, X) / L / 2, 0.5 + dot(e, Y) / L / 2]; }), m, kind: 'skin' })); }
  }

  /** 砸:P 点、N 表面朝向、dir 锤子往哪走、power 0~1(蓄满是 1,从高处砸下来可以到 1.6) */
  function hit({ P, N, dir, power, seed, on }) {
    const rand = rng(seed), R = 0.3 + 0.46 * power, D = 0.24 + 0.42 * power, pad = R * 1.65, B = [0, 1, 2].map((k) => Math.min(P[k] - pad, P[k] - pad - N[k] * 1.7)).concat([0, 1, 2].map((k) => Math.max(P[k] + pad, P[k] + pad - N[k] * 1.7))), all = soup.gather(B);
    const near = (t, r) => { const c = [0, 1, 2].map((k) => Math.max(t.box[k], Math.min(P[k], t.box[k + 3]))); return Math.hypot(c[0] - P[0], c[1] - P[1], c[2] - P[2]) < r; }, hard = all.filter((t) => t.kind !== 'metal' && t.kind !== 'glass'), out = { chunks: [], bent: 0, glass: 0, stone: 0, R, D, mat: on?.m?.name || '', kind: on?.kind || 'stone', B };
    const light = on?.kind === 'metal' || on?.kind === 'glass' ? 0.55 : 1;

    // 砖石、地面、木头
    const S = shatter(hard, P, N, R * light, D * light, rand, coreOf); out.stone = S.dead.length;
    if (S.dead.length) {
      for (const t of S.dead) soup.kill(t); for (const t of S.keep) soup.put(t); for (const t of S.core) soup.put(t);
      for (const c of S.chunks) out.chunks.push({ tris: c.tris, at: c.at, area: c.area });
      let gap = 0; for (const r of S.rims) { if (r.m !== mats.concrete || r.deep < 0.09) continue; gap += Math.hypot(...sub(r.b, r.a).slice(0, 3)); if (gap < 0.19) continue; gap = -rand() * 0.1; const f = rand(), h = r.deep * (0.35 + rand() * 0.35), at = [0, 1, 2].map((k) => r.a[k] + (r.b[k] - r.a[k]) * f - N[k] * h + r.out[k] * 0.03), len = (0.09 + rand() * rand() * 0.36) * (0.7 + power * 0.6); rebar(at, r.out.map((v) => -v), len, 0.0065 + rand() * 0.003, rand, (v) => soup.put({ v, m: mats.rebar, kind: 'metal' })); }
      cracks(P, N, R * light, rand);
    }

    // 铁:弯。同一处弯得太狠就断
    const iron = all.filter((t) => t.kind === 'metal' && near(t, 1.15 + power * 0.5) && t.m !== mats.rebar), own = on?.kind === 'metal', bars = all.filter((t) => t.m === mats.rebar && near(t, R * 1.4));
    if (iron.length && (own || S.dead.length)) {
      const k = sk(P), tired = (strain.get(k) || 0) + (own ? 0.26 + power * 0.55 : 0.05); strain.set(k, tired);
      if (own && tired > 1) { const c = shatter(iron.filter((t) => near(t, 0.6)), P, N, 0.2 + power * 0.1, 0.5, rand, coreOf); for (const t of c.dead) soup.kill(t); for (const t of c.keep) soup.put({ ...t, kind: 'metal' }); for (const x of c.chunks) out.chunks.push({ tris: x.tris, at: x.at, area: x.area, metal: true }); strain.set(k, 0.4); out.snapped = true; }
      const amp = (own ? 0.16 + power * 0.34 : 0.05 + power * 0.09), reach = own ? 0.75 + power * 0.65 : R * 1.5, live = iron.filter((t) => !t.gone && near(t, reach)).slice(0, 5000);
      for (const t of live) soup.kill(t); for (const t of bend(live, P, dir, amp, reach, own ? 0.09 : 0.16)) soup.put(t); out.bent = live.length;
    }
    if (bars.length) { for (const t of bars) soup.kill(t); for (const t of bend(bars.filter((t) => !near(t, R * 0.7)), P, dir, 0.1 + power * 0.1, R * 1.6, 9)) soup.put(t); }

    // 玻璃:砸到的那一整片都碎
    const panes = all.filter((t) => t.kind === 'glass' && near(t, on?.kind === 'glass' ? 0.9 + power * 0.5 : R * 1.2)); out.shards = [];
    { const seen = new Set(panes), id = (p) => `${Math.round(p[0] * 50)},${Math.round(p[1] * 50)},${Math.round(p[2] * 50)}`, own2 = new Set(panes.flatMap((t) => t.v.map(id))), glass = panes.length ? soup.gather([P[0] - 3, P[1] - 3, P[2] - 3, P[0] + 3, P[1] + 3, P[2] + 3]).filter((t) => t.kind === 'glass') : []; for (let more = true; more;) { more = false; for (const t of glass) if (!seen.has(t) && t.v.some((p) => own2.has(id(p)))) { seen.add(t); panes.push(t); for (const p of t.v) own2.add(id(p)); more = true; } } } // 一扇窗是一整片,碰到一角就全碎
    for (const t of panes) { soup.kill(t); const a = Math.hypot(...triNormal(t.v)) / 2, n = Math.min(60, Math.ceil(a * 90)); out.glass += a; for (let i = 0; i < n; i++) { let u = rand(), v = rand(); if (u + v > 1) { u = 1 - u; v = 1 - v; } out.shards.push([0, 1, 2].map((k) => t.v[0][k] + (t.v[1][k] - t.v[0][k]) * u + (t.v[2][k] - t.v[0][k]) * v)); } }
    vox.clear(); return out;
  }

  // ------------------------------------------------------------ 谁失去了支撑
  // 把表面粗略地看成 0.2 米的小格,从洞边往外摸:摸得到地面、或者摸了很远还没到头,就是有支撑;摸完一圈都没着落,就掉下来
  const vox = new Map(), inCell = (i, j, k) => {
    const a = Math.floor(i / 5), b = Math.floor(j / 5), c = Math.floor(k / 5), q = vk(a, b, c); let g = vox.get(q); if (g) return g[(i - a * 5) + (j - b * 5) * 5 + (k - c * 5) * 25];
    g = new Uint8Array(125); vox.set(q, g); const lo = [a, b, c].map((v) => v * 5 * VOX), hi = lo.map((v) => v + 5 * VOX);
    soup.query([...lo, ...hi], (t) => {
      if (t.kind === 'skin') return; let p = { v: t.v, t: [0, 0, 0] }; for (let x = 0; x < 3 && p; x++) { const n = [0, 0, 0]; n[x] = 1; p = slice(p, n, hi[x], 0).a; if (!p) break; n[x] = -1; p = slice(p, n.slice(), -lo[x], 0).a; } if (!p) return; const f = t.kind === 'ground' ? 2 : 1;
      fan(p, ([A, E, F]) => { const e = Math.max(Math.hypot(...sub(E, A).slice(0, 3)), Math.hypot(...sub(F, A).slice(0, 3)), Math.hypot(...sub(F, E).slice(0, 3))), n = Math.max(1, Math.ceil(e / 0.12)); for (let u = 0; u <= n; u++) for (let w = 0; w <= n - u; w++) { const s = u / n, r = w / n, id = [0, 1, 2].map((x) => Math.min(4, Math.max(0, Math.floor((A[x] + (E[x] - A[x]) * s + (F[x] - A[x]) * r - lo[x]) / VOX)))); const at = id[0] + id[1] * 5 + id[2] * 25; if (g[at] < f) g[at] = f; } });
    }); return g[(i - a * 5) + (j - b * 5) * 5 + (k - c * 5) * 25];
  };
  function loose({ P, R, D }) {
    const r = Math.ceil((R * 1.25 + 0.35 + D * 0.4) / VOX), c = P.map((v) => Math.floor(v / VOX)), state = new Map(), fallen = [];
    for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) for (let k = -r; k <= r; k++) {
      const s0 = [c[0] + i, c[1] + j, c[2] + k]; if (state.has(vk(...s0)) || !inCell(...s0)) continue;
      const list = [s0], mine = new Set([vk(...s0)]); let held = false; for (let n = 0; n < list.length && !held; n++) { const [x, y, z] = list[n]; if (inCell(x, y, z) === 2 || list.length > LIMIT) { held = true; break; } for (let a = -1; a <= 1 && !held; a++) for (let b = -1; b <= 1 && !held; b++) for (let d = -1; d <= 1; d++) { if (Math.abs(a) + Math.abs(b) + Math.abs(d) !== 1) continue; const q = [x + a, y + b, z + d], id = vk(...q); if (mine.has(id)) continue; if (state.get(id) === 1) { held = true; break; } if (!inCell(...q)) continue; mine.add(id); list.push(q); } }
      for (const id of mine) state.set(id, held ? 1 : 2); if (held) continue;
      const b = [1e9, 1e9, 1e9, -1e9, -1e9, -1e9]; for (const q of list) for (let x = 0; x < 3; x++) { b[x] = Math.min(b[x], q[x] * VOX); b[x + 3] = Math.max(b[x + 3], (q[x] + 1) * VOX); }
      const tris = soup.gather(b).filter((t) => { const m = [0, 1, 2].map((x) => Math.floor((t.v[0][x] + t.v[1][x] + t.v[2][x]) / 3 / VOX)); return mine.has(vk(...m)) || t.v.every((p) => mine.has(vk(Math.floor(p[0] / VOX), Math.floor(p[1] / VOX), Math.floor(p[2] / VOX)))); }); if (!tris.length) continue;
      for (const t of tris) soup.kill(t); fallen.push({ tris: tris.map((t) => ({ v: t.v, m: t.m, kind: t.kind })), box: b, voxels: list, size: VOX });
    }
    if (fallen.length) vox.clear(); return fallen;
  }
  void bump; void flank; void cross; void along; void dress; void groundAt;
  return { hit, loose, crumble: (tris, seeds) => crumble(tris, seeds, coreOf), coreOf, clear() { strain.clear(); vox.clear(); } };
}
