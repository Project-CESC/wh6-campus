// 试跑玩法:没有画面,一个听指挥的假玩家在真的校园地形上走、按键、点击,把发生的事记下来给 AI 看。
// 别人的脚本只在 QuickJS 沙箱里跑,这个进程本身也锁着:不能写文件、不能起进程、读不到数据和登录信息(见 lab.js 的启动参数)。
import fs from 'node:fs';
import zlib from 'node:zlib';
import { newQuickJSWASMModuleFromVariant, newVariant } from 'quickjs-emscripten-core';
import base from '@jitl/quickjs-ng-wasmfile-release-sync';
import { createVM } from '../public/play/vm.js';
import { createCore, solidOf } from '../public/play/core.js';
import { createNav, openGrid } from '../public/nav.js';

const r2 = (v) => Math.round(v * 100) / 100;
const input = JSON.parse(fs.readFileSync(0, 'utf8'));
const out = (o) => { const b = Buffer.from(`${JSON.stringify(o)}\n`); for (let i = 0; i < b.length;) { try { i += fs.writeSync(1, b, i); } catch (e) { if (e.code !== 'EAGAIN') throw e; } } process.exit(0); };
const Q = await newQuickJSWASMModuleFromVariant(newVariant(base, {}));

if (input.check !== undefined) { // 只查语法:包在一个不会被调用的函数里
  const rt = Q.newRuntime(); rt.setMemoryLimit(32e6); const c = rt.newContext(), r = c.evalCode(`(async () => {${input.check}\n})`, input.name || 'mod.js', { compileOnly: true });
  if (!r.error) out({ ok: true });
  const e = c.dump(r.error); out({ ok: true, error: `${e.name}: ${e.message} ${(e.stack || '').trim().split('\n')[0]}`.trim() });
}

if (input.build !== undefined) { // 建模脚本:只负责算出一串建模指令,真正动模型的是 sculpt.js
  const rt = Q.newRuntime(), end = Date.now() + 15000; rt.setMemoryLimit(96e6); rt.setInterruptHandler(() => Date.now() > end); const c = rt.newContext();
  const PRE = 'const __o=[],__l=[];const b=new Proxy({},{get:(_,op)=>(o={})=>{if(__o.length>=6000)throw new Error("一次最多 6000 条指令");__o.push({...o,op:String(op)});}});const log=(...a)=>{if(__l.length<40)__l.push(a.map(x=>typeof x==="string"?x:JSON.stringify(x)).join(" ").slice(0,300));};const console={log,warn:log,error:log};';
  const r = c.evalCode(`${PRE}(()=>{${input.build}\n})();JSON.stringify({ops:__o,log:__l})`, 'build.js');
  if (r.error) { const e = c.dump(r.error); out({ ok: false, why: /interrupted/.test(e?.message) ? '脚本算了 15 秒还没完,停了。是不是死循环' : `脚本出错:${e?.name || ''} ${e?.message || e} ${(e?.stack || '').trim().split('\n')[0]}`.trim() }); }
  const s = c.getString(r.value); if (s.length > 10e6) out({ ok: false, why: '脚本生成的内容太多了,分几批来' }); out({ ok: true, ...JSON.parse(s) });
}

const nav = createNav(input.world); for (const g of input.grids || []) nav.setGrid(g.key, openGrid(zlib.gunzipSync(Buffer.from(g.gz, 'base64')), g));
const { spawn } = input.world, S = input.start || [spawn[0], spawn[1]], me = { x: S[0], y: S[1], yaw: 0, z: S.length > 2 ? nav.surface(S[0], S[1], S[2]).z : nav.ground(S[0], S[1]), air: 0, vz: 0, speed: 0, third: false };
for (const [key, s] of input.solids || []) nav.extra.set(key, solidOf(key, s, s.at, Number(s.rot) || 0));
let t = 0, noisy = 0; const log = [], note = (what, text) => { if (log.length < 260) log.push([r2(t), what, String(text).slice(0, 400)]); else noisy++; };
const friends = Array.from({ length: Math.min(4, input.friends || 0) }, (_, i) => ({ id: 1000 + i, name: `同学${i + 1}`, x: me.x + 2 + i, y: me.y + 2, z: me.z, a: 0, v: 0 }));
const mods = [], keysDown = new Set();
for (const m of input.mods) {
  const hud = new Map(), seen = {}, asks = [], boards = {}, mod = { name: m.name, hud, asks, maxTick: 0, maxOps: 0, sumTick: 0, ticks: 0, errors: 0, on: true, sounds: {}, looks: {} }, pre = input.mods.length > 1 ? `[${m.name}] ` : '';
  const objs = mod.objs = new Map();
  const view = {
    log: (level, text) => { if (level === 'error') mod.errors++; note(level === 'log' ? 'log' : level, pre + text); },
    put: (id, spec, at, rot) => objs.set(id, { spec, at, rot }), set: (id, _, spec) => { const o = objs.get(id); if (o) o.spec = spec; }, pose: (id, at, rot) => { const o = objs.get(id); if (o) { o.at = at; o.rot = rot; } }, gait() {}, remove: (id) => objs.delete(id),
    say: (id, text) => note('说话', `${pre}${objs.get(id)?.spec.name || `#${id}`}:${text}`), base: (match, set) => note('改场景', `${pre}${JSON.stringify(match)} ${set ? JSON.stringify(set) : '还原'}`),
    look: (o) => { for (const [k, v] of Object.entries(o)) if (v === null) delete mod.looks[k]; else mod.looks[k] = v; note('画风', pre + JSON.stringify(o)); },
    hud: (o) => { if (o.type === 'toast' || o.type === 'banner') return note(o.type === 'toast' ? '提示' : '横幅', `${pre}${o.text}${o.sub ? ` / ${o.sub}` : ''}`); if (o.type === 'clear') { hud.clear(); return; } if (o.type === 'point') { note('指路', `${pre}${o.to ? `${o.label} ${JSON.stringify(o.to)}` : '取消'}`); return; } const v = o.type === 'text' ? o.text : o.type === 'bar' ? (o.value === null ? null : `${o.label || ''} ${Math.round(o.value * 100)}%`) : o.until === null ? null : `倒计时到第 ${r2(o.until)} 秒`; if (v === null) hud.delete(o.id); else hud.set(o.id, v); const s = String(v); if (seen[o.id] !== s && (seen[`${o.id}#`] || 0) < 25 && !(t - (seen[`${o.id}@`] ?? -9) < 0.9 && /\d/.test(s))) { seen[o.id] = s; seen[`${o.id}@`] = t; seen[`${o.id}#`] = (seen[`${o.id}#`] || 0) + 1; note('界面', `${pre}${o.id} = ${s}`); } },
    ask: (o, done) => { asks.push({ o, done }); note('提问', `${pre}${o.title} ${o.text} [${o.choices.join(' | ')}]`); },
    sound: (o) => { const k = o.name || o.file || 'note'; mod.sounds[k] = (mod.sounds[k] || 0) + 1; }, camera: (o) => note('镜头', pre + JSON.stringify(o)), fx: () => { mod.fx = (mod.fx || 0) + 1; }, wear: (s) => { if (s) note('穿戴', pre + JSON.stringify(s)); }, end: () => { note('结束', `${pre}玩法自己结束了`); mod.on = false; }, clear() {} };
  mod.core = createCore({ nav, view, me, places: input.world.places.map(([name, x, y]) => ({ name, x, y })), files: m.files || [], world: 'test', name: '试玩的人', id: 1, players: () => friends, host: () => true, saved: {}, save() {}, state: {}, seekMs: 60,
    board: { add: (o) => { note('上榜', `${pre}${o.name} ${o.score}`); (boards[o.name] ??= []).push({ name: '试玩的人', score: o.score, me: true }); boards[o.name].sort((a, b) => (o.order === 'low' ? a.score - b.score : b.score - a.score)); }, top: async (n) => boards[n] || [] }, room: { send: (type, d) => note('发消息', `${pre}${type} ${JSON.stringify(d)}`), set: (k, v) => note('共享', `${pre}${k} = ${JSON.stringify(v)}`) } });
  mod.vm = createVM(Q, { nav, objects: () => input.objects || [] });
  const r = mod.vm.start(m.code, mod.core.start(), `${m.name}.js`); mod.startMs = r.ms; mod.core.run(r.ops);
  if (r.error) { note('error', `${pre}起步就出错:${r.error}`); mod.errors++; mod.on = false; mod.dead = '没跑起来'; }
  mods.push(mod);
}

const SHORT = { walk: 'to', go: 'to', key: 'key', click: 'at', answer: 'choice', wait: 'secs', jump: '' }; // {"walk":[0,20]} 是 {"do":"walk","to":[0,20]} 的简写
const steps = (input.steps || []).slice(0, 80).map((s) => { if (s.do) return s; const k = Object.keys(SHORT).find((x) => x in s); if (!k) return { ...s, do: '?' }; const { [k]: v, ...rest } = s; return { do: k, ...(SHORT[k] && v !== true && { [SHORT[k]]: v }), ...rest }; }), end = performance.now() + 18000, total = Math.min(180, input.secs || 20), DT = 0.05; let step = null, cut = '';
const nearest = (p, r) => { let best = null, bd = r; for (const m of mods) for (const x of m.core.things.values()) { if (x.kind === 'zone') continue; const d = Math.hypot(x.at[0] - p[0], x.at[1] - p[1], p.length > 2 ? x.at[2] - p[2] : 0); if (d < bd) { bd = d; best = { m, id: x.id, at: x.at }; } } return best; };
while (t < total) {
  if (performance.now() > end) { cut = '试跑花的真实时间太长,提前停了'; break; }
  // 假玩家照着步骤来
  let vx = 0, vy = 0, target = 0;
  if (!step && steps.length) { step = { ...steps.shift(), t0: t }; if (step.do !== 'wait') note('玩家', JSON.stringify({ ...step, t0: undefined, trail: undefined })); }
  if (step) {
    const act = step.do; let done = true;
    if (act === 'walk') { const g = step.to === undefined ? null : typeof step.to === 'string' ? input.world.places.find((p) => p[0].includes(step.to))?.slice(1, 3) : step.to; if (!g) note('warn', '不知道要走到哪:to 写 [x, y] 或跳转点的名字'); else { if (!step.straight && !step.trail) { const r = nav.path([me.x, me.y, me.z], g); step.trail = r.points.slice(1); if (!r.ok) { note('warn', `[${g.slice(0, 2)}] 走不到,最近只能到 [${r.points.at(-1).slice(0, 2)}],还差 ${r.left} 米`); step.short = true; } }
      while (step.trail?.length && Math.hypot(step.trail[0][0] - me.x, step.trail[0][1] - me.y) < 0.1) { step.trail.shift(); delete step.d; }
      const q = step.trail?.[0] || (step.short ? [me.x, me.y] : g), dx = q[0] - me.x, dy = q[1] - me.y, d = Math.hypot(dx, dy); if (d > (step.trail?.length ? 0.05 : step.near ?? 0.35)) { done = false; target = Math.min(d / DT, step.run ? 4.6 : 1.9); vx = dx / d; vy = dy / d; me.yaw = Math.atan2(-dx, dy); step.d ??= d; if (d < step.d - 0.2) { step.d = d; step.t1 = t; } if (t - (step.t1 ?? step.t0) > 5) { note('warn', `走不过去,卡在 [${r2(me.x)}, ${r2(me.y)}],离目标还有 ${r2(d)} 米`); done = true; target = 0; } } } }
    else if (act === 'wait') done = t - step.t0 >= (step.secs ?? 1);
    else if (act === 'key') { const k = String(step.key || '').toLowerCase(); if (!keysDown.has(k)) { keysDown.add(k); for (const m of mods) if (m.on) m.core.key(k, true); if (k === 'space' && me.canJump && !(me.air > 0)) me.vz = me.canJump; } done = t - step.t0 >= (step.hold ?? 0.1); if (done) { keysDown.delete(k); for (const m of mods) if (m.on) m.core.key(k, false); } }
    else if (act === 'click') { const h = nearest(step.at || [me.x, me.y], step.at ? 1.5 : 4), p = step.at || h?.at || [me.x, me.y, me.z + 1]; for (const m of mods) if (m.on) m.core.click(p.length > 2 ? p : [...p, nav.ground(p[0], p[1])], h?.m === m ? h.id : 0); if (!h) note('warn', '点的地方附近没有东西'); }
    else if (act === 'answer') { const m = mods.find((x) => x.asks.length); if (m) { const a = m.asks.shift(), i = typeof step.choice === 'string' ? Math.max(0, a.o.choices.indexOf(step.choice)) : Number(step.choice) || 0; a.done(i); } else if (t - step.t0 < 3) done = false; else note('warn', '等了 3 秒,没有提问可以回答'); }
    else if (act === 'go') { const q = step.at || step.to, p = (typeof q === 'string' ? input.world.places.find((x) => x[0].includes(q))?.slice(1, 3) : q) || [me.x, me.y]; me.x = p[0]; me.y = p[1]; me.z = p.length > 2 ? nav.surface(p[0], p[1], p[2]).z : nav.ground(p[0], p[1]); me.air = 0; }
    else if (act === 'jump') { if (!(me.air > 0)) me.vz = me.canJump || 5.2; } else note('warn', `不认识的步骤 ${act},只有 walk、wait、key、click、answer、go、jump`);
    if (done) step = null;
  }
  if (me.frozen) target = 0; target *= me.boost || 1; me.speed = target;
  let sx = vx * target * DT, sy = vy * target * DT; if (me.slide) { sx += me.slide[0] * DT; sy += me.slide[1] * DT; const k = Math.exp(-3 * DT); me.slide = Math.hypot(me.slide[0] * k, me.slide[1] * k) < 0.2 ? null : [me.slide[0] * k, me.slide[1] * k]; }
  nav.walk(me, sx, sy, DT);
  let alive = false;
  for (const m of mods) {
    if (!m.on) continue; alive = true;
    const r = m.vm.tick(m.core.step(DT)); m.maxTick = Math.max(m.maxTick, r.ms || 0); m.sumTick += r.ms || 0; m.ticks++; m.maxOps = Math.max(m.maxOps, r.ops.length); m.core.run(r.ops);
    if (r.error) { m.errors++; note('error', r.error); if (r.dead) { m.on = false; m.dead = '连着几次超时或出错,被停了'; } }
  }
  await null; // 榜单之类的回话
  t += DT; if (!alive && mods.length) break;
}
out({ ok: true, seconds: r2(t), cut, log, dropped: noisy, player: { x: r2(me.x), y: r2(me.y), h: r2(me.z + (me.air || 0)), yaw: r2(me.yaw) },
  mods: mods.map((m) => ({ mod: m.name, running: m.on, stopped: m.dead, errors: m.errors, things: m.core.things.size, hud: Object.fromEntries(m.hud), asking: m.asks[0]?.o || undefined, sounds: m.sounds, startMs: r2(m.startMs || 0), tickMs: { avg: r2(m.sumTick / (m.ticks || 1)), max: r2(m.maxTick) }, maxOpsPerTick: m.maxOps })),
  scene: { look: Object.assign({}, ...mods.map((m) => m.looks)), things: mods.flatMap((m) => [...m.objs].slice(0, 400).map(([id, o]) => [`${m.name}_${id}`, { ...o.spec, at: o.at, rot: o.rot }])) } });
