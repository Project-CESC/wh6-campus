// 联机的访客名额满了:人还是进得来,能走、能进入口玩,只是看不见别人;有同学换上的新楼也照样换上。
import test from 'node:test';
import assert from 'node:assert/strict';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { tinyCampus } from './fixture.js';
import { start, tmp, until } from './helpers.js';
import { open } from './browser.js';

await MeshoptDecoder.ready;
const s = await start({ data: tmp('alone'), assets: await tinyCampus(tmp('assets')), port: 8147, env: { MAX_VISITORS: '0' } }), boss = s.as(s.owner);
const W = (await boss('/api/worlds', { name: '小游戏' })).data.world.id;
await fetch(`${s.base}/api/worlds/${W}/file?name=mods/coin.js`, { method: 'POST', headers: { 'x-invite': s.owner, 'Content-Type': 'application/octet-stream' }, body: '// @title 捡金币\n// @spot 0 12 10\nwh6.hud.text("n", "金币 0");\n' });
await boss(`/api/worlds/${W}/submit`, { note: '看看' }); await boss(`/api/worlds/${W}/review`, { act: 'approve', pick: ['m:coin'], gates: { coin: { name: '捡金币', style: 'arch', at: [0, 12], rot: 0, mode: 'world' } } });
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder }), doc = await io.readBinary((await boss('/api/parts/guoji/download')).data); for (const m of doc.getRoot().listMeshes()) for (const q of m.listPrimitives()) q.setAttribute('TEXCOORD_0', null); // 真校园里有没贴图坐标的墙,也得收
const got = await io.writeBinary(doc); await boss('/api/parts/guoji/upload', got, { 'x-note': '' }); const items = (await boss('/api/parts')).data.items; const up = items[0] && await boss(`/api/models/${items[0].id}`, { act: 'approve' });
await until(async () => (await s.as('')('/api/scene?flow=hi')).data.flow, 60000, '拆包');
const p = await open({ base: s.base, code: '' }); test.after(async () => { await s.stop(); p.close(); });

test('名额满了也能进,自己逛;进入口照样玩', async () => {
  const C = p.campus; assert.ok(p.said.some((t) => /访客满了/.test(t)), p.said.join()); assert.equal(p.$('#tools').hidden, false); assert.ok(C.renderer.frames > 0);
  const g = C.gates.list[0]; await C.goWorld(`e:${g.key}`); assert.equal(C.here, `e:${g.key}`); await until(() => /金币 0/.test(p.$('#play').textContent), 6000, '玩法开始'); await C.goWorld('main'); assert.equal(C.here, 'main');
  await C.goWorld(W); assert.equal(C.here, 'main', '同学的世界进不去');
});
test('同学换上的新楼,分批下载时也换上了', async () => {
  assert.equal(up?.status, 200, JSON.stringify(up?.data)); assert.equal((await s.as('')('/api/scene')).data.replaced.length, 1); const parts = []; p.scene.traverse((o) => { if (o.userData.part) parts.push(o.userData.part); }); assert.deepEqual([...new Set(parts)], ['guoji']);
});
