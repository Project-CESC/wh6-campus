// 站长开着“全部放行”:网页从头到尾不提邀请码,起个名字就能开世界、聊天、改东西
import test from 'node:test';
import assert from 'node:assert/strict';
import { tinyCampus } from './fixture.js';
import { start, tmp, until } from './helpers.js';
import { open } from './browser.js';

const s = await start({ data: tmp('admit'), assets: await tinyCampus(tmp('assets')), port: 8149 }), boss = s.as(s.owner);
await boss('/api/guests/open', { on: true, role: 'editor', days: 1 });
const p = await open({ base: s.base, enter: false }), $ = p.$, tap = (t) => p.$$('#title button').find((b) => b.textContent.startsWith(t)).click(), send = (n) => { $('#nick').value = n; $('#title .name-s').dispatchEvent(new p.w.Event('submit', { cancelable: true })); };
test.after(async () => { await s.stop(); setTimeout(() => process.exit(), 300).unref(); });

test('菜单不提码;点创作工坊只问名字,填完就进去了', async () => {
  await until(() => /起个名字就能一起改/.test($('#title .menu-s').textContent), 3000, '说明'); assert.doesNotMatch($('#title .menu-s').textContent, /码/);
  tap('平行世界'); await until(() => /起个名字,就能看/.test($('#title .body').textContent), 3000, '平行世界'); assert.doesNotMatch($('#title .body').textContent, /码/); tap('‹ 返回');
  tap('设置'); assert.doesNotMatch($('#title .body').textContent, /码/); assert.match($('#title .body').textContent, /我是老成员/); tap('‹ 返回');
  tap('创作工坊'); assert.equal(p.title(), 'name'); send(''); await until(() => /先起个名字/.test($('#title .name-s .err').textContent), 3000, '空着不行'); send('站长'); await until(() => /用不了/.test($('#title .name-s .err').textContent), 3000, '冒充不行');
  send('小陈'); await until(() => p.title() === 'sheet' && $('#title .sheet-s h2').textContent === '创作工坊', 5000, '接着开工坊'); assert.ok((await boss('/api/users')).data.users.some((u) => u.name === '小陈' && u.role === 'editor'));
});
test('进校园直接就是成员,聊天和批注都不再问', async () => {
  tap('‹ 返回'); p.$$('#title nav button')[0].click(); const C = await until(() => p.w.__campus?.studio && p.w.__campus, 60000, `进场 ${p.errors.join()}`);
  $('#btnChat').click(); assert.equal($('#needcode'), null); assert.equal($('#chat').style.display, 'block'); C.renderer.setAnimationLoop(null);
});
