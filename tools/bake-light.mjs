// 室内光照:离线算好,网页里只是查表,不花帧数。
//   node tools/bake-light.mjs <数据目录> [楼代号 …]      例:node tools/bake-light.mjs D:/wh6-local b3 bld1_red
// 把楼里切成小格,每格向四面八方追光线:天光从哪些窗进来、太阳照亮的地方往哪反弹、灯管照到哪,各记一份,
// 写进 <数据目录>/light/<模型指纹>.bin 和 index.json。模型改了指纹就变,旧的光照不会贴错。
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import zlib from 'node:zlib';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads'; import { fileURLToPath } from 'node:url';

const STEP = [0.4, 0.35, 0.4], RAYS = 224, BOUNCE = 5, SUN = 2.6, LAMP = 15;
const rng = (s) => () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

// ---------------------------------------------------------------- 光线和三角形
function buildBVH(P, n) {
  const ids = new Uint32Array(n), c = new Float32Array(n * 3), bb = new Float32Array(n * 6);
  for (let i = 0; i < n; i++) { ids[i] = i; for (let k = 0; k < 3; k++) { const a = P[i * 9 + k], b = P[i * 9 + 3 + k], d = P[i * 9 + 6 + k], lo = Math.min(a, b, d), hi = Math.max(a, b, d); bb[i * 6 + k] = lo; bb[i * 6 + 3 + k] = hi; c[i * 3 + k] = (lo + hi) / 2; } }
  const box = [], link = [], stack = [[0, n, -1, 0]];
  while (stack.length) {
    const [a, b, up, right] = stack.pop(), me = link.length / 2; if (up >= 0 && right) link[up * 2] = me; const B = [1e9, 1e9, 1e9, -1e9, -1e9, -1e9], C = [1e9, 1e9, 1e9, -1e9, -1e9, -1e9];
    for (let i = a; i < b; i++) { const t = ids[i]; for (let k = 0; k < 3; k++) { B[k] = Math.min(B[k], bb[t * 6 + k]); B[k + 3] = Math.max(B[k + 3], bb[t * 6 + 3 + k]); C[k] = Math.min(C[k], c[t * 3 + k]); C[k + 3] = Math.max(C[k + 3], c[t * 3 + k]); } }
    box.push(...B); link.push(a, b - a); if (b - a <= 4) continue;
    let best = [Infinity, 0, 0]; const area = (q) => { const x = q[3] - q[0], y = q[4] - q[1], z = q[5] - q[2]; return x < 0 ? 0 : x * y + y * z + z * x; };
    for (let k = 0; k < 3; k++) { const w = C[k + 3] - C[k]; if (w < 1e-5) continue; const bins = Array.from({ length: 12 }, () => [0, [1e9, 1e9, 1e9, -1e9, -1e9, -1e9]]); for (let i = a; i < b; i++) { const t = ids[i], q = bins[Math.min(11, ((c[t * 3 + k] - C[k]) / w * 12) | 0)]; q[0]++; for (let j = 0; j < 3; j++) { q[1][j] = Math.min(q[1][j], bb[t * 6 + j]); q[1][j + 3] = Math.max(q[1][j + 3], bb[t * 6 + 3 + j]); } }
      const join = (x, y) => x.map((v, j) => (j < 3 ? Math.min(v, y[j]) : Math.max(v, y[j]))); const L = [], R = []; let n0 = 0, q = [1e9, 1e9, 1e9, -1e9, -1e9, -1e9]; for (let i = 0; i < 12; i++) { n0 += bins[i][0]; q = join(q, bins[i][1]); L.push(n0 * area(q)); } n0 = 0; q = [1e9, 1e9, 1e9, -1e9, -1e9, -1e9]; for (let i = 11; i >= 0; i--) { n0 += bins[i][0]; q = join(q, bins[i][1]); R[i] = n0 * area(q); } for (let i = 0; i < 11; i++) if (L[i] + R[i + 1] < best[0]) best = [L[i] + R[i + 1], k, C[k] + w * (i + 1) / 12]; }
    let m = a; if (best[0] < Infinity) { const [, k, at] = best; for (let i = a; i < b; i++) if (c[ids[i] * 3 + k] < at) { const t = ids[i]; ids[i] = ids[m]; ids[m++] = t; } } if (m === a || m === b) m = (a + b) >> 1;
    link[me * 2 + 1] = 0; stack.push([m, b, me, 1], [a, m, me, 0]);
  }
  return { ids, box: Float32Array.from(box), link: Uint32Array.from(link) };
}
function tracer({ P, ids, box, link }) {
  const st = new Int32Array(128), hit = { t: 0, i: -1 };
  return (ox, oy, oz, dx, dy, dz, far, any) => {
    const ix = 1 / (dx || 1e-12), iy = 1 / (dy || 1e-12), iz = 1 / (dz || 1e-12); let sp = 0, t = far, id = -1; st[sp++] = 0;
    while (sp) {
      const n = st[--sp], b = n * 6, x0 = (box[b] - ox) * ix, x1 = (box[b + 3] - ox) * ix, y0 = (box[b + 1] - oy) * iy, y1 = (box[b + 4] - oy) * iy, z0 = (box[b + 2] - oz) * iz, z1 = (box[b + 5] - oz) * iz;
      const a = Math.max(Math.min(x0, x1), Math.min(y0, y1), Math.min(z0, z1)), e = Math.min(Math.max(x0, x1), Math.max(y0, y1), Math.max(z0, z1)); if (e < Math.max(a, 0) || a > t) continue;
      const cnt = link[n * 2 + 1]; if (!cnt) { st[sp++] = link[n * 2]; st[sp++] = n + 1; continue; }
      for (let i = link[n * 2], m = i + cnt; i < m; i++) { const q = ids[i] * 9, ax = P[q], ay = P[q + 1], az = P[q + 2], ux = P[q + 3] - ax, uy = P[q + 4] - ay, uz = P[q + 5] - az, vx = P[q + 6] - ax, vy = P[q + 7] - ay, vz = P[q + 8] - az; const px = dy * vz - dz * vy, py = dz * vx - dx * vz, pz = dx * vy - dy * vx, det = ux * px + uy * py + uz * pz; if (Math.abs(det) < 1e-12) continue; const f = 1 / det, tx = ox - ax, ty = oy - ay, tz = oz - az, u = (tx * px + ty * py + tz * pz) * f; if (u < 0 || u > 1) continue; const qx = ty * uz - tz * uy, qy = tz * ux - tx * uz, qz = tx * uy - ty * ux, v = (dx * qx + dy * qy + dz * qz) * f; if (v < 0 || u + v > 1) continue; const d = (vx * qx + vy * qy + vz * qz) * f; if (d > 1e-4 && d < t) { t = d; id = ids[i]; if (any) { hit.t = t; hit.i = id; return hit; } } }
    }
    hit.t = t; hit.i = id; return hit;
  };
}

// ---------------------------------------------------------------- 一层一层地算
if (!isMainThread) {
  const { P, ids, box, link, alb, lamps, sun, org, dim, out } = workerData, ray = tracer({ P, ids, box, link }), [NX, NY, NZ] = dim, nL = lamps.length / 13;
  const nrm = (i, d) => { const q = i * 9, ux = P[q + 3] - P[q], uy = P[q + 4] - P[q + 1], uz = P[q + 5] - P[q + 2], vx = P[q + 6] - P[q], vy = P[q + 7] - P[q + 1], vz = P[q + 8] - P[q + 2]; let x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx; const l = Math.hypot(x, y, z) || 1, back = x * d[0] + y * d[1] + z * d[2] > 0 ? -1 : 1; return [x / l * back, y / l * back, z / l * back, back]; };
  const near = (x, y, z) => { const l = []; for (let i = 0; i < nL; i++) { const o = i * 13; const dx = lamps[o] - x, dy = lamps[o + 1] - y, dz = lamps[o + 2] - z; if (dy > 0.05 && dy < 3.7 && dx * dx + dz * dz < 64) l.push(i); } return l; };
  const lampAt = (i, r) => { const o = i * 13; let u = r(), v = r(); if (u + v > 1) { u = 1 - u; v = 1 - v; } return [3, 4, 5].map((k) => lamps[o + k] + lamps[o + 3 + k] * u + lamps[o + 6 + k] * v); };
  parentPort.on('message', (iy) => {
    const r = rng(iy * 7919 + 13), skip = new Uint8Array(1);
    for (let iz = 0; iz < NZ; iz++) for (let ix = 0; ix < NX; ix++) {
      const x = org[0] + (ix + 0.5) * STEP[0], y = org[1] + (iy + 0.5) * STEP[1], z = org[2] + (iz + 0.5) * STEP[2], at = (ix + NX * (iz + NZ * iy)) * 10, A = [0, 0, 0, 0], B = [0, 0, 0, 0]; let inside = 0, open = 0; const L = near(x, y, z), turn = r() * 6.2832, off = r();
      let done = 0; for (let j = 0; j < RAYS; j++) {
        if (j === 28 && open > 11) break; done++; // 屋外:看得见大片天,不用细算
        const s = (j * 89) % RAYS, cy = 1 - 2 * (s + off) / RAYS, sy = Math.sqrt(Math.max(0, 1 - cy * cy)), a = s * 2.399963 + turn, d0 = [sy * Math.cos(a), cy, sy * Math.sin(a)]; let d = d0, px = x, py = y, pz = z, T = 1, day = 0, lamp = 0, cand = L;
        for (let k = 0; k < BOUNCE; k++) {
          const h = ray(px, py, pz, d[0], d[1], d[2], 400); if (h.i < 0) { const sky = d[1] > 0 ? 1 : 0.28; day += T * sky; if (!k) open++; break; }
          const i = h.i, n = nrm(i, d); if (!k && n[3] < 0) inside++; const qx = px + d[0] * h.t + n[0] * 2e-3, qy = py + d[1] * h.t + n[1] * 2e-3, qz = pz + d[2] * h.t + n[2] * 2e-3; T *= alb[i]; if (T < 0.01) break;
          const c = n[0] * sun[0] + n[1] * sun[1] + n[2] * sun[2]; if (c > 0 && ray(qx, qy, qz, sun[0], sun[1], sun[2], 400, true).i < 0) day += T * SUN * c;
          if (k) cand = near(qx, qy, qz); if (cand.length) { const li = cand[(r() * cand.length) | 0], p = lampAt(li, r); let lx = p[0] - qx, ly = p[1] - qy, lz = p[2] - qz; const l2 = lx * lx + ly * ly + lz * lz, l = Math.sqrt(l2); lx /= l; ly /= l; lz /= l; const cs = n[0] * lx + n[1] * ly + n[2] * lz; if (cs > 0 && ly > 0 && ray(qx, qy, qz, lx, ly, lz, l - 0.03, true).i < 0) lamp += T * LAMP * cs * ly * lamps[li * 13 + 12] / Math.max(l2, 0.06) / Math.PI * cand.length; }
          const u = r() * 6.2832, v = r(), rr = Math.sqrt(v), w = Math.sqrt(1 - v), t1 = Math.abs(n[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]; let bx = t1[1] * n[2] - t1[2] * n[1], by = t1[2] * n[0] - t1[0] * n[2], bz = t1[0] * n[1] - t1[1] * n[0]; const bl = Math.hypot(bx, by, bz); bx /= bl; by /= bl; bz /= bl; const cx = n[1] * bz - n[2] * by, cyy = n[2] * bx - n[0] * bz, cz = n[0] * by - n[1] * bx, p1 = rr * Math.cos(u), p2 = rr * Math.sin(u); d = [bx * p1 + cx * p2 + n[0] * w, by * p1 + cyy * p2 + n[1] * w, bz * p1 + cz * p2 + n[2] * w]; px = qx; py = qy; pz = qz;
        }
        A[0] += day; B[0] += lamp; for (let j = 0; j < 3; j++) { A[j + 1] += day * d0[j]; B[j + 1] += lamp * d0[j]; }
      }
      for (let j = 0; j < 4; j++) { A[j] /= done; B[j] /= done; }
      // 灯管直接照到这一格的光
      for (const li of L) for (let s = 0; s < 4; s++) { const p = lampAt(li, r); let lx = p[0] - x, ly = p[1] - y, lz = p[2] - z; const l2 = lx * lx + ly * ly + lz * lz, l = Math.sqrt(l2); lx /= l; ly /= l; lz /= l; if (ly <= 0 || ray(x, y, z, lx, ly, lz, l - 0.03, true).i >= 0) continue; const w = LAMP * ly * lamps[li * 13 + 12] / Math.max(l2, 0.12) / (4 * Math.PI) / 4; B[0] += w; B[1] += w * lx; B[2] += w * ly; B[3] += w * lz; }
      out.set([...A, ...B, open / done, inside / done], at);
    }
    parentPort.postMessage(iy);
  });
} else await main();

async function main() {
  const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), [data, ...want] = process.argv.slice(2), OUT = path.join(data, 'light'); fs.mkdirSync(OUT, { recursive: true });
  const { NodeIO } = await import('@gltf-transform/core'), { ALL_EXTENSIONS } = await import('@gltf-transform/extensions'), { MeshoptDecoder } = await import('meshoptimizer'), sharp = (await import('sharp')).default; await MeshoptDecoder.ready; const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  const live = JSON.parse(fs.readFileSync(path.join(data, 'main.json'), 'utf8')), fileOf = (id) => { let f = null; for (const l of live.layers || []) if (l.on !== false) f = l.doc?.files?.[l.doc.base?.[`part-${id}`]?.set?.model] || f; return f; };
  const sky = JSON.parse(fs.readFileSync(path.join(ROOT, 'campus/sky.json'), 'utf8')), sun = [Math.cos(sky.sunElevation) * Math.cos(sky.sunAzimuth), Math.sin(sky.sunElevation), Math.cos(sky.sunElevation) * Math.sin(sky.sunAzimuth)];
  // outdoor.json(可以没有):{ 楼: [{ poly: [[x,y]…], h: [低,高] }] },半敞开的门厅、廊子照室外算光,免得一块蓝一块黄
  const outdoor = fs.existsSync(`${OUT}/outdoor.json`) ? JSON.parse(fs.readFileSync(`${OUT}/outdoor.json`, 'utf8')) : {}, inPoly = (x, y, p) => { let k = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) if (p[i][1] > y !== p[j][1] > y && x < ((p[j][0] - p[i][0]) * (y - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0]) k = !k; return k; };
  const index = fs.existsSync(`${OUT}/index.json`) ? JSON.parse(fs.readFileSync(`${OUT}/index.json`, 'utf8')) : {};
  for (const id of want) {
    const file = fileOf(id), sha = file?.sha; if (!sha) { console.log(id, '主世界里没有改过的这栋楼'); continue; } const t0 = Date.now(), doc = await io.read(path.join(data, 'blobs', `${sha}.glb`)), pos = [], alb = [], lamps = [], shade = new Map();
    for (const m of doc.getRoot().listMaterials()) { const f = m.getBaseColorFactor(); let k = [f[0], f[1], f[2]]; const t = m.getBaseColorTexture()?.getImage(); if (t) { const s = await sharp(Buffer.from(t)).resize(1, 1).raw().toBuffer(); k = k.map((v, i) => v * ((s[i] ?? s[0]) / 255) ** 2.2); } const e = m.getEmissiveFactor(), ex = m.getExtension('KHR_materials_emissive_strength')?.getEmissiveStrength() ?? 1, s = m.getName(); shade.set(m, { a: Math.min(0.86, k[0] * 0.25 + k[1] * 0.6 + k[2] * 0.15), glow: Math.max(...e) * ex, clear: /glass/.test(s) || f[3] < 0.6 || m.getAlphaMode() === 'BLEND', leaf: /^leaf_/.test(s) }); }
    const v = [];
    for (const top of doc.getRoot().listScenes()[0].listChildren()) top.traverse((n) => { const me = n.getMesh(); if (!me) return; const M = n.getWorldMatrix(); for (const p of me.listPrimitives()) { const s = shade.get(p.getMaterial()) || { a: 0.5 }; if (s.clear || s.leaf) continue; const A = p.getAttribute('POSITION'), I = p.getIndices(), cnt = (I || A).getCount(); for (let i = 0; i < cnt; i += 3) { const q = []; for (let j = 0; j < 3; j++) { A.getElement(I ? I.getScalar(i + j) : i + j, v); q.push(M[0] * v[0] + M[4] * v[1] + M[8] * v[2] + M[12], M[1] * v[0] + M[5] * v[1] + M[9] * v[2] + M[13], M[2] * v[0] + M[6] * v[1] + M[10] * v[2] + M[14]); } pos.push(...q); alb.push(s.a);
      if (s.glow > 0.5) { const e1 = [q[3] - q[0], q[4] - q[1], q[5] - q[2]], e2 = [q[6] - q[0], q[7] - q[1], q[8] - q[2]], c = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]], ar = Math.hypot(...c) / 2; if (c[1] / (2 * ar) < -0.7 && ar > 0.01) lamps.push((q[0] + q[3] + q[6]) / 3, q[1], (q[2] + q[5] + q[8]) / 3, q[0], q[1] - 0.01, q[2], ...e1, ...e2, ar); } } } });
    const n = alb.length, sh = (T, a) => { const o = new T(new SharedArrayBuffer(a.length * T.BYTES_PER_ELEMENT)); o.set(a); return o; }, P = sh(Float32Array, pos), lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; for (let i = 0; i < pos.length; i++) { lo[i % 3] = Math.min(lo[i % 3], pos[i]); hi[i % 3] = Math.max(hi[i % 3], pos[i]); }
    const org = lo.map((q, i) => q - STEP[i] * 2), dim = hi.map((q, i) => Math.ceil((q - lo[i]) / STEP[i]) + 4), [NX, NY, NZ] = dim, b = buildBVH(P, n), out = new Float32Array(new SharedArrayBuffer(NX * NY * NZ * 40)); console.log(id, n, '面', lamps.length / 13, '块灯', dim.join('×'), `${Date.now() - t0} ms 准备好`);
    let next = 0; const shared = { P, ids: sh(Uint32Array, b.ids), box: sh(Float32Array, b.box), link: sh(Uint32Array, b.link), alb: sh(Float32Array, alb), lamps: sh(Float32Array, lamps), sun, org, dim, out }; await Promise.all(Array.from({ length: Math.max(2, os.cpus().length - 6) }, () => new Promise((ok, no) => { const w = new Worker(fileURLToPath(import.meta.url), { workerData: shared }), go = () => { if (next < NY) w.postMessage(next++); else { w.terminate(); ok(); } }; w.on('message', go); w.on('error', no); go(); })));
    // 埋在墙里的格子跟旁边借;再轻轻抹匀,去掉噪点
    const N = NX * NY * NZ, good = new Uint8Array(N); for (let i = 0; i < N; i++) good[i] = out[i * 10 + 9] < 0.2 ? 1 : 0;
    const around = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]], cell = (x, y, z) => (x < 0 || y < 0 || z < 0 || x >= NX || y >= NY || z >= NZ ? -1 : x + NX * (z + NZ * y)); let cur = Float32Array.from(out);
    for (let pass = 0; pass < 4; pass++) { const was = cur.slice(), ok = good.slice(); for (let y = 0; y < NY; y++) for (let z = 0; z < NZ; z++) for (let x = 0; x < NX; x++) { const i = cell(x, y, z); if (ok[i]) continue; let w = 0; const s = new Float32Array(9); for (const [a, c, d] of around) { const j = cell(x + a, y + c, z + d); if (j < 0 || !ok[j]) continue; const q = c ? 0.3 : 1; w += q; for (let k = 0; k < 9; k++) s[k] += was[j * 10 + k] * q; } if (w) { for (let k = 0; k < 9; k++) cur[i * 10 + k] = s[k] / w; good[i] = 1; } } }
    for (let pass = 0; pass < 2; pass++) { const was = cur.slice(), solid = (i) => out[i * 10 + 9] >= 0.2; for (let y = 0; y < NY; y++) for (let z = 0; z < NZ; z++) for (let x = 0; x < NX; x++) { const i = cell(x, y, z); if (solid(i)) continue; let w = 2; const s = Array.from({ length: 9 }, (_, k) => was[i * 10 + k] * 2); for (const [a, c, d] of around) { const j = cell(x + a, y + c, z + d); if (j < 0 || solid(j)) continue; w++; for (let k = 0; k < 9; k++) s[k] += was[j * 10 + k]; } for (let k = 0; k < 9; k++) cur[i * 10 + k] = s[k] / w; } }
    // 打包三截:日光、灯光(rgb 是光主要从哪来,a 是多亮,开方存)、是不是屋外。屋里的光往墙外多抹两格,外面的亮才不会从墙根漏进来
    const smooth = (a, c, t) => { t = Math.min(1, Math.max(0, (t - a) / (c - a))); return t * t * (3 - 2 * t); }, ext = new Float32Array(N), ld0 = [0, 0, 0]; for (let i = 0; i < N; i++) ext[i] = smooth(0.2, 0.36, cur[i * 10 + 8]);
    for (const q of outdoor[id] || []) for (let y = 0; y < NY; y++) { const h = org[1] + (y + 0.5) * STEP[1]; if (h < q.h[0] || h > q.h[1]) continue; for (let z = 0; z < NZ; z++) for (let x = 0; x < NX; x++) if (inPoly(org[0] + (x + 0.5) * STEP[0], -(org[2] + (z + 0.5) * STEP[2]), q.poly)) ext[x + NX * (z + NZ * y)] = 1; }
    const inn = Uint8Array.from(ext, (e) => (e < 0.3 ? 1 : 0)); for (let pass = 0; pass < 2; pass++) { const was = cur.slice(), ok = inn.slice(); for (let y = 0; y < NY; y++) for (let z = 0; z < NZ; z++) for (let x = 0; x < NX; x++) { const i = cell(x, y, z); if (ok[i]) continue; let w = 0; const s = new Float32Array(8); for (const [a, c, d] of around) { const j = cell(x + a, y + c, z + d); if (j < 0 || !ok[j]) continue; const q = c ? 0.2 : 1; w += q; for (let k = 0; k < 8; k++) s[k] += was[j * 10 + k] * q; } if (w) { for (let k = 0; k < 8; k++) cur[i * 10 + k] = s[k] / w; inn[i] = 1; } } }
    const buf = Buffer.alloc(N * 12); for (let i = 0; i < N; i++) { const o = i * 10; for (let h = 0; h < 2; h++) { const q = (i + h * N) * 4, e = inn[i] ? cur[o + h * 4] : 0, m = Math.max(e, 1e-5); for (let k = 0; k < 3; k++) buf[q + k] = inn[i] ? Math.round(Math.min(1, Math.max(-1, cur[o + h * 4 + 1 + k] / m)) * 31) * 4 + 128 : 128; buf[q + 3] = Math.round(Math.sqrt(Math.min(1, e / 2)) * 255); } buf[(i + 2 * N) * 4 + 3] = Math.round(ext[i] * 255); if (ext[i] < 0.05 && cur[o + 4] > 0.02) { ld0[0] += cur[o]; ld0[1] += cur[o + 4]; ld0[2]++; } }
    const [ld, ll, cnt] = ld0;
    const z = zlib.gzipSync(buf, { level: 9 }); fs.writeFileSync(`${OUT}/${sha}.bin`, z); for (const [k, e] of Object.entries(index)) if (e.part === id && k !== sha) { delete index[k]; fs.rmSync(`${OUT}/${k}.bin`, { force: true }); } index[sha] = { part: id, lo: file.lo, org: org.map((q) => +q.toFixed(3)), dim, step: STEP, size: z.length };
    console.log(id, sha.slice(0, 8), `${((Date.now() - t0) / 1000).toFixed(0)} 秒`, `${(z.length / 1e6).toFixed(1)} MB`, '屋里平均 日光', (ld / cnt).toFixed(3), '灯光', (ll / cnt).toFixed(3));
  }
  fs.writeFileSync(`${OUT}/index.json`, JSON.stringify(index));
}
