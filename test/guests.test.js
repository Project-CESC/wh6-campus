// 站长授权来过的访客:认浏览器不认名字;在线当场生效,不在线下次自动登录;换码、停用就失效
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import WebSocket from 'ws';
import { tinyCampus } from './fixture.js';
import { start, tmp, until, sleep } from './helpers.js';

const data = tmp('guests'); fs.mkdirSync(path.join(data, 'log'), { recursive: true });
const line = (by, name, act = 'in') => JSON.stringify({ at: '2026-12-30T12:43:01.842Z', act, by, name });
fs.writeFileSync(path.join(data, 'log', '2026-12.jsonl'), [line('v7', '访客 小河'), line('v8', '访客 小河'), line('v9', '访客 访客16'), line('u1', '站长'), '坏的一行'].join('\n'));
const s = await start({ data, assets: await tinyCampus(tmp('assets')), port: 8161 }), boss = s.as(s.owner);
test.after(() => s.stop());
const visit = (name, cookie) => new Promise((ok, no) => {
  const ws = new WebSocket(`ws://localhost:${s.port}/ws`, { headers: cookie ? { cookie } : {} }), c = { ws, got: [], cookie };
  ws.on('upgrade', (r) => { c.set = r.headers['set-cookie']?.[0]; c.cookie ??= c.set?.split(';')[0]; });
  ws.on('open', () => ws.send(JSON.stringify({ t: 'join', v: 1, name })));
  ws.on('message', (d, bin) => { if (bin) return; const m = JSON.parse(d); c.got.push(m); if (m.t === 'welcome') { c.me = m.me; ok(c); } }); ws.on('error', no);
});
const me = async (cookie) => { const r = await fetch(`${s.base}/api/me`, { headers: { cookie } }); return { status: r.status, set: r.headers.getSetCookie(), me: (await r.json()).me }; };
const list = async () => (await boss('/api/users')).data.guests;

test('来过的都在名单里,钥匙读不到也不外传', async () => {
  const a = await visit('阿泽'); assert.match(a.set, /^wh6v=[\w-]{43};.*HttpOnly; SameSite=Strict/);
  const l = await list(); assert.deepEqual(l.map((g) => [g.name, !!g.old, !!g.online, g.times]), [['阿泽', false, true, 1], ['小河', true, false, 2]]);
  assert.ok(!JSON.stringify(l).includes(a.cookie.slice(5))); assert.ok(!('hash' in l[0]));
  a.ws.close(); await sleep(60); const b = await visit('阿泽', a.cookie); assert.equal(b.set, undefined, '有钥匙就不再发'); assert.equal((await list())[0].times, 2); b.ws.close(); await sleep(60);
});
test('不在线:授权后下次打开自动登录;同名的别人不行', async () => {
  const a = await visit('小周'), fake = await visit('小周'); a.ws.close(); await sleep(60);
  assert.equal((await me(a.cookie)).status, 401);
  const id = (await list()).find((g) => g.name === '小周').id;
  const r = await boss(`/api/guests/${id}`, { name: '周同学', role: 'editor' }); assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.online, false);
  const m = await me(a.cookie); assert.equal(m.me.name, '周同学'); assert.equal(m.me.role, 'editor'); assert.equal(m.set.length, 1);
  assert.equal((await me(m.set[0].split(';')[0])).me.name, '周同学', '登录状态能用');
  assert.equal((await me(fake.cookie)).status, 401); assert.equal((await me('')).status, 401); fake.ws.close();
  assert.ok(!(await list()).some((g) => g.id === id)); assert.equal((await boss(`/api/guests/${id}`, { name: '再来', role: 'editor' })).status, 409);
  const u = (await boss('/api/users')).data.users.find((x) => x.name === '周同学');
  await boss(`/api/users/${u.id}`, { act: 'recode' }); assert.equal((await me(a.cookie)).status, 401, '换码后授权失效');
});
test('在线:当场收到;停用后进不来', async () => {
  const a = await visit('小吴'); const id = (await list()).find((g) => g.name === '小吴').id;
  assert.equal((await boss(`/api/guests/${id}`, { name: '小吴', role: 'guest' })).data.online, true); await until(() => a.got.some((m) => m.t === 'granted'), 2000, '通知');
  assert.equal((await me(a.cookie)).me.role, 'guest'); a.ws.close();
  const u = (await boss('/api/users')).data.users.find((x) => x.name === '小吴'); await boss(`/api/users/${u.id}`, { disabled: true }); assert.equal((await me(a.cookie)).status, 401);
});
test('只有站长能授权,而且不能授权成站长', async () => {
  const a = await visit('路人'); const g = (await list()).find((x) => x.name === '路人');
  const ed = s.as((await boss('/api/users', { names: ['小编'], role: 'editor' })).data.made[0].code);
  assert.equal((await ed(`/api/guests/${g.id}`, { name: 'x', role: 'editor' })).status, 403); assert.equal((await s.as('')(`/api/guests/${g.id}`, { name: 'x', role: 'editor' })).status, 401);
  const self = await fetch(`${s.base}/api/guests/${g.id}`, { method: 'POST', headers: { cookie: a.cookie, origin: s.base, 'Content-Type': 'application/json' }, body: '{"name":"x","role":"editor"}' }); assert.equal(self.status, 401);
  assert.equal((await boss(`/api/guests/${g.id}`, { name: '路人', role: 'owner' })).status, 400); assert.equal((await boss(`/api/guests/${g.id}`, { name: '小编', role: 'editor' })).status, 409, '重名');
  await boss(`/api/guests/${g.id}`, { act: 'hide' }); assert.ok(!(await list()).some((x) => x.id === g.id)); a.ws.close();
});
test('以前来过的:给码;退出登录留着钥匙', async () => {
  const g = (await list()).find((x) => x.old); const r = (await boss(`/api/guests/${g.id}`, { name: g.name, role: 'editor' })).data;
  assert.equal(r.old, true); assert.equal((await s.as(r.code)('/api/me')).data.me.name, '小河'); assert.ok(!(await list()).some((x) => x.old));
  const out = await fetch(`${s.base}/api/logout`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); assert.ok(!out.headers.getSetCookie().some((c) => /^wh6v=/.test(c)), '钥匙留着');
});
test('全部放行:来过的当场收,新来的起了名字就收;没起名字的、关了以后的不收', async () => {
  const flip = (b) => boss('/api/guests/open', b), users = async () => (await boss('/api/users')).data;
  const was = await visit('早来的'), here = await visit('在场的'), blank = await visit(''); was.ws.close(); await sleep(60);
  assert.equal((await users()).open, null); assert.equal((await s.as('')('/api/guests/open', { on: true, role: 'editor', days: 1 })).status, 401);
  assert.equal((await flip({ on: true, role: 'owner', days: 1 })).status, 400); assert.equal((await flip({ on: true, role: 'editor', days: 999 })).status, 400); assert.equal((await users()).open, null);
  const r = await flip({ on: true, role: 'editor', days: 3 }); assert.equal(r.status, 200, JSON.stringify(r.data)); await until(() => here.got.some((m) => m.t === 'granted'), 2000, '在场的当场生效');
  assert.equal((await me(was.cookie)).me.role, 'editor'); assert.equal((await me(here.cookie)).me.name, '在场的');
  assert.equal((await me(blank.cookie)).status, 401); await until(() => blank.got.some((m) => m.t === 'say'), 2000, '提醒起名字');
  assert.ok(!(await users()).users.some((u) => u.name === '路人'), '点过不显示的不收');
  here.ws.close(); await sleep(60); const twin = await visit('新来的'); await until(() => twin.got.some((m) => m.t === 'granted'), 2000, '新来的'); assert.equal((await me(twin.cookie)).me.name, '新来的');
  const say = (name, cookie) => fetch(`${s.base}/api/join`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(cookie && { cookie }) }, body: JSON.stringify({ name }) }); // 门口直接起名字
  const door = await say('门口的'), jar = door.headers.getSetCookie().map((c) => c.split(';')[0]); assert.equal(door.status, 200); assert.equal((await door.json()).me.role, 'editor'); assert.equal(jar.length, 2); assert.equal((await me(jar[0])).me.name, '门口的'); assert.equal((await (await say('又来了', jar[1])).json()).me.name, '门口的', '同一个浏览器不会变成两个人');
  assert.equal((await (await say('门口的')).json()).me.name, '门口的2'); assert.equal((await say('站长')).status, 400); assert.equal((await say('')).status, 400); assert.equal((await s.as('')('/api/stats')).data.admit, true);
  await flip({ on: false }); assert.equal((await say('晚了')).status, 403); assert.equal((await s.as('')('/api/stats')).data.admit, false); const late = await visit('晚到的'); await sleep(150); assert.ok(!late.got.some((m) => m.t === 'granted')); assert.equal((await me(late.cookie)).status, 401);
  assert.equal((await me(was.cookie)).me.role, 'editor', '关了不影响已经收的'); for (const x of [blank, twin, late]) x.ws.close();
});
test('退出再进还是同一个人:钥匙不删;填别的名字才算换人;放行关了也回得来', async () => {
  const post = (u, b, j) => fetch(`${s.base}${u}`, { method: 'POST', headers: { 'Content-Type': 'application/json', origin: s.base, cookie: str(j) }, body: JSON.stringify(b) });
  const str = (j) => Object.entries(j).map(([k, v]) => `${k}=${v}`).join('; '), jar = (r, j) => { for (const c of r.headers.getSetCookie()) { const [k, v] = c.split(';')[0].split('='); if (v) j[k] = v; else delete j[k]; } };
  const join = async (name, j) => { const r = await post('/api/join', { name }, j); jar(r, j); return { status: r.status, me: (await r.json()).me }; }, out = async (j) => jar(await post('/api/logout', {}, j), j);
  await boss('/api/guests/open', { on: true, role: 'editor', days: 1 });
  const j = {}, a = (await join('鬼哥', j)).me; assert.equal(a.name, '鬼哥');
  assert.equal((await me(`wh6v=${j.wh6v}`)).me.id, a.id, '第二次来直接登录');
  await out(j); assert.ok(j.wh6v && !j.wh6); assert.equal((await me(str(j))).status, 401, '退出了就是退出了');
  assert.equal((await join('鬼哥', j)).me.id, a.id, '退出再进还是他'); assert.equal((await me(`wh6v=${j.wh6v}`)).me.id, a.id, '又能自动登录');
  const k = {}, b = (await join('鬼哥', k)).me; assert.equal(b.name, '鬼哥2'); await out(k); assert.equal((await join('鬼哥', k)).me.id, b.id, '带数字的也认得回来');
  await out(k); const c = (await join('小妹', k)).me; assert.equal(c.name, '小妹'); assert.notEqual(c.id, b.id);
  await out(j); await boss('/api/guests/open', { on: false });
  const x = await visit('路过的', str(j)); await sleep(100); assert.ok(!x.got.some((m) => m.t === 'granted')); x.ws.close();
  const y = await visit('鬼哥', str(j)); await until(() => y.got.some((m) => m.t === 'granted'), 2000, '认出来'); assert.equal((await me(str(j))).me.id, a.id); y.ws.close();
  await out(j); assert.equal((await join('鬼哥', j)).me.id, a.id); assert.equal((await join('生人', {})).status, 403);
});
