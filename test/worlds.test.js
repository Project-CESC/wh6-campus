// 平行世界、合并、玩法入口、MCP。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import sharp from 'sharp';
import { tinyCampus } from './fixture.js';
import { ROOT, start, join, tmp, until, sleep } from './helpers.js';

const assets = await tinyCampus(tmp('assets')), data = tmp('worlds');
let s = await start({ data, assets, port: 8121 });
const boss = s.as(s.owner), made = (await boss('/api/users', { names: ['小明', '小红'], role: 'editor' })).data.made;
const codes = made.map((m) => m.code), [ming, hong] = codes.map((c) => s.as(c)), aiCode = (await ming('/api/my/agent', {})).data.code, ai = s.as(aiCode);
test.after(() => s.stop());

const NEW = '2026-07-28', KEY = 'io.modelcontextprotocol/protocolVersion'; let n = 0;
async function rpc(method, params = {}, { code = aiCode, head = {}, version = NEW, raw } = {}) {
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${code}`, ...(version && { 'MCP-Protocol-Version': version, 'Mcp-Method': method, ...(params.name && { 'Mcp-Name': params.name }) }), ...head };
  const res = await fetch(`${s.base}/mcp`, { method: 'POST', headers, body: JSON.stringify(raw || { jsonrpc: '2.0', id: ++n, method, params: { ...params, ...(version && { _meta: { [KEY]: version } }) } }) });
  return { status: res.status, ...(await res.json().catch(() => ({}))) };
}
const tool = async (name, args = {}, code) => { const r = await rpc('tools/call', { name, arguments: args }, { code }), t = r.result?.content.find((c) => c.type === 'text')?.text; let v = t; try { v = JSON.parse(t); } catch {} return { bad: !!r.result?.isError, v, image: r.result?.content.find((c) => c.type === 'image'), r }; };

test('MCP 新协议:发现、清单、对不上的请求头、不认识的方法', async () => {
  const d = await rpc('server/discover'); assert.equal(d.status, 200); assert.equal(d.result.resultType, 'complete'); assert.ok(d.result.supportedVersions.includes(NEW)); assert.ok(d.result.ttlMs > 0 && d.result.cacheScope);
  const l = await rpc('tools/list'); assert.ok(l.result.tools.length > 12); for (const t of l.result.tools) assert.equal(t.inputSchema.type, 'object');
  assert.deepEqual([(await rpc('nope')).status, (await rpc('nope')).error.code], [404, -32601]);
  assert.equal((await rpc('tools/list', {}, { head: { 'Mcp-Method': 'tools/call' } })).error.code, -32020);
  const v = await rpc('tools/list', {}, { version: '2030-01-01' }); assert.deepEqual([v.status, v.error.code], [400, -32022]); assert.ok(v.error.data.supported.includes(NEW));
  assert.equal((await rpc('tools/list', {}, { raw: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} } })).status, 400, '缺 _meta');
  assert.equal((await rpc('x', {}, { raw: { jsonrpc: '2.0', method: 'notifications/initialized' } })).status, 202);
  assert.equal((await fetch(`${s.base}/mcp`)).status, 405);
  assert.equal((await rpc('tools/list', {}, { head: { Origin: 'https://evil.example' } })).status, 403);
});
test('MCP 旧协议:initialize 之后照常用', async () => {
  const i = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } }, { version: '' }); assert.equal(i.result.protocolVersion, '2025-06-18'); assert.ok(i.result.capabilities.tools); assert.equal(i.result.resultType, undefined);
  assert.equal((await rpc('initialize', { protocolVersion: '1999-01-01' }, { version: '' })).result.protocolVersion, '2025-11-25');
  const l = await rpc('tools/list', {}, { version: '', head: { 'MCP-Protocol-Version': '2025-06-18' } }); assert.ok(l.result.tools.length); assert.deepEqual((await rpc('ping', {}, { version: '' })).result, {});
});
test('MCP 只认 AI 码:没码、错码、本人的码、站长的码都不行', async () => {
  for (const code of ['', 'ai-xxxx-xxxx-xxxx', codes[0], s.owner]) assert.equal((await rpc('tools/list', {}, { code })).status, 401, code);
});
test('接线员:只认本地命令的软件也能用', async () => {
  const c = spawn(process.execPath, ['public/wh6-mcp.mjs', `${s.base}/mcp`], { cwd: ROOT, env: { ...process.env, WH6_CODE: aiCode } }); let out = ''; c.stdout.on('data', (d) => { out += d; });
  c.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'x', version: '1' } } })}\n${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'whoami', arguments: {} } })}\n`);
  const lines = await until(() => out.trim().split('\n').length === 2 && out.trim().split('\n').map((l) => JSON.parse(l)), 5000, '两条回话'); c.stdin.end();
  assert.equal(lines[1].id, 2); assert.match(lines[1].result.content[0].text, /小明的AI/);
});

let W;
test('AI 开世界、摆东西、换天气;写错的字段说得出来', async () => {
  const w = await tool('world_create', { name: '夜市', about: '摊位' }); W = w.v.world.id;
  const e = await tool('scene_edit', { world: W, note: '摊位', ops: [{ op: 'put', id: 'stall_1', shape: 'box', at: [5, 20], size: [2, 1, 1], color: '#ff0000', solid: true }, { op: 'put', id: 'stall_2', shape: 'box', at: [8, 20], size: [2, 1, 1] }, { op: 'put', id: 'x', shape: 'blob', at: [0, 0] }, { op: 'put', shape: 'box', at: [0, 5], colour: 'red' }, { op: 'base', id: 'lamp', match: { object: 'lamp', near: [-12, 30], r: 0.5 }, set: { color: '#00ff00' }, fix: '照片里是绿的' }] });
  assert.equal(e.v.count, 4); assert.match(e.v.warnings.join(), /不知道摆什么/); assert.match(e.v.warnings.join(), /没有 colour/);
  assert.deepEqual((await tool('look_set', { world: W, look: { time: 'night', weather: { kind: 'snow' }, bogus: 1 } })).v.look, { time: 'night', weather: { kind: 'snow' } });
  assert.ok((await tool('scene_edit', { world: W, ops: [{ op: 'set', id: 'nope', color: '#fff' }] })).bad);
  assert.ok((await tool('scene_edit', { world: W })).bad, '缺参数');
});
test('照相:平视和平面图都出图,看得到自己摆的', async () => {
  const v = await tool('view', { world: W, at: [6, 12], look: [6.5, 20] }); assert.ok(v.image, JSON.stringify(v.v)); assert.ok(v.v.seen.some((x) => x.object === '★stall_1'));
  const m = await sharp(Buffer.from(v.image.data, 'base64')).metadata(); assert.deepEqual([m.format, m.width, m.height], ['jpeg', 960, 540]);
  assert.ok((await tool('view', { world: W, at: [6, 20], map: true, span: 20 })).image);
});
const GAME = '// @title 摸箱子\n// @about 走过去摸一下\n// @spot 0 12 10\nconst b = wh6.put({ shape: "box", at: [0, 14] }); let n = 0;\nb.on("touch", () => { wh6.hud.text("n", ++n); wh6.board.add(n); });';
test('玩法:语法错不收;试跑有记录、有报错;死循环和狂吃内存都停得下来', async () => {
  assert.match((await tool('file_put', { world: W, name: 'mods/bad.js', text: 'let a = ;' })).v, /语法错误/);
  assert.equal((await tool('file_put', { world: W, name: 'mods/box.js', text: GAME })).v.title, '摸箱子');
  const r = await tool('playtest', { world: W, start: [0, 8], steps: [{ do: "walk", to: [0, 13.4] }], secs: 6, shot: { at: [0, 6], look: [0, 14] } }); assert.match(r.v, /n = 1/); assert.match(r.v, /上榜: 主榜 1/); assert.ok(r.image);
  await tool('file_put', { world: W, name: 'mods/oops.js', text: '// @auto false\nwh6.on("tick", () => { nope(); });' }); assert.match((await tool('playtest', { world: W, mod: 'oops', secs: 2 })).v, /nope/);
  await tool('file_put', { world: W, name: 'mods/oops.js', text: '// @auto false\n(async () => { await wh6.wait(0.2); wh6.nothing(1); })();' }); assert.match((await tool('playtest', { world: W, mod: 'oops', secs: 2 })).v, /wh6\.nothing 不存在[\s\S]*oops\.js:2[\s\S]*没人接住/); // async 里的错也要说出来
  await tool('file_put', { world: W, name: 'mods/oops.js', text: '// @auto false\nconst g = wh6.npc({ at: [0, 8], speed: 4 }); (async () => { await g.walkTo(0, 16); console.log("到了", g.y.toFixed(0)); const p = await wh6.path([0, 8], [0, 16]); console.log("路", p.ok, p.points.length); })();' }); { const v = (await tool('playtest', { world: W, mod: 'oops', secs: 8, steps: [{ wait: 1 }, { walk: [0, 14], run: true }], shot: true })).v; assert.match(v, /到了 16/); assert.match(v, /路 true/); assert.doesNotMatch(v, /走不/); }
  await tool('file_put', { world: W, name: 'mods/oops.js', text: '// @auto false\nwhile (true) {}' }); assert.match((await tool('playtest', { world: W, mod: 'oops', secs: 2 })).v, /跑太久/);
  await tool('file_put', { world: W, name: 'mods/oops.js', text: '// @auto false\nconst a = []; for (;;) a.push(new Array(1e5).fill(1));' }); assert.match((await tool('playtest', { world: W, mod: 'oops', secs: 2 })).v, /内存|跑太久/);
  await tool('file_put', { world: W, name: 'mods/oops.js', text: '// @auto false\nconsole.log([typeof process, typeof require, typeof fetch, typeof WebSocket, typeof document, typeof globalThis.constructor.constructor("return this")().process].join());' }); assert.match((await tool('playtest', { world: W, mod: 'oops', secs: 1 })).v, /undefined,undefined,undefined,undefined,undefined,undefined/);
  await tool('file_delete', { world: W, name: 'mods/oops.js' });
});
test('AI 的界限:不能公开、不能删世界、不能审、动不了别人的世界', async () => {
  assert.equal((await ai(`/api/worlds/${W}`, { shared: true })).status, 403); assert.equal((await ai(`/api/worlds/${W}/delete`, {})).status, 403);
  assert.equal((await ai(`/api/worlds/${W}/review`, { act: 'approve' })).status, 403); assert.equal((await ai('/api/worlds/queue')).status, 403);
  assert.equal((await hong(`/api/worlds/${W}`)).status, 404, '没公开的别人看不见');
  await ming(`/api/worlds/${W}`, { shared: true }); assert.equal((await hong(`/api/worlds/${W}`)).status, 200); assert.equal((await hong(`/api/worlds/${W}/edit`, { ops: [{ op: 'clear' }] })).status, 403);
  const bossAi = (await boss('/api/my/agent', {})).data.code; assert.equal((await s.as(bossAi)(`/api/worlds/${W}/review`, { act: 'approve' })).status, 403, '站长的 AI 也不能审');
  assert.equal((await hong('/api/worlds', { name: '照着开', from: W })).status, 200);
});
test('同样的文件只存一份;退回旧版', async () => {
  const png = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#a43' } }).png().toBuffer(), put = (who, id, name) => fetch(`${s.base}/api/worlds/${id}/file?name=${name}`, { method: 'POST', headers: { 'x-invite': who, 'Content-Type': 'application/octet-stream' }, body: png }).then((r) => r.json());
  const mine2 = (await hong('/api/worlds')).data.worlds.find((w) => w.mine).id, count = async () => { let n = 0; for (const f of fs.readdirSync(path.join(data, 'blobs')).filter((x) => x.endsWith('.webp'))) { const m = await sharp(fs.readFileSync(path.join(data, 'blobs', f))).metadata().catch(() => ({})); if (m.width === 64 && m.height === 64) n++; } return n; }, before = await count(); // 后台生成的封面图也是 webp,不算
  assert.ok((await put(aiCode, W, 'files/wall.png')).width); await put(codes[1], mine2, 'files/other.png'); assert.equal(await count(), before + 1);
  const { revs } = (await tool('world_history', { world: W })).v; await tool('scene_edit', { world: W, ops: [{ op: 'clear' }] }); assert.equal(Object.keys((await tool('world_get', { world: W })).v.doc.things).length, 0);
  await tool('world_history', { world: W, back: revs[0].rev }); assert.ok((await tool('world_get', { world: W })).v.doc.things.stall_1);
});
test('站长挑着合并:只进挑中的,玩法变成入口,分支里别的东西进不来', async () => {
  const r = await tool('submit', { world: W, note: '请看' }); assert.ok(r.v.items.some((i) => i.key === 't:stall'));
  const q = (await boss('/api/worlds/queue')).data.pending[0]; assert.equal(q.items.find((i) => i.key === 'b:lamp').fix, '照片里是绿的'); assert.equal(q.items.find((i) => i.key === 't:stall').n, 2);
  assert.equal((await boss(`/api/worlds/${W}/play?pick=t:stall`)).data.layers.at(-1).doc.base.lamp, undefined, '预览只并这几条的样子');
  const ok = await boss(`/api/worlds/${W}/review`, { act: 'approve', pick: ['t:stall', 'm:box'], gates: { box: { name: '摸箱子大赛', style: 'booth', at: [1, 9], rot: 90 } } }); assert.equal(ok.status, 200, JSON.stringify(ok.data));
  const m = (await hong('/api/worlds/main/play')).data; assert.deepEqual(Object.keys(m.layers[0].doc.things), ['stall_1', 'stall_2']); assert.deepEqual([m.layers[0].doc.look, m.layers[0].doc.base, m.layers[0].mods], [{}, {}, {}]);
  assert.deepEqual([m.gates[0].name, m.gates[0].style, m.gates[0].mode, m.gates[0].at], ['摸箱子大赛', 'booth', 'here', [1, 9]]);
  const spot = (await hong(`/api/gates/${m.gates[0].key}/spot`)).data.layer; assert.ok(spot.mods.box); assert.deepEqual(spot.doc.look, {}); assert.equal(spot.doc.things.stall_1, undefined, '已经在主世界的不重复摆');
  const inside = (await hong(`/api/worlds/e:${m.gates[0].key}/play`)).data; assert.deepEqual(Object.keys(inside.layers.at(-1).mods), ['box']); assert.equal(inside.layers.at(-1).doc.look.time, 'night');
  assert.equal((await hong('/api/worlds')).data.gates[0].world, W, '菜单和主世界入口是同一份');
  assert.match((await tool('world_get', { world: W })).v.review.left.join(), /天气/);
});
test('作者后来的改动不影响主世界;再合并、退回、拿掉一条', async () => {
  await tool('scene_edit', { world: W, ops: [{ op: 'set', id: 'stall_1', color: '#0000ff' }, { op: 'remove', id: 'stall_2' }] }); const main = async () => (await hong('/api/worlds/main/play')).data.layers[0]?.doc.things;
  assert.equal((await main()).stall_1.color, '#ff0000'); await tool('submit', { world: W }); await boss(`/api/worlds/${W}/review`, { act: 'approve', pick: ['t:stall'] }); assert.deepEqual([(await main()).stall_1.color, (await main()).stall_2], ['#0000ff', undefined]);
  const key = async () => (await boss('/api/worlds/queue')).data.layers[0]?.key; await boss(`/api/layers/${await key()}`, { act: 'back' }); assert.equal((await main()).stall_1.color, '#ff0000');
  await boss(`/api/layers/${await key()}`, { act: 'off' }); assert.equal(await main(), undefined); await boss(`/api/layers/${await key()}`, { act: 'on' }); assert.equal((await hong(`/api/layers/${await key()}`, { act: 'off' })).status, 403);
});
test('撞上主世界已有的改动会拦一下,说清楚是谁的', async () => {
  const id = (await hong('/api/worlds', { name: '我也改灯' })).data.world.id, ed = (ops) => hong(`/api/worlds/${id}/edit`, { ops });
  await tool('submit', { world: W }); await boss(`/api/worlds/${W}/review`, { act: 'approve', pick: ['b:lamp'] });
  await ed([{ op: 'base', id: 'a', match: { object: 'lamp' }, set: { hide: true } }, { op: 'put', id: 'mine', shape: 'box', at: [5.2, 20], size: 1 }]); const sub = (await hong(`/api/worlds/${id}/submit`, {})).data; assert.match(sub.warnings.join(), /小明/); assert.match(sub.warnings.join(), /没写依据/);
  const no = await boss(`/api/worlds/${id}/review`, { act: 'approve', pick: ['b:a', 't:mine'] }); assert.equal(no.status, 409); assert.match(no.data.error, /小明.*夜市/); assert.equal((await boss(`/api/worlds/${id}/review`, { act: 'approve', pick: ['b:a'], force: true })).status, 200);
});
test('联机:每个世界一间房;玩法里谁是主机、共享状态、传话', async () => {
  const a = await join(s, codes[0]), b = await join(s, codes[1]), c = await join(s, s.owner); assert.equal(c.hello.players.length, 3);
  a.send({ t: 'go', world: W }); b.send({ t: 'go', world: W }); await until(() => b.of('room-in').length, 2000, '换世界'); await until(() => c.of('out').length === 2, 2000, '主世界看到他们走了');
  a.send({ t: 'chat', text: '在吗' }); await until(() => b.of('chat').length, 2000, '同世界听得到'); assert.equal(c.of('chat').length, 0, '主世界听不到');
  a.send({ t: 'mod-in', m: `${W}/box` }); await until(() => a.of('mod').length, 2000, '进玩法'); a.send({ t: 'state-set', m: `${W}/box`, k: 'it', d: 7 }); b.send({ t: 'mod-in', m: `${W}/box` });
  await until(() => b.of('mod-state')[0]?.state.it === 7, 2000, '后来的人拿得到状态'); assert.equal(b.of('mod').at(-1).host, a.hello.id); assert.equal(b.of('mod').at(-1).ids.length, 2);
  b.send({ t: 'room', m: `${W}/box`, k: 'hi', d: { x: 1 } }); await until(() => a.of('room')[0]?.d.x === 1, 2000, '传话'); assert.equal(c.of('room').length, 0);
  a.ws.close(); await until(() => b.of('mod').at(-1).host === b.hello.id, 2000, '主机走了换人'); b.send({ t: 'go', world: 'zzz' }); await until(() => b.of('world-gone').length, 2000, '没有的世界进不去'); b.ws.close(); c.ws.close();
});
test('网页登录:cookie 读不到、别的网站用不了、换码就失效、退出就没了', async () => {
  const u = (await boss('/api/users', { names: ['小绿'], role: 'editor' })).data.made[0].code, r = await fetch(`${s.base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: u }) }), set = r.headers.get('set-cookie'); assert.match(set, /HttpOnly; SameSite=Strict/); const cookie = set.split(';')[0], me = (h = {}, body) => fetch(`${s.base}/api/${body ? 'worlds' : 'me'}`, { method: body ? 'POST' : 'GET', headers: { cookie, 'Content-Type': 'application/json', ...h }, body: body && JSON.stringify(body) }).then((x) => x.status);
  assert.equal(await me(), 200); assert.equal(await me({}, { name: 'x' }), 403, '没有来源'); assert.equal(await me({ origin: 'https://evil.example' }, { name: 'x' }), 403); assert.equal(await me({ origin: s.base }, { name: 'x' }), 200);
  assert.ok(!fs.readFileSync(path.join(data, 'sessions.json'), 'utf8').includes(cookie.slice(4)), '文件里只有指纹'); assert.equal((await fetch(`${s.base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: aiCode }) })).status, 403, 'AI 码不能登网页');
  const id = (await boss('/api/users')).data.users.find((x) => x.name === '小绿').id; await boss(`/api/users/${id}`, { act: 'recode' }); assert.equal(await me(), 401);
});
test('整栋楼:下载、改、换到自己的世界里,主世界不变', async () => {
  const glb = await fetch(`${s.base}/api/parts/guoji/download`, { headers: { Authorization: `Bearer ${aiCode}` } }); assert.equal(glb.status, 200); const buf = Buffer.from(await glb.arrayBuffer());
  const up = await fetch(`${s.base}/api/worlds/${W}/file?name=parts/guoji.glb&fix=${encodeURIComponent('批注 #1')}`, { method: 'POST', headers: { Authorization: `Bearer ${aiCode}`, 'Content-Type': 'application/octet-stream' }, body: buf }), r = await up.json(); assert.equal(up.status, 200, JSON.stringify(r));
  const p = (await hong(`/api/worlds/${W}/play`)).data.layers.at(-1); assert.deepEqual(p.doc.base['part-guoji'].set, { hide: true, model: 'parts/guoji.glb' }); assert.ok(p.doc.files['parts/guoji.glb'].lo); const f = p.doc.files['parts/guoji.glb']; assert.equal((await hong(`/b/${f.sha}.glb`)).status, 200); assert.equal((await fetch(`${s.base}/b/${f.sha}.glb`)).status, 401);
  const bad = await fetch(`${s.base}/api/worlds/${W}/file?name=files/x.glb`, { method: 'POST', headers: { Authorization: `Bearer ${aiCode}`, 'Content-Type': 'application/octet-stream' }, body: Buffer.from('nope') }); assert.equal(bad.status, 422);
  assert.ok((await tool('view', { world: W, at: [-30, 60], look: [-50, 70, 10] })).v.seen.some((x) => /guoji新楼/.test(x.object)));
});
test('重启后世界、合并、入口都在;关掉试跑也能用别的', async () => {
  const before = (await hong('/api/worlds/main/play')).data; await s.stop(); s = await start({ data, assets, port: 8121, env: { PLAYTEST: 'off' } });
  assert.deepEqual((await s.as(codes[1])('/api/worlds/main/play')).data, before); assert.match((await tool('playtest', { world: W })).v, /关掉了/); assert.match((await tool('file_put', { world: W, name: 'mods/z.js', text: 'let = = 1' })).v, /语法/); await sleep(10);
});
