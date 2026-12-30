// 用 MCP 改楼的几何:加、挖、拆、盖新楼、撤销、几个人合着改、下载重传,以及碰撞跟不跟得上。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import sharp from 'sharp';
import { tinyCampus } from './fixture.js';
import { start, tmp } from './helpers.js';
import { createNav, openGrid, gridsIn } from '../public/nav.js';
import { vetOps, expand } from '../server/build.js';

const assets = await tinyCampus(tmp('assets'), { webp: true }), data = tmp('buildings'), s = await start({ data, assets, port: 8131, env: { DIG_PER_MIN: '500', EYE_PER_MIN: '100' } });
test.after(() => s.stop());
const boss = s.as(s.owner), codes = (await boss('/api/users', { names: ['小明', '小红'], role: 'editor' })).data.made.map((m) => m.code), [ming, hong] = codes.map((c) => s.as(c));
const [ai, ai2] = await Promise.all([ming, hong].map(async (u) => (await u('/api/my/agent', {})).data.code)); let n = 0;
async function tool(name, args = {}, code = ai) {
  const r = await (await fetch(`${s.base}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${code}`, 'MCP-Protocol-Version': '2025-11-25' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method: 'tools/call', params: { name, arguments: args } }) })).json(), t = r.result?.content.find((c) => c.type === 'text')?.text; let v = t; try { v = JSON.parse(t); } catch {}
  return { bad: !!r.result?.isError, v, images: r.result?.content.filter((c) => c.type === 'image') || [] };
}
const good = async (...a) => { const r = await tool(...a); assert.ok(!r.bad, JSON.stringify(r.v)); return r.v; };
const W = (await good('world_create', { name: '改楼' })).world.id, world = JSON.parse(fs.readFileSync(path.join(assets, 'world.json'), 'utf8'));
// 照着网页的办法把碰撞装起来
async function navOf(id, who = ming) { const nav = createNav(world), { layers } = (await who(`/api/worlds/${id}/play`)).data; for (const g of layers.flatMap(gridsIn)) { const r = await who(`/b/${g.sha}.nav`); assert.equal(r.status, 200); nav.setGrid(g.key, openGrid(zlib.gunzipSync(r.data), g)); } return nav; }
const go = (nav, from, to) => { const p = { x: from[0], y: from[1], z: from[2] ?? nav.ground(from[0], from[1]) }, d = Math.hypot(to[0] - from[0], to[1] - from[1]), k = Math.ceil(d / 0.1); for (let i = 0; i < k; i++) nav.walk(p, (to[0] - from[0]) / k, (to[1] - from[1]) / k, 0.02); return p; };

test('看一栋楼:材质、小块、现成的材质表', async () => {
  const g = await good('building_get', { part: 'guoji', palette: true }); assert.equal(g.from, '学校原来的模型'); assert.deepEqual(g.box.x, [-63.5, -36.5]); assert.ok(g.materials.some((m) => m.name === 'brick' && m.texture)); assert.match(g.palette, /paving/);
  assert.equal(g.fittings.find((f) => f.name === 'win_w').count, 12); assert.ok((await tool('building_get', { part: 'nope' })).bad);
});
test('原来的楼走不进去;挖一条走廊之后走得穿,旁边的墙还挡人', async () => {
  const flat = createNav(world); assert.ok(go(flat, [-50, 40], [-50, 60]).y < 46.1);
  const r = await good('building_edit', { world: W, part: 'guoji', note: '走廊', ops: [{ op: 'cut', box: [[-51.5, 45, -0.5], [-48.5, 95, 3]] }, { op: 'room', name: '走廊', at: [-50, 70, 0.02], size: [2.6, 48.5, 2.6], open: ['n', 's'], material: 'paving', openings: [{ side: 'e', at: 0, w: 1.4, h: 2.1 }] }, { op: 'nope' }, { op: 'add', shape: 'box', at: [0, 0] }] });
  assert.equal(r.applied, 2); assert.equal(r.warnings.length >= 2, true); const nav = await navOf(W); assert.ok(go(nav, [-50, 40], [-50, 99]).y > 98, '走穿了'); assert.ok(go(nav, [-50, 60], [-45, 60]).x < -48.3, '走廊的墙挡人'); assert.ok(go(nav, [-50, 70], [-45, 70]).x > -45.2, '从门洞出得去'); assert.ok(go(nav, [-56, 40], [-56, 60]).y < 46.1, '外墙别处照旧挡');
  assert.ok((await good('campus', { world: W, path: [[-50, 40], [-50, 99]] })).path.length < 62); assert.ok(!((await good('campus', { path: [[-50, 40], [-50, 99]] })).path.length < 62), '主世界没变');
  const v = await tool('view', { world: W, at: [-50, 50, 1.6], look: [-50, 90, 1.6] }); assert.ok(v.images.length && v.v.seen.some((x) => /guoji新楼/.test(x.object))); assert.ok((await tool('view', { world: W, only: 'guoji', at: [-20, 30, 20], look: [-50, 70, 10] })).v.seen.every((x) => /guoji/.test(x.object)));
});
test('脚本生成:盖一栋两层新楼,楼梯走得上二楼', async () => {
  const script = "b.room({ name: 'f1', at: [20, 20, 0.12], size: [10, 12, 3], material: 'brick', ceiling: false, openings: [{ side: 's', w: 2, h: 2.2 }] });\nfor (const [x, w] of [[17.6, 5.2]]) b.add({ name: 'deck', at: [x, 20, 3.12], size: [w, 12, 0.15], color: '#ccc' });\nb.stairs({ name: 'st', from: [23, 16, 0.12], to: [23, 23, 3.27], width: 1.6, color: '#888' });\nb.add({ name: 'land', at: [21.5, 24.5, 3.12], size: [5, 3, 0.15], color: '#ccc' }); log('好', 2);";
  const r = await good('building_edit', { world: W, part: 'library', title: '图书馆', script }); assert.deepEqual(r.log, ['好 2']); const nav = await navOf(W), a = go(nav, [20, 10], [20, 15]), b = go(nav, [a.x, a.y, a.z], [23, 15.2]), c = go(nav, [b.x, b.y, b.z], [23, 24.5]); assert.ok(Math.abs(c.z - 3.27) < 0.1, `到二楼 ${c.z}`); assert.ok(go(nav, [c.x, c.y, c.z], [17, 24.5]).z > 3.2);
  assert.match((await tool('building_edit', { world: W, part: 'library', script: 'for(;;){}' })).v, /死循环/); assert.match((await tool('building_edit', { world: W, part: 'library', script: 'foo()' })).v, /foo/); assert.match((await tool('building_edit', { world: W, part: 'library', script: 'b.add({at:[0,0,0],color:typeof process+typeof fetch})' })).v.warnings?.join() || '', /color/);
});
test('贴自己的图;撤销一批、撤到底;整栋拆掉不留空气墙', async () => {
  const png = (await sharp({ create: { width: 32, height: 32, channels: 3, background: '#a43' } }).png().toBuffer()).toString('base64'); await good('file_put', { world: W, name: 'files/tile.png', base64: png });
  const r = await good('building_edit', { world: W, part: 'shiyan', ops: [{ op: 'add', name: '海报', at: [45, 60, 2], size: [3, 0.1, 2], texture: 'files/tile.png', fit: true }] }), before = await good('building_get', { world: W, part: 'shiyan' }); assert.equal(before.edits.length, 1); assert.ok(before.materials.length > 1);
  await good('building_edit', { world: W, part: 'shiyan', ops: [{ op: 'clear' }] }); const nav = await navOf(W); assert.ok(go(nav, [45, 55], [45, 99]).y > 98); const e = (await good('building_get', { world: W, part: 'shiyan' })).edits; assert.equal(e.length, 2);
  await good('building_edit', { world: W, part: 'shiyan', drop: [e[1].batch] }); assert.equal((await good('building_get', { world: W, part: 'shiyan' })).tris, before.tris); await good('building_edit', { world: W, part: 'shiyan', drop: [r.batch] }); assert.equal((await good('building_get', { world: W, part: 'shiyan' })).edits.length, 0); assert.ok((await tool('building_edit', { world: W, part: 'shiyan', drop: ['zzz'] })).bad);
});
test('别人的世界改不了;进主世界要站长点头;两个人改同一栋能合到一起', async () => {
  assert.ok((await tool('building_edit', { world: W, part: 'guoji', ops: [{ op: 'clear' }] }, ai2)).bad);
  const H = (await good('world_create', { name: '小红的' }, ai2)).world.id; await good('building_edit', { world: H, part: 'guoji', ops: [{ op: 'add', name: '塔', at: [-50, 70, 32], size: 4, color: '#ff0000' }] }, ai2);
  const sub = await good('submit', { world: W }); assert.ok(sub.items.some((i) => i.key === 't:library')); const ok = await boss(`/api/worlds/${W}/review`, { act: 'approve', pick: ['b:part-guoji', 't:library'] }); assert.equal(ok.status, 200, JSON.stringify(ok.data));
  const g = await good('building_get', { world: H, part: 'guoji' }, ai2); assert.match(g.behind, /sync/); const m = await good('building_edit', { world: H, part: 'guoji', sync: true }, ai2); assert.equal(m.synced, 2); assert.equal(m.total, 3); assert.ok(go(await navOf(H, hong), [-50, 40], [-50, 99]).y > 98, '小明挖的走廊也在'); assert.ok(m.box[4] > 35, '自己的塔也在');
  await good('submit', { world: H }, ai2); const again = await boss(`/api/worlds/${H}/review`, { act: 'approve', force: true }); assert.equal(again.status, 200, JSON.stringify(again.data)); const main = (await ming('/api/worlds/main/play')).data.layers; assert.equal(main.filter((l) => l.doc.base['part-guoji']).length, 1, '主世界里只画最后那版');
  assert.match((await good('building_get', { part: 'guoji' })).from, /小红/); const f = main.flatMap(gridsIn)[0]; assert.equal((await fetch(`${s.base}/b/${f.sha}.nav`)).status, 200, '访客也拿得到主世界的碰撞');
  await good('building_edit', { world: H, part: 'library', ops: [{ op: 'paint', was: 'brick', color: '#3355ff' }] }, ai2); assert.equal((await hong(`/api/worlds/${H}/play`)).data.layers.filter((l) => l.doc.things.library).length, 1, '改别人盖的新楼不会叠出两栋');
});
test('下载到本地、改完传回来,不用码;链接只管一件事', async () => {
  const d = await good('building_file', { act: 'down', part: 'guoji', world: W }), r = await fetch(d.download), glb = Buffer.from(await r.arrayBuffer()); assert.equal(r.status, 200); assert.equal(glb.toString('latin1', 0, 4), 'glTF'); assert.equal((await fetch(d.download, { method: 'PUT', body: glb })).status, 405);
  const u = await good('building_file', { act: 'up', part: 'guoji', world: W }), up = await fetch(u.upload, { method: 'PUT', body: glb }); assert.equal(up.status, 200, await up.clone().text()); assert.ok(go(await navOf(W), [-50, 40], [-50, 99]).y > 98, '传回来的也算碰撞'); assert.equal((await good('building_get', { world: W, part: 'guoji' })).edits.length, 0);
  await good('building_edit', { world: W, part: 'guoji', ops: [{ op: 'pull', box: [[-70, 40, 31], [-30, 100, 33]], by: [0, 0, 3] }] }); assert.equal((await good('building_get', { world: W, part: 'guoji' })).box.h[1], 35);
  const c = await good('building_file', { act: 'campus' }); assert.equal((await fetch(c.download)).status, 200); assert.equal((await fetch(`${s.base}/t/${'x'.repeat(24)}`)).status, 404); assert.ok((await tool('building_file', { act: 'up', part: 'guoji', world: W }, ai2)).bad); await good('file_delete', { world: W, name: 'parts/guoji.glb' });
  const k = await good('building_file', { act: 'down', part: 'shiyan' }); await ming('/api/my/agent', { off: true }); assert.equal((await fetch(k.download)).status, 404, '码停了链接也停');
});
test('批注:标在画面里,看得到照片', async () => {
  const jpg = `data:image/jpeg;base64,${(await sharp({ create: { width: 40, height: 30, channels: 3, background: '#38a' } }).jpeg().toBuffer()).toString('base64')}`, note = (await hong('/api/records', { type: 'note', text: '这里少一扇门', point: [45, 61, 2], view: { x: 45, y: 40, yaw: 0, pitch: 0, up: 0 }, images: [jpg] })).data;
  const v = await tool('view', { at: [45, 40], look: [45, 61, 2], notes: true }, ai2); assert.equal(v.v.notes[0].id, note.id); const one = await tool('notes', { id: note.id }, ai2); assert.equal(one.images.length, 1); assert.equal(one.v.text, '这里少一扇门'); assert.equal((await good('notes', { part: 'shiyan' }, ai2)).total, 1); assert.equal((await good('building_get', { part: 'shiyan' }, ai2)).notes.length, 1);
});
test('指令检查和拆解', () => {
  const { ok, odd } = vetOps([{ op: 'remove' }, { op: 'cut' }, { op: 'mesh', points: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], faces: [[0, 1, 5]] }, { op: 'remove', box: [[0, 0], [1, 1]] }, { op: 'wall', from: [0, 0, 0], to: [10, 0], height: 3, openings: [{ at: 5, w: 2, h: 1, sill: 1 }] }], 'a'); assert.equal(ok.length, 1); assert.equal(odd.length >= 4, true);
  const w = expand(ok[0]); assert.equal(w.length, 4); assert.equal(Math.round(w.reduce((a, b) => a + b.size[0] * b.size[2], 0)), 28);
});
