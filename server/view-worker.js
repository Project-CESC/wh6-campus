// 给 AI 看图用:没有显卡也能把校园(连同平行世界里改的东西)画成一张图。在子进程里跑,画完就退。
//  bake:  把全校模型压成一份“三角面 + 平均颜色”的清单,只做一次
//  view:  从指定机位画图,顺便列出画面里有什么
//  shape: 平面图(正上方往下看),带坐标格
import fs from 'node:fs';
import * as THREE from 'three';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import sharp from 'sharp';
import { shapeOf, scaleOf, spreadOf } from '../public/play/shapes.js';
import { sizeOf } from '../public/play/core.js';
import { blend, skyOf } from '../public/play/looks.js';

sharp.cache(false); sharp.concurrency(1);
const RAD = Math.PI / 180, Q = 80; // 位置存成 1/80 米的整数
const io = async () => { await MeshoptDecoder.ready; return new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder }); };
const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4), srgb = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.min(1, c) ** (1 / 2.4) - 0.055);
const tagOf = (name) => name.replace(/\s/g, '_').replace(/[[\].:/]/g, '').replace(/\d{3,}$/, '');
const hexLin = (h, d = '#cfc9bd') => { const c = new THREE.Color(); c.set(/^#[0-9a-f]{3,6}$/i.test(h || '') ? h : d); return [c.r, c.g, c.b]; };

// 一个 glb 里的三角面,逐个交给 each(顶点世界坐标 9 个数, 颜色 3 个 0~1 线性, 顶层序号, 材质名)
async function triangles(file, each) {
  const doc = await (await io()).read(file), root = doc.getRoot(), scene = root.getDefaultScene() || root.listScenes()[0], pix = new Map();
  for (const t of root.listTextures()) { try { const { data, info } = await sharp(t.getImage()).resize(48, 48, { fit: 'fill' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true }); pix.set(t, { data, w: info.width, h: info.height }); } catch {} }
  const tops = scene.listChildren(), mats = [];
  const cache = new Map();
  function prim(p) { // 每个三角的颜色在自己坐标里只算一次
    if (cache.has(p)) return cache.get(p);
    const a = p.getAttribute('POSITION'), ix = p.getIndices(), uv = p.getAttribute('TEXCOORD_0'), m = p.getMaterial(), n = (ix || a).getCount(), f = m?.getBaseColorFactor() || [1, 1, 1, 1], tex = m && pix.get(m.getBaseColorTexture()), V = new Float32Array(a.getCount() * 3), e = [];
    for (let i = 0; i < a.getCount(); i++) { a.getElement(i, e); V.set(e, i * 3); }
    const I = new Uint32Array(n - (n % 3)), C = new Uint8Array((I.length / 3) * 4); for (let i = 0; i < I.length; i++) I[i] = ix ? ix.getScalar(i) : i;
    const q = [], clear = m?.getAlphaMode() === 'BLEND';
    for (let t = 0; t < I.length / 3; t++) {
      let r = f[0], g = f[1], b = f[2], al = f[3];
      if (tex && uv) { let u = 0, v = 0; for (let k = 0; k < 3; k++) { uv.getElement(I[t * 3 + k], q); u += q[0] / 3; v += q[1] / 3; } const x = Math.min(tex.w - 1, Math.floor((u - Math.floor(u)) * tex.w)), y = Math.min(tex.h - 1, Math.floor((v - Math.floor(v)) * tex.h)), o = (y * tex.w + x) * 4; r *= lin(tex.data[o] / 255); g *= lin(tex.data[o + 1] / 255); b *= lin(tex.data[o + 2] / 255); al *= tex.data[o + 3] / 255; if (/^leaf/.test(m.getName())) { al = 1; r *= 1.3; g *= 1.3; b *= 1.3; } }
      const em = m?.getEmissiveFactor() || [0, 0, 0]; C[t * 4] = Math.min(255, srgb(r + em[0] * 0.6) * 255); C[t * 4 + 1] = Math.min(255, srgb(g + em[1] * 0.6) * 255); C[t * 4 + 2] = Math.min(255, srgb(b + em[2] * 0.6) * 255); C[t * 4 + 3] = clear ? Math.max(40, Math.min(200, al * 255)) : 255;
    }
    let mi = mats.indexOf(m?.getName() || ''); if (mi < 0) mi = mats.push(m?.getName() || '') - 1;
    const out = { V, I, C, mi }; cache.set(p, out); return out;
  }
  tops.forEach((top, ti) => top.traverse((n) => { const M = n.getMesh(); if (!M) return; const w = n.getWorldMatrix(); for (const p of M.listPrimitives()) { if (p.getMode() !== 4) continue; const { V, I, C, mi } = prim(p), T = new Float32Array(V.length); for (let i = 0; i < V.length; i += 3) for (let k = 0; k < 3; k++) T[i + k] = w[k] * V[i] + w[4 + k] * V[i + 1] + w[8 + k] * V[i + 2] + w[12 + k]; each(T, I, C, ti, mi, top.getName(), mats[mi]); } }));
  return { tops: tops.map((t) => t.getName()), mats };
}

async function bake({ glb, out, parts, live = [] }) {
  let cap = 1 << 20, n = 0, P = new Int16Array(cap * 9), C = new Uint8Array(cap * 4), O = new Uint16Array(cap), M = new Uint16Array(cap);
  const grow = () => { cap = Math.ceil(cap * 1.5); const p = new Int16Array(cap * 9); p.set(P); P = p; const c = new Uint8Array(cap * 4); c.set(C); C = c; const o = new Uint16Array(cap); o.set(O); O = o; const m = new Uint16Array(cap); m.set(M); M = m; };
  const box = new Map();
  const listed = JSON.parse(fs.readFileSync(parts, 'utf8')), part = new Map(listed.flatMap((p) => p.nodes.map((x) => [x, p.id]))), tops = [], mats = [];
  const gone = new Set(live.flatMap((l) => listed.find((p) => p.id === l.part)?.nodes || [])); // 换过模型的楼,原来那几块不画
  const eat = async (file, id) => { const t0 = tops.length, map = [], info = await triangles(file, (T, I, col, ti, mi, name, mat) => {
    if (!id && gone.has(name)) return; ti += t0; if (map[mi] === undefined) { map[mi] = mats.indexOf(mat); if (map[mi] < 0) map[mi] = mats.push(mat) - 1; } mi = map[mi];
    for (let t = 0; t < I.length / 3; t++) {
      if (n >= cap) grow();
      let b = box.get(ti); if (!b) box.set(ti, b = [1e9, 1e9, 1e9, -1e9, -1e9, -1e9]);
      for (let k = 0; k < 3; k++) for (let a = 0; a < 3; a++) { const v = T[I[t * 3 + k] * 3 + a]; P[n * 9 + k * 3 + a] = Math.max(-32767, Math.min(32767, Math.round(v * Q))); if (v < b[a]) b[a] = v; if (v > b[a + 3]) b[a + 3] = v; }
      C.set(col.subarray(t * 4, t * 4 + 4), n * 4); O[n] = ti; M[n] = mi; n++;
    }
  }); info.tops.forEach((name) => tops.push({ name, part: id || part.get(name) || '' })); };
  await eat(glb); for (const l of live) await eat(l.file, l.part);
  const head = Buffer.from(JSON.stringify({ n, mats, objs: tops.map(({ name, part: pid }, i) => { const b = box.get(i) || [0, 0, 0, 0, 0, 0]; return [tagOf(name), pid, ...[(b[0] + b[3]) / 2, -(b[2] + b[5]) / 2, b[1], b[4] - b[1]].map((v) => Math.round(v * 100) / 100), name]; }) }));
  const len = Buffer.alloc(4); len.writeUInt32LE(head.length);
  const buf = (a, k) => Buffer.from(a.buffer, a.byteOffset, n * k * a.BYTES_PER_ELEMENT), pad = Buffer.alloc((4 - (head.length % 4)) % 4);
  fs.writeFileSync(`${out}.tmp`, Buffer.concat([len, head, pad, buf(P, 9), buf(O, 1), buf(M, 1), buf(C, 4)])); fs.renameSync(`${out}.tmp`, out);
  return { n };
}
function loadBake(file) {
  const b = fs.readFileSync(file), hl = b.readUInt32LE(0), h = JSON.parse(b.toString('utf8', 4, 4 + hl)); let o = 4 + hl + ((4 - (hl % 4)) % 4); const a = b.byteOffset, at = (T, k) => { const x = (a + o) % T.BYTES_PER_ELEMENT ? new T(b.buffer.slice(a + o, a + o + h.n * k * T.BYTES_PER_ELEMENT)) : new T(b.buffer, a + o, h.n * k); o += h.n * k * T.BYTES_PER_ELEMENT; return x; };
  return { ...h, P: at(Int16Array, 9), O: at(Uint16Array, 1), M: at(Uint16Array, 1), C: at(Uint8Array, 4) };
}

// ---------------------------------------------------------------- 画
function raster(W, H) {
  const Z = new Float32Array(W * H).fill(Infinity), T = new Int32Array(W * H).fill(-1);
  // 三个投影好的点(x, y 像素,z 越小越近);透明的隔点画
  return { W, H, Z, T, tri(ax, ay, az, bx, by, bz, cx, cy, cz, id, sheer) {
    const minx = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.5)), maxx = Math.min(W - 1, Math.floor(Math.max(ax, bx, cx) - 0.5 + 1)), miny = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5)), maxy = Math.min(H - 1, Math.floor(Math.max(ay, by, cy) - 0.5 + 1));
    if (minx > maxx || miny > maxy) return; const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax); if (Math.abs(area) < 1e-9) return; const inv = 1 / area;
    for (let y = miny; y <= maxy; y++) for (let x = minx; x <= maxx; x++) { const px = x + 0.5, py = y + 0.5, w0 = ((bx - px) * (cy - py) - (by - py) * (cx - px)) * inv, w1 = ((cx - px) * (ay - py) - (cy - py) * (ax - px)) * inv, w2 = 1 - w0 - w1; if (w0 < -1e-4 || w1 < -1e-4 || w2 < -1e-4) continue; if (sheer && ((x * 3 + y * 5) & 7) / 8 > sheer) continue; const z = w0 * az + w1 * bz + w2 * cz, i = y * W + x; if (z < Z[i]) { Z[i] = z; T[i] = id; } }
  } };
}
const DIG = { 0: 'f99f', 1: '2622', 2: 'f1f8f', 3: 'f1f1f', 4: '99f11', 5: 'f8f1f', 6: 'f8f9f', 7: 'f1122', 8: 'f9f9f', 9: 'f9f1f', '-': '00f00' };
DIG[0] = 'f999f'; DIG[1] = '26222';
function digits(px, W, H, text, x, y, k, rgb) { for (const ch of text) { const g = DIG[ch]; if (g) for (let r = 0; r < 5; r++) for (let c = 0; c < 4; c++) if ((parseInt(g[r], 16) >> (3 - c)) & 1) for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) { const X = x + c * k + a, Y = y + r * k + b; if (X >= 0 && X < W && Y >= 0 && Y < H) { const i = (Y * W + X) * 3; px[i] = rgb[0]; px[i + 1] = rgb[1]; px[i + 2] = rgb[2]; } } x += 5 * k; } }

async function view({ bake: file, layers = [], blobs, cam, top, out, w = 960, h = 540, mark = [], world, only, pins = [] }) {
  const B = loadBake(file), W = Math.round(w), H = Math.round(h);
  // ---- 平行世界里加的东西,接在清单后面
  const X = { P: [], C: [], O: [], M: [] }, extra = [], names = B.objs.map((o) => o[0]); let total = B.n;
  const addTri = (p, c, a, o) => { X.P.push(...p); X.C.push(c[0], c[1], c[2], a); X.O.push(o); };
  const hide = new Set(), shift = new Map(), dye = new Map(), dyeM = new Map();
  const addGeo = (g, m, c, a, o) => { const pos = g.attributes.position, ix = g.index, v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()], n = (ix || pos).count; for (let i = 0; i < n; i += 3) { for (let k = 0; k < 3; k++) v[k].fromBufferAttribute(pos, ix ? ix.getX(i + k) : i + k).applyMatrix4(m); addTri([v[0].x, v[0].y, v[0].z, v[1].x, v[1].y, v[1].z, v[2].x, v[2].y, v[2].z], c, a, o); } };
  const avg = async (f) => { try { const { data } = await sharp(`${blobs}/${f.sha}.${f.ext}`).resize(1, 1).removeAlpha().raw().toBuffer({ resolveWithObject: true }); return [...data].map((x) => lin(x / 255)); } catch { return [0.6, 0.6, 0.6]; } };
  if (only) B.objs.forEach((o, i) => { if (o[1] !== only) hide.add(i); }); // 只画这一栋,旁边的不挡
  for (const L of layers) {
    for (const e of Object.values(L.base || {})) {
      const m = e.match, s = e.set; if (s.model && L.files?.[s.model]) L.things = { ...L.things, [`${m.part}新楼`]: { model: s.model, at: [0, 0, 0] } }; let col = s.color ? hexLin(s.color) : null; if (!col && s.texture && L.files?.[s.texture]) col = await avg(L.files[s.texture]);
      if (m.material && !m.object && !m.part && !m.near) { const i = B.mats.indexOf(m.material); if (i >= 0 && col) dyeM.set(i, [col, Math.min(1, s.glow || 0)]); continue; }
      B.objs.forEach(([tag, part, x, y, hh], i) => { if ((m.object && !(tag === m.object || tag.replace(/[\d_]+$/, '') === m.object)) || (m.part && part !== m.part) || (m.near && Math.hypot(x - m.near[0], y - m.near[1]) > (m.r ?? 3))) return; if (s.hide) hide.add(i); if (s.move || s.rot || s.scale) shift.set(i, new THREE.Matrix4().makeTranslation(...(s.move ? [s.move[0], s.move[2] || 0, -s.move[1]] : [0, 0, 0])).multiply(new THREE.Matrix4().makeTranslation(x, hh, -y)).multiply(new THREE.Matrix4().makeRotationY((s.rot || 0) * RAD)).multiply(new THREE.Matrix4().makeScale(s.scale || 1, s.scale || 1, s.scale || 1)).multiply(new THREE.Matrix4().makeTranslation(-x, -hh, y))); if (col) dye.set(i, [col, Math.min(1, s.glow || 0), m.material ? B.mats.indexOf(m.material) : -1]); });
    }
    for (const [key, s] of Object.entries(L.things || {})) {
      if (only && key !== only && key !== `${only}新楼`) continue;
      const o = names.push(`★${key}`) - 1, at = [s.at[0], s.at[1], s.at[2] ?? world?.[key] ?? 0], root = new THREE.Matrix4().makeTranslation(at[0], at[2], -at[1]).multiply(new THREE.Matrix4().makeRotationY((s.rot || 0) * RAD));
      if (s.tilt) root.multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(s.tilt[0] * RAD, 0, s.tilt[1] * RAD)));
      let c = hexLin(s.color, s.text ? '#1c4a37' : '#cfc9bd'); if (s.texture && L.files?.[s.texture]) { const a = await avg(L.files[s.texture]); c = s.color ? c.map((v, i) => v * a[i]) : a; }
      const glow = Math.min(3, s.glow || 0), a8 = Math.round(Math.max(0, Math.min(1, s.opacity ?? 1)) * 200) + (glow ? 0 : 0), al = (s.opacity ?? 1) < 1 ? Math.max(30, a8) : 255; if (glow) c = c.map((v) => v * (1 + glow)); extra[o] = { at, glow, text: s.text || s.label || '' };
      if (s.kind === 'npc') { const k = typeof s.scale === 'number' ? s.scale : 1, P = (y0, y1, rx, rz, col) => addGeo(shapeOf({ shape: 'cylinder', sides: 10 }), root.clone().multiply(new THREE.Matrix4().makeTranslation(0, y0 * k, 0)).multiply(new THREE.Matrix4().makeScale(rx * k, (y1 - y0) * k, rz * k)), col, 255, o); P(0, 0.88, 0.3, 0.2, hexLin(s.look?.bottom, '#1d2740')); P(0.85, 1.48, 0.42, 0.26, hexLin(s.look?.top, '#7a3030')); P(1.5, 1.78, 0.22, 0.22, hexLin(s.look?.skin, '#d9a883')); continue; }
      if (s.model) { const f = L.files?.[s.model]; if (!f) continue; const k = Array.isArray(s.scale) ? s.scale : [s.scale ?? 1, s.scale ?? 1, s.scale ?? 1], m = root.multiply(new THREE.Matrix4().makeScale(k[0], k[2], k[1])), v = new THREE.Vector3(); await triangles(`${blobs}/${f.sha}.glb`, (T, I, C) => { for (let t = 0; t < I.length / 3; t++) { const p = []; for (let q = 0; q < 3; q++) { v.fromArray(T, I[t * 3 + q] * 3).applyMatrix4(m); p.push(v.x, v.y, v.z); } addTri(p, s.color ? c : [0, 1, 2].map((q) => lin(C[t * 4 + q] / 255)), C[t * 4 + 3], o); } }); continue; }
      if (s.item) { const src = B.objs.findIndex((x) => x[0] === s.item); if (src < 0) continue; const [, , x, y, hh] = B.objs[src], k = Array.isArray(s.scale) ? s.scale : [s.scale ?? 1, s.scale ?? 1, s.scale ?? 1], m = root.multiply(new THREE.Matrix4().makeScale(k[0], k[2], k[1])).multiply(new THREE.Matrix4().makeTranslation(-x, -hh, y)), v = new THREE.Vector3(); for (let t = 0; t < B.n; t++) if (B.O[t] === src) { const p = []; for (let q = 0; q < 9; q += 3) { v.set(B.P[t * 9 + q] / Q, B.P[t * 9 + q + 1] / Q, B.P[t * 9 + q + 2] / Q).applyMatrix4(m); p.push(v.x, v.y, v.z); } addTri(p, s.color ? c : [0, 1, 2].map((q) => lin(B.C[t * 4 + q] / 255)), 255, o); } continue; }
      if (s.shape === 'sign' || (s.text && !s.shape)) { const z = Array.isArray(s.size) ? sizeOf({ ...s, shape: 'sign' }) : [(s.size || 0.6) * Math.min(12, Math.max(1.5, (s.text || ' ').length * 1.05)), 0.03, s.size || 0.6]; addGeo(shapeOf({ shape: 'box' }), root.multiply(new THREE.Matrix4().makeScale(z[0], z[2], 0.03)), s.back === 'none' ? hexLin(s.ink, '#ffffff') : hexLin(s.back || s.color, '#1c4a37'), 255, o); continue; }
      const g = shapeOf(s, false), sc = scaleOf(s, g); for (const m of s.array ? spreadOf(s.array, sc) : [new THREE.Matrix4().makeScale(sc.x, sc.y, sc.z)]) addGeo(g, root.clone().multiply(m), c, al, o);
    }
  }
  const xn = X.O.length; total += xn;
  const look = blend(layers.map((l) => l.look)), sky = skyOf(look), S = sky || { sky: { top: '#5f97cf', mid: '#a9cdea', low: '#e6eef2' }, sun: { az: 0.6, el: 0.84, color: '#fff2e0', power: 3.1 }, ambient: 1, exposure: 1.1, fog: { color: '#c4d4e2', near: 90, far: 420 } };
  const sd = new THREE.Vector3(Math.cos(S.sun.el) * Math.cos(S.sun.az), Math.max(0.1, Math.sin(S.sun.el)), Math.cos(S.sun.el) * Math.sin(S.sun.az)).normalize();
  // ---- 机位
  const view = new THREE.Matrix4(), eye = new THREE.Vector3(); let proj;
  if (top) { eye.set(top.x, 200, -top.y); view.makeRotationX(-Math.PI / 2).setPosition(eye).invert(); proj = (p, o) => { o[0] = (p.x / (top.span / 2) + 1) * W / 2; o[1] = (1 - p.y / (top.span / 2 * H / W)) * H / 2; o[2] = -p.z; }; } else {
    eye.set(cam.at[0], cam.at[2], -cam.at[1]); const m = new THREE.Matrix4(); if (cam.look) m.lookAt(eye, new THREE.Vector3(cam.look[0], cam.look[2], -cam.look[1]), new THREE.Vector3(0, 1, 0)); else m.makeRotationFromEuler(new THREE.Euler(cam.pitch || 0, cam.yaw || 0, 0, 'YXZ')); view.copy(m).setPosition(eye).invert(); const f = H / 2 / Math.tan(((cam.fov || 60) * RAD) / 2); proj = (p, o) => { o[0] = W / 2 + (p.x / -p.z) * f; o[1] = H / 2 - (p.y / -p.z) * f; o[2] = -1 / -p.z; }; }
  const e = view.elements, R = raster(W, H), SM = 1400, sh = raster(SM, SM), span = top ? top.span * 0.75 : 110, focus = top ? new THREE.Vector3(top.x, 0, -top.y) : eye.clone().add(new THREE.Vector3(0, 0, -1).transformDirection(view.clone().invert()).multiplyScalar(35)).setY(2);
  const sv = new THREE.Matrix4().lookAt(sd, new THREE.Vector3(), new THREE.Vector3(0, 1, 0)).setPosition(focus.clone().addScaledVector(sd, 150)).invert().elements;
  const v = new Float32Array(9), a = [0, 0, 0], b = [0, 0, 0], c = [0, 0, 0], q = { x: 0, y: 0, z: 0 }, near = 0.15, tmp = new THREE.Vector3();
  const fetchTri = (t) => { if (t < B.n) { const m = shift.get(B.O[t]); for (let k = 0; k < 9; k++) v[k] = B.P[t * 9 + k] / Q; if (m) for (let k = 0; k < 9; k += 3) { tmp.fromArray(v, k).applyMatrix4(m).toArray(v, k); } } else for (let k = 0; k < 9; k++) v[k] = X.P[(t - B.n) * 9 + k]; };
  const cv = new Float32Array(9);
  for (let t = 0; t < total; t++) {
    const base = t < B.n; if (base && hide.has(B.O[t])) continue; fetchTri(t);
    const al = base ? B.C[t * 4 + 3] : X.C[(t - B.n) * 4 + 3];
    if (al === 255) { for (let k = 0; k < 9; k += 3) { const x = v[k], y = v[k + 1], z = v[k + 2], o = k === 0 ? a : k === 3 ? b : c; o[0] = ((sv[0] * x + sv[4] * y + sv[8] * z + sv[12]) / span + 1) * SM / 2; o[1] = (1 - (sv[1] * x + sv[5] * y + sv[9] * z + sv[13]) / span) * SM / 2; o[2] = -(sv[2] * x + sv[6] * y + sv[10] * z + sv[14]); } if (!((a[0] < 0 && b[0] < 0 && c[0] < 0) || (a[0] > SM && b[0] > SM && c[0] > SM) || (a[1] < 0 && b[1] < 0 && c[1] < 0) || (a[1] > SM && b[1] > SM && c[1] > SM))) sh.tri(...a, ...b, ...c, t, 0); }
    let front = 0; for (let k = 0; k < 9; k += 3) { const x = v[k], y = v[k + 1], z = v[k + 2]; cv[k] = e[0] * x + e[4] * y + e[8] * z + e[12]; cv[k + 1] = e[1] * x + e[5] * y + e[9] * z + e[13]; cv[k + 2] = e[2] * x + e[6] * y + e[10] * z + e[14]; if (cv[k + 2] < -near) front++; }
    if (!front) continue; const sheer = al === 255 ? 0 : al / 255;
    const pts = []; // 跨过镜头平面的切一刀
    if (front === 3) pts.push(0, 3, 6); let poly = null;
    if (front < 3) { poly = []; for (let i = 0; i < 3; i++) { const p = i * 3, n = ((i + 1) % 3) * 3, ip = cv[p + 2] < -near, inn = cv[n + 2] < -near; if (ip) poly.push([cv[p], cv[p + 1], cv[p + 2]]); if (ip !== inn) { const k = (-near - cv[p + 2]) / (cv[n + 2] - cv[p + 2]); poly.push([cv[p] + (cv[n] - cv[p]) * k, cv[p + 1] + (cv[n + 1] - cv[p + 1]) * k, -near]); } } }
    const P = (o, x, y, z) => { q.x = x; q.y = y; q.z = z; proj(q, o); };
    if (!poly) { P(a, cv[0], cv[1], cv[2]); P(b, cv[3], cv[4], cv[5]); P(c, cv[6], cv[7], cv[8]); R.tri(...a, ...b, ...c, t, sheer); } else for (let i = 1; i + 1 < poly.length; i++) { P(a, ...poly[0]); P(b, ...poly[i]); P(c, ...poly[i + 1]); R.tri(...a, ...b, ...c, t, sheer); }
  }
  // ---- 上色
  const px = Buffer.alloc(W * H * 3), inv = view.clone().invert(), T3 = ['top', 'mid', 'low'].map((k) => hexLin(S.sky[k])), sc = hexLin(S.sun.color).map((x) => x * S.sun.power * 0.72), fogc = hexLin(S.fog.color), amb = S.ambient * 0.62, night = !!sky && S.sun.power < 1, seen = new Map(), d = new THREE.Vector3(), n = new THREE.Vector3(), A = new THREE.Vector3(), Bv = new THREE.Vector3(), wp = new THREE.Vector3(), f = H / 2 / Math.tan(((cam?.fov || 60) * RAD) / 2);
  const AM = T3.map((c3) => { const l = c3[0] * 0.3 + c3[1] * 0.59 + c3[2] * 0.11; return c3.map((v2) => v2 * 0.5 + l * 0.5); }); // 环境光没有天空那么艳
  const st = (x, lo, hi) => { x = Math.min(1, Math.max(0, (x - lo) / (hi - lo))); return x * x * (3 - 2 * x); }, tone = (x) => { x *= S.exposure ?? 1; return Math.min(1, (x * (2.2 * x + 0.12)) / (x * (2.0 * x + 0.62) + 0.12)); }, G = look.grade || {};
  const lamps = [...extra].map((x, i) => x && x.glow > 0 ? x : null).filter(Boolean).slice(0, 12), lit = []; for (const L of layers) for (const s of Object.values(L.things || {})) if (s.light) lit.push({ p: new THREE.Vector3(s.at[0], (s.at[2] ?? 0) + (sizeOf(s)[2] || 1) * 0.6, -s.at[1]), c: hexLin(s.light.color || s.color, '#ffd9a0'), k: s.light.power ?? 12, r: s.light.range ?? 12 }); void lamps;
  if (S.lamps || look.lamps) for (const [tag, , x, y, hh, tall] of B.objs) if (/^(lamp|ent_lamp)/.test(tag) && Math.hypot(x - eye.x, y + eye.z) < 60) lit.push({ p: new THREE.Vector3(x, hh + tall * 0.9, -y), c: hexLin('#ffc987'), k: 14, r: 15 });
  let cache = -1, col = [0, 0, 0], sunny = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, t = R.T[i]; let r, g, bl;
    if (!top) { d.set((x + 0.5 - W / 2) / f, -(y + 0.5 - H / 2) / f, -1).transformDirection(inv); }
    if (t < 0) { const u = top ? 0.2 : Math.max(0, d.y), k1 = st(u, 0, 0.22), k2 = st(u, 0.12, 0.75), s = top ? 0 : Math.max(0, d.dot(sd)), gl = s ** 9 * 0.28 + s ** 160 * 0.7; [r, g, bl] = [0, 1, 2].map((k) => { const m = T3[2][k] + (T3[1][k] - T3[2][k]) * k1; return (m + (T3[0][k] - m) * k2 + sc[k] * gl * 0.4) * (night ? 1 : 0.82); }); } else {
      const base = t < B.n, o = base ? B.O[t] : X.O[t - B.n]; seen.set(o, (seen.get(o) || 0) + 1);
      if (t !== cache) { cache = t; fetchTri(t); A.set(v[3] - v[0], v[4] - v[1], v[5] - v[2]); Bv.set(v[6] - v[0], v[7] - v[1], v[8] - v[2]); n.crossVectors(A, Bv).normalize(); if (base) { const k = dye.get(o), m = dyeM.get(B.M[t]); col = [0, 1, 2].map((q) => lin(B.C[t * 4 + q] / 255)); const D = k && (k[2] < 0 || k[2] === B.M[t]) ? k : m; if (D) { const l = (col[0] + col[1] + col[2]) / 3; col = D[0].map((q) => q * (0.55 + l) * (1 + D[1] * 2)); } } else col = [0, 1, 2].map((q) => X.C[(t - B.n) * 4 + q]); }
      if (top) { const z = R.Z[i]; wp.set(top.x + ((x + 0.5) / W * 2 - 1) * top.span / 2, 200 - z, -top.y - (1 - (y + 0.5) / H * 2) * top.span / 2 * H / W); } else { const z = -1 / R.Z[i]; wp.copy(eye).addScaledVector(d, z / Math.max(1e-6, -(d.x * e[2] + d.y * e[6] + d.z * e[10]))); }
      let nl = n.dot(sd); const back = top ? n.y < 0 : n.dot(d) > 0; if (back) nl = -nl; const ny = back ? -n.y : n.y; sunny = 0;
      if (nl > 0) { const X1 = ((sv[0] * wp.x + sv[4] * wp.y + sv[8] * wp.z + sv[12]) / span + 1) * SM / 2, Y1 = (1 - (sv[1] * wp.x + sv[5] * wp.y + sv[9] * wp.z + sv[13]) / span) * SM / 2, Z1 = -(sv[2] * wp.x + sv[6] * wp.y + sv[10] * wp.z + sv[14]); for (const [ox, oy] of [[-0.5, -0.5], [0.5, 0.5], [-0.5, 0.5], [0.5, -0.5]]) { const xx = Math.floor(X1 + ox), yy = Math.floor(Y1 + oy); if (xx < 0 || yy < 0 || xx >= SM || yy >= SM || sh.Z[yy * SM + xx] > Z1 - 0.35) sunny += 0.25; } }
      const up = 0.5 + 0.5 * ny; let lr = sc[0] * Math.max(0, nl) * sunny, lg = sc[1] * Math.max(0, nl) * sunny, lb = sc[2] * Math.max(0, nl) * sunny; const am = (k) => amb * (AM[1][k] * 0.75 * up + AM[2][k] * 0.4 + (night ? 0.03 : 0.12)); lr += am(0); lg += am(1); lb += am(2);
      for (const L of lit) { const q2 = L.p.distanceToSquared(wp); if (q2 > L.r * L.r) continue; const k = L.k * 0.28 / (1 + q2) * (1 - Math.sqrt(q2) / L.r); lr += L.c[0] * k; lg += L.c[1] * k; lb += L.c[2] * k; }
      const gl = extra[o]?.glow ? 1.2 : 0; r = col[0] * Math.max(lr, gl); g = col[1] * Math.max(lg, gl); bl = col[2] * Math.max(lb, gl);
      if (!top) { const z = wp.distanceTo(eye), k = Math.min(1, Math.max(0, (z - S.fog.near) / (S.fog.far - S.fog.near))); r += (fogc[0] * 0.8 - r) * k; g += (fogc[1] * 0.8 - g) * k; bl += (fogc[2] * 0.8 - bl) * k; }
    }
    r = srgb(tone(r)); g = srgb(tone(g)); bl = srgb(tone(bl));
    if (G.saturate !== undefined || G.gray) { const l = r * 0.3 + g * 0.59 + bl * 0.11, k = (G.saturate ?? 1) * (1 - (G.gray || 0)); r = l + (r - l) * k; g = l + (g - l) * k; bl = l + (bl - l) * k; } if (G.contrast) { r = (r - 0.5) * G.contrast + 0.5; g = (g - 0.5) * G.contrast + 0.5; bl = (bl - 0.5) * G.contrast + 0.5; } const br = G.brightness || 1;
    px[i * 3] = Math.max(0, Math.min(255, r * br * 255)); px[i * 3 + 1] = Math.max(0, Math.min(255, g * br * 255)); px[i * 3 + 2] = Math.max(0, Math.min(255, bl * br * 255));
  }
  // 同学的批注:红色圆点加编号。被挡住的画成空心
  const shown = [], dot = (X0, Y0, k, full) => { for (let y = -k; y <= k; y++) for (let x = -k; x <= k; x++) { const d2 = Math.hypot(x, y), a = X0 + x, b2 = Y0 + y; if (d2 > k || (!full && d2 < k - 2.5) || a < 0 || b2 < 0 || a >= W || b2 >= H) continue; px.set(d2 > k - 2 ? [255, 255, 255] : [225, 30, 60], (b2 * W + a) * 3); } };
  const plate = (X0, Y0, t) => { const n2 = t.length * 15 + 5; for (let y = Y0; y < Y0 + 21; y++) for (let x = X0; x < X0 + n2; x++) if (x >= 0 && y >= 0 && x < W && y < H) px.set([20, 20, 28], (y * W + x) * 3); digits(px, W, H, t, X0 + 4, Y0 + 3, 3, [255, 235, 120]); };
  for (const m of pins) {
    const [x, y, z] = [m.at[0], m.at[2], -m.at[1]], c3 = { x: e[0] * x + e[4] * y + e[8] * z + e[12], y: e[1] * x + e[5] * y + e[9] * z + e[13], z: e[2] * x + e[6] * y + e[10] * z + e[14] }; if (!top && c3.z > -0.4) continue; const o = [0, 0, 0]; proj(c3, o); const X0 = Math.round(o[0]), Y0 = Math.round(o[1]); if (X0 < 4 || Y0 < 4 || X0 > W - 4 || Y0 > H - 4) continue;
    const front = top || -c3.z < -1 / R.Z[Y0 * W + X0] + 0.5; dot(X0, Y0, front ? 9 : 7, front); plate(X0 + 11, Y0 - 10, String(m.id)); shown.push({ id: m.id, hidden: !front });
  }
  if (top) { // 坐标格和标记
    const step = [1, 2, 5, 10, 20, 50].find((s) => top.span / s <= 14) || 50, at = (mx, my) => [((mx - top.x) / (top.span / 2) + 1) * W / 2, (1 - (my - top.y) / (top.span / 2 * H / W)) * H / 2], ink = (X0, Y0, c2, k) => { if (X0 < 0 || Y0 < 0 || X0 >= W || Y0 >= H) return; const i = (Y0 * W + X0) * 3; for (let q = 0; q < 3; q++) px[i + q] = px[i + q] * (1 - k) + c2[q] * k; };
    for (let gx = Math.ceil((top.x - top.span / 2) / step) * step; gx < top.x + top.span / 2; gx += step) { const [X0] = at(gx, 0).map(Math.round); for (let y = 0; y < H; y++) ink(X0, y, [255, 255, 255], 0.45); digits(px, W, H, String(gx), X0 + 4, 5, 3, [255, 240, 90]); }
    for (let gy = Math.ceil((top.y - top.span / 2 * H / W) / step) * step; gy < top.y + top.span / 2 * H / W; gy += step) { const [, Y0] = at(0, gy).map(Math.round); for (let x = 0; x < W; x++) ink(x, Y0, [255, 255, 255], 0.45); digits(px, W, H, String(gy), 5, Y0 + 4, 3, [120, 255, 255]); }
    for (const m of mark) { const [X0, Y0] = at(m[0], m[1]).map(Math.round); for (let k = -9; k <= 9; k++) for (const o of [0, 1]) { ink(X0 + k, Y0 + o, [255, 40, 60], 1); ink(X0 + o, Y0 + k, [255, 40, 60], 1); } }
  }
  await sharp(px, { raw: { width: W, height: H, channels: 3 } }).jpeg({ quality: 82 }).toFile(out);
  // 画面里主要有什么(按占的面积)
  const big = new Map(); for (const [o, c2] of seen) { const base = o < B.objs.length, tag = names[o], k = base ? tag : `${tag}`; const z = big.get(k) || { px: 0, n: 0, at: null, best: 0 }; z.px += c2; z.n++; if (c2 > z.best) { z.best = c2; z.at = base ? [B.objs[o][2], B.objs[o][3]] : extra[o]?.at.slice(0, 2); z.part = base ? B.objs[o][1] : ''; z.text = extra[o]?.text; } big.set(k, z); }
  return { pins: shown, seen: [...big].sort((p, q2) => q2[1].px - p[1].px).slice(0, 24).map(([k, z]) => ({ object: k, share: Math.round(z.px / W / H * 1000) / 10, count: z.n, near: z.at, ...(z.part && { part: z.part }), ...(z.text && { text: z.text }) })) };
}

const [, , cmd, arg] = process.argv;
try { console.log(JSON.stringify({ ok: true, ...(await { bake, view }[cmd](JSON.parse(arg.startsWith('@') ? fs.readFileSync(arg.slice(1), 'utf8') : arg))) })); } catch (e) { console.error(e); console.log(JSON.stringify({ ok: false, why: '这张图没画出来' })); process.exitCode = 1; }
