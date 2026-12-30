import * as THREE from 'three';
import { raised } from './nav.js';

// 模型还没抬、但 world.json 带着 raise.live 时(只换数据、不重新打包 glb 的情况),在网页里把办公楼一带抬起来。
// 做的事和 blender/raise_office.py 一样;用新脚本重新构建的 glb 已经抬过,world.json 里没有 live,这里就不会再抬一次。
const near = (r) => ({ x0: r.xw - 9, x1: r.x1, y0: r.south, y1: r.north });

export { raised } from './nav.js';

const ownName = (o, names) => names.includes(o.name) || names.includes(o.parent?.name);

// 最低处那一圈顶点的平均位置(物体只绕竖轴转,最低处不随朝向变)
const feet = new WeakMap();
function foot(g, out) {
  if (!feet.has(g)) {
    if (!g.boundingBox) g.computeBoundingBox();
    const { min, max } = g.boundingBox, lim = min.y + (max.y - min.y) * 0.03, p = g.attributes.position, s = new THREE.Vector3();
    let n = 0;
    for (let i = 0; i < p.count; i++) if (p.getY(i) <= lim) { s.x += p.getX(i); s.y += p.getY(i); s.z += p.getZ(i); n++; }
    feet.set(g, s.divideScalar(n || 1));
  }
  return out.copy(feet.get(g));
}

export function lift(root, r) {
  if (!r?.live) return null;
  root.updateMatrixWorld(true);
  const all = [];
  root.traverse((o) => { if (o.isMesh) all.push(o); });
  // 模型对不上(改了名、换了结构)就一点也不动,免得只抬一半;main.js 会跟着把走路高度也退回去
  if (![...r.live.bend, ...r.live.office].every((k) => all.some((o) => ownName(o, [k])))) return null;
  const count = { bent: 0, office: 0, moved: 0 };
  const c = new THREE.Vector3(), v = new THREE.Vector3(), up = new THREE.Vector3(), nodes = new Map();
  for (const o of all) {
    if (ownName(o, r.live.bend)) { bend(o, r); count.bent++; continue; }
    if (ownName(o, r.live.keep)) continue;
    // 一个物体有几种材质时是一个组,整组一起动
    const node = o.parent && o.parent !== root && o.parent.children.every((k) => k.isMesh) ? o.parent : o;
    if (!nodes.has(node)) nodes.set(node, []);
    nodes.get(node).push(o);
  }
  for (const [node, list] of nodes) {
    let dz;
    if (ownName(list[0], r.live.office)) dz = r.h;
    else {
      let low = Infinity;                               // 取落脚点,不取包围盒中心:歪着长的树会差出一截
      for (const o of list) {
        foot(o.geometry, v).applyMatrix4(o.matrixWorld);
        if (v.y < low) { low = v.y; c.copy(v); }
      }
      const x = c.x, y = -c.z, n = near(r);
      if (x < n.x0 || x > n.x1 || y < n.y0 || y > n.y1) continue;
      // 办公楼上的窗、字、空调:整体抬,不按坡算(西墙的窗正好在分界线上)
      dz = x > r.xw - 0.15 && x < r.x0 && y > 0 && y < r.y1 + 1 ? r.h : raised(r, x, y);
    }
    if (!dz) continue;
    up.set(0, dz, 0);
    if (node.parent) up.applyMatrix3(new THREE.Matrix3().setFromMatrix4(node.parent.matrixWorld).invert());
    node.position.add(up);
    node.updateMatrix();
    count[dz === r.h ? 'office' : 'moved']++;
  }
  const kerb = all.find((o) => o.material.name === 'kerb')?.material;
  if (kerb) root.add(retaining(r, kerb));
  root.updateMatrixWorld(true);
  return count;
}

// 整块大网格(地面、院墙、临街挡墙):先沿折线切开,再逐点抬
function bend(o, r) {
  const g = o.geometry, M = o.matrixWorld, inv = M.clone().invert(), n = near(r);
  const names = Object.keys(g.attributes), v = new THREE.Vector3(), nm = new THREE.Vector3();
  const at = Object.fromEntries(names.map((k) => [k, g.attributes[k]]));
  const N = at.position.count, size = names.map((k) => at[k].itemSize);
  const px = [], py = [], pz = [];                      // 地图坐标
  const data = names.map(() => []);
  for (let i = 0; i < N; i++) {
    v.fromBufferAttribute(at.position, i).applyMatrix4(M);
    px.push(v.x); py.push(-v.z); pz.push(v.y);
    names.forEach((k, a) => { for (let j = 0; j < size[a]; j++) data[a].push(at[k].getComponent(i, j)); });
  }
  const idx = g.index ? Array.from(g.index.array) : Array.from({ length: N }, (_, i) => i);
  const keep = [], tris = [];
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t], b = idx[t + 1], c = idx[t + 2];
    const out = Math.max(px[a], px[b], px[c]) <= n.x0 || Math.min(px[a], px[b], px[c]) >= n.x1
      || Math.max(py[a], py[b], py[c]) <= n.y0 || Math.min(py[a], py[b], py[c]) >= n.y1;
    (out ? keep : tris).push(a, b, c);
  }
  if (!tris.length) return;
  const mix = new Map();
  const cut = (a, b, t, key) => {                       // 边上的新点,相邻三角形共用
    const id = a < b ? `${a},${b},${key}` : `${b},${a},${key}`;
    if (mix.has(id)) return mix.get(id);
    const i = px.length;
    for (const p of [px, py, pz]) p.push(p[a] + (p[b] - p[a]) * t);
    size.forEach((s, k) => { const d = data[k]; for (let j = 0; j < s; j++) d.push(d[a * s + j] + (d[b * s + j] - d[a * s + j]) * t); });
    mix.set(id, i);
    return i;
  };
  let cur = tris;
  for (const [axis, list] of [[px, r.live.cutX], [py, r.live.cutY]]) {
    for (const at0 of list) {
      const next = [];
      for (let t = 0; t < cur.length; t += 3) {
        const tri = [cur[t], cur[t + 1], cur[t + 2]], d = tri.map((i) => axis[i] - at0);
        if (Math.min(...d) > -1e-4 || Math.max(...d) < 1e-4) { next.push(...tri); continue; }
        for (const side of [1, -1]) {
          const poly = [];
          for (let k = 0; k < 3; k++) {
            const i = tri[k], j = tri[(k + 1) % 3], di = d[k] * side, dj = d[(k + 1) % 3] * side;
            if (di >= -1e-4) poly.push(i);
            if ((di > 1e-4 && dj < -1e-4) || (di < -1e-4 && dj > 1e-4)) poly.push(cut(i, j, di / (di - dj), at0));
          }
          for (let k = 2; k < poly.length; k++) next.push(poly[0], poly[k - 1], poly[k]);
        }
      }
      cur = next;
    }
  }
  const P = names.indexOf('position'), Q = names.indexOf('normal'), e = 0.05;
  for (let i = 0; i < px.length; i++) {
    const dz = raised(r, px[i], py[i]);
    if (!dz) continue;
    v.set(px[i], pz[i] + dz, -py[i]).applyMatrix4(inv).toArray(data[P], i * 3);
    if (Q < 0) continue;
    const fx = (raised(r, px[i] + e, py[i]) - raised(r, px[i] - e, py[i])) / (2 * e);
    const fy = (raised(r, px[i], py[i] + e) - raised(r, px[i], py[i] - e)) / (2 * e);
    nm.fromArray(data[Q], i * 3);                       // 只有位移和等比缩放,法线方向和世界一致
    if (Math.abs(fx) < 1 && Math.abs(fy) < 1) nm.set(nm.x - fx * nm.y, nm.y, nm.z + fy * nm.y).normalize().toArray(data[Q], i * 3);
  }
  const out = new THREE.BufferGeometry();
  names.forEach((k, a) => out.setAttribute(k, new THREE.BufferAttribute(new Float32Array(data[a]), size[a])));
  out.setIndex(keep.concat(cur));
  out.userData = { ...g.userData };
  o.geometry = out;
}

// 办公楼西南角的挡土墙和西墙露出来的墙脚,尺寸同 raise_office.py
function retaining(r, material) {
  const xa = r.xw - 0.12, xb = r.xw - 0.02, pos = [], uv = [], tile = 1.2;
  const quad = (...p) => {
    const flat = Math.abs(p[0][2] - p[2][2]) < 0.2 && p[0][0] !== p[2][0];
    const alongX = p[0][1] === p[1][1];
    for (const i of [0, 1, 2, 0, 2, 3]) {
      const [x, y, z] = p[i];
      pos.push(x, z, -y);
      uv.push(...(flat ? [x / tile, y / tile] : [(alongX ? x : y) / tile, z / tile]));
    }
  };
  const wall = (y0, y1, z0, z1) => {
    const b = -1;
    quad([xa, y0, b], [xb, y0, b], [xb, y0, z0], [xa, y0, z0]);
    quad([xb, y0, b], [xb, y1, b], [xb, y1, z1], [xb, y0, z0]);
    quad([xb, y1, b], [xa, y1, b], [xa, y1, z1], [xb, y1, z1]);
    quad([xa, y1, b], [xa, y0, b], [xa, y0, z0], [xa, y1, z1]);
    quad([xa, y0, z0], [xb, y0, z0], [xb, y1, z1], [xa, y1, z1]);
  };
  wall(r.south, r.y0, -0.86 + raised(r, r.xw, r.south), -0.86 + raised(r, r.xw, r.y0));
  wall(21.6, r.y1, 0.14, 0.14);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, material);
  m.name = 'raisewall';
  return m;
}
