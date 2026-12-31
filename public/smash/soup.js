// 全校的三角面,想动哪一片就把哪一片单拎出来。
// 原来的模型不拆:被砸掉的面只在索引里作废,新长出来的面(剩下的墙、断面、钢筋、裂纹)放进“补丁”,按材质和 6 米一格分开画。
import * as THREE from 'three';

const CELL = 2, PATCH = 6, key3 = (i, j, k) => (i + 512) * 1048576 + (j + 512) * 1024 + (k + 512), NOT = /^(sky|water)/;
const boxOf = (v) => { const b = [1e9, 1e9, 1e9, -1e9, -1e9, -1e9]; for (const p of v) for (let k = 0; k < 3; k++) { if (p[k] < b[k]) b[k] = p[k]; if (p[k] > b[k + 3]) b[k + 3] = p[k]; } return b; };
export const touches = (a, b) => a[0] <= b[3] && a[3] >= b[0] && a[1] <= b[4] && a[4] >= b[1] && a[2] <= b[5] && a[5] >= b[2];

const LEAF = /^(leaf_|membrane|straw)/;
export function createSoup({ scene, kindOf, skipObject, aoRect, onMesh, onTouch, onFree }) {
  const group = new THREE.Group(); group.name = 'smash'; scene.add(group);
  const sources = [], leaves = [], bins = new Map(), undo = [], patches = new Map(); let stamp = 0;

  function add(mesh, inst, M) {
    const g = mesh.geometry, m = mesh.material; if (Array.isArray(m) || !g.attributes.position) return; const leaf = LEAF.test(m.name || ''), kind = leaf ? 'leaf' : kindOf(m.name || '', mesh); if (!kind) return;
    g.boundingBox || g.computeBoundingBox(); const b = g.boundingBox.clone().applyMatrix4(M); if (b.isEmpty()) return;
    let part = mesh.userData.el?.part || ''; if (!part) for (let o = mesh; o; o = o.parent) { const q = /楼-part-(.+)$/.exec(o.userData.thing || ''); if (q) { part = q[1]; break; } }
    const s = { mesh, geo: g, inst, part, M: M.clone(), m, kind, box: [b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z], n: (g.index ? g.index.count : g.attributes.position.count) / 3, dead: null, tris: null, grid: null, el: mesh.userData.el || null, mark: 0 };
    if (leaf) { leaves.push(s); return; } // 树叶单放:挡不住锤子、撑不住东西,树倒了才用得着
    sources.push(s);
    for (let i = Math.floor(s.box[0] / 8); i <= Math.floor(s.box[3] / 8); i++) for (let k = Math.floor(s.box[2] / 8); k <= Math.floor(s.box[5] / 8); k++) { const q = i * 4096 + k; if (!bins.has(q)) bins.set(q, []); bins.get(q).push(s); }
  }
  scene.updateMatrixWorld(true); const I = new THREE.Matrix4();
  const walk = (o) => { if (o === group || !o.visible || skipObject(o)) return; if (o.isInstancedMesh) { for (let i = 0; i < o.count; i++) { o.getMatrixAt(i, I); if (Math.abs(I.determinant()) > 1e-12) add(o, i, I.premultiply(o.matrixWorld)); } } else if (o.isMesh && !NOT.test(o.material.name || '')) add(o, -1, o.matrixWorld); for (const c of o.children) walk(c); };
  walk(scene);

  // 一个来源的全部三角面(世界坐标)。用到才算,算过就留着
  function open(s) {
    if (s.tris) return s.tris; const g = s.mesh.geometry, P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv, ix = g.index, NM = new THREE.Matrix3().getNormalMatrix(s.M), v = new THREE.Vector3(), flip = s.M.determinant() < 0, seen = new Map();
    const get = (i) => { let q = seen.get(i); if (q) return q; v.fromBufferAttribute(P, i).applyMatrix4(s.M); q = [v.x, v.y, v.z, 0, 1, 0, U ? U.getX(i) : 0, U ? U.getY(i) : 0]; if (N) { v.fromBufferAttribute(N, i).applyMatrix3(NM).normalize(); q[3] = v.x; q[4] = v.y; q[5] = v.z; } seen.set(i, q); return q; };
    s.tris = new Array(s.n); for (let i = 0; i < s.n; i++) { const a = ix ? ix.getX(i * 3) : i * 3, b = ix ? ix.getX(i * 3 + 1) : i * 3 + 1, c = ix ? ix.getX(i * 3 + 2) : i * 3 + 2; const t = flip ? [get(a), get(c), get(b)] : [get(a), get(b), get(c)]; s.tris[i] = { v: t, m: s.m, kind: s.kind, src: s, of: s, i, box: boxOf(t), gone: a === b && b === c }; }
    if (s.n > 400) { s.grid = new Map(); s.wide = []; for (const t of s.tris) { const b = t.box, r = b.map((x) => Math.floor(x / CELL)); if ((r[3] - r[0] + 1) * (r[4] - r[1] + 1) * (r[5] - r[2] + 1) > 500) { s.wide.push(t); continue; } for (let i = r[0]; i <= r[3]; i++) for (let j = r[1]; j <= r[4]; j++) for (let k = r[2]; k <= r[5]; k++) { const q = key3(i, j, k); let l = s.grid.get(q); if (!l) s.grid.set(q, l = []); l.push(t); } } }
    return s.tris;
  }
  /** 盒子里碰得到的三角面 */
  function query(b, fn) {
    stamp++; const mine = stamp;
    for (let i = Math.floor(b[0] / 8); i <= Math.floor(b[3] / 8); i++) for (let k = Math.floor(b[2] / 8); k <= Math.floor(b[5] / 8); k++) for (const s of bins.get(i * 4096 + k) || []) {
      if (s.mark === mine || s.gone) continue; s.mark = mine; if (!touches(s.box, b)) continue; open(s);
      if (!s.grid) { for (const t of s.tris) if (!t.gone && touches(t.box, b)) fn(t); continue; }
      const see = (t) => { if (t.mark !== mine) { t.mark = mine; if (!t.gone && touches(t.box, b)) fn(t); } };
      s.wide.forEach(see); for (let x = Math.floor(b[0] / CELL); x <= Math.floor(b[3] / CELL); x++) for (let y = Math.floor(b[1] / CELL); y <= Math.floor(b[4] / CELL); y++) for (let z = Math.floor(b[2] / CELL); z <= Math.floor(b[5] / CELL); z++) s.grid.get(key3(x, y, z))?.forEach(see);
    }
    for (const p of patches.values()) if (p.kind !== 'leaf' && p.tris.length && touches(p.box, b)) for (const t of p.tris) if (touches(t.box, b)) fn(t);
  }
  /** 盒子里的树叶(三角面) */
  function foliage(b) { const l = []; for (const s of leaves) if (!s.gone && touches(s.box, b)) for (const t of open(s)) if (!t.gone && touches(t.box, b)) l.push(t); for (const p of patches.values()) if (p.kind === 'leaf' && p.tris.length && touches(p.box, b)) for (const t of p.tris) if (!t.gone && touches(t.box, b)) l.push(t); return l; }
  const gather = (b) => { const l = []; query(b, (t) => l.push(t)); return l; };

  // ---- 拿掉
  const own = new Set(), touched = new Set();
  function kill(t) {
    if (t.gone) return;
    if (t.src && !t.patch && t.src.inst >= 0) { const s = t.src; take(s); for (const q of s.tris) if (!q.gone) put(q); } // 一件摆了很多份的小东西:这一份整个搬进补丁(只搬一次),原来那份藏起来
    t.gone = true; if (t.patch) { t.patch.dirty = true; return; }
    const s = t.src;
    const mesh = s.mesh; if (!own.has(mesh)) { // 几何体可能几样东西共用,先换成自己的索引
      own.add(mesh); onTouch?.(mesh); const old = mesh.geometry, g = new THREE.BufferGeometry(); for (const [k, a] of Object.entries(old.attributes)) g.setAttribute(k, a); g.setIndex(old.index ? new THREE.BufferAttribute(old.index.array.slice(), 1) : new THREE.BufferAttribute(Uint32Array.from({ length: old.attributes.position.count }, (_, i) => i), 1)); g.boundingBox = old.boundingBox; g.boundingSphere = old.boundingSphere || (old.computeBoundingSphere(), old.boundingSphere); mesh.geometry = g; undo.push(() => { mesh.geometry = old; g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(3), 3)); g.dispose(); });
    }
    const ix = mesh.geometry.index; ix.array.fill(0, t.i * 3, t.i * 3 + 3); ix.addUpdateRange(t.i * 3, 3); ix.needsUpdate = true; touched.add(ix);
  }
  // 一整件都拿掉(整栋楼塌的时候用,不往补丁里搬)
  function take(s) { if (s.gone) return; s.gone = true; onTouch?.(s.mesh); if (s.inst >= 0) { const was = new THREE.Matrix4(); s.mesh.getMatrixAt(s.inst, was); s.mesh.setMatrixAt(s.inst, new THREE.Matrix4().makeScale(0, 0, 0)); s.mesh.instanceMatrix.needsUpdate = true; undo.push(() => { s.mesh.setMatrixAt(s.inst, was); s.mesh.instanceMatrix.needsUpdate = true; }); } else { s.mesh.visible = false; undo.push(() => { s.mesh.visible = true; }); } }
  // ---- 放上
  function put(t) {
    const x = (t.v[0][0] + t.v[1][0] + t.v[2][0]) / 3, y = (t.v[0][1] + t.v[1][1] + t.v[2][1]) / 3, z = (t.v[0][2] + t.v[1][2] + t.v[2][2]) / 3, k = t.rubble ? `${t.m.uuid}|${t.kind}|废${Math.floor(x / 20)},${Math.floor(z / 20)}` : `${t.m.uuid}|${t.kind}|${Math.floor(x / PATCH)},${Math.floor(y / PATCH)},${Math.floor(z / PATCH)}`;
    let p = patches.get(k); if (!p) { p = { m: t.m, kind: t.kind, tris: [], mesh: null, dirty: true, box: [1e9, 1e9, 1e9, -1e9, -1e9, -1e9] }; patches.set(k, p); }
    t.box = boxOf(t.v); t.patch = p; t.gone = false; p.tris.push(t); p.dirty = true; for (let i = 0; i < 3; i++) { p.box[i] = Math.min(p.box[i], t.box[i]); p.box[i + 3] = Math.max(p.box[i + 3], t.box[i + 3]); }
    return t;
  }
  // 把改动交给显卡。弯过去的栏杆带着弹劲:先画在原位,再晃到新位置
  const waves = [];
  function flush() {
    for (const p of patches.values()) {
      if (!p.dirty) continue; p.dirty = false; p.tris = p.tris.filter((t) => !t.gone); const n = p.tris.length;
      if (!n) { if (p.mesh) { p.mesh.removeFromParent(); p.mesh.geometry.dispose(); p.mesh = null; } p.box = [1e9, 1e9, 1e9, -1e9, -1e9, -1e9]; continue; }
      const pos = new Float32Array(n * 9), nor = new Float32Array(n * 9), uv = new Float32Array(n * 6), u1 = p.m.aoMap && aoRect ? new Float32Array(n * 6) : null; let sway = null;
      p.tris.forEach((t, i) => { for (let k = 0; k < 3; k++) { const q = t.v[k], o = i * 9 + k * 3, w = i * 6 + k * 2; pos[o] = q[0]; pos[o + 1] = q[1]; pos[o + 2] = q[2]; nor[o] = q[3]; nor[o + 1] = q[4]; nor[o + 2] = q[5]; uv[w] = q[6]; uv[w + 1] = q[7]; if (u1) { u1[w] = (q[0] - aoRect[0]) / (aoRect[2] - aoRect[0]); u1[w + 1] = 1 - (-q[2] - aoRect[1]) / (aoRect[3] - aoRect[1]); } if (t.from) { sway ??= new Float32Array(n * 9); const f = t.from[k]; sway[o] = f[0] - q[0]; sway[o + 1] = f[1] - q[1]; sway[o + 2] = f[2] - q[2]; } } t.from = null; });
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); if (u1) g.setAttribute('uv1', new THREE.BufferAttribute(u1, 2)); g.computeBoundingSphere();
      if (p.mesh) { p.mesh.geometry.dispose(); p.mesh.geometry = g; } else { p.mesh = new THREE.Mesh(g, p.m); p.mesh.castShadow = p.kind !== 'glass' && p.kind !== 'skin'; p.mesh.receiveShadow = true; if (p.kind === 'skin') p.mesh.renderOrder = 1; onMesh?.(p.mesh, p.kind); group.add(p.mesh); }
      const old = waves.findIndex((w) => w.p === p); if (old >= 0) waves.splice(old, 1); if (sway) waves.push({ p, to: pos.slice(), sway, t: 0 });
    }
    touched.clear();
  }
  function frame(dt) { for (let i = waves.length - 1; i >= 0; i--) { const w = waves[i]; w.t += dt; const a = w.p.mesh?.geometry.attributes.position; if (!a) { waves.splice(i, 1); continue; } const done = w.t > 0.7, k = done ? 0 : Math.exp(-w.t * 9) * Math.cos(w.t * 46); for (let j = 0; j < a.array.length; j++) a.array[j] = w.to[j] + w.sway[j] * k; a.needsUpdate = true; if (done) waves.splice(i, 1); } return waves.length > 0; }
  function restore() { for (const p of patches.values()) if (p.mesh) { p.mesh.removeFromParent(); p.mesh.geometry.dispose(); } patches.clear(); waves.length = 0; for (const f of undo.splice(0).reverse()) f(); own.clear(); for (const s of [...sources, ...leaves]) { if (s.gone || s.tris) { s.gone = false; if (s.tris) for (const t of s.tris) { t.gone = false; t.patch = null; } } } onFree?.(); }
  return { group, sources, leaves, patches, open, foliage, query, gather, kill, take, put, flush, frame, restore, close() { restore(); group.removeFromParent(); }, get count() { let n = 0; for (const p of patches.values()) n += p.tris.length; return n; } };
}
