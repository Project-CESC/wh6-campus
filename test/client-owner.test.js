import test from 'node:test';
import assert from 'node:assert/strict';
import { tinyCampus } from './fixture.js';
import { start, tmp, until, sleep } from './helpers.js';
import { open } from './browser.js';
import WebSocket from 'ws';

const s = await start({ data: tmp('co'), assets: await tinyCampus(tmp('assets')), port: 8114 });
const boss = s.as(s.owner);
const code = (await boss('/api/users', { names: ['小明'], role: 'editor' })).data.made[0].code;
const ming = s.as(code), ai = s.as((await ming('/api/my/agent', {})).data.code);
const lamps = (await ming('/api/objects?object=lamp')).data.objects;
const base = (await boss('/api/edits', { kind: 'move', targets: [{ type: 'object', ...lamps[0] }], pivot: [-12, 30, 0], move: [0, 1, 0], view: { x: 0, y: 0 } })).data.rec;
await ming('/api/edits', { rec: base.id, move: [0, 7, 0], text: '挪远一点', send: true });
await ai('/api/edits', { kind: 'add', item: 'box', pivot: [0, 20, 0], scale: [2, 2, 2], text: '加个台子', view: { x: 0, y: 10 }, send: true });
// 小明交了两版国际楼,第一版已经换上
await ming('/api/parts/guoji/claim', { act: 'claim' });
const glb = (await ming('/api/parts/guoji/download')).data;
const v1 = (await ming('/api/parts/guoji/upload?note=v1', glb)).data.item;
await boss(`/api/models/${v1.id}`, { act: 'approve' });
const v2 = (await ming('/api/parts/guoji/upload?note=v2', glb)).data.item;
const p = await open({ base: s.base, code: s.owner, search: `?preview=${v2.id}` });
const st = () => p.studio.state;
test.after(async () => { await s.stop(); p.close(); });
const drawn = () => { const l = []; p.scene.traverse((o) => { if (o.userData.rt) l.push(o); }); return l; };

test('换上的楼顶替了原来的,没有叠两份,小件也还能点', async () => {
  let n = 0, win = 0;
  p.scene.traverse((o) => { if (!o.isMesh) return; if (o.userData.tag === 'guoji') n++; if (o.userData.tag === 'win_w') win += o.isInstancedMesh ? o.count : 1; });
  assert.deepEqual([n, win], [1, 12]);
  const box = p.w.__campus.scene.getObjectByProperty ? st().resolve({ type: 'object', object: 'lamp', center: lamps[1].center, size: lamps[1].size }) : null;
  assert.ok(box, '接口给的坐标,网页里对得上');
});

test('预览条和审核按钮', async () => {
  await until(() => /正在预览 小明 改的“国际楼”/.test(p.$('#banner').textContent), 3000, '预览条');
  await until(() => /批注\/改 \(3\)/.test(p.$('#btnStudio').textContent), 3000, `待审数:${p.$('#btnStudio').textContent}`);
  await p.click('通过,换上', p.$('#banner'));
  await until(async () => (await boss('/api/parts')).data.parts.find((x) => x.id === 'guoji').live === v2.id, 3000, '换上第二版');
  assert.deepEqual(p.jumps.at(-1), ['search', '']);
});

test('审改动:去看改之后 → 看改之前 → 通过', async () => {
  await p.click('批注/改', p.$('#tools'));
  await p.click('审核');
  await until(() => p.$$('#studio article').length === 2, 3000, `两条待审 ${p.text()}`);
  assert.match(p.text(), /小明的AI · 新增 · 方块/);
  const card = () => p.$$('#studio article').find((x) => /挪远一点/.test(x.textContent));
  const z = () => drawn().filter((m) => m.userData.rt.rec.kind === 'move').map((m) => Math.round(-m.matrix.elements[14]));
  assert.deepEqual(z(), [31]);
  await p.click('去看改之后', card());
  assert.deepEqual(z(), [37], '预览时只剩改后的样子');
  await p.click('看改之前', card());
  assert.deepEqual(z(), [31]);
  await p.click('通过', card());
  await until(() => z().length === 1 && z()[0] === 37, 3000, '生效');
  const ai2 = p.$$('#studio article').find((x) => /加个台子/.test(x.textContent));
  ai2.querySelector('input').value = '这里没有台子';
  await p.click('退回', ai2);
  await until(async () => (await ming('/api/records')).data.mine.some((x) => x.reply === '这里没有台子'), 3000, '退回原因');
});

test('版本里退回上一版', async () => {
  await p.click('动手改');
  await until(() => p.$$('#studio nav button').some((b) => b.textContent === '审核'), 3000, '审完了,数字没了');
  await p.click('版本 2');
  await p.sure('退回这版');
  await until(async () => (await ming('/api/records')).data.records.find((r) => r.id === base.id).move[1] === 1, 3000, '退回');
});

test('站长自己改,直接生效', async () => {
  await p.look(0, 22, 0.4, 0, 0.05);
  p.tap();
  await p.click('→ 右');
  await p.click('完成');
  await until(async () => (await ming('/api/records')).data.records.length === 2, 3000, '大家看得到');
  await sleep(200);
  assert.equal(drawn().length, 2);
});

test('发码、停用', async () => {
  await p.click('成员');
  await until(() => p.$('#studio textarea'), 3000, '成员页');
  p.$('#studio textarea').value = '小红\n小刚、小明';
  await p.click('发码');
  await until(() => /#code=/.test(p.text()), 3000, '链接');
  const link = /小红:(\S+#code=(\S{14}))/.exec(p.$('#studio code').textContent);
  assert.equal((await s.as(link[2])('/api/me')).data.me.name, '小红');
  assert.ok(p.said.some((t) => /小明:已经有人/.test(t)));
  const row = p.$$('#studio article').find((x) => x.querySelector('header').textContent === '小红');
  await p.sure('停用', row);
  await until(async () => (await s.as(link[2])('/api/me')).status === 401, 3000, '停用');
});

test('来过的访客:点一下授权,变成成员', async () => {
  const v = await new Promise((ok, no) => { const ws = new WebSocket('ws://localhost:8114/ws'); ws.on('open', () => ws.send('{"t":"join","v":1,"name":"阿泽"}')); ws.on('message', (d, bin) => { if (!bin && JSON.parse(d).t === 'welcome') ok(ws); if (!bin && JSON.parse(d).t === 'granted') ws.granted = true; }); ws.on('error', no); });
  await p.click('楼栋'); await p.click('成员');
  const card = () => p.$$('#studio article').find((x) => /^阿泽 · 在线/.test(x.querySelector('header')?.textContent));
  await until(card, 3000, '名单里有他'); await p.click('授权', card());
  await until(() => v.granted, 3000, '当场通知'); await until(() => p.$$('#studio article header').some((x) => x.textContent === '阿泽'), 3000, '进了成员'); assert.ok(!card()); v.close();
});

test('全部放行:网页上开得了、关得掉', async () => {
  await p.click('楼栋'); await p.click('成员'); await until(() => /全部放行:关着/.test(p.text()), 3000, '默认关着');
  await p.sure('打开'); await until(() => /全部放行:开着/.test(p.text()), 3000, '开了'); await p.click('现在关掉'); await until(() => /全部放行:关着/.test(p.text()), 3000, '关了');
});

test('楼栋里换回原版', async () => {
  await p.click('楼栋');
  const card = () => p.$$('#studio section').find((x) => /^国际楼/.test(x.querySelector('header')?.textContent));
  await until(card, 3000, '国际楼');
  await p.click('展开', card());
  await p.sure('换回原版', await until(() => /换回原版/.test(card().textContent) && card(), 3000, '展开'));
  await until(async () => (await ming('/api/scene')).data.replaced.length === 0, 3000, '换回');
});

test('整个过程没有报错', () => assert.deepEqual(p.errors, []));
