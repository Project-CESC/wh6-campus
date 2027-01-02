// 真正动模型的地方(只在 glb-worker.js 的子进程里跑):
//  sculpt  从底子开始,把一串指令按顺序做完,写成一个普通 .glb,再交给 check 去查、去压
//  inspect 看一栋楼由哪些材质、哪些独立的小块组成
//  plain   换成 Blender 能直接打开的 .glb,给人下载
//  palette 全校的材质收成一个小文件,新加的墙才能用现成的砖、石材
//  walls   按真实的三角面算碰撞网格(怎么用见 public/nav.js 的 openGrid)
import fs from 'node:fs';
import zlib from 'node:zlib';
import * as THREE from 'three';
import sharp from 'sharp';
import { Document } from '@gltf-transform/core';
import { EXTTextureWebP } from '@gltf-transform/extensions';
import { copyToDocument, weld, prune, dequantize, clearNodeTransform } from '@gltf-transform/functions';
import { shapeOf, scaleOf, spreadOf } from '../public/play/shapes.js';
import { expand } from './build.js';

const RAD = Math.PI / 180, EPS = 0.012, QUIET = { debug() {}, info() {}, warn() {}, error() {} };
const G = (p) => new THREE.Vector3(p[0], p[2] ?? 0, -p[1]); // 地图坐标 → 模型坐标
const lin = (h) => { const c = new THREE.Color(h); return [c.r, c.g, c.b]; };
const inBox = (b, x, y, z) => x >= b[0][0] - EPS && x <= b[1][0] + EPS && -z >= b[0][1] - EPS && -z <= b[1][1] + EPS && y >= b[0][2] - EPS && y <= b[1][2] + EPS;
const nameFits = (n, want) => n === want || n.replace(/\.\d+$/, '') === want || (want.endsWith('*') && n.startsWith(want.slice(0, -1)));

// 场景里每个三角面:世界坐标 9 个数
function each(scene, fn) {
  scene.traverse((node) => { const mesh = node.getMesh(); if (!mesh) return; const w = node.getWorldMatrix(), v = [], P = new Float64Array(9);
    for (const p of mesh.listPrimitives()) { if (p.getMode() !== 4) continue; const a = p.getAttribute('POSITION'), ix = p.getIndices(), n = (ix || a).getCount(); for (let i = 0; i + 2 < n; i += 3) { for (let k = 0; k < 3; k++) { a.getElement(ix ? ix.getScalar(i + k) : i + k, v); for (let q = 0; q < 3; q++) P[k * 3 + q] = w[q] * v[0] + w[4 + q] * v[1] + w[8 + q] * v[2] + w[12 + q]; } fn(P, node, p); } } });
}

// 每米铺几张贴图:照校园里同一种材质现在的铺法来
function density(prims) { const l = []; const a = [], u = []; for (const p of prims) { const P = p.getAttribute('POSITION'), U = p.getAttribute('TEXCOORD_0'), ix = p.getIndices(); if (!U || !P) continue; const n = (ix || P).getCount(), step = Math.max(3, Math.floor(n / 120) * 3); for (let i = 0; i + 2 < n && l.length < 400; i += step) { for (let k = 0; k < 3; k++) { const j = ix ? ix.getScalar(i + k) : i + k; a[k] = P.getElement(j, []); u[k] = U.getElement(j, []); } const e = new THREE.Vector3(...a[1]).sub(new THREE.Vector3(...a[0])), f = new THREE.Vector3(...a[2]).sub(new THREE.Vector3(...a[0])), A = e.cross(f).length(), B = Math.abs((u[1][0] - u[0][0]) * (u[2][1] - u[0][1]) - (u[2][0] - u[0][0]) * (u[1][1] - u[0][1])); if (A > 1e-4 && B > 1e-9) l.push(Math.sqrt(B / A)); } } l.sort((x, y) => x - y); return l.length ? l[l.length >> 1] : 0.5; }

export async function palette({ glb, out }, { io }) {
  const store = await io(), doc = await store.read(glb), root = doc.getRoot(), by = new Map(); doc.setLogger(QUIET);
  for (const m of root.listMeshes()) for (const p of m.listPrimitives()) { const k = p.getMaterial(); if (k) { if (!by.has(k)) by.set(k, []); by.get(k).push(p); } }
  const table = []; for (const [m, prims] of by) { const d = m.getBaseColorTexture() ? density(prims) : 0; m.setExtras({ uv: d }); table.push({ name: m.getName(), color: `#${new THREE.Color(...m.getBaseColorFactor().slice(0, 3)).getHexString()}`, texture: !!d }); }
  for (const x of [...root.listScenes(), ...root.listNodes(), ...root.listMeshes(), ...root.listAccessors()]) x.dispose();
  for (const e of root.listExtensionsUsed()) if (/meshopt|quantization/.test(e.extensionName)) e.dispose();
  fs.writeFileSync(`${out}.tmp`, await store.writeBinary(doc)); fs.writeFileSync(`${out}.json`, JSON.stringify(table)); fs.renameSync(`${out}.tmp`, out);
  return { materials: table.length };
}

// ---------------------------------------------------------------- 按指令改
export async function sculpt({ file, pal, ops, files, out, at }, { io, bad }) {
  const store = await io(), doc = file ? await store.read(file) : new Document(), root = doc.getRoot(); doc.setLogger(QUIET);
  const scene = root.getDefaultScene() || root.listScenes()[0] || doc.createScene(), buf = root.listBuffers()[0] || doc.createBuffer();
  if (file) await doc.transform(dequantize());
  let tris = [], bits = []; const mats = new Map(), made = new Map(), dens = new Map(); let lib = null;
  for (const m of root.listMaterials()) if (!mats.has(m.getName())) mats.set(m.getName(), m);
  // 一种网格摆很多份的(窗、栏杆)整件整件地动;独一份的大网格拆成三角面,想切哪就切哪
  const flat = []; scene.traverse((n) => { if (n.getMesh()) flat.push(n); });
  for (const n of flat) {
    const mesh = n.getMesh(), M = new THREE.Matrix4().fromArray(n.getWorldMatrix());
    if (mesh.listParents().filter((p) => p.propertyType === 'Node').length > 1) { const c = new THREE.Box3(), v = []; for (const p of mesh.listPrimitives()) { const a = p.getAttribute('POSITION'); for (let i = 0; i < a.getCount(); i++) { a.getElement(i, v); c.expandByPoint(new THREE.Vector3(...v)); } } bits.push({ g: n.getName(), mesh, M, mid: c.getCenter(new THREE.Vector3()) }); continue; }
    const N = new THREE.Matrix3().getNormalMatrix(M), v = new THREE.Vector3(), e = [], flip = M.determinant() < 0;
    for (const p of mesh.listPrimitives()) {
      if (p.getMode() !== 4) continue; const a = p.getAttribute('POSITION'), nn = p.getAttribute('NORMAL'), uv = p.getAttribute('TEXCOORD_0'), ix = p.getIndices(), c = (ix || a).getCount();
      for (let i = 0; i + 2 < c; i += 3) { const t = { p: [], n: [], u: [], m: p.getMaterial(), g: n.getName() }; for (const k of flip ? [0, 2, 1] : [0, 1, 2]) { const j = ix ? ix.getScalar(i + k) : i + k; a.getElement(j, e); v.set(e[0], e[1], e[2]).applyMatrix4(M); t.p.push(v.x, v.y, v.z); if (nn) { nn.getElement(j, e); v.set(e[0], e[1], e[2]).applyMatrix3(N).normalize(); t.n.push(v.x, v.y, v.z); } if (uv) { uv.getElement(j, e); t.u.push(e[0], e[1]); } else t.u.push(0, 0); } if (!nn) t.n = face(t.p); tris.push(t); }
    }
  }
  for (const c of scene.listChildren()) scene.removeChild(c);

  function face(p) { const a = new THREE.Vector3(p[3] - p[0], p[4] - p[1], p[5] - p[2]).cross(new THREE.Vector3(p[6] - p[0], p[7] - p[1], p[8] - p[2])).normalize(); return [a.x, a.y, a.z, a.x, a.y, a.z, a.x, a.y, a.z]; }
  async function material(name) {
    if (mats.has(name)) return mats.get(name);
    if (pal) { lib ??= await store.read(pal); const src = lib.getRoot().listMaterials().find((m) => m.getName() === name); if (src) { lib.setLogger(QUIET); const m = copyToDocument(doc, lib, [src]).get(src); mats.set(name, m); dens.set(m, src.getExtras().uv || 0); return m; } }
    return null;
  }
  // 一条指令要的材质:现成的 / 现成的换个颜色 / 全新的 / 贴自己的图
  async function skin(o, from) {
    const own = ['color', 'metal', 'rough', 'glow', 'opacity', 'texture'].some((k) => o[k] !== undefined), key = JSON.stringify([o.material, o.color, o.metal, o.rough, o.glow, o.opacity, o.texture, o.texture && o.repeat, !o.material && from ? from.getName() : '']); if (made.has(key)) return made.get(key);
    const src = o.material ? await material(o.material) : from || null; if (o.material && !src) bad(`没有叫 ${o.material} 的材质。能用的看 building_get 的 palette,或者直接给 color`);
    if (src && !own) { made.set(key, src); return src; }
    const m = src ? src.clone() : doc.createMaterial().setRoughnessFactor(0.85).setMetallicFactor(0).setBaseColorFactor([...lin('#d8d2c8'), 1]); m.setName(`${src?.getName() || 'own'}_${made.size}`).setDoubleSided(true);
    if (src) dens.set(m, uvOf(src)); if (o.color) m.setBaseColorFactor([...lin(o.color), m.getBaseColorFactor()[3]]);
    if (o.metal !== undefined) m.setMetallicFactor(o.metal); if (o.rough !== undefined) m.setRoughnessFactor(o.rough);
    if (o.opacity !== undefined) { const c = m.getBaseColorFactor(); m.setBaseColorFactor([c[0], c[1], c[2], o.opacity]).setAlphaMode(o.opacity < 1 ? 'BLEND' : 'OPAQUE'); }
    if (o.glow !== undefined) m.setEmissiveFactor(m.getBaseColorFactor().slice(0, 3).map((c) => Math.min(1, c * o.glow)));
    if (o.texture) { const f = files?.[o.texture]; if (!f) bad(`还没有 ${o.texture},先用 file_put 或 building_file 传上来`); let img; try { img = await sharp(f).png().toBuffer(); } catch { bad(`${o.texture} 读不出来`); } m.setBaseColorTexture(doc.createTexture(o.texture).setImage(img).setMimeType('image/png')); if (!o.color) m.setBaseColorFactor([1, 1, 1, m.getBaseColorFactor()[3]]); dens.set(m, 1 / (o.repeat || 1)); }
    made.set(key, m); return m;
  }
  const uvOf = (m) => { if (!m) return 0; if (!dens.has(m)) { const d = m.getExtras().uv; dens.set(m, d ?? (m.getBaseColorTexture() ? density(m.listParents().filter((p) => p.propertyType === 'Primitive')) : 0)); } return dens.get(m); };
  // 贴图按米铺开,不管墙多长多斜,砖都一样大
  function lay(t) { const d = uvOf(t.m); if (!d) return; const n = face(t.p), N = new THREE.Vector3(n[0], n[1], n[2]); if (Math.abs(N.y) > 0.7) for (let k = 0; k < 3; k++) { t.u[k * 2] = t.p[k * 3] * d; t.u[k * 2 + 1] = t.p[k * 3 + 2] * d; } else { const s = new THREE.Vector3(0, 1, 0).cross(N).normalize(); for (let k = 0; k < 3; k++) { t.u[k * 2] = (t.p[k * 3] * s.x + t.p[k * 3 + 2] * s.z) * d; t.u[k * 2 + 1] = -t.p[k * 3 + 1] * d; } } }
  const put = (g, M, m, name, fit) => { const x = g.index ? g.toNonIndexed() : g, P = x.attributes.position, Q = x.attributes.normal, U = x.attributes.uv, N = new THREE.Matrix3().getNormalMatrix(M), v = new THREE.Vector3(); for (let i = 0; i + 2 < P.count; i += 3) { const t = { p: [], n: [], u: [], m, g: name }; for (let k = 0; k < 3; k++) { v.fromBufferAttribute(P, i + k).applyMatrix4(M); t.p.push(v.x, v.y, v.z); v.fromBufferAttribute(Q, i + k).applyMatrix3(N).normalize(); t.n.push(v.x, v.y, v.z); t.u.push(U ? U.getX(i + k) : 0, U ? 1 - U.getY(i + k) : 0); } if (!fit) lay(t); tris.push(t); } if (tris.length > 9e5) bad('面数太多了,一栋最多 60 万个三角面。圆的东西把 sides 调小,重复的少摆一些'); };
  const chosen = (o) => (t) => (!o.name || nameFits(t.g, o.name)) && (!o.material || t.m?.getName() === o.material) && (!o.box || (inBox(o.box, t.p[0], t.p[1], t.p[2]) && inBox(o.box, t.p[3], t.p[4], t.p[5]) && inBox(o.box, t.p[6], t.p[7], t.p[8])));
  const mid = new THREE.Vector3(), chosenBit = (o) => (b) => { if (o.name && !nameFits(b.g, o.name)) return false; if (o.material && !b.mesh.listPrimitives().some((p) => p.getMaterial()?.getName() === o.material)) return false; if (!o.box) return true; mid.copy(b.mid).applyMatrix4(b.M); return inBox(o.box, mid.x, mid.y, mid.z); };
  const turn = (o) => { const c = o.about ? G(o.about) : new THREE.Vector3(), k = o.scale === undefined ? [1, 1, 1] : typeof o.scale === 'number' ? [o.scale, o.scale, o.scale] : o.scale, M = new THREE.Matrix4().makeTranslation(o.by ? G(o.by) : new THREE.Vector3()); return M.multiply(new THREE.Matrix4().makeTranslation(c)).multiply(new THREE.Matrix4().makeRotationY((o.rot || 0) * RAD)).multiply(new THREE.Matrix4().makeScale(k[0], k[2], k[1])).multiply(new THREE.Matrix4().makeTranslation(c.clone().negate())); };
  const shift = (t, M, N) => { const v = new THREE.Vector3(), q = { ...t, p: [], n: [], u: [...t.u] }; for (let k = 0; k < 9; k += 3) { v.fromArray(t.p, k).applyMatrix4(M); q.p.push(v.x, v.y, v.z); v.fromArray(t.n, k).applyMatrix3(N).normalize(); q.n.push(v.x, v.y, v.z); } return q; };
  // 没写绕哪一点转、缩放,就绕选中东西的底面中心
  const pivot = (o, T, B) => { if (o.about || (o.rot === undefined && o.scale === undefined)) return o; const b = new THREE.Box3(), v = new THREE.Vector3(); for (const t of T) for (let k = 0; k < 9; k += 3) b.expandByPoint(v.fromArray(t.p, k)); for (const x of B) b.expandByPoint(v.copy(x.mid).applyMatrix4(x.M)); return { ...o, about: [(b.min.x + b.max.x) / 2, -(b.min.z + b.max.z) / 2, b.min.y] }; };
  // 挖洞:三角面沿着盒子的六个面切开,里面的扔掉
  function cut(o) {
    const M = o.box ? new THREE.Matrix4().compose(G([(o.box[0][0] + o.box[1][0]) / 2, (o.box[0][1] + o.box[1][1]) / 2, (o.box[0][2] + o.box[1][2]) / 2]), new THREE.Quaternion(), new THREE.Vector3(o.box[1][0] - o.box[0][0], o.box[1][2] - o.box[0][2], o.box[1][1] - o.box[0][1])) : new THREE.Matrix4().compose(G([o.at[0], o.at[1], o.at[2] + o.size[2] / 2]), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), (o.rot || 0) * RAD), new THREE.Vector3(o.size[0], o.size[2], o.size[1]));
    if (Math.abs(M.determinant()) < 1e-9) bad('cut 的盒子有一边是 0,给它一点厚度');
    const I = M.clone().invert().elements, next = []; let n = 0; const only = { name: o.name, material: o.material }, fits = chosen(only);
    for (const t of tris) {
      if (!fits(t)) { next.push(t); continue; } const L = []; for (let k = 0; k < 9; k += 3) for (let q = 0; q < 3; q++) L.push(I[q] * t.p[k] + I[4 + q] * t.p[k + 1] + I[8 + q] * t.p[k + 2] + I[12 + q]);
      let away = false; for (let q = 0; q < 3 && !away; q++) away = Math.max(L[q], L[3 + q], L[6 + q]) <= -0.5 + 1e-6 || Math.min(L[q], L[3 + q], L[6 + q]) >= 0.5 - 1e-6; if (away) { next.push(t); continue; }
      let poly = [0, 1, 2].map((k) => [L[k * 3], L[k * 3 + 1], L[k * 3 + 2], ...t.p.slice(k * 3, k * 3 + 3), ...t.n.slice(k * 3, k * 3 + 3), t.u[k * 2], t.u[k * 2 + 1]]); const outside = [];
      for (let q = 0; q < 3 && poly.length; q++) for (const s of [1, -1]) { const a = [], b = []; for (let i = 0; i < poly.length; i++) { const p = poly[i], r = poly[(i + 1) % poly.length], dp = s * p[q] - 0.5, dr = s * r[q] - 0.5; (dp > 0 ? a : b).push(p); if ((dp > 0) !== (dr > 0)) { const f = dp / (dp - dr), x = p.map((v, j) => v + (r[j] - v) * f); a.push(x); b.push(x); } } if (a.length > 2) outside.push(a); poly = b; if (poly.length < 3) { poly = []; break; } }
      if (!poly.length) { next.push(t); continue; } n++;
      for (const l of outside) for (let i = 1; i + 1 < l.length; i++) { const c = [l[0], l[i], l[i + 1]], x = { p: c.flatMap((v) => v.slice(3, 6)), n: c.flatMap((v) => v.slice(6, 9)), u: c.flatMap((v) => v.slice(9, 11)), m: t.m, g: t.g }, e = new THREE.Vector3(x.p[3] - x.p[0], x.p[4] - x.p[1], x.p[5] - x.p[2]).cross(new THREE.Vector3(x.p[6] - x.p[0], x.p[7] - x.p[1], x.p[8] - x.p[2])); if (e.lengthSq() > 1e-12) next.push(x); }
    }
    tris = next; const v = new THREE.Vector3(), IM = M.clone().invert(), was = bits.length, fb = chosenBit(only); bits = bits.filter((b) => { if (!fb(b)) return true; v.copy(b.mid).applyMatrix4(b.M).applyMatrix4(IM); return Math.max(Math.abs(v.x), Math.abs(v.y), Math.abs(v.z)) > 0.5; });
    return n + was - bits.length;
  }

  const miss = [];
  for (const raw of ops) {
    if (raw.op === 'clear') { tris = []; bits = []; continue; }
    let hit = 1;
    for (const o of expand(raw)) {
      const name = o.name || `new_${raw.k}`;
      if (o.op === 'add') {
        const s = { ...o, shape: o.shape || 'box', size: o.size }, g = shapeOf({ ...s, sides: s.sides || 20 }), m = await skin(o), R = new THREE.Matrix4().makeTranslation(G(o.at)).multiply(new THREE.Matrix4().makeRotationY((o.rot || 0) * RAD)); if (o.tilt) R.multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(o.tilt[0] * RAD, 0, o.tilt[1] * RAD)));
        const sc = scaleOf(s, g); for (const x of o.array ? spreadOf(o.array, sc) : [new THREE.Matrix4().makeScale(sc.x, sc.y, sc.z)]) put(g, R.clone().multiply(x), m, name, o.fit);
      } else if (o.op === 'mesh') {
        const m = await skin(o), k = o.size || 1, R = new THREE.Matrix4().makeTranslation(o.at ? G(o.at) : new THREE.Vector3()).multiply(new THREE.Matrix4().makeRotationY((o.rot || 0) * RAD)); if (o.tilt) R.multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(o.tilt[0] * RAD, 0, o.tilt[1] * RAD))); R.multiply(new THREE.Matrix4().makeScale(k, k, k)); const V = o.points.map((p) => G(p).applyMatrix4(R));
        for (const f of o.faces) for (let i = 1; i + 1 < f.length; i++) { const p = [f[0], f[i], f[i + 1]].flatMap((j) => V[j].toArray()), t = { p, n: face(p), u: [0, 0, 0, 0, 0, 0], m, g: name }; if (Number.isFinite(t.n[0]) && (t.n[0] || t.n[1] || t.n[2])) { lay(t); tris.push(t); } }
        if (tris.length > 9e5) bad('面数太多了,一栋最多 60 万个三角面');
      } else if (o.op === 'cut') hit = cut(o);
      else if (o.op === 'remove') { const a = chosen(o), b = chosenBit(o), n = tris.length + bits.length; tris = tris.filter((t) => !a(t)); bits = bits.filter((x) => !b(x)); hit = n - tris.length - bits.length; } else if (o.op === 'move') {
        const T = tris.filter(chosen(o)), B = bits.filter(chosenBit(o)), M = turn(pivot(o, T, B)), N = new THREE.Matrix3().getNormalMatrix(M); hit = T.length + B.length; for (const t of T) Object.assign(t, shift(t, M, N)); for (const b of B) b.M = M.clone().multiply(b.M);
      } else if (o.op === 'copy') {
        const T = tris.filter(chosen(o)), B = bits.filter(chosenBit(o)), M = turn(pivot(o, T, B)), S = new THREE.Matrix4(); hit = T.length + B.length; if (tris.length + T.length * (o.n || 1) > 6e5) bad('copy 出来的面太多了');
        for (let i = 0; i < (o.n || 1); i++) { S.premultiply(M); const N = new THREE.Matrix3().getNormalMatrix(S); for (const t of T) tris.push({ ...shift(t, S, N), g: o.as || t.g }); for (const b of B) bits.push({ ...b, g: o.as || b.g, M: S.clone().multiply(b.M) }); }
      } else if (o.op === 'pull') { // 只拽盒子里的顶点,连着的面跟着拉长:加高、加宽
        const d = G(o.by), a = chosen({ name: o.name, material: o.material }), one = new THREE.Matrix4().makeTranslation(d); hit = 0; for (const t of tris) { if (!a(t)) continue; let n = 0; for (let k = 0; k < 9; k += 3) if (inBox(o.box, t.p[k], t.p[k + 1], t.p[k + 2])) { t.p[k] += d.x; t.p[k + 1] += d.y; t.p[k + 2] += d.z; n++; } if (n) hit++; if (n && n < 3) { t.n = face(t.p); lay(t); } } for (const b of bits.filter(chosenBit(o))) { b.M = one.clone().multiply(b.M); hit++; }
      } else if (o.op === 'paint') {
        const w = { name: o.name, box: o.box, material: o.was }, T = tris.filter(chosen(w)), B = bits.filter(chosenBit(w)), copies = new Map(); hit = T.length + B.length;
        for (const t of T) { const was = t.m; t.m = await skin(o, was); if ((o.material || o.texture) && t.m !== was) lay(t); }
        for (const b of B) { if (!copies.has(b.mesh)) { const c = b.mesh.clone(); for (const p of c.listPrimitives()) { c.removePrimitive(p); const q = p.clone(); if (o.was && p.getMaterial()?.getName() !== o.was) { c.addPrimitive(q); continue; } q.setMaterial(await skin(o, p.getMaterial())); c.addPrimitive(q); } copies.set(b.mesh, c); } b.mesh = copies.get(b.mesh); }
      }
    }
    if (!hit) miss.push(raw.k);
  }

  // ---- 拼回去:同一个名字、同一种材质的合成一块
  if (!tris.length && !bits.length) tris.push({ p: [at[0], at[1], at[2], at[0] + 0.01, at[1], at[2], at[0], at[1], at[2] + 0.01], n: [0, 1, 0, 0, 1, 0, 0, 1, 0], u: [0, 0, 0, 0, 0, 0], m: null, g: 'soft_gone' }); // 整栋拆光了:留一粒看不见的沙子占位
  const groups = new Map(); for (const t of tris) { const soft = /^soft/i.test(t.g) ? 'soft_new' : /^near/i.test(t.g) ? `${/^nearsoft/i.test(t.g) ? 'nearsoft' : 'near'}_${Math.floor(t.p[0] / 16)}_${Math.floor(t.p[2] / 16)}_${Math.floor((t.p[1] + 0.3) / 3.45)}` : 'whole'; /* near 开头的小件(桌椅)按 16 米一格、一层一块分开,网页走近了才画 */ if (!groups.has(soft)) groups.set(soft, new Map()); const g = groups.get(soft); if (!g.has(t.m)) g.set(t.m, []); g.get(t.m).push(t); }
  const acc = (type, n) => doc.createAccessor().setType(type).setArray(new Float32Array(n)).setBuffer(buf);
  for (const [name, by] of groups) { const mesh = doc.createMesh(name); for (const [m, l] of by) { const P = acc('VEC3', l.flatMap((t) => t.p)), N = acc('VEC3', l.flatMap((t) => t.n)), U = acc('VEC2', l.flatMap((t) => t.u)); mesh.addPrimitive(doc.createPrimitive().setAttribute('POSITION', P).setAttribute('NORMAL', N).setAttribute('TEXCOORD_0', U).setMaterial(m)); } scene.addChild(doc.createNode(name).setMesh(mesh)); }
  for (const b of bits) scene.addChild(doc.createNode(b.g).setMesh(b.mesh).setMatrix(b.M.toArray()));
  for (const s of root.listScenes()) if (s !== scene) s.dispose(); root.setDefaultScene(scene); for (const m of root.listMaterials()) m.setExtras({});
  await doc.transform(weld(), prune()); for (const e of root.listExtensionsUsed()) if (/meshopt|quantization/.test(e.extensionName)) e.dispose();
  if (root.listTextures().some((t) => t.getMimeType() === 'image/webp')) doc.createExtension(EXTTextureWebP).setRequired(true); // 从别处借来的材质,贴图是 WebP,要声明一声
  const bs = root.listBuffers(); for (const b of bs.slice(1)) b.dispose(); for (const a of root.listAccessors()) a.setBuffer(bs[0]);
  fs.writeFileSync(out, await store.writeBinary(doc));
  return { miss };
}

// ---------------------------------------------------------------- 看一栋楼怎么拼的
export async function inspect({ file, box, material, limit = 60 }, { io }) {
  const doc = await (await io()).read(file), scene = doc.getRoot().getDefaultScene() || doc.getRoot().listScenes()[0]; await doc.transform(dequantize());
  const shared = (n) => n.getMesh().listParents().filter((p) => p.propertyType === 'Node').length > 1, mats = new Map(), sets = new Map(), items = new Map(), all = new THREE.Box3(), v = new THREE.Vector3(); let total = 0;
  each(scene, (P, node, prim) => {
    const m = prim.getMaterial()?.getName() || ''; total++; if (!mats.has(m)) mats.set(m, { n: 0, x: prim.getMaterial() }); mats.get(m).n++; const b = new THREE.Box3(); for (let k = 0; k < 9; k += 3) b.expandByPoint(v.fromArray(P, k)); all.union(b);
    if (shared(node)) { if (!items.has(node)) items.set(node, { b, n: 0 }); else items.get(node).b.union(b); items.get(node).n++; return; }
    if (material && m !== material) return; if (!sets.has(m)) sets.set(m, { ids: new Map(), up: [], box: [], n: [] }); const s = sets.get(m), find = (i) => { while (s.up[i] !== i) i = s.up[i] = s.up[s.up[i]]; return i; };
    const id = [0, 3, 6].map((k) => { const key = `${Math.round(P[k] * 500)},${Math.round(P[k + 1] * 500)},${Math.round(P[k + 2] * 500)}`; let i = s.ids.get(key); if (i === undefined) { i = s.up.length; s.ids.set(key, i); s.up.push(i); s.box.push(new THREE.Box3()); s.n.push(0); } return i; }); const r = find(id[0]); for (const i of id.slice(1)) { const q = find(i); if (q !== r) { s.up[q] = r; s.box[r].union(s.box[q]); s.n[r] += s.n[q]; } } s.box[r].union(b); s.n[r]++;
  });
  const r2 = (x) => Math.round(x * 100) / 100, range = (b) => ({ x: [r2(b.min.x), r2(b.max.x)], y: [r2(-b.max.z), r2(-b.min.z)], h: [r2(b.min.y), r2(b.max.y)] }), W = box && new THREE.Box3(new THREE.Vector3(box[0][0], box[0][2], -box[1][1]), new THREE.Vector3(box[1][0], box[1][2], -box[0][1]));
  const pieces = []; for (const [m, s] of sets) s.up.forEach((q, i) => { if (q === i && s.n[i] && (!W || W.intersectsBox(s.box[i]))) pieces.push({ material: m, tris: s.n[i], ...range(s.box[i]), big: s.box[i].getSize(v).length() }); }); pieces.sort((a, b) => b.big - a.big);
  const kinds = new Map(); for (const [n, x] of items) { if (W && !W.intersectsBox(x.b)) continue; const k = n.getName().replace(/\.\d+$/, ''); if (!kinds.has(k)) kinds.set(k, []); kinds.get(k).push(range(x.b)); }
  return { box: range(all), tris: total, materials: [...mats].sort((a, b) => b[1].n - a[1].n).map(([name, { n, x }]) => ({ name, tris: n, color: x ? `#${new THREE.Color(...x.getBaseColorFactor().slice(0, 3)).getHexString()}` : undefined, texture: !!x?.getBaseColorTexture() })), found: pieces.length, pieces: pieces.slice(0, limit).map(({ big, ...p }) => p), fittings: [...kinds].map(([name, l]) => ({ name, count: l.length, at: l.slice(0, 12) })) };
}

// ---------------------------------------------------------------- 给人下载
export async function plain(doc) {
  const root = doc.getRoot(); await doc.transform(prune({ keepExtras: true }), dequantize());
  for (const n of root.listNodes()) if (n.getMesh() && n.getMesh().listParents().filter((p) => p.propertyType === 'Node').length === 1) clearNodeTransform(n);
  for (const e of root.listExtensionsUsed()) if (/meshopt|quantization/.test(e.extensionName)) e.dispose();
  for (const t of root.listTextures()) { const img = sharp(t.getImage()), { hasAlpha } = await img.metadata(); t.setImage(await (hasAlpha ? img.png() : img.jpeg({ quality: 93 })).toBuffer()).setMimeType(hasAlpha ? 'image/png' : 'image/jpeg'); } // WebP 有些软件不认
  for (const e of root.listExtensionsUsed()) if (e.extensionName === 'EXT_texture_webp') e.dispose();
}
export async function unpack({ file, out }, { io }) { const store = await io(), doc = await store.read(file); doc.setLogger(QUIET); await plain(doc); fs.writeFileSync(`${out}.tmp`, await store.writeBinary(doc)); fs.renameSync(`${out}.tmp`, out); return { size: fs.statSync(out).size }; }

// ---------------------------------------------------------------- 碰撞网格
const CELL = 0.2, AIR = /^(leaf|b3_azalea|bamboo|water)/;
export async function walls({ scene, orig, out }, { io, bad }) {
  const news = [], olds = [], b = [Infinity, Infinity, -Infinity, -Infinity], take = (to) => (P) => { to.push(Float64Array.from(P)); for (let k = 0; k < 9; k += 3) { b[0] = Math.min(b[0], P[k]); b[1] = Math.min(b[1], -P[k + 2]); b[2] = Math.max(b[2], P[k]); b[3] = Math.max(b[3], -P[k + 2]); } };
  const keep = take(news); each(scene, (P, node, prim) => { if (!/^(near)?soft/i.test(node.getName()) && !AIR.test(prim.getMaterial()?.getName() || '')) keep(P); });
  if (orig) { const doc = await (await io()).read(orig); each(doc.getRoot().getDefaultScene() || doc.getRoot().listScenes()[0], take(olds)); }
  if (!Number.isFinite(b[0])) return false;
  const x0 = Math.floor(b[0] / CELL) * CELL - CELL * 3, y0 = Math.floor(b[1] / CELL) * CELL - CELL * 3, nx = Math.ceil((b[2] - x0) / CELL) + 3, ny = Math.ceil((b[3] - y0) / CELL) + 3; if (nx * ny > 2e6) bad('这栋楼铺得太开了,拆成几栋来做');
  const cover = new Uint8Array(nx * ny), cells = new Array(nx * ny);
  const clip = (l, q, v, s) => { const o = []; for (let i = 0; i < l.length; i++) { const p = l[i], r = l[(i + 1) % l.length], a = s * (p[q] - v), c = s * (r[q] - v); if (a >= 0) o.push(p); if ((a >= 0) !== (c >= 0)) { const f = a / (a - c); o.push([p[0] + (r[0] - p[0]) * f, p[1] + (r[1] - p[1]) * f, p[2] + (r[2] - p[2]) * f]); } } return o; };
  const run = (P, solid) => {
    const t = [0, 3, 6].map((k) => [(P[k] - x0) / CELL, (-P[k + 2] - y0) / CELL, P[k + 1]]), lo = Math.floor(Math.min(t[0][1], t[1][1], t[2][1]) + 1e-6), hi = Math.floor(Math.max(t[0][1], t[1][1], t[2][1]) - 1e-6);
    for (let j = lo; j <= Math.max(lo, hi); j++) { const r = lo >= hi ? t : clip(clip(t, 1, j, 1), 1, j + 1, -1); if (!r.length) continue; let a = Infinity, c = -Infinity; for (const p of r) { a = Math.min(a, p[0]); c = Math.max(c, p[0]); } const i0 = Math.floor(a + 1e-6), i1 = Math.max(i0, Math.floor(c - 1e-6));
      for (let i = i0; i <= i1; i++) { const q = i0 === i1 ? r : clip(clip(r, 0, i, 1), 0, i + 1, -1); if (!q.length) continue; const k = j * nx + i; cover[k] = 1; if (!solid) continue; let z0 = Infinity, z1 = -Infinity; for (const p of q) { z0 = Math.min(z0, p[2]); z1 = Math.max(z1, p[2]); } (cells[k] ??= []).push([z0, z1]); } }
  };
  for (const P of news) run(P, true); for (const P of olds) run(P, false);
  const mask = new Uint8Array(nx * ny); for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) if (cover[j * nx + i]) for (let v = Math.max(0, j - 2); v <= Math.min(ny - 1, j + 2); v++) for (let u = Math.max(0, i - 2); u <= Math.min(nx - 1, i + 2); u++) mask[v * nx + u] = 1; // 往外多认 0.4 米,贴着门口才走得进
  const count = new Uint8Array(nx * ny), spans = []; for (let k = 0; k < count.length; k++) { if (!mask[k]) { count[k] = 255; continue; } const l = cells[k]; if (!l) continue; l.sort((p, q) => p[0] - q[0]); const m = []; for (const s of l) { const e = m.at(-1); if (e && s[0] - e[1] < 0.3) e[1] = Math.max(e[1], s[1]); else m.push([...s]); } for (const s of m.slice(0, 200)) { spans.push(Math.round(s[0] * 100), Math.round(s[1] * 100)); count[k]++; } }
  const head = Buffer.from(Int32Array.of(1, nx, ny, CELL * 1000, Math.round(x0 * 1000), Math.round(y0 * 1000), spans.length / 2).buffer), pad = Buffer.alloc(count.length & 1);
  fs.writeFileSync(out, zlib.gzipSync(Buffer.concat([head, count, pad, Buffer.from(Int16Array.from(spans).buffer)]), { level: 8 })); return true;
}
