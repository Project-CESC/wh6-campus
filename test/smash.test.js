// 拆楼:砸出洞、断柱子、断多了才塌、复原干净。不开浏览器,拿一座小亭子试。
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createSoup } from '../public/smash/soup.js';
import { createCollapse } from '../public/smash/collapse.js';
import { vetOps } from '../server/build.js';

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
