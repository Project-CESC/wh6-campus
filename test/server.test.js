import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import sharp from 'sharp';
import { tinyCampus } from './fixture.js';
import { start, join, tmp, until, sleep } from './helpers.js';

const assets = await tinyCampus(tmp('assets')), data = tmp('data'), source = tmp('src');
fs.writeFileSync(path.join(source, 'area_north.py'), 'def guoji():\n    G = Geo()\n    H = 32\n    obj("guoji", G)\n');
fs.writeFileSync(path.join(source, 'all.tar.gz'), 'x');
const env = { SOURCE_DIR: source, TRUST_PROXY: '1', ICP: '京ICP备00000000号-1' };
let s = await start({ data, assets, port: 8111, env });
const boss = s.as(s.owner);
const made = (await boss('/api/users', { names: ['小明', '小红', '小刚'], role: 'editor' })).data.made;
const [ming, hong, gang] = made.map((m) => s.as(m.code));
const look = s.as((await boss('/api/users', { names: ['游客'], role: 'guest' })).data.made[0].code);
const jpg = `data:image/jpeg;base64,${(await sharp({ create: { width: 20, height: 20, channels: 3, background: '#123' } }).jpeg().toBuffer()).toString('base64')}`;
const lamp = { kind: 'add', item: 'lamp', pivot: [1, 2, 0], text: '加盏灯', view: { x: 0, y: 0 } };
test.after(() => s.stop());

test('没有码什么都拿不到,网页本身能开', async () => {
  const no = s.as('');
  for (const u of ['/api/me', '/api/parts', '/api/img/a.jpg', '/api/source', '/api/worlds/W1/play', '/api/my/agent', '/api/users', '/a/model/m1-000000000000.hi.glb']) assert.equal((await no(u)).status, 401, u);
  const html = await (await fetch(`${s.base}/`)).text();
  assert.match(html, /京ICP备00000000号-1/);
  assert.ok(html.indexOf('importmap') > 0 && !/modulepreload|type="module"/.test(html.slice(0, html.indexOf('importmap'))), 'importmap 前面不能有别的模块,不然有的浏览器不认它,进不了校园');
  assert.match(html, /beian\.miit\.gov\.cn/);
  assert.equal((await fetch(`${s.base}/ai.md`)).status, 200);
  for (const u of ['/server/server.js', '/..%2fpackage.json', '/data/users.json', '/%2e%2e/%2e%2e/etc/passwd', '/assets/world.json']) assert.equal((await fetch(s.base + u)).status, 404, u);
});

test('别人乱试码,不连累同一出口下拿着对的码的人', async () => {
  const bad = s.as('wrong-code', '9.9.9.9'), good = s.as(made[0].code, '9.9.9.9');
  let last;
  for (let i = 0; i < 25; i++) last = await bad('/api/me');
  assert.equal(last.status, 429);
  assert.equal((await good('/api/me')).data.me.name, '小明');
  assert.equal((await s.as('wrong-code', '8.8.8.8')('/api/me')).status, 401);
  // 自己在前面塞假的来路没用:只认最后一段
  assert.equal((await s.as('wrong-code', '1.2.3.4, 9.9.9.9')('/api/me')).status, 429);
});

test('码文件里没有明码', () => {
  const raw = fs.readFileSync(path.join(data, 'users.json'), 'utf8');
  for (const m of made) assert.ok(!raw.includes(m.code) && !raw.includes(m.code.replaceAll('-', '')));
});

test('草稿 → 提交 → 通过 → 改 → 退回某版,一路谁看得见都对', async () => {
  const a = await join(s, made[0].code), b = await join(s, made[1].code), o = await join(s, s.owner);
  const p = (await ming('/api/edits', lamp)).data.proposal;
  assert.equal(p.status, 'draft');
  assert.equal((await hong('/api/records')).data.records.length, 0);
  assert.equal((await boss('/api/records')).data.queue.length, 0);
  await ming('/api/proposals/send', {});
  const q = (await boss('/api/records')).data.queue;
  assert.equal(q.length, 1); assert.equal(q[0].name, '小明');
  assert.equal((await hong('/api/records')).data.records.length, 0, '没审之前别人看不见');
  assert.equal((await hong(`/api/proposals/${p.id}`, { act: 'approve' })).status, 403);
  assert.equal((await ming(`/api/proposals/${p.id}`, { act: 'approve' })).status, 403);
  const rec = (await boss(`/api/proposals/${p.id}`, { act: 'approve' })).data.rec;
  assert.equal(rec.author, '小明');
  await until(() => b.of('rec').length, 2000, '别人立刻收到');
  assert.equal(a.of('mine')[0].proposal.status, 'approved');
  assert.ok(o.of('queue').length >= 1);

  // 小红改小明的灯:要审;通过后是第 2 版
  const p2 = (await hong('/api/edits', { rec: rec.id, move: [5, 0, 0], send: true })).data.proposal;
  assert.deepEqual((await ming('/api/records')).data.records[0].move, [0, 0, 0]);
  await boss(`/api/proposals/${p2.id}`, { act: 'approve' });
  let now = (await ming('/api/records')).data.records[0];
  assert.deepEqual([now.move[0], now.rev], [5, 2]);
  const h = (await ming(`/api/records/${rec.id}/history`)).data;
  assert.deepEqual(h.revs.map((r) => [r.rev, r.name, r.ok]), [[1, '小明', '站长'], [2, '小红', '站长']]);

  assert.equal((await ming(`/api/records/${rec.id}/rollback`, { rev: 1 })).status, 403);
  await boss(`/api/records/${rec.id}/rollback`, { rev: 1 });
  now = (await ming('/api/records')).data.records[0];
  assert.deepEqual([now.move[0], now.rev], [0, 3]);
  await boss(`/api/records/${rec.id}/rollback`, { rev: 0 });
  assert.equal((await ming('/api/records')).data.records.length, 0);
  assert.equal((await boss('/api/records')).data.trash.length, 1);
  await boss(`/api/records/${rec.id}/rollback`, { rev: 2 });
  assert.equal((await ming('/api/records')).data.records[0].move[0], 5);
  for (const c of [a, b, o]) c.ws.close();
});

test('退回带原因;改了要重新交;撞车有提醒', async () => {
  const p = (await ming('/api/edits', { ...lamp, send: true })).data.proposal;
  await boss(`/api/proposals/${p.id}`, { act: 'reject', reply: '这里没有灯' });
  let m = (await ming('/api/records')).data.mine.find((x) => x.id === p.id);
  assert.deepEqual([m.status, m.reply], ['rejected', '这里没有灯']);
  await ming('/api/edits', { pid: p.id, pivot: [3, 3, 0] });
  m = (await ming('/api/records')).data.mine.find((x) => x.id === p.id);
  assert.equal(m.status, 'draft');
  assert.equal((await boss(`/api/proposals/${p.id}`, { act: 'approve' })).status, 409, '草稿不能直接通过');
  assert.equal((await hong('/api/edits', { pid: p.id, move: [1, 0, 0] })).status, 403, '不能动别人的草稿');
  await ming(`/api/proposals/${p.id}`, { act: 'discard' });

  // 两个人改同一扇窗
  const w = (await ming('/api/objects?part=guoji&object=win_w')).data.objects[0];
  assert.ok(w, '小件按楼归好了');
  const e = { kind: 'move', targets: [{ type: 'object', ...w }], pivot: w.center, send: true };
  const p1 = (await ming('/api/edits', { ...e, move: [1, 0, 0] })).data.proposal, p2 = (await hong('/api/edits', { ...e, move: [0, 0, 1] })).data.proposal;
  await boss(`/api/proposals/${p1.id}`, { act: 'approve' });
  const r = await boss(`/api/proposals/${p2.id}`, { act: 'approve' });
  assert.equal(r.status, 409); assert.match(r.data.error, /同一样东西/);
  await boss(`/api/proposals/${p2.id}`, { act: 'reject' });

  // 提交之后原来那处又变了
  const rec = (await boss('/api/records')).data.records.find((x) => x.targets?.length);
  const p3 = (await hong('/api/edits', { rec: rec.id, rot: 30, send: true })).data.proposal;
  await boss('/api/edits', { rec: rec.id, rot: 10 });
  assert.equal((await boss(`/api/proposals/${p3.id}`, { act: 'approve' })).status, 409);
  assert.equal((await boss(`/api/proposals/${p3.id}`, { act: 'approve', force: true })).data.rec.rot, 30);
});

test('批注大家可见,只有本人和站长能动;图片要码', async () => {
  const n = (await ming('/api/records', { type: 'note', text: '台阶少一级<script>', images: [jpg], shot: jpg, point: [1, 2, 3] })).data;
  assert.equal((await hong('/api/records')).data.records.find((r) => r.id === n.id).text, '台阶少一级<script>');
  assert.equal((await hong('/api/records', { id: n.id, status: 'deleted' })).status, 403);
  assert.equal((await hong(`/api/img/${n.images[0]}`)).status, 200);
  assert.equal((await s.as('')(`/api/img/${n.images[0]}`)).status, 401);
  assert.equal((await ming('/api/records', { id: n.id, status: 'done' })).data.status, 'done');
  assert.equal((await look('/api/records', { type: 'note', text: '我来看看' })).status, 200);
  assert.equal((await look('/api/edits', lamp)).status, 403);
  assert.equal((await ming('/api/records', { type: 'note', text: 'x', images: ['data:image/jpeg;base64,PHNjcmlwdD4='] })).data.images.length, 0, '不是图片的不收');
});

test('成员只有站长能管;停用、换码立刻生效', async () => {
  assert.equal((await ming('/api/users')).status, 403);
  assert.equal((await ming('/api/users', { names: ['黑客'], role: 'owner' })).status, 403);
  const c = await join(s, made[2].code), id = c.hello.me.id;
  await boss(`/api/users/${id}`, { disabled: true });
  await until(() => c.closed, 2000, '被请出去');
  assert.equal((await gang('/api/me')).status, 401);
  const fresh = (await boss(`/api/users/${id}`, { act: 'recode' })).data.code;
  assert.equal((await s.as(fresh)('/api/me')).data.me.name, '小刚');
  assert.equal((await gang('/api/me')).status, 401, '旧码作废');
  assert.equal((await boss('/api/users/u1', { role: 'editor' })).status, 409, '不能把最后一个站长撤了');
});

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
test('楼栋:认领、下载、改、上传、预览、通过、换回', async () => {
  assert.equal((await ming('/api/parts/guoji/claim', { act: 'claim' })).status, 200);
  assert.equal((await hong('/api/parts/guoji/claim', { act: 'claim' })).status, 409);
  assert.equal((await hong('/api/parts/guoji/claim', { act: 'release' })).status, 403);
  assert.equal((await look('/api/parts/guoji/download')).status, 403);
  const glb = (await ming('/api/parts/guoji/download')).data;
  const doc = await io.readBinary(glb);
  const names = doc.getRoot().listScenes()[0].listChildren().map((n) => n.getName());
  assert.ok(names.includes('guoji') && names.filter((n) => n.startsWith('win_w')).length === 12 && !names.includes('shiyan') && !names.some((n) => n.startsWith('lamp')), names.join());
  assert.ok(!doc.getRoot().listExtensionsUsed().length, '下载的是普通 GLB');
  assert.equal((await hong('/api/parts/guoji/upload', glb)).status, 409, '没认领不能传');

  const node = doc.getRoot().listNodes().find((n) => n.getName() === 'guoji');
  node.setScale(node.getScale().map((v, i) => v * (i === 1 ? 1.05 : 1)));
  const better = await io.writeBinary(doc);
  const up = await ming(`/api/parts/guoji/upload?note=${encodeURIComponent('楼高按照片调高')}`, better);
  assert.equal(up.status, 200, JSON.stringify(up.data));
  const id = up.data.item.id;
  assert.equal((await ming('/api/scene')).data.replaced.length, 0);
  assert.equal((await hong(`/api/models/${id}/preview`)).status, 403);
  const url = up.data.item.url.lo;
  assert.equal((await hong(url)).status, 403, '没审过的文件别人也下不到');
  assert.equal((await ming(url)).status, 200);
  assert.equal((await boss(`/api/models/${id}/preview`)).data.nodes.length, 13);
  assert.equal((await ming(`/api/models/${id}`, { act: 'approve' })).status, 403);
  const w = await join(s, made[1].code);
  await boss(`/api/models/${id}`, { act: 'approve' });
  await until(() => w.of('scene').length, 2000, '通知大家刷新');
  w.ws.close();
  assert.equal((await hong('/api/scene')).data.replaced[0].id, id);
  const web = await io.readBinary((await hong(url)).data);
  assert.ok(web.getRoot().listExtensionsUsed().some((e) => /meshopt/.test(e.extensionName)));
  // 第二版,然后换回第一版、换回原版
  const id2 = (await ming('/api/parts/guoji/upload', better)).data.item.id;
  await boss(`/api/models/${id2}`, { act: 'approve' });
  assert.equal((await hong('/api/scene')).data.replaced[0].id, id2);
  assert.equal((await hong('/api/parts/guoji/live', { model: id })).status, 403);
  await boss('/api/parts/guoji/live', { model: id });
  assert.equal((await hong('/api/scene')).data.replaced[0].id, id);
  await boss('/api/parts/guoji/live', { model: 0 });
  assert.equal((await hong('/api/scene')).data.replaced.length, 0);
  await boss('/api/parts/guoji/live', { model: id });
});

test('坏文件都挡住,而且说人话', async () => {
  const good = (await ming('/api/parts/guoji/download?base=1')).data;
  const tweak = (fn) => { // 改 GLB 目录里的 JSON 再拼回去
    const b = Buffer.from(good), n = b.readUInt32LE(12), j = JSON.parse(b.toString('utf8', 20, 20 + n));
    fn(j);
    let t = JSON.stringify(j); while (Buffer.byteLength(t) % 4) t += ' ';
    const jb = Buffer.from(t), rest = b.subarray(20 + n), out = Buffer.alloc(20 + jb.length + rest.length);
    b.copy(out, 0, 0, 20); out.writeUInt32LE(out.length, 8); out.writeUInt32LE(jb.length, 12); jb.copy(out, 20); rest.copy(out, 20 + jb.length);
    return new Uint8Array(out);
  };
  const cases = [
    ['不是 GLB', new TextEncoder().encode('hello '.repeat(20)), /不是 GLB/],
    ['截断', good.slice(0, good.length - 500), /不完整/],
    ['外链贴图', tweak((j) => { delete j.images[0].bufferView; j.images[0].uri = 'http://169.254.169.254/x.png'; }), /打包在文件里/],
    ['读本机文件', tweak((j) => { j.buffers[0].uri = '../../users.json'; }), /打包在文件里/],
    ['Draco', tweak((j) => { j.extensionsUsed = ['KHR_draco_mesh_compression']; }), /Draco/],
    ['内存炸弹', tweak((j) => { j.accessors.push({ componentType: 5126, count: 2e9, type: 'VEC3' }); }), /太大/],
    ['挪了原点', tweak((j) => { for (const n of j.nodes) n.translation = [(n.translation?.[0] || 0) + 100, 0, 0]; }), /位置不对/],
    ['单位错了', tweak((j) => { for (const n of j.nodes) if (n.mesh !== undefined) n.scale = [100, 100, 100]; }), /单位|位置不对/],
    ['越界索引', tweak((j) => { j.accessors[0].count = 9999; }), /有错|打不开/],
  ];
  for (const [name, file, want] of cases) {
    const r = await ming('/api/parts/guoji/upload', file);
    assert.equal(r.status, 422, `${name}: ${r.status} ${JSON.stringify(r.data)}`);
    assert.match(r.data.error, want, name);
  }
  assert.equal(fs.readdirSync(path.join(data, 'tmp')).length, 0, '临时文件收拾干净');
  assert.equal((await ming('/api/parts/nope/upload', good)).status, 404);
});

test('AI 码:记在本人名下、永远要审、发不了码', async () => {
  const code = (await ming('/api/my/agent', {})).data.code, ai = s.as(code);
  assert.match(code, /^ai-/);
  const p = (await ai('/api/edits', { ...lamp, send: true })).data.proposal;
  assert.deepEqual([p.name, p.agent, p.status], ['小明的AI', true, 'pending']);
  assert.ok((await ming('/api/records')).data.mine.some((x) => x.id === p.id), '本人看得到 AI 交的');
  assert.equal((await ai(`/api/proposals/${p.id}`, { act: 'approve' })).status, 403);
  assert.equal((await ai('/api/my/agent', {})).status, 403);
  await assert.rejects(join(s, code), /AI 的码不能进场/);
  // 站长的 AI 也没有站长权限
  const bossAi = s.as((await boss('/api/my/agent', {})).data.code);
  assert.equal((await bossAi('/api/users')).status, 403);
  assert.equal((await bossAi('/api/edits', lamp)).data.proposal.status, 'draft');
  let limited = 0;
  for (let i = 0; i < 50; i++) if ((await ai("/api/edits", lamp)).status === 429) limited++;
  assert.ok(limited >= 5, 'AI 写太快会被拦');
  await ming('/api/my/agent', { off: true });
  assert.equal((await ai('/api/me')).status, 401);
});

test('脚本只存不跑,可疑的行标出来', async () => {
  const flag = path.join(tmp('flag'), 'ran');
  const files = { 'area_north.py': `import subprocess\nopen(${JSON.stringify(flag)}, "w")\ndef guoji():\n    G = Geo()\n    H = 33.5\n    obj("guoji", G)\n` };
  const r = await ming('/api/parts/guoji/script', { files, text: '楼高改成 33.5,依据照片', images: [jpg, jpg] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.item.risky.length, 2);
  const d = (await boss(`/api/models/${r.data.item.id}/diff`)).data.files[0];
  assert.ok(d.lines.includes('-    H = 32') && d.lines.includes('+    H = 33.5'));
  assert.equal((await hong(`/api/models/${r.data.item.id}/diff`)).status, 403);
  await boss(`/api/models/${r.data.item.id}`, { act: 'approve' });
  assert.ok(!fs.existsSync(flag));
  for (const bad of [{ '../x.py': 'a' }, { 'a.sh': 'a' }]) assert.equal((await ming('/api/parts/guoji/script', { files: bad, text: '试试看能不能', images: [jpg, jpg] })).status, 400);
  assert.equal((await ming('/api/parts/guoji/script', { files, text: '没有配图不收' })).status, 400);
});

test('联机:别的网站连不上来,聊天、走动照常', async () => {
  await assert.rejects(join(s, made[0].code, { Origin: 'http://evil.example' }));
  await assert.rejects(join(s, 'nope'), /码不对/);
  const a = await join(s, made[0].code), b = await join(s, made[1].code);
  a.send({ t: 'chat', text: '你好<b>' });
  a.send({ t: 'state', x: 5, y: 6, a: 1, v: 2 });
  await until(() => b.of('chat').length && b.of('s').some((m) => m.p.some((r) => r[0] === a.hello.id && Math.abs(r[1] - 5) < 0.01 && Math.abs(r[2] - 6) < 0.01 && Math.abs(r[3] - 1) < 0.02 && r[4] === 2)), 2000, '消息');
  assert.equal(b.of('chat')[0].name, '小明');
  assert.ok(!b.of('chat')[0].text.includes('<'));
  const quiet = b.of('s').length;
  await sleep(500);
  assert.equal(b.of('s').length, quiet, '没人动就不发');
  a.ws.close(); await until(() => b.of('out').length, 2000, '离开');
  b.ws.close();
});

test('重启后全都在;坏数据文件不覆盖', async () => {
  const before = (await ming('/api/records')).data, parts = (await ming('/api/parts')).data;
  await s.stop();
  s = await start({ data, assets, port: 8111, env });
  const again = s.as(made[0].code);
  assert.deepEqual((await again('/api/records')).data, before);
  const p2 = (await again('/api/parts')).data;
  assert.deepEqual(p2.items, parts.items); assert.deepEqual(p2.parts, parts.parts);
  assert.equal((await again('/api/scene')).data.replaced.length, 1);
  const d2 = tmp('broken');
  fs.writeFileSync(path.join(d2, 'records.json'), '{"seq":');
  await assert.rejects(start({ data: d2, assets, port: 8112 }), /读不出来/);
  assert.equal(fs.readFileSync(path.join(d2, 'records.json'), 'utf8'), '{"seq":');
  // 做到一半被强行断电
  await Promise.all(Array.from({ length: 30 }, () => again('/api/records', { type: 'note', text: 'x' })).concat(sleep(30).then(() => s.child.kill('SIGKILL'))).map((p) => p.catch(() => {})));
  JSON.parse(fs.readFileSync(path.join(data, 'records.json'), 'utf8'));
  s = await start({ data, assets, port: 8111, env });
  assert.equal((await s.as(made[0].code)('/api/me')).status, 200);
});
