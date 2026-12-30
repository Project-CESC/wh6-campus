import test from 'node:test';
import assert from 'node:assert/strict';
import { tinyCampus } from './fixture.js';
import { ROOT, start, tmp, until, sleep } from './helpers.js';
import { open } from './browser.js';

const s = await start({ data: tmp('ce'), assets: await tinyCampus(tmp('assets')), port: 8113 });
const boss = s.as(s.owner);
const code = (await boss('/api/users', { names: ['小明'], role: 'editor' })).data.made[0].code;
// 站长已经挪过一盏灯
const lamps = (await boss('/api/objects?object=lamp')).data.objects;
const old = (await boss('/api/edits', { kind: 'move', targets: [{ type: 'object', ...lamps[4] }], pivot: [12, 30, 0], move: [0, 2, 0], view: { x: 0, y: 0 } })).data.rec;
const p = await open({ base: s.base, code });
const st = () => p.studio.state;
test.after(async () => { await s.stop(); p.close(); });

test('进场:码从地址栏拿掉,站长改过的已经摆好', async () => {
  assert.equal(p.w.location.hash, '');
  assert.match(p.cookie, /^wh6=/);
  assert.equal(p.w.localStorage.getItem('code'), null, '码不留在浏览器里');
  await until(() => st().edits.length === 1, 3000, '读到改动');
  const m = st().edits[0].meshes[0];
  m.updateMatrixWorld(true);
  assert.ok(Math.abs(m.matrix.elements[14] - -32) < 0.01, `灯在 y=32,实际 ${-m.matrix.elements[14]}`);
});

test('共建的人看不到审核和成员,能在画面里点中东西、挪动、提交', async () => {
  await p.click('批注/改', p.$('#tools'));
  await until(() => /楼栋/.test(p.text()), 2000, '面板');
  assert.ok(!/审核|成员/.test(p.$('#studio nav').textContent));
  await p.click('动手改');
  await p.look(0, 22, 0.4, 0, 0.05); // 正对第三盏灯
  p.tap();
  assert.ok(st().sel, '点中了');
  assert.equal(st().sel.elements[0].tag, 'lamp');
  await p.click('↑ 远');
  await p.click('抬高');
  await p.click('完成');
  await until(() => st().edits.some((e) => e.rec.pstatus === 'draft'), 4000, '存成草稿');
  assert.match(p.text(), /草稿只有你自己看得见/);
  assert.equal((await boss('/api/records')).data.queue.length, 0);
  await p.click('提交 1 处改动');
  await until(async () => (await boss('/api/records')).data.queue.length === 1, 3000, '进队列');
  await until(() => /等站长审/.test(p.text()), 2000, '标成等审');
  const q = (await boss('/api/records')).data.queue[0];
  assert.deepEqual(q.state.move, [0, 0.25, 0.25]);
  assert.ok(q.state.before && q.state.after, '改前改后都有图');
});

test('被退回看得到原因,接着改再交,通过后不会叠出两份', async () => {
  let q = (await boss('/api/records')).data.queue[0];
  await boss(`/api/proposals/${q.id}`, { act: 'reject', reply: '再高一点' });
  await until(() => /站长说:再高一点/.test(p.text()), 3000, '原因');
  await p.click('继续改');
  await p.click('抬高');
  await p.click('完成');
  await until(() => st().edits.some((e) => e.rec.pstatus === 'draft'), 4000, '又成草稿');
  await p.click('提交 1 处改动');
  q = await until(async () => (await boss('/api/records')).data.queue[0], 3000, '再进队列');
  await boss(`/api/proposals/${q.id}`, { act: 'approve' });
  await until(() => st().edits.length === 2 && st().edits.every((e) => e.rec.id && !e.rec.pid), 3000, '变成生效');
  await sleep(200);
  const drawn = []; p.scene.traverse((o) => { if (o.userData.rt) drawn.push(o); });
  assert.equal(drawn.length, 2, '场景里两处改动各一份');
});

test('别人那边一通过、一退回,这边不用刷新', async () => {
  await boss('/api/edits', { rec: old.id, move: [0, 6, 0] });
  await until(() => st().edits.find((e) => e.rec.id === old.id)?.rec.move[1] === 6, 2000, '跟上');
  await boss(`/api/records/${old.id}/rollback`, { rev: 0 });
  await until(() => st().edits.length === 1, 2000, '撤掉');
});

test('不要的草稿:场景里也跟着没了;认领楼栋', async () => {
  await p.click('动手改');
  p.$('#studio select').value = 'box';
  p.$('#studio select').onchange();
  await p.look(0, 5, 3, 0, -0.4);
  p.tap();
  await until(() => st().edits.some((e) => e.rec.pid), 4000, '草稿');
  await p.click('完成');
  await sleep(700);
  await p.sure('不要了');
  await until(() => st().edits.length === 1, 3000, '没了');
  assert.equal((await s.as(code)('/api/records')).data.mine.length, 0);
  await p.click('楼栋');
  const card = await until(() => p.$$('#studio section').find((x) => /国际楼/.test(x.textContent)), 3000, '国际楼');
  await p.click('展开', card);
  const open2 = await until(() => p.$$('#studio section').find((x) => /国际楼/.test(x.textContent) && /我来弄/.test(x.textContent)), 3000, '展开');
  assert.match(open2.textContent, /认领之后才能传/);
  await p.click('我来弄', open2);
  await until(() => /你在弄/.test(p.text()) && /传改好的/.test(p.text()), 3000, '认领到');
});

test('服务器重启后自己重连', async () => {
  const { child } = s;
  child.kill('SIGTERM');
  await until(() => p.said.some((t) => /正在重连/.test(t)), 5000, '断了');
  const { spawn } = await import('node:child_process');
  const again = spawn(process.execPath, child.spawnargs.slice(1), { cwd: ROOT, env: { ...process.env, DATA_DIR: s.data, ASSETS_DIR: s.assets, PORT: 8113 }, stdio: 'ignore' });
  s.child = again;
  s.stop = () => new Promise((r) => { again.on('exit', r); again.kill(); });
  await until(() => p.said.some((t) => /连上了/.test(t)), 15000, '重连');
});

test('整个过程没有报错', () => assert.deepEqual(p.errors, []));
