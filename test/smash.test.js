// 拆楼:砸出洞、断柱子、断多了才塌、复原干净。不开浏览器,拿一座小亭子试。
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createSoup } from '../public/smash/soup.js';
import { createCollapse } from '../public/smash/collapse.js';
import { vetOps } from '../server/build.js';
import * as RAPIER from '@dimforge/rapier3d-simd-compat';
import { createBodies } from '../public/smash/bodies.js';
import { shatter, bend, members, snap, ray, rng } from '../public/smash/cut.js';

const mat = new THREE.MeshStandardMaterial({ name: 'white' }), core = new THREE.MeshStandardMaterial({ name: 'core_concrete' });
function pavilion() { // 八根柱子顶着一块板
  const scene = new THREE.Scene(), posts = []; const box = (x, y, z, w, h, d) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y + h / 2, z); m.userData.el = { part: 'hut' }; scene.add(m); };
  for (const x of [-6, -2, 2, 6]) for (const z of [-3, 3]) { box(x, 0, z, 0.6, 8, 0.6); posts.push([x, z]); } box(0, 8, 0, 14, 0.4, 8);
  const soup = createSoup({ scene, kindOf: () => 'stone', skipObject: () => false }), load = createCollapse({ soup, coreOf: () => core }); return { scene, soup, load, posts };
}
const none = { P: [0, -99, 0], N: [0, 1, 0], R: 0.1, D: 0.1 }, near = ([x, z]) => [[x, 2, z], [x - 0.8, 1.2, z - 0.8, x + 0.8, 2.8, z + 0.8]], gone = ([x, z]) => [[x - 0.5, 1.4, z - 0.5, x + 0.5, 2.6, z + 0.5]];

test('没砸时稳稳的,断一根还撑得住,断多了才塌', () => {
  const { load, posts } = pavilion(); let c = load.check(...near(posts[0]), none); assert.ok(c.left > 0.98, `没砸就少了:${c.left}`);
  c = load.check(...near(posts[0]), none, gone(posts[0])); assert.ok(!c.fails && c.left < 1, `一根就塌:${c.left}`); let n = 1;
  for (const p of posts.slice(1)) { n++; c = load.check(...near(p), none, gone(p)); if (c.fails) break; } assert.ok(c.fails && n >= 2 && n <= 6, `断了 ${n} 根,还剩 ${c.left}`);
  load.clear(); assert.ok(load.check(...near(posts[0]), none).left > 0.98, '复原之后又是好的');
});
test('整栋切成块:面积不丢,每块都有东西', () => {
  const { soup, load } = pavilion(), b = load.open(load.all.get('hut')), area = (l) => l.reduce((s, t) => s + new THREE.Triangle(...t.v.map((p) => new THREE.Vector3(...p))).getArea(), 0), was = area(b.sources.flatMap((s) => soup.open(s))); for (const _ of load.split(b, 40)); assert.ok(b.pieces.length > 3);
  const now = area(b.pieces.flatMap((p) => p.tris.filter((t) => t.kind === 'stone'))); assert.ok(Math.abs(now / was - 1) < 0.01, `${was} → ${now}`);
});
test('拿走一整件再复原', () => {
  const { soup, scene } = pavilion(); soup.take(soup.sources[0]); assert.equal(soup.sources[0].mesh.visible, false); soup.restore(); assert.equal(soup.sources[0].mesh.visible, true); assert.ok(!soup.sources[0].gone); assert.ok(scene.children.length);
});
test('点是地图坐标的形状不用写 at', () => { const { ok, odd } = vetOps([{ op: 'add', shape: 'path', points: [[0, 0, 1], [2, 0, 1]], radius: 0.03 }, { op: 'add', shape: 'box', size: [1, 1, 1] }], 't'); assert.equal(ok.length, 1); assert.deepEqual(ok[0].at, [0, 0, 0]); assert.match(odd[0], /缺 at/); });

test('一件摆很多份的东西:砸掉几个面,剩下的只留一份,复原后还是原样', () => {
  const scene = new THREE.Scene(), im = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), mat, 2); im.setMatrixAt(0, new THREE.Matrix4()); im.setMatrixAt(1, new THREE.Matrix4().makeTranslation(3, 0, 0)); scene.add(im); const soup = createSoup({ scene, kindOf: () => 'metal', skipObject: () => false });
  for (const t of soup.open(soup.sources[0]).slice(0, 5)) soup.kill(t); soup.flush(); assert.equal(soup.count, 7); soup.restore(); const m = new THREE.Matrix4(); im.getMatrixAt(0, m); assert.equal(m.elements[0], 1); assert.equal(soup.gather([-1, -1, -1, 1, 1, 1]).length, 12);
});
const boxTris = (x, y, z, w, h, d, kind = 'stone') => { const g = new THREE.BoxGeometry(w, h, d).translate(x, y, z).toNonIndexed(), p = g.attributes.position, n = g.attributes.normal; return Array.from({ length: p.count / 3 }, (_, i) => ({ m: mat, kind, v: [0, 1, 2].map((k) => { const q = i * 3 + k; return [p.getX(q), p.getY(q), p.getZ(q), n.getX(q), n.getY(q), n.getZ(q), 0, 0]; }) })); };
test('墙砸个坑:剩下的面加断面是封口的,看不穿', () => {
  const tris = [...boxTris(0, 0, 0, 4, 4, 0.5), ...boxTris(0, 0.5, 0.3, 4, 0.4, 0.1)]; // 墙上还贴着一条饰带
  for (let seed = 1; seed < 9; seed++) { const s = shatter(tris, [0.1, 0.35, 0.35], [0, 0, 1], 0.6, 0.3 + seed * 0.05, rng(seed), () => core), all = [...tris.filter((t) => !s.dead.includes(t)), ...s.keep, ...s.core]; let bad = 0, n = 0;
    for (let x = -1; x <= 1.2; x += 0.0713) for (let y = -0.8; y <= 1.4; y += 0.0717) { const h = ray([x, y, 3], [0, 0, -1], all, 9); n++; if (h && !h.faces && h.tri.kind === 'stone') bad++; } assert.equal(bad, 0, `种子 ${seed}:${n} 条视线里有 ${bad} 条看到了墙里面`); }
});
test('铁杆弯了还是那么粗,敲断是干脆的两截', () => {
  const bar = boxTris(0, 0, 0, 3, 0.04, 0.04, 'metal'), out = bend(bar, [0.2, 0, 0], [0, 0, -1], 0.35, 1.2, 0.09), [m] = members(out); assert.equal(members(out).length, 1, '没裂开'); assert.ok(m.bar && m.rad < 0.032, `粗细 ${m.rad}`); assert.ok(Math.min(...out.flatMap((t) => t.v.map((p) => p[2]))) < -0.25, '真弯了');
  const edges = new Map(); for (const t of out) for (let i = 0; i < 3; i++) { const k = [t.v[i], t.v[(i + 1) % 3]].map((p) => p.slice(0, 3).map((v) => Math.round(v * 1e4)).join()).sort().join('|'); edges.set(k, (edges.get(k) || 0) + 1); } assert.equal([...edges.values()].filter((v) => v !== 2).length, 0, '每条边都有两个面接着,没有缝');
  const c = snap(m, [0.2, 0, -0.3], 0.12, () => core); assert.ok(c.bit.length); assert.equal(members(c.keep.map((t) => ({ ...t }))).length, 2);
});
test('碎块真的会掉到地上,树会绕着树桩倒下去', async () => {
  const RA = RAPIER.default?.World ? RAPIER.default : RAPIER; await RA.init(); const scene = new THREE.Scene(), g = new THREE.Mesh(new THREE.BoxGeometry(40, 1, 40), mat); g.position.y = -0.5; scene.add(g); const soup = createSoup({ scene, kindOf: () => 'ground', skipObject: (o) => o.name === 'rubble' }), B = createBodies(RA, { scene, soup }), me = { x: 15, h: 0, y: 15 };
  const o = B.spawn({ tris: boxTris(0, 3, 0, 0.5, 0.4, 0.3), vel: [0, 0, 0] }), voxels = Array.from({ length: 20 }, (_, i) => [10, i + 5, 10]), t = B.spawn({ tris: boxTris(2, 3, 2, 0.3, 4, 0.3), voxels, size: 0.2, fixed: true, tree: true, hinge: { at: [2, 1, 2], dir: [1, 0, 0] } });
  for (let i = 0; i < 400; i++) B.frame(1 / 60, me); assert.ok(Math.abs(o.body.translation().y - 0.17) < 0.15, `碎块停在 ${o.body.translation().y}`); assert.ok(!t.hinge && t.body.translation().y < 1.6 && t.body.translation().x > 3, '树倒了'); B.leave(t); B.close();
});
