// 访客:不用码能逛主世界、能玩入口;看不到同学的名字、聊天、批注、没公开进来的东西;什么都改不了;挤不走有码的人。
import test from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { tinyCampus } from './fixture.js';
import { start, tmp, until, sleep, join } from './helpers.js';

const assets = await tinyCampus(tmp('assets'));
const s = await start({ data: tmp('vis'), assets, port: 8141, env: { MAX_VISITORS: 4, VISITORS_PER_IP: 3, VISITOR_JOINS: 500, MAX_PLAYERS: 3, TRUST_PROXY: '1' } }), boss = s.as(s.owner);
const [ming, hong] = (await boss('/api/users', { names: ['王小明', '李小红'], role: 'editor' })).data.made.map((m) => ({ ...m, api: s.as(m.code) }));
const no = s.as('');
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
await ming.api('/api/records', { type: 'note', text: '这棵树是王小明小时候种的', pos: [0, 10, 0], cam: [0, 8, 1.6, 0, 0], images: [PNG] });
await boss('/api/records', { type: 'edit', kind: 'object', targets: [{ tag: 'lamp', at: [-12, 30, 2] }], pivot: [-12, 30, 0], move: [1, 0, 0], rot: 0, scale: [1, 1, 1], reason: '李小红说歪了' });
const W = (await ming.api('/api/worlds', { name: '秘密基地' })).data.world.id;
const put = (id, api, name, body) => fetch(`${s.base}/api/worlds/${id}/file?name=${name}`, { method: 'POST', headers: { 'x-invite': api.code, 'Content-Type': 'application/octet-stream' }, body });
await ming.api(`/api/worlds/${W}/edit`, { ops: [{ op: 'put', id: 'secret', shape: 'box', at: [0, 20], size: 1, note: '王小明的家' }] });
await put(W, ming, 'mods/coin.js', '// @title 捡金币\n// @about 走过去捡\n// @spot 0 12 10\nwh6.hud.text("n", "金币 0");\n');
await ming.api(`/api/worlds/${W}/share`, { on: true });
await ming.api(`/api/worlds/${W}/submit`, { note: '看看' });
const merged = await boss(`/api/worlds/${W}/review`, { act: 'approve', pick: ['t:secret', 'm:coin'], gates: { coin: { name: '捡金币', style: 'arch', at: [0, 12], rot: 0 } } });
test.after(() => s.stop());
const visit = (o = {}, headers = {}) => new Promise((ok) => { const ws = new WebSocket(`ws://localhost:${s.port}/ws`, { headers }), c = { ws, got: [], raw: '', of: (t) => c.got.filter((m) => m.t === t), send: (m) => ws.send(JSON.stringify(m)) }; ws.on('open', () => c.send({ t: 'join', v: 1, ...o })); ws.on('message', (d, bin) => { if (bin) return; c.raw += d; const m = JSON.parse(d); c.got.push(m); if (['welcome', 'denied'].includes(m.t)) { c.first = m; ok(c); } }); ws.on('close', (n) => { c.closed = n; ok(c); }); ws.on('error', () => {}); });

test('访客看得到的:校园、改好的场景、入口;里面没有同学的名字和说的话', async () => {
  assert.equal(merged.status, 200, JSON.stringify(merged.data));
  const gate = (await no('/api/worlds')).data.gates[0]; assert.ok(gate?.key, '有入口');
  const all = await Promise.all(['/api/scene', '/api/records', '/api/objects?all=1', '/api/stats', '/api/worlds', '/api/worlds/main/play', `/api/worlds/e:${gate.key}/play`, `/api/worlds/e:${gate.key}/board`, `/api/gates/${gate.key}/spot`].map(async (u) => { const r = await no(u); assert.equal(r.status, 200, `${u} ${JSON.stringify(r.data)}`); return [u, JSON.stringify(r.data)]; }));
  for (const [u, t] of all) { assert.doesNotMatch(t, /王小明|李小红|小时候种的|的家|歪了|秘密基地/, u); }
  const rec = (await no('/api/records')).data; assert.equal(rec.records.length, 1); assert.equal(rec.records[0].type, 'edit'); assert.equal(rec.canEdit, false);
  assert.deepEqual((await no('/api/worlds')).data.worlds, []);
});
test('访客改不了任何东西,也看不到要码的东西', async () => {
  const gate = (await no('/api/worlds')).data.gates[0].key;
  for (const u of ['/api/records', '/api/records/1', '/api/proposals/1', '/api/users', '/api/worlds', `/api/worlds/${W}`, `/api/worlds/${W}/edit`, `/api/worlds/main/edit`, `/api/worlds/e:${gate}/edit`, `/api/worlds/e:${gate}/board`, `/api/worlds/e:${gate}/feedback`, `/api/worlds/${W}/file`, `/api/worlds/${W}/review`, `/api/worlds/${W}/submit`, `/api/worlds/${W}/look`, `/api/gates/${gate}`, '/api/parts/guoji/claim', '/api/parts/guoji/upload', '/api/parts/guoji/live', '/api/models/1', '/api/my/agent', '/api/undo', '/mcp']) { const r = await no(u, { t: 1 }); assert.ok([401, 403, 404, 405].includes(r.status) && r.status !== 200, `POST ${u} ${r.status}`); if (u.startsWith('/api/')) assert.equal(r.status, 401, `POST ${u}`); }
  for (const u of ['/api/me', '/api/users', '/api/parts', `/api/worlds/${W}/play`, `/api/worlds/${W}`, `/api/worlds/${W}/board`, `/api/worlds/main/feedback`, '/api/records/1/history', '/api/img/x.webp', '/api/source', '/api/log', '/api/models/1/preview', '/api/parts/guoji/download', '/api/worlds/queue', '/api/worlds/main/history', '/api/../users']) assert.notEqual((await no(u)).status, 200, `GET ${u}`);
  assert.equal((await no('/api/worlds/e:G999/play')).status, 404);
  const img = (await ming.api('/api/records')).data.records.find((r) => r.images?.length)?.images[0]; if (img) assert.equal((await fetch(`${s.base}/api/img/${img}`)).status, 401, '批注里的图');
  assert.equal((await no('/b/0123456789abcdef0123456789abcdef.glb')).status, 401, '没进主世界的文件');
});
test('联机:访客看不见名字和聊天,说不了话,进不了别的世界,也领不走主机', async () => {
  const m = await join(s, ming.code), v = await visit(); assert.equal(v.first.t, 'welcome'); assert.match(v.first.me.name, /^访客\d+$/); assert.equal(v.first.me.role, 'visitor');
  assert.deepEqual(v.first.players.map((p) => p.name), ['同学', v.first.me.name]); assert.equal((await until(() => m.of('in').at(-1), 2000, '同学看到有人进来')).v, 1);
  m.send({ t: 'chat', text: '今天食堂有鸡腿' }); v.send({ t: 'chat', text: '加我微信' }); await sleep(250);
  assert.doesNotMatch(v.raw, /鸡腿|王小明/); assert.equal(m.of('chat').length, 1, '只收到自己那句'); assert.equal(v.of('say').length, 1);
  v.send({ t: 'go', world: W }); await until(() => v.of('world-gone').length, 3000, '拦住');
  const h = await join(s, hong.code); await sleep(80); assert.ok(!v.raw.includes('李小红'));
  v.send({ t: 'mod-in', m: 'x' }); await sleep(80); assert.equal(v.of('mod').at(-1).host, v.first.id); m.send({ t: 'mod-in', m: 'x' }); await sleep(120); assert.equal(v.of('mod').at(-1).host, m.hello.id, '有码的同学当主机');
  v.send({ t: 'room', m: 'x', k: 'say', d: '这是一段特别特别长的话,想拿玩法的通道来刷屏发广告' }); v.send({ t: 'room', m: 'x', k: 'hit', d: [1, 2] }); await sleep(150); assert.deepEqual(m.of('room').map((r) => r.k), ['hit']);
  m.ws.close(); h.ws.close(); v.ws.close(); await sleep(100);
});
test('访客的名字:互相看得到,同学看得到还认得出是访客;冒充、重名、拉人的都不行', async () => {
  const a = await visit({ name: '三班小王' }), b = await visit({ name: ' 三班\n小王\u202e ' }), m = await join(s, ming.code); assert.equal(a.first.me.name, '三班小王'); assert.equal(b.first.me.name, '三班 小王2', '空格换行去掉再比,重了加个数');
  assert.ok(b.first.players.some((p) => p.name === '三班小王' && p.v === 1), '访客看得到访客'); assert.ok(m.hello.players.some((p) => p.name === '三班小王' && p.v === 1), '同学看得到,带着访客记号');
  await sleep(60); assert.equal(a.of('in').at(-1).name, '同学'); assert.ok(!a.raw.includes('王小明')); a.ws.close(); b.ws.close(); m.ws.close(); await sleep(120);
  const one = async (name) => { const v = await visit({ name }); const n = v.first.me.name; v.ws.close(); await sleep(40); return n; };
  for (const bad of ['站长', '站 长', 'ADMIN', '同学', '管理员小李', '加q123456789', 'www.x.com', '   ', '<>', '\u200b\u200b', null, '访客7']) assert.match(await one(bad), /^访客\d+$/, JSON.stringify(bad));
  assert.equal(await one('王小明'), '王小明2', '不能和有码的人重名'); assert.equal(await one('<b>小李</b>'), 'b 小李 b'); assert.equal([...await one('一二三四五六七八九十甲乙丙丁')].length, 12); assert.equal(await one('小王😀'), '小王😀');
});
test('访客断线重连还是原来的名字,别人冒领不了', async () => {
  const a = await visit({ name: '阿泽' }), again = await visit({ name: '阿泽', back: a.first.key }); assert.equal(again.first.me.name, '阿泽'); await until(() => a.closed, 2000, '旧的让位');
  const c = await visit({ name: '阿泽', back: String(again.first.me.id) }); assert.equal(c.first.me.name, '阿泽2'); assert.equal(again.closed, undefined); assert.ok(!c.raw.includes(again.first.key)); again.ws.close(); c.ws.close(); await sleep(100);
});
test('有码的人可以设一个给访客看的名字;不设就是“同学”,设的时候也不能冒充', async () => {
  const v = await visit({ name: '看客' }), m = await join(s, ming.code); await sleep(60); assert.equal(v.of('in').at(-1).name, '同学');
  assert.equal((await ming.api('/api/my/show', { name: '阿明' })).data.me.show, '阿明'); await until(() => v.of('name').some((x) => x.name === '阿明' && x.id === m.hello.id), 2000, '当场换');
  assert.equal((await hong.api('/api/my/show', { name: '阿明' })).status, 409); assert.equal((await hong.api('/api/my/show', { name: '王小明' })).status, 409); assert.equal((await hong.api('/api/my/show', { name: '站长' })).status, 400); assert.equal((await boss('/api/my/show', { name: '站长' })).status, 200); assert.equal((await no('/api/my/show', { name: 'x' })).status, 401);
  const w = await visit({ name: '阿明' }); assert.equal(w.first.me.name, '阿明2'); assert.ok(w.first.players.some((p) => p.name === '阿明')); assert.ok(!(v.raw + w.raw).includes('王小明'));
  await ming.api('/api/my/show', { name: '' }); await until(() => v.of('name').at(-1).name === '同学', 2000, '改回同学'); for (const x of [v, w, m]) x.ws.close(); await sleep(100);
});
test('访客挤不掉同学,同学满了也不占访客的;满了给个准信', async () => {
  const net = (n) => ({ 'x-forwarded-for': `8.8.8.${n}` });
  const a = await Promise.all([1, 1, 1].map((n) => visit({}, net(n)))); assert.ok(a.every((x) => x.first.t === 'welcome'));
  const b = await visit({}, net(1)); assert.equal(b.first.t, 'denied'); await until(() => b.closed, 2000, '断开'); assert.equal(b.closed, 4010, '同一个网络最多 3 个');
  const c = await visit({}, net(2)); assert.equal(c.first.t, 'welcome'); const d = await visit({}, net(3)); assert.equal(d.first.t, 'denied');
  const in1 = await join(s, ming.code), in2 = await join(s, hong.code), in3 = await join(s, s.owner); assert.ok(in1.hello && in2.hello && in3.hello, '同学照样进');
  for (const x of [...a, c, in1, in2, in3]) x.ws.close(); await sleep(100);
});
test('同一个网络刷得太凶会被拦一会儿,同学不受影响', async () => {
  const bad = s.as('', '7.7.7.7'); let last; for (let i = 0; i < 620; i++) { last = await bad('/api/stats'); if (last.status !== 200) break; }
  assert.equal(last.status, 429); assert.equal((await s.as(ming.code, '7.7.7.7')('/api/me')).status, 200); assert.equal((await s.as('', '7.7.8.8')('/api/stats')).status, 200);
});
test('访客的下载额度:用完就停,有码的人照下', async () => {
  const q = await start({ data: tmp('vq'), assets, port: 8142, env: { VISITOR_DAY_GB: 0.000002 } });
  try {
    const u = async (code, a) => { const sc = (await q.as(code)('/api/scene')).data; return (await q.as(code)(sc.assets[a].url)).status; };
    assert.equal(await u('', 'hi'), 200); assert.equal(await u('', 'hi'), 429); assert.equal(await u(q.owner, 'hi'), 200);
  } finally { await q.stop(); }
});
test('站长关掉访客,就回到什么都要码', async () => {
  const q = await start({ data: tmp('voff'), assets, port: 8143, env: { VISITORS: 'off' } });
  try {
    for (const u of ['/api/scene', '/api/records', '/api/worlds', '/api/worlds/main/play', '/api/stats']) assert.equal((await q.as('')(u)).status, 401, u);
    assert.match(await (await fetch(`${q.base}/`)).text(), /data-open="0"/); assert.match(await (await fetch(`${s.base}/`)).text(), /data-open="1"/);
    const v = await new Promise((ok) => { const ws = new WebSocket(`ws://localhost:8143/ws`); ws.on('open', () => ws.send('{"t":"join","v":1}')); ws.on('close', ok); }); assert.equal(v, 4001);
  } finally { await q.stop(); }
});
