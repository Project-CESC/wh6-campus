// 形状:网页画图和服务器出图共用一份,两边看到的才一样。
import * as THREE from 'three';
import { sizeOf } from './core.js';

const V = (p) => new THREE.Vector3(p[0], p[2] ?? 0, -p[1]);
const num = (v, lo, hi, d) => { v = Number(v); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d; };
const geos = new Map();
const list2 = (l, n) => (Array.isArray(l) ? l.slice(0, n).map((p) => [num(p?.[0], -400, 400, 0), num(p?.[1], -400, 400, 0), num(p?.[2], -50, 300, 0)]) : []);
// 单位大小的形状,底面中心在原点;再按 size 缩放
export function shapeOf(s, hi = true) {
  const shape = s.shape || 'box', key = JSON.stringify([shape, s.points, s.height, s.radius, s.profile, s.closed, s.tube, s.sides, s.bevel, hi]);
  if (geos.has(key)) return geos.get(key);
  const up = (g) => { g.translate(0, 0.5, 0); return g; }, seg = Math.round(num(s.sides, 3, 64, hi ? 32 : 18));
  let g, free = false;
  if (shape === 'sphere') g = up(new THREE.SphereGeometry(0.5, seg, Math.max(8, seg >> 1)));
  else if (shape === 'cylinder') g = up(new THREE.CylinderGeometry(0.5, 0.5, 1, seg));
  else if (shape === 'cone') g = up(new THREE.ConeGeometry(0.5, 1, seg));
  else if (shape === 'capsule') g = up(new THREE.CapsuleGeometry(0.25, 0.5, 6, seg).scale(2, 1, 2));
  else if (shape === 'torus') g = new THREE.TorusGeometry(0.5 - num(s.tube, 0.005, 0.24, 0.1), num(s.tube, 0.005, 0.24, 0.1), 12, 48).translate(0, 0.5, 0);
  else if (shape === 'plane') g = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0, 0.01, 0);
  else if (shape === 'wall') g = up(new THREE.PlaneGeometry(1, 1));
  else if (shape === 'poly') { // 平面轮廓 [[x,y],…] 往上拉高 height
    const p = list2(s.points, 200); if (p.length < 3) return shapeOf({ shape: 'box' }, hi);
    const h = num(s.height, 0.01, 100, 1), b = num(s.bevel, 0, 2, 0);
    g = new THREE.ExtrudeGeometry(new THREE.Shape(p.map(([x, y]) => new THREE.Vector2(x, y))), { depth: Math.max(0.001, h - b * 2), bevelEnabled: b > 0, bevelSize: b, bevelThickness: b, bevelSegments: 2, curveSegments: 8 }).translate(0, 0, b).rotateX(-Math.PI / 2); free = true;
  } else if (shape === 'path') { // 沿一串点的管子:栏杆、滑梯、霓虹灯
    const p = list2(s.points, 200); if (p.length < 2) return shapeOf({ shape: 'box' }, hi);
    g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(p.map(V), !!s.closed, 'centripetal'), Math.min(800, p.length * 10), num(s.radius, 0.005, 10, 0.05), hi ? 10 : 6, !!s.closed); free = true;
  } else if (shape === 'lathe') { // 剖面 [[半径,高],…] 转一圈:花瓶、塔、喷泉
    const p = list2(s.profile || s.points, 100); if (p.length < 2) return shapeOf({ shape: 'box' }, hi);
    g = new THREE.LatheGeometry(p.map(([r, h]) => new THREE.Vector2(Math.max(0, r), h)), seg); free = true;
  } else g = up(new THREE.BoxGeometry(1, 1, 1));
  g.userData.free = free; geos.set(key, g);
  return g;
}

export function scaleOf(s, g) {
  if (g.userData.free) return new THREE.Vector3(1, 1, 1).multiplyScalar(num(s.scale, 0.01, 100, 1));
  const size = sizeOf(s);
  return new THREE.Vector3(size[0], s.shape === 'plane' ? 1 : size[2], size[1]);
}

// array:一行、一片、一圈,写一次就能摆很多
export function spreadOf(rep, sc) {
  const M = [], n = Array.isArray(rep.n) ? rep.n : [rep.n || 1], st = rep.step || [1, 0, 0], q = new THREE.Quaternion();
  if (rep.ring) { const c = Math.round(num(rep.n, 1, 2000, 8)), r = num(rep.ring, 0.01, 300, 3); for (let i = 0; i < c; i++) { const a = (i / c) * Math.PI * 2; M.push(new THREE.Matrix4().compose(new THREE.Vector3(Math.cos(a) * r, num(st[2], -50, 50, 0) * i, -Math.sin(a) * r), q.clone().setFromAxisAngle(new THREE.Vector3(0, 1, 0), a), sc)); } } else {
    const [nx, ny, nh] = [0, 1, 2].map((i) => Math.round(num(n[i], 1, 2000, 1)));
    for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) for (let k = 0; k < nh && M.length < 4000; k++) M.push(new THREE.Matrix4().compose(new THREE.Vector3(i * num(st[0], -200, 200, 1), k * num(st[2], -50, 50, 1), -(n.length > 1 ? j : i) * num(st[1], -200, 200, n.length > 1 ? 1 : 0)), q, sc));
  }
  return M;
}
