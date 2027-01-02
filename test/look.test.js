// 自己选的形象能传到别人那边;人和人不互相穿过去,也堵不死门
import test from 'node:test';
import assert from 'node:assert/strict';
import { tinyCampus } from './fixture.js';
import { start, join, tmp, until, sleep } from './helpers.js';
import { jostle, GIRTH } from '../public/nav.js';

const D = GIRTH * 2, run = (me, v, crowd, secs, dt = 1 / 60) => { let near = 9; for (let t = 0; t < secs; t += dt) { const [x, y] = jostle(me, [v[0] * dt, v[1] * dt], crowd, dt); me.x += x; me.y += y; for (const o of crowd) near = Math.min(near, Math.hypot(me.x - o.x, me.y - o.y)); } return near; };
test('迎面撞上会停住,不穿过去', () => { const me = { x: 0, y: 0, z: 0 }, near = run(me, [0, 1.9], [{ id: 2, x: 0, y: 1.2, z: 0 }], 0.9); assert.ok(near >= D - 0.01, `最近 ${near}`); assert.ok(me.y < 1.2 - D + 0.01); });
test('跑着撞、掉帧时撞也不穿', () => { const me = { x: 0, y: 0, z: 0 }; assert.ok(run(me, [0, 4.6], [{ id: 2, x: 0, y: 2, z: 0 }], 0.7, 0.1) >= D - 0.01); });
test('擦着肩会滑过去', () => { const me = { x: 0.3, y: 0, z: 0 }, near = run(me, [0, 1.9], [{ id: 2, x: 0, y: 1.2, z: 0 }], 2); assert.ok(near >= D - 0.02); assert.ok(me.y > 2, `走到 ${me.y}`); });
test('一直顶着就挤过去,堵不死门', () => { const me = { x: 0, y: 0, z: 0 }; run(me, [0, 1.9], [{ id: 2, x: 0, y: 1, z: 0 }], 3); assert.ok(me.y > 2); });
test('站着不动的人,被碰到不会被推走', () => { const me = { x: 0, y: 0, z: 0 }; run(me, [0, 0], [{ id: 2, x: 0, y: D * 0.9, z: 0 }], 2); assert.deepEqual([me.x, me.y], [0, 0]); });
test('落在同一个点上会慢慢分开;楼上楼下互不相干', () => { const me = { x: 0, y: 0, z: 0 }; run(me, [0, 0], [{ id: 2, x: 0, y: 0, z: 0 }], 2); assert.ok(Math.hypot(me.x, me.y) > D * 0.6); const up = { x: 0, y: 0, z: 3.6 }; run(up, [0, 1.9], [{ id: 2, x: 0, y: 1, z: 0 }], 1); assert.ok(up.y > 1.8); });

test('形象:进来时带上、换了马上传到、乱写的不认', async () => {
  const s = await start({ data: tmp('data'), assets: await tinyCampus(tmp('assets')), port: 8183 });
  try {
    const made = (await s.as(s.owner)('/api/users', { names: ['小明', '小红'], role: 'editor' })).data.made, a = await join(s, made[0].code), b = await join(s, made[1].code);
    a.send({ t: 'look', l: 'cb' }); const m = await until(() => b.of('look')[0], 3000, '传到'); assert.deepEqual([m.id, m.l], [a.hello.id, 'cb']);
    a.send({ t: 'look', l: '<b>' }); a.send({ t: 'look', l: 'zz' }); a.send({ t: 'look', l: ['ay'] }); await sleep(200); assert.ok(b.of('look').every((x) => /^[a-e][yb]$/.test(x.l) && typeof x.l === 'string'));
    const c = await join(s, made[1].code); assert.equal(c.hello.players.find((p) => p.id === a.hello.id).l, 'cb', '后来的人也看得到'); for (const x of [a, b, c]) x.ws.close();
  } finally { await s.stop(); }
});
