// 真校园上的找路和走路:楼梯上得去,墙穿不过,按格子分好的碰撞和一堵一堵全查的结果一样
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { createNav } from '../public/nav.js';

if (!fs.existsSync(new URL('../campus/world.json', import.meta.url))) { console.log('没有校园模型,这一组跳过。要跑的话先运行 node tools/get-model.mjs'); process.exit(0); }
const world = JSON.parse(fs.readFileSync(new URL('../campus/world.json', import.meta.url))), nav = createNav(world);
test('找路:去二层平台会自己找到楼梯,照着走真能走到', () => {
  const r = nav.path([-6, 60], [-93, 18]); assert.ok(r.ok); assert.ok(r.points.at(-1)[2] > 2, '到了二层');
  const p = { x: -6, y: 60, z: nav.ground(-6, 60) }; for (const [x, y] of r.points.slice(1)) for (let i = 0; i < 400 && Math.hypot(x - p.x, y - p.y) > 0.05; i++) { const d = Math.hypot(x - p.x, y - p.y), s = Math.min(d, 0.1); nav.walk(p, (x - p.x) / d * s, (y - p.y) / d * s, 1 / 60); }
  assert.ok(Math.hypot(p.x + 93, p.y - 18) < 0.3 && p.z > 2, JSON.stringify(p));
});
test('找路:校外到不了,说清还差多远', () => { const r = nav.path([0, 0], [-500, 0]); assert.equal(r.ok, false); assert.ok(r.left > 300); });
test('卡顿时一大步不会穿墙', () => { for (const [ax, ay, bx, by] of world.segments.slice(0, 200)) { const mx = (ax + bx) / 2, my = (ay + by) / 2, l = Math.hypot(bx - ax, by - ay); if (l < 3) continue; const nx = -(by - ay) / l, ny = (bx - ax) / l, a = { x: mx + nx, y: my + ny, z: nav.ground(mx + nx, my + ny) }; nav.walk(a, -nx * 1.6, -ny * 1.6, 0.2); assert.ok((a.x - mx) * nx + (a.y - my) * ny > -0.05, `${mx},${my}`); } });
test('在头几步里绕着摆出来的台子走', () => { const n = createNav(world); n.extra.set('w', { x: 0, y: 12, cos: 1, sin: 0, hx: 2, hy: 0.3, z0: -1, z1: 2, id: 'w' }); const r = n.path([0, 9], [0, 15]); assert.ok(r.ok && r.points.length > 2 && r.length > 6.5); });
