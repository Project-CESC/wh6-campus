// 有码的人:在设置里给自己起个对外的名字;进去以后看得出谁是访客。
import test from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { tinyCampus } from './fixture.js';
import { start, tmp, until } from './helpers.js';
import { open } from './browser.js';

const s = await start({ data: tmp('names'), assets: await tinyCampus(tmp('assets')), port: 8148 }), boss = s.as(s.owner);
const code = (await boss('/api/users', { names: ['王小明'], role: 'editor' })).data.made[0].code;
const p = await open({ base: s.base, code, enter: false }); test.after(async () => { await s.stop(); setTimeout(() => process.exit(), 300).unref(); });
const button = (t) => p.$$('#title button').find((b) => b.textContent.startsWith(t));

test('设置里填对外的名字,记得住,冒充的不收', async () => {
  button('设置').click(); const box = p.$('#show'); assert.equal(box.value, ''); box.value = '站长'; button('记下').click(); await until(() => /用不了/.test(p.$('#title .sheet-s').textContent), 3000, '拦住');
  box.value = '阿明'; button('记下').click(); await until(() => /看到你叫“阿明”/.test(p.$('#title .sheet-s').textContent), 3000, '记下'); assert.equal((await s.as(code)('/api/me')).data.me.show, '阿明');
});
test('进去不用再填名字;访客来了,名字后面带着(访客)', async () => {
  button('‹ 返回').click(); p.$$('#title nav button')[0].click(); const C = await until(() => p.w.__campus?.studio && p.w.__campus, 60000, `进场 ${p.errors.join()}`); assert.notEqual(p.title(), 'name');
  const ws = new WebSocket('ws://localhost:8148/ws'), got = []; ws.on('message', (d, bin) => bin || got.push(JSON.parse(d))); ws.on('open', () => ws.send(JSON.stringify({ t: 'join', v: 1, name: '小丽' })));
  await until(() => p.said.includes('小丽(访客) 来了'), 4000, '看得出是访客'); assert.deepEqual(got.find((m) => m.t === 'welcome').players.map((x) => x.name).sort(), ['小丽', '阿明'].sort()); await until(() => /小丽\(访客\)/.test(p.$('#info').textContent), 5000, '左上角'); ws.close(); C.renderer.setAnimationLoop(null);
});
