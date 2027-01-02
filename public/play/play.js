// 平行世界:把一层层内容摆进场景,把玩法跑起来(脚本在 worker.js 的沙箱里),画界面上的分数、提示、选项。
import * as THREE from 'three';
import { createStage } from './stage.js';
import { createAudio } from './audio.js';
import { createCore, solidOf } from './core.js';
import { openGrid, gridsIn } from '../nav.js';

const el = (tag, props = {}, ...kids) => { const n = document.createElement(tag); for (const [k, v] of Object.entries(props)) if (k === 'class') n.className = v; else n[k] = v; n.append(...kids.flat().filter((x) => x || x === 0)); return n; };
const RATE = 1 / 20;

export function createPlay(ctx) {
  const { api, me, nav, account, say, others, wsSend, world, camera, places, lights } = ctx;
  let worldId = 'main', spotOn = null; // 正在原地玩的那一层
  const files = new Map(); // 这会儿各层能用的文件:路径 -> 地址
  let current = null; // 正在建的那一层
  const urlOf = (layer) => (path) => { const f = layer?.doc.files?.[path]; return f ? `/b/${!lights.hi && f.lo ? f.lo : f.sha}.${f.ext}` : null; };
  const stage = createStage({ ...ctx, fileUrl: (p) => (current ? urlOf(current)(p) : files.get(p) || null) });
  const audio = createAudio({ fileUrl: (p) => (current ? urlOf(current)(p) : null) });
  const layers = [], mods = [];
  let info = null, wasm = null, objects = null, ray = new THREE.Raycaster(), panelOpen = false; ray.layers.enable(5); // 5:合并绘制时藏起来的原件,照样点得到
  const wake = {};

  // ------------------------------------------------------------ 摆东西
  function lay(layer) {
    current = layer; const doc = layer.doc, undo = layer.undo = [];
    layer.keys = [];
    try {
      for (const [k, s] of Object.entries(doc.things || {})) {
        const key = `${layer.key}:${k}`, at = [s.at[0], s.at[1], s.at[2] ?? nav.ground(s.at[0], s.at[1])], rot = Number(s.rot) || 0;
        try { stage.put(key, s, at, rot); layer.keys.push(key); } catch (e) { console.error(e); continue; }
        if (s.solid) for (const [i, p] of spread(s).entries()) { const id = `${key}#${i}`; nav.extra.set(id, solidOf(id, s, [at[0] + p[0], at[1] + p[1], at[2] + p[2]], rot)); undo.push(() => nav.extra.delete(id)); }
      }
      for (const [k, e] of Object.entries(doc.base || {})) { stage.base(e.match || {}, e.set || {}, undo); if (e.set?.model) { const key = `${layer.key}:楼-${k}`; stage.put(key, { model: e.set.model }, [0, 0, 0]); layer.keys.push(key); } } // 换掉整栋楼
      for (const g of gridsIn(layer)) walls(layer, g);
      for (const [n, f] of Object.entries(doc.files || {})) if (ctx.rooms && /^parts\/.+\.glb$/.test(n) && f.sha) { ctx.rooms.show(f.sha); undo.push(() => ctx.rooms.hide(f.sha)); }
      if (doc.look) { layer.look = { look: doc.look }; stage.looks.push(layer.look); }
    } finally { current = null; }
  }
  // 改过的楼的碰撞网格,晚模型一步到也不要紧
  const raws = new Map(), coming = new Set();
  function walls(layer, g) {
    let gone = false; layer.undo.push(() => { gone = true; nav.setGrid(g.key, null); });
    const job = (async () => { if (!raws.has(g.sha)) { const r = await api(`/b/${g.sha}.nav`); raws.set(g.sha, new Uint8Array(await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer())); } if (!gone) nav.setGrid(g.key, openGrid(raws.get(g.sha), g)); })().catch((e) => console.error('碰撞没下来', e)).finally(() => coming.delete(job)); coming.add(job);
  }
  // array 摆出来的每一份都要能碰。太多就只算前 400 个
  function spread(s) { const a = s.array; if (!a) return [[0, 0, 0]]; const st = a.step || [1, 0, 0], out = []; if (a.ring) { for (let i = 0; i < a.n && i < 400; i++) { const t = (i / a.n) * Math.PI * 2; out.push([Math.cos(t) * a.ring, Math.sin(t) * a.ring, (st[2] || 0) * i]); } return out; } const n = Array.isArray(a.n) ? a.n : [a.n]; for (let i = 0; i < (n[0] || 1); i++) for (let j = 0; j < (n[1] || 1); j++) for (let k = 0; k < (n[2] || 1) && out.length < 400; k++) out.push([i * (st[0] || 0), n.length > 1 ? j * (st[1] || 0) : i * (st[1] || 0), k * (st[2] || 0)]); return out; }
  function lift(layer) {
    for (const m of mods.filter((x) => x.layer === layer)) halt(m);
    for (const k of layer.keys) stage.drop(k);
    for (const f of layer.undo.reverse()) f();
    const i = stage.looks.indexOf(layer.look); if (i >= 0) stage.looks.splice(i, 1);
  }

  // ------------------------------------------------------------ 界面:分数、进度条、提示、选项
  const hud = el('div', { id: 'play' }), slots = Object.fromEntries(['top', 'left', 'right', 'bottom', 'center'].map((k) => [k, hud.appendChild(el('div', { class: `slot ${k}` }))])), arrow = hud.appendChild(el('div', { class: 'arrow', hidden: true })), toastBox = hud.appendChild(el('div', { class: 'toasts' }));
  document.body.append(hud);
  function hudOp(mod, o) {
    if (o.type === 'toast') { const t = el('div', { textContent: o.text }); toastBox.append(t); while (toastBox.children.length > 4) toastBox.firstChild.remove(); setTimeout(() => t.remove(), o.secs * 1000); return; }
    if (o.type === 'banner') { const b = el('div', { class: 'banner' }, el('b', { textContent: o.text }), el('span', { textContent: o.sub })); slots.center.append(b); setTimeout(() => b.remove(), o.secs * 1000); return; }
    if (o.type === 'clear') { for (const n of mod.hud.values()) n.remove(); mod.hud.clear(); return; }
    if (o.type === 'point') { mod.point = o.to ? { to: o.to, label: o.label } : null; return; }
    let n = mod.hud.get(o.id); const gone = (o.type === 'text' && o.text === null) || (o.type === 'bar' && o.value === null) || (o.type === 'clock' && o.until === null);
    if (gone) { n?.remove(); mod.hud.delete(o.id); return; }
    if (!n) { n = el('div', { class: `it ${o.type}` }); mod.hud.set(o.id, n); }
    const slot = slots[o.at || n.dataset.at || 'top']; n.dataset.at = o.at || n.dataset.at || 'top'; if (n.parentNode !== slot) slot.append(n);
    if (/^#[0-9a-f]{3,6}$/i.test(o.color || '')) n.style.color = o.color; if (o.size) n.style.fontSize = `${Math.min(72, Math.max(10, Number(o.size) || 18))}px`;
    if (o.type === 'text') n.textContent = o.text; else if (o.type === 'bar') { if (!n.firstChild) n.append(el('span'), el('i')); n.firstChild.textContent = o.label || ''; n.lastChild.style.setProperty('--v', o.value); } else n.until = o.until;
  }
  const asking = [];
  function ask(mod, o, done) { // 玩法问你的话,一律标明是哪个玩法问的
    const box = el('div', { class: 'ask' }), end = (i) => { box.remove(); asking.splice(asking.indexOf(rec), 1); done(i); }, rec = { mod, box };
    box.append(el('small', { textContent: `“${mod.title}”问你` }), el('b', { textContent: o.title }), el('p', { textContent: o.text }), el('div', {}, o.choices.map((c, i) => el('button', { type: 'button', textContent: c, onclick: () => end(i) }))));
    asking.push(rec); hud.append(box); document.exitPointerLock?.();
  }

  // ------------------------------------------------------------ 玩法
  async function start(mod) {
    if (mod.on) return; mod.on = true; mod.error = ''; mod.bad = 0; mod.logs = []; panel();
    try {
      wasm ??= await (await fetch('/vendor/qjs/qjs.wasm')).arrayBuffer();
      if (/wh6\s*\.\s*find/.test(mod.code) && !objects) objects = (await (await api('/api/objects?all=1')).json()).objects;
    } catch (e) { mod.on = false; note(mod, 'error', `起不来:${e.message}`); return; }
    const line = mod.line = `${mod.layer.id}/${mod.name}`; mod.host = 0; mod.ids = [];
    const shared = await new Promise((ok) => { mod.told = ok; wsSend({ t: 'mod-in', m: line }); setTimeout(() => ok({}), 1500); });
    await Promise.all(coming); if (!mod.on) return;
    const tag = `${mod.layer.key}/${mod.name}`, room = mod.layer.id, undo = mod.undo = [], look = mod.look = { look: {} };
    let saved = {}; try { saved = JSON.parse(localStorage.getItem(`mod:${room}/${mod.name}`) || '{}'); } catch {}
    const within = (fn) => (...a) => { const was = current; current = mod.layer; try { return fn(...a); } finally { current = was; } }, k = (id) => `${tag}:${id}`;
    const view = {
      log: (level, text) => note(mod, level, text), put: within((id, s, at, rot) => stage.put(k(id), s, at, rot)), set: within((id, o, spec) => { const x = stage.objects.get(k(id)); if (x) x.spec = spec; stage.set(k(id), o); }), pose: (id, at, rot) => stage.pose(k(id), at, rot), gait: (id, v) => stage.gait(k(id), v), remove: (id) => stage.drop(k(id)), say: (id, t, s) => stage.say(k(id), t, s),
      base: within((match, set) => { if (set) stage.base(match, set, undo); else for (const f of undo.splice(0).reverse()) f(); }), look: (o) => { if (!stage.looks.includes(look)) stage.looks.push(look); for (const [a, b] of Object.entries(o)) look.look[a] = b; stage.relook(); },
      hud: (o) => hudOp(mod, o), ask: (o, done) => ask(mod, o, done), sound: within((o) => audio.run(o)), camera: (o) => stage.camera(o), fx: (o) => stage.burst(o), wear: within((s) => { ctx.wear?.(s ? stage : null, s, `${tag}:wear`); }), end: () => halt(mod),
      clear: () => { for (const f of undo.splice(0).reverse()) f(); const i = stage.looks.indexOf(look); if (i >= 0) stage.looks.splice(i, 1); stage.relook(); for (const n of mod.hud.values()) n.remove(); mod.hud.clear(); mod.point = null; for (const a of asking.filter((x) => x.mod === mod)) { a.box.remove(); asking.splice(asking.indexOf(a), 1); } audio.clear(); stage.clear(); ctx.wear?.(null); },
    };
    mod.core = createCore({ nav, view, me, places, files: Object.keys(mod.layer.doc.files || {}), world: room, name: account.name, id: () => ctx.myId(), players: () => [...others.values()].filter((o) => mod.ids.includes(o.id)).map((o) => ({ id: o.id, name: o.name, x: o.x, y: o.y, z: o.z, a: o.a, v: o.v })), host: () => !mod.host || mod.host === ctx.myId(), saved,
      save: (s) => { try { localStorage.setItem(`mod:${room}/${mod.name}`, JSON.stringify(s)); } catch {} }, state: shared,
      board: { add: (o) => account.role === 'visitor' ? Promise.resolve() : api(`/api/worlds/${room}/board`, o).catch(() => {}), top: async (name) => (await (await api(`/api/worlds/${room}/board?name=${encodeURIComponent(name)}`)).json()).rows },
      room: { send: (type, data) => wsSend({ t: 'room', m: line, k: type, d: data }), set: (key, v) => wsSend({ t: 'state-set', m: line, k: key, d: v }) } });
    mod.worker = new Worker('/play/worker.js', { type: 'module' });
    mod.waiting = true; mod.sent = performance.now() + 6000; mod.acc = 0;
    mod.worker.onmessage = ({ data }) => {
      if (!mod.on) return; mod.waiting = false; mod.core.run(data.ops);
      if (data.error) { note(mod, 'error', data.error); if (data.first || data.dead) { note(mod, 'warn', data.first ? '脚本没跑起来,停了' : '连着几次出问题,停了'); halt(mod); return; } }
    };
    mod.worker.onerror = (e) => { note(mod, 'error', e.message || '线程出错'); halt(mod); };
    const code = mod.code;
    mod.worker.postMessage({ t: 'start', code, file: `${mod.name}.js`, wasm, world: nav.world, grids: layers.flatMap(gridsIn).filter((g) => raws.has(g.sha)).map((g) => ({ ...g, raw: raws.get(g.sha) })), objects: /wh6\s*\.\s*find/.test(code) ? objects : null, init: mod.core.start() });
    panel();
  }
  function halt(mod) { if (!mod.on) return; mod.on = false; if (mod.line) wsSend({ t: 'mod-out', m: mod.line }); mod.worker?.terminate(); mod.worker = null; mod.core?.stop(); mod.core = null; for (const k of [...stage.objects.keys()]) if (k.startsWith(`${mod.layer.key}/${mod.name}:`)) stage.drop(k); panel(); if (mod.layer.gate && spotOn === mod.layer) leaveSpot(); else if (info?.gate && mod.layer.id === info.id && !mod.error) say('玩完了。点右上角“回主世界”,或者在“玩法”里再来一次'); }
  function note(mod, level, text) { mod.logs.push({ level, text }); if (mod.logs.length > 100) mod.logs.shift(); if (level === 'error') { const again = mod.error === text; mod.error = text; mod.bad = (mod.bad || 0) + 1; if (!again) { console.warn(`[${mod.name}]`, text); report(mod); } if (mod.bad === 60 && mod.on) setTimeout(() => { note(mod, 'warn', '一直在出错,停了'); halt(mod); }); } if (panelOpen) panel(); }
  let reported = 0;
  function report(mod) { if (account.role === 'visitor') return; if (!info?.canEdit && reported++ > 5) return; api(`/api/worlds/${mod.layer.id}/report`, { mod: mod.name, text: mod.error.slice(0, 600) }).catch(() => {}); }

  // ------------------------------------------------------------ 载入与更新
  // 主世界里原地玩的小游戏:只有你这边多出它的摆设,走远了自己收掉
  async function playSpot(gate) {
    if (spotOn) return; const { layer } = await (await api(`/api/gates/${gate.key}/spot`)).json(); if (spotOn) return;
    spotOn = Object.assign(layer, { gate }); layers.push(layer); lay(layer); adopt(layer); stage.relook(); const m = mods.find((x) => x.layer === layer); if (m) await start(m); else leaveSpot(); panel();
  }
  function leaveSpot() { const l = spotOn; if (!l) return; spotOn = null; lift(l); layers.splice(layers.indexOf(l), 1); for (const m of mods.filter((x) => x.layer === l)) mods.splice(mods.indexOf(m), 1); stage.relook(); panel(); }
  const adopt = (l) => { for (const [name, m] of Object.entries(l.mods || {})) mods.push({ name, title: m.title || name, about: m.about || '', auto: m.auto !== false, code: m.code, layer: l, on: false, logs: [], hud: new Map() }); };
  async function load(given) {
    const data = given || await (await api(`/api/worlds/${encodeURIComponent(worldId)}/play`)).json();
    if (data.id !== worldId) return data; ctx.onGates?.(data.gates || []);
    info = data; const keep = new Map(layers.map((l) => [l.key, l])), was = new Set(mods.filter((m) => m.on).map((m) => `${m.layer.key}/${m.name}`)), fresh = !keep.size;
    const next = data.layers.map((l) => { const o = keep.get(l.key); return o && o.stamp === l.stamp ? o : l; });
    if (spotOn) next.push(spotOn);
    if (layers.some((l) => !next.includes(l)) || next.some((l) => !l.keys)) ctx.onLook?.({}); // 场景要换,先把砸坏的复原
    for (const l of [...layers]) if (!next.includes(l)) lift(l);
    mods.splice(0, mods.length, ...mods.filter((m) => next.includes(m.layer)));
    layers.splice(0, layers.length);
    for (const l of next) { layers.push(l); if (!l.keys) { lay(l); adopt(l); } }
    stage.relook(); panel();
    for (const m of mods) if (!m.on && (was.has(`${m.layer.key}/${m.name}`) || ((m.auto || data.gate) && !m.layer.gate && (fresh || !keep.has(m.layer.key))))) start(m);
    ctx.onLook?.(stage.merged()); return data;
  }

  // ------------------------------------------------------------ 面板:这个世界里有什么玩法、出了什么错
  const box = el('aside', { id: 'playbox', hidden: true }); document.body.append(box);
  const post = async (u, b) => (await api(u, b)).json();
  function panel() {
    ctx.button.textContent = mods.some((m) => m.on) ? `玩法 (${mods.filter((m) => m.on).length})` : '玩法';
    if (!panelOpen || !info) return;
    const note2 = el('textarea', { rows: 2, maxLength: 300, placeholder: '哪里好玩、哪里别扭?作者和他的 AI 会看到' });
    box.replaceChildren(el('header', {}, el('b', { textContent: info.name }), el('button', { type: 'button', textContent: '关', onclick: () => toggle(false) })),
      info.id !== 'main' && el('p', { textContent: `${info.author} ${info.gate ? '做的玩法' : '的平行世界'}${info.about ? `:${info.about}` : ''}` }),
      ...mods.map((m) => el('article', {}, el('header', {}, el('b', { textContent: m.title }), el('button', { type: 'button', textContent: m.on ? '停' : '开始', onclick: () => (m.on ? halt(m) : start(m)) })), m.about && el('p', { textContent: m.about }), info.id === 'main' && el('small', { textContent: `来自 ${m.layer.author} 的“${m.layer.name}”` }),
        m.logs.length && (m.error || info.canEdit) ? el('pre', { textContent: m.logs.slice(-12).map((l) => (l.level === 'log' ? '' : l.level === 'warn' ? '⚠ ' : '✗ ') + l.text).join('\n') }) : null)),
      !mods.length && el('p', { textContent: info.id === 'main' ? '主世界的玩法都在各处的入口里,走过去就能进。菜单里的“平行世界”也能直接去。' : '这个世界还没有玩法。' }),
      info.id !== 'main' && el('footer', {}, note2, el('button', { type: 'button', textContent: '留个话', onclick: async () => { if (!note2.value.trim()) return; try { await post(`/api/worlds/${info.id}/feedback`, { text: note2.value, at: [+me.x.toFixed(1), +me.y.toFixed(1)] }); note2.value = ''; say('留好了'); } catch (e) { say(e.message); } } }), info.shared && el('button', { type: 'button', textContent: '复制链接', onclick: async (e) => { try { await navigator.clipboard.writeText(`${location.origin}/#w=${info.id}`); e.target.textContent = '复制好了'; } catch { say(`${location.origin}/#w=${info.id}`); } } })),
      el('footer', {}, el('button', { type: 'button', textContent: audio.on ? '声音:开' : '声音:关', onclick: () => { audio.toggle(); panel(); } })));
  }
  function toggle(v = !panelOpen) { panelOpen = v; box.hidden = !v; if (v) document.exitPointerLock?.(); panel(); }

  const NAMES = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Space: 'space', ShiftLeft: 'shift', ShiftRight: 'shift' };
  const keyName = (c) => NAMES[c] || c.replace(/^(Key|Digit)/, '').toLowerCase();
  let hudAcc = 0;
  return {
    load, reload: () => load(), toggle, stage, playSpot, leaveSpot, get spot() { return spotOn?.gate || null; },
    async open(id, data) { worldId = id; return load(data); },
    async leave() { leaveSpot(); for (const m of mods) halt(m); for (const l of layers) lift(l); layers.splice(0); mods.splice(0); info = null; stage.relook(); toggle(false); },
    online() { for (const m of mods) if (m.on && m.line) wsSend({ t: 'mod-in', m: m.line }); },
     mods, get info() { return info; }, get asking() { return asking.length > 0; }, start, halt, audio,
    key(e, down) { if (asking.length && down && /^Digit[1-6]$/.test(e.code)) { asking.at(-1).box.querySelectorAll('button')[Number(e.code[5]) - 1]?.click(); return true; } if (!e.repeat) for (const m of mods) if (m.on) m.core?.key(keyName(e.code), down); return false; },
    // 点一下:从准星或手指的位置射出去
    click(x, y) {
      if (!mods.some((m) => m.on && m.core?.listens.has('click')) && !mods.some((m) => m.on && [...(m.core?.things.values() || [])].some((t) => t.watch.has('click')))) return;
      ray.setFromCamera(new THREE.Vector2((x / innerWidth) * 2 - 1, 1 - (y / innerHeight) * 2), camera); const h = stage.pick(ray); if (!h && !ctx.hit) return; const p = h?.point || null;
      for (const m of mods) if (m.on && m.core) { const pre = `${m.layer.key}/${m.name}:`, id = h?.thing?.startsWith(pre) ? Number(h.thing.slice(pre.length)) : 0; m.core.click(p ? [+p.x.toFixed(2), +(-p.z).toFixed(2), +p.y.toFixed(2)] : null, id); }
    },
    message(m) {
      if (m.t === 'mod-state') { for (const x of mods) if (x.on && x.line === m.m) { if (x.core) for (const [k, v] of Object.entries(m.state)) x.core.push({ name: 'state', key: k, value: v }); else x.told?.(m.state); } return true; }
      if (m.t === 'mod') { for (const x of mods) if (x.on && x.line === m.m) { x.host = m.host; x.ids = m.ids; } return true; }
      if (m.t === 'room' || m.t === 'state-set') { for (const x of mods) if (x.on && x.line === m.m) x.core?.push(m.t === 'room' ? { name: 'message', args: [m.k, m.d, m.from] } : { name: 'state', key: m.k, value: m.d }); return true; }
      if (m.t === 'world') { if (m.id === worldId || layers.some((l) => l.id === m.id) || worldId !== 'main') load().then(() => { if (m.text) say(m.text); }).catch((e) => say(e.message)); return true; }
      return false;
    },
    event(name, arg) { for (const m of mods) if (m.on) m.core?.push({ name, args: [arg] }); },
    frame(dt) {
      for (const m of mods) {
        if (!m.on || !m.core) continue; m.acc += dt;
        if (m.waiting) { if (performance.now() - m.sent > 2500 && !document.hidden) { note(m, 'error', '脚本卡住不动,停了'); halt(m); } continue; }
        if (m.acc < RATE) continue;
        const d = Math.min(0.25, m.acc); m.acc = 0; m.waiting = true; m.sent = performance.now();
        m.worker.postMessage({ t: 'tick', state: m.core.step(d), extra: nav.extra.size < 300 ? [...nav.extra.values()] : [] });
      }
      for (const m of mods) if (m.on && me.ride && m.core?.things.get(me.ride.t.id) === me.ride.t) stage.pose(`${m.layer.key}/${m.name}:${me.ride.t.id}`, [me.x, me.y, me.h], me.yaw * 180 / Math.PI, true);
      if (spotOn?.spot) { const [x, y, h, r] = spotOn.spot.length > 3 ? spotOn.spot : [spotOn.spot[0], spotOn.spot[1], 0, spotOn.spot[2]]; void h; if (Math.hypot(me.x - x, me.y - y) > r + 6) { say(`走远了,“${spotOn.gate.name}”收起来了`); for (const m of mods.filter((q) => q.layer === spotOn)) halt(m); leaveSpot(); } }
      stage.frame(dt);
      hudAcc += dt; if (hudAcc < 0.1) return; hudAcc = 0;
      let to = null;
      for (const m of mods) { if (!m.on || !m.core) continue; for (const n of m.hud.values()) if (n.until !== undefined) { const s = Math.max(0, n.until - m.core.now); n.textContent = `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`; } if (m.point) { const p = m.point.to.thing ? m.core.things.get(m.point.to.thing)?.at : m.point.to; if (p) to = { p, label: m.point.label }; } }
      arrow.hidden = !to;
      if (to) { const dx = to.p[0] - me.x, dy = to.p[1] - me.y, a = Math.atan2(-dx, dy) - me.yaw; arrow.style.setProperty('--a', `${-a}rad`); arrow.dataset.t = `${to.label ? `${to.label} ` : ''}${Math.round(Math.hypot(dx, dy))} 米`; }
    },
  };
}
