// 合并绘制:全校两千多个零散的小网格,按材质和 40 米一格合成几百个,一次画完,处理器省下一大半。
// 原来的网格都还在(拆楼、走路要用),只是不画;哪个要动了就从合并里抠出来,自己画自己的,复原了再放回去。
import * as THREE from 'three';

const TILE = 40, OFF = 1 << 5, MOST = 24000, SKIP = new Set(['smash', 'rubble', 'smashfx', 'hammer', 'pack']);

export function createPack({ scene }) {
  const group = new THREE.Group(); group.name = 'pack'; scene.add(group); const held = new Set(), of = new Map(); let job = build(), look = 0, list = [];
  const shown = (o) => { for (; o; o = o.parent) { if (!o.visible) return false; if (o === scene) return true; } return false; };
  const fits = (o) => { const m = o.material, g = o.geometry; if (!o.isMesh || o.isSkinnedMesh || o.isBatchedMesh || Array.isArray(m) || !m.isMeshStandardMaterial && !m.isMeshLambertMaterial && !m.isMeshPhongMaterial || g.morphAttributes.position || !g.attributes.position || o.layers.mask !== 1 || o.instanceColor) return 0; const n = (g.index ? g.index.count : g.attributes.position.count) / 3 * (o.isInstancedMesh ? o.count : 1); return n <= MOST ? n : 0; };

  function* build() {
    const groups = new Map(), box = new THREE.Box3(), c = new THREE.Vector3(); let n = 0;
    const walk = (o) => { if (!o.visible || SKIP.has(o.name) || o.userData.person || o.isCamera) return; if (fits(o) && !held.has(o)) { if (o.isInstancedMesh) { o.boundingBox || o.computeBoundingBox(); box.copy(o.boundingBox); } else { o.geometry.boundingBox || o.geometry.computeBoundingBox(); box.copy(o.geometry.boundingBox); } box.applyMatrix4(o.matrixWorld).getCenter(c); const a = o.geometry.attributes, k = [o.material.uuid, a.normal ? 1 : 0, a.uv ? 1 : 0, a.uv1 ? 1 : 0, a.color ? a.color.itemSize : 0, o.castShadow, o.receiveShadow, o.renderOrder, Math.floor(c.x / TILE), Math.floor(c.z / TILE)].join('|'); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(o); } for (const x of o.children) walk(x); };
    walk(scene); yield;
    for (const l of groups.values()) { if (l.length < 2) continue; yield* merge(l.filter((o) => o.parent && !held.has(o))); if (++n % 4 === 0) yield; }
  }
  function* merge(l) {
    if (l.length < 2) return; let nv = 0, ni = 0; for (const o of l) { const g = o.geometry, k = o.isInstancedMesh ? o.count : 1; nv += g.attributes.position.count * k; ni += (g.index ? g.index.count : g.attributes.position.count) * k; }
    const A = l[0].geometry.attributes, pos = new Float32Array(nv * 3), nor = A.normal && new Float32Array(nv * 3), uv = A.uv && new Float32Array(nv * 2), uv1 = A.uv1 && new Float32Array(nv * 2), cs = A.color?.itemSize, col = cs && new Float32Array(nv * cs), ix = new Uint32Array(ni), v = new THREE.Vector3(), M = new THREE.Matrix4(), NM = new THREE.Matrix3(), made = []; let p = 0, q = 0, work = 0;
    for (const o of l) {
      const g = o.geometry, a = g.attributes, cnt = a.position.count, start = q, k = o.isInstancedMesh ? o.count : 1;
      for (let i = 0; i < k; i++) {
        if (o.isInstancedMesh) { o.getMatrixAt(i, M); M.premultiply(o.matrixWorld); } else M.copy(o.matrixWorld); NM.getNormalMatrix(M); const flip = M.determinant() < 0;
        for (let j = 0; j < cnt; j++) { const w = p + j; v.fromBufferAttribute(a.position, j).applyMatrix4(M).toArray(pos, w * 3); if (nor) v.fromBufferAttribute(a.normal, j).applyMatrix3(NM).normalize().toArray(nor, w * 3); if (uv) { uv[w * 2] = a.uv.getX(j); uv[w * 2 + 1] = a.uv.getY(j); } if (uv1) { uv1[w * 2] = a.uv1.getX(j); uv1[w * 2 + 1] = a.uv1.getY(j); } if (col) for (let e = 0; e < cs; e++) col[w * cs + e] = a.color.getComponent(j, e); }
        const n = g.index ? g.index.count : cnt; for (let j = 0; j < n; j += 3) { const e = (x) => p + (g.index ? g.index.getX(x) : x); ix[q + j] = e(j); ix[q + j + 1] = e(flip ? j + 2 : j + 1); ix[q + j + 2] = e(flip ? j + 1 : j + 2); } p += cnt; q += n; if ((work += cnt) > 12000) { work = 0; yield; }
      }
      made.push({ o, start, n: q - start, geo: g, mat: o.material, M: o.matrixWorld.clone(), out: false });
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); if (nor) g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); if (uv) g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); if (uv1) g.setAttribute('uv1', new THREE.BufferAttribute(uv1, 2)); if (col) g.setAttribute('color', new THREE.BufferAttribute(col, cs)); g.setIndex(new THREE.BufferAttribute(ix.slice(), 1)); g.computeBoundingSphere(); g.computeBoundingBox();
    const f = l[0], mesh = new THREE.Mesh(g, f.material); mesh.castShadow = f.castShadow; mesh.receiveShadow = f.receiveShadow; mesh.renderOrder = f.renderOrder; mesh.matrixAutoUpdate = false; mesh.raycast = () => {}; group.add(mesh);
    for (const e of made) { e.mesh = mesh; e.ix = ix; of.set(e.o, e); list.push(e); if (stays(e)) e.o.layers.mask = OFF; else pull(e); }
  }
  const stays = (e) => !held.has(e.o) && e.o.geometry === e.geo && e.o.material === e.mat && e.o.matrixWorld.equals(e.M) && shown(e.o);
  function range(e) { const x = e.mesh.geometry.index; x.addUpdateRange(e.start, e.n); x.needsUpdate = true; }
  function pull(e) { if (e.out) return; e.out = true; e.o.layers.mask = 1; e.mesh.geometry.index.array.fill(0, e.start, e.start + e.n); range(e); }
  function back(e) { if (!e.out) return; e.out = false; e.o.layers.mask = OFF; e.mesh.geometry.index.array.set(e.ix.subarray(e.start, e.start + e.n), e.start); range(e); }
  return {
    group, get ready() { return !job; }, get size() { return [list.length, group.children.length]; },
    /** 这个网格要动了 */
    touch(o) { held.add(o); const e = of.get(o); if (e) pull(e); },
    /** 都复原了 */
    free() { const l = [...held]; held.clear(); for (const o of l) { const e = of.get(o); if (e && stays(e)) back(e); } },
    frame() {
      if (job) { const end = performance.now() + 4; while (performance.now() < end) if (job.next().done) { job = null; break; } return; }
      for (let i = 0; i < 160 && list.length; i++) { const e = list[look = (look + 1) % list.length]; if (stays(e)) back(e); else pull(e); } // 别处把它藏起来、挪走、换了模型:跟着变
    },
    close() { job = null; for (const e of list) e.o.layers.mask = 1; for (const m of group.children) m.geometry.dispose(); group.removeFromParent(); list = []; of.clear(); },
  };
}
