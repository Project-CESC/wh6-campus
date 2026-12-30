// 网页里的平行世界:登录画面、进分支、合并面板、入口、原地玩、玩法真的跑起来。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tinyCampus } from './fixture.js';
import { ROOT, start, tmp, until, sleep } from './helpers.js';
import { open } from './browser.js';

const s = await start({ data: tmp('cw'), assets: await tinyCampus(tmp('assets')), port: 8123 }), boss = s.as(s.owner);
const code = (await boss('/api/users', { names: ['小明'], role: 'editor' })).data.made[0].code, ming = s.as(code), W = (await ming('/api/worlds', { name: '霓虹夜' })).data.world.id;
const file = async (name, text) => { const r = await fetch(`${s.base}/api/worlds/${W}/file?name=${name}`, { method: 'POST', headers: { 'x-invite': code, 'Content-Type': 'application/octet-stream' }, body: text }); assert.equal(r.status, 200, await r.text()); };
await ming(`/api/worlds/${W}/edit`, { ops: [{ op: 'put', id: 'wall_1', shape: 'box', at: [0, 16], size: [6, 1, 3], color: '#ff00aa', solid: true }, { op: 'put', id: 'tip', text: '往前走', at: [3, 12], size: 0.4 }, { op: 'put', id: 'guy', kind: 'npc', name: '路人', at: [4, 14] }, { op: 'base', id: 'lamp', match: { object: 'lamp', near: [-12, 30], r: 0.5 }, set: { hide: true }, fix: '这里没有灯' }] });
await ming(`/api/worlds/${W}/look`, { look: { time: 'neon', weather: { kind: 'snow' } } });
await file('mods/coin.js', '// @title 捡金币\n// @about 走过去捡\n// @spot 0 10 12\nlet n = 0; const c = wh6.put({ shape: "sphere", at: [0, 12], size: 0.4, glow: 3 }); wh6.hud.text("n", "金币 0"); c.on("touch", () => { wh6.hud.text("n", "金币 " + ++n); c.remove(); });\nwh6.on("key", async (k, d) => { if (d && k === "f") { const i = await wh6.hud.ask("要不要", "正文", ["要", "不要"]); wh6.hud.toast("选了" + i); } });');
await ming(`/api/worlds/${W}/submit`, { note: '看看' });
const p = await open({ base: s.base, code: s.owner }), C = p.campus, hud = () => p.$('#play').textContent, things = () => [...C.play.stage.objects.keys()];
test.after(async () => { await s.stop(); p.close(); });
const key = (k, code2) => { for (const t of ['keydown', 'keyup']) p.w.document.body.dispatchEvent(new p.w.KeyboardEvent(t, { code: code2, key: k, bubbles: true })); };
const lamp = () => C.play.stage.matchOf({ object: 'lamp', near: [-12, 30], r: 0.5 })[0].parts[0];

test('登录画面和菜单:标题、四个入口、从菜单进场后收走', async () => {
  await until(() => !p.$('#title'), 4000, '标题收走'); assert.equal(p.$('#where').hidden, true); assert.equal(p.$('#btnMerge').hidden, false); assert.match(p.$('#btnMerge').textContent, /合并 \(1\)/);
});
test('进分支:东西摆上、灯没了、天变了、玩法自己开始,人和墙真的挡', async () => {
  await C.goWorld(W); assert.match(p.$('#where').textContent, /霓虹夜 · 小明/); assert.ok(things().some((k) => k.endsWith(':wall_1')) && things().some((k) => k.endsWith(':guy')));
  assert.equal(C.play.stage.merged().time, 'neon'); assert.equal(C.scene.background, null); const l = lamp(), m = l.index >= 0 ? l.mesh.instanceMatrix.array[l.index * 16] : +l.mesh.visible; assert.equal(m, 0, '灯藏起来了');
  await until(() => /金币 0/.test(hud()), 5000, '玩法开始'); assert.match(p.$('#btnPlay').textContent, /\(1\)/);
  Object.assign(C.me, { x: 0, y: 14.9, z: 0, air: 0 }); C.nav.walk(C.me, 0, 0.3, 0.05); C.nav.walk(C.me, 0, 0.3, 0.05); assert.ok(C.me.y < 15.3, `被墙挡住 ${C.me.y}`);
});
test('玩法:捡到金币;按 F 弹出提问,标明是谁问的,选了有回应', async () => {
  Object.assign(C.me, { x: 0, y: 11.8, z: 0 }); await until(() => /金币 1/.test(hud()), 4000, '捡到'); key('f', 'KeyF'); await until(() => p.$('#play .ask'), 3000, '提问'); assert.match(p.$('#play .ask').textContent, /“捡金币”问你/);
  key('2', 'Digit2'); await until(() => /选了1/.test(hud()), 3000, '回应');
});
test('合并面板:分开列修复和创作,挑几条、把入口放在面前、合并', async () => {
  await p.click('合并', p.$('#tools')); const box = p.$('#merge'); await until(() => /霓虹夜/.test(box.textContent), 3000, '面板'); await p.click('6 条改动', box).catch(() => p.click('5 条改动', box));
  assert.match(box.textContent, /依据:这里没有灯/); assert.match(box.textContent, /装饰和气氛/); assert.match(box.textContent, /玩法/);
  const tick = (t, on) => { const l = [...box.querySelectorAll('label')].find((x) => x.textContent.includes(t)), c = l.querySelector('input'); if (c.checked !== on) { c.checked = on; c.onchange(); } }; tick('天气和画风', false); tick('往前走', false);
  Object.assign(C.me, { x: 5, y: 5, yaw: 0 }); await p.click('放在我面前', box); assert.match(box.textContent, /位置 5, 8/); await p.click('把挑中的', box);
  await until(() => C.here === 'main', 5000, '合并完回主世界'); await until(() => C.gates.list.length === 1, 3000, '入口出现'); assert.deepEqual([C.gates.list[0].at, C.gates.list[0].mode], [[5, 8], 'here']);
});
test('回到主世界:天变回来、玩法停了、只有合并进来的东西', async () => {
  assert.equal(p.$('#where').hidden, true); assert.ok(C.scene.background); assert.ok(things().some((k) => /^L\d+:wall_1/.test(k))); assert.ok(!things().some((k) => k.endsWith(':tip'))); assert.ok(!/金币/.test(hud())); assert.equal(C.nav.extra.size, 1);
});
test('走到入口:提示、原地开始、走远自己收掉', async () => {
  Object.assign(C.me, { x: 5, y: 7, z: 0, h: 0 }); await until(() => !p.$('#gate').hidden, 3000, '提示'); assert.match(p.$('#gate').textContent, /捡金币.*小明.*在这儿玩/); key('e', 'KeyE');
  await until(() => /金币 0/.test(hud()), 5000, '原地开始'); assert.equal(C.here, 'main'); assert.equal(C.play.stage.merged().time, undefined, '原地玩不改天气');
  Object.assign(C.me, { x: 5, y: 60, z: 0 }); await until(() => !/金币/.test(hud()) && !C.play.spot, 4000, '收掉'); assert.ok(p.said.some((t) => /走远了/.test(t)));
});
test('入口改成“进去玩”:进到单独一份,回来还在原地', async () => {
  const k = (await boss('/api/worlds/queue')).data.gates[0].key; await boss(`/api/gates/${k}`, { act: 'set', mode: 'enter' }); await until(() => C.gates.list[0].mode === 'enter', 3000, '入口跟着变');
  Object.assign(C.me, { x: 5, y: 7.2, z: 0 }); await until(() => !p.$('#gate').hidden, 3000, '提示'); p.$('#gate').click(); await until(() => C.here === `e:${k}` && /金币 0/.test(hud()), 5000, '进去了'); assert.equal(C.play.stage.merged().time, 'neon');
  await sleep(300); await p.click('回主世界', p.$('#tools')); await until(() => C.here === 'main', 4000, '回来'); assert.ok(Math.hypot(C.me.x - 5, C.me.y - 7.2) < 0.5);
});
test('作者改了,站在里面的人不用刷新;坏脚本停下来并报给作者', async () => {
  await C.goWorld(W); await ming(`/api/worlds/${W}/edit`, { ops: [{ op: 'put', id: 'new', shape: 'cone', at: [0, 20] }] }); await until(() => things().some((k) => k.endsWith(':new')), 3000, '新东西');
  await file('mods/coin.js', '// @title 坏的\nwh6.on("tick", () => { nope(); });'); await until(async () => (await ming(`/api/worlds/${W}`)).data.reports.some((r) => /nope/.test(r.text)), 5000, '报错到作者那');
  await ming(`/api/worlds/${W}/delete`, {}); await until(() => C.here === 'main', 5000, '作者关掉就送回主世界');
});
test('每个示例都能在网页里跑起来', async () => {
  const id = (await boss('/api/worlds', { name: '示例' })).data.world.id;
  for (const f of fs.readdirSync(path.join(ROOT, 'public/samples'))) await fetch(`${s.base}/api/worlds/${id}/file?name=mods/${f}`, { method: 'POST', headers: { 'x-invite': s.owner, 'Content-Type': 'application/octet-stream' }, body: fs.readFileSync(path.join(ROOT, 'public/samples', f)) });
  await C.goWorld(id); await until(() => C.play.mods.length >= 6 && C.play.mods.every((m) => m.on && m.core), 8000, '都开始'); await sleep(1500); assert.deepEqual(C.play.mods.filter((m) => m.error).map((m) => [m.name, m.error]), []); await C.goWorld('main');
});
test('整个过程没有报错', () => assert.deepEqual(p.errors, []));
