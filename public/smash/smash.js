// 拆楼:只在世界的 look 里写了 smash: true 时才加载。大锤、破坏、碎块、声音、手感都从这里串起来。
import * as THREE from 'three';
import { createSoup } from './soup.js';
import { createWreck, kindOf } from './wreck.js';
import { createCollapse } from './collapse.js';
import { createTiles } from './tiles.js';
import { createBodies } from './bodies.js';
import { createMats } from './mats.js';
import { createFx } from './fx.js';
import { createHammer } from './hammer.js';
import { createSound } from './sound.js';
import { ray, unit, triNormal, dot, cross } from './cut.js';

const REACH = 3.3, el = (tag, p = {}, ...k) => { const n = Object.assign(document.createElement(tag), p); n.append(...k); return n; };

export async function createSmash({ scene, camera, renderer, me, nav, lights, world, wsSend, room, touch, say, tell = () => {}, onChange = () => {}, onTouch, onFree, warm }) {
  tell('备料'); const mats = await createMats(); tell('装物理'); const P = await import('/vendor/rapier.mjs'), RA = P.default?.World ? P.default : P; await RA.init();
  tell('认墙'); const soup = createSoup({ scene, kindOf, onTouch, onFree, aoRect: world.aoRect, skipObject: (o) => o.isSprite || o.isPoints || ['smash', 'rubble', 'smashfx', 'hammer', 'pack'].includes(o.name) || o.userData.person });
  const wreck = createWreck({ soup, mats }), tiles = createTiles({ soup, nav }), bodies = createBodies(RA, { scene, soup, budget: lights.hi ? 420 : 160 }), fx = createFx({ scene, camera, lights, nav, hi: lights.hi, mats }), hammer = createHammer({ scene, camera });
  const sound = createSound({ enabled: () => localStorage.getItem('sound') !== '0', list: window.__sfx || {} });
  const load = createCollapse({ soup, coreOf: wreck.coreOf }), falling = new Set(), todo = new Set(); // falling:正在塌的楼;todo:要重算走路的地方(2 米一块)
  const idle = [...load.all.values()].sort((a, b) => Math.hypot(a.box[0] - me.x, a.box[2] + me.y) - Math.hypot(b.box[0] - me.x, b.box[2] + me.y)); const prep = setInterval(() => { const b = idle.shift(); if (b) load.open(b); else clearInterval(prep); }, 400);
  // 显卡先把断面和碎块的材质编好,第一锤才不卡。碎块是另一种画法,要单独编;同一类材质编一个就够
  { const tiny = new THREE.PlaneGeometry(0.001, 0.001), group = new THREE.Group(), kinds = new Map(), core = [mats.concrete, mats.brick, mats.soil, mats.stone, mats.wood, mats.rebar, mats.metal]; for (const m of [...core, mats.crack[0]]) { const q = new THREE.Mesh(tiny, m); q.receiveShadow = q.castShadow = true; group.add(q); }
    for (const s of [...soup.sources, ...soup.leaves]) { const m = s.m, k = [m.customProgramCacheKey(), m.type, !!m.map, !!m.normalMap, !!m.roughnessMap, !!m.metalnessMap, !!m.emissiveMap, !!m.aoMap, m.vertexColors, m.alphaTest > 0, m.transparent, m.side].join(); if (!kinds.has(k)) kinds.set(k, m); }
    for (const m of [...core, ...kinds.values()]) { const b = bodies.batch(m).mesh; if (!b.instanceCount) bodies.prime(m); } for (const m of kinds.values()) { const q = new THREE.Mesh(tiny, m); q.receiveShadow = q.castShadow = true; group.add(q); }
    group.position.set(me.x, -3, -me.y); scene.add(group); const go = warm || ((g) => renderer.compileAsync(g, camera, scene)); try { await go(group); await go(bodies.group); } catch {} group.removeFromParent(); }

  let hold = 0, shake = 0, stop = 0, slow = false, down = false, stat = { n: 0, t: 0 }, seed = (Math.random() * 1e9) | 0, calm = 0, fallFrom = null; const later = [], line = `${room}/smash`; wsSend({ t: 'mod-in', m: line });
  const jumpWas = me.canJump; me.canJump = 5.4;

  // ---- 界面
  const ring = el('div', { className: 'smash-aim' }, el('i')), info = el('div', { className: 'smash-info' }), help = el('div', { className: 'smash-help' }), big = touch ? el('button', { type: 'button', className: 'smash-hit', textContent: '砸' }) : null; help.innerHTML = touch ? '按住“砸”蓄力,松手砸下去' : '<b>左键</b>砸 · <b>按住</b>蓄力 · <b>空格</b>跳起来砸更狠 · <b>Q</b> 慢动作 · <b>R</b> 全部复原'; const ui = el('div', { id: 'smash' }, ring, info, help); if (big) ui.append(big); document.body.append(ui); setTimeout(() => help.classList.add('dim'), 14000);
  if (big) { big.onpointerdown = (e) => { e.preventDefault(); e.stopPropagation(); press(); }; big.onpointerup = big.onpointercancel = (e) => { e.preventDefault(); lift(); }; }

  // ---- 瞄准:先看正中间,从缝里穿过去了就往旁边找一圈
  const f3 = new THREE.Vector3();
  function aim() {
    camera.getWorldDirection(f3); const c = me.third ? [me.x, me.h + 1.55, -me.y] : camera.position.toArray(), d0 = [f3.x, f3.y, f3.z], max = REACH, b = [0, 1, 2].map((k) => Math.min(c[k], c[k] + d0[k] * max) - 0.35).concat([0, 1, 2].map((k) => Math.max(c[k], c[k] + d0[k] * max) + 0.35)), near = soup.gather(b).filter((t) => t.kind !== 'skin'), u = unit(cross(d0, Math.abs(d0[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0])), w = cross(u, d0);
    const shoot = (x, y) => { const d = unit(d0.map((v, k) => v + u[k] * x + w[k] * y)), h = ray(c, d, near, max); if (!h) return null; let N = unit(triNormal(h.tri.v)); if (dot(N, d) > 0) N = N.map((v) => -v); return { P: c.map((v, k) => v + d[k] * h.d), N, dir: d, on: h.tri, d: h.d }; };
    let best = shoot(0, 0); for (const r of [0.035, 0.075]) { if (best) break; for (let i = 0; i < 8; i++) { const h = shoot(Math.cos(i * 0.785) * r, Math.sin(i * 0.785) * r); if (h && (!best || h.d < best.d)) best = h; } }
    const rock = bodies.pick(c, d0, best ? best.d : max); return rock ? { rock: rock.o, P: c.map((v, k) => v + d0[k] * rock.d), N: d0.map((v) => -v), dir: d0, d: rock.d } : best;
  }

  // ---- 土床:坑底下永远垫着一层土,坑挖得再乱也看不穿
  const bed = { h: new Map(), mesh: null, C: 0.3, clear() { this.h.clear(); if (this.mesh) { this.mesh.geometry.dispose(); this.mesh.removeFromParent(); this.mesh = null; } },
    dig(P, R, D) { const C = this.C, n = Math.ceil(R * 1.7 / C), ci = Math.round(P[0] / C), cj = Math.round(P[2] / C); for (let j = -n; j <= n; j++) for (let i = -n; i <= n; i++) { const d = Math.hypot(i, j) * C / R; if (d > 1.7) continue; const k = `${ci + i},${cj + j}`, low = P[1] - D * 1.15 - 0.08, y = d < 1.15 ? low : low + (P[1] - 0.22 - low) * Math.min(1, (d - 1.15) / 0.5); this.h.set(k, Math.min(this.h.get(k) ?? 1e9, Math.min(y, P[1] - 0.2) + (Math.sin(i * 12.9 + j * 78.2) * 0.5) * 0.05)); } this.draw(); },
    draw() { const C = this.C, pos = [], uv = [], ix = [], id = new Map(); for (const [k, y] of this.h) { const [i, j] = k.split(',').map(Number); id.set(k, pos.length / 3); pos.push(i * C, y, j * C); uv.push(i * C * 0.8, j * C * 0.8); } for (const k of this.h.keys()) { const [i, j] = k.split(',').map(Number), a = id.get(k), b = id.get(`${i + 1},${j}`), c = id.get(`${i},${j + 1}`), d = id.get(`${i + 1},${j + 1}`); if (b === undefined || c === undefined || d === undefined) continue; ix.push(a, c, b, b, c, d); } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(ix); g.computeVertexNormals(); if (this.mesh) { this.mesh.geometry.dispose(); this.mesh.geometry = g; } else { this.mesh = new THREE.Mesh(g, wreck.coreOf(null, 'ground')); this.mesh.receiveShadow = true; this.mesh.name = 'smashbed'; soup.group.add(this.mesh); } } };
  // ---- 一锤
  const inside = (p) => { let n = 0; soup.query([p[0] - 0.2, p[1] + 1, p[2] - 0.2, p[0] + 0.2, p[1] + 9, p[2] + 0.2], (t) => { if (t.kind !== 'skin') n++; }); return n ? 0.95 : 0.3; };
  function apply({ P: at, N, dir, power, seed: s, kind, name }, mine) {
    const on = { kind, m: { name } }, r = wreck.hit({ P: at, N, dir, power, seed: s, on }), out = unit(N.map((v, k) => v * 0.8 - dir[k] * 0.2)), dull = kind === 'ground' ? 'soil' : kind, tone = r.chunks[0] ? wreck.coreOf(r.chunks[0].tris.at(-1).m, kind).name : name, wet = inside(at);
    // 碎块:贴着洞口的往外崩,大的慢、小的快
    for (const c of r.chunks) { const e = c.at.map((v, k) => v - at[k]), l = Math.hypot(...e) || 1, k = (2.6 + power * 3.8) * (0.55 + Math.random() * 0.9), through = c.metal || (r.kind !== 'ground' && Math.random() < 0.42) ? -1 : 1, v = N.map((q, i) => q * k * (through > 0 ? 0.75 : -0.9) + e[i] / l * k * 0.45 + (Math.random() - 0.5) * 0.8); if (r.kind === 'ground' || N[1] > 0.7) v[1] = Math.abs(v[1]) * 0.75 + 1.9 + (c.at[1] < at[1] && r.kind !== 'ground' ? -3 : 0); bodies.spawn({ tris: c.tris, vel: v, spin: [0, 0, 0].map(() => (Math.random() - 0.5) * 9), metal: c.metal, ghost: 0.16 }); }
    bodies.changed(r.B); bodies.unprop(at, r.R); bodies.blast(at, dir, 0.9 + power * 1.1, 2.2 + power * 4); soup.flush(); if (kind !== 'glass' || r.stone) for (let x = Math.floor((at[0] - r.R * 1.3) / 2); x <= Math.floor((at[0] + r.R * 1.3) / 2); x++) for (let y = Math.floor((-at[2] - r.R * 1.3) / 2); y <= Math.floor((-at[2] + r.R * 1.3) / 2); y++) todo.add(`${x},${y}`); lights.dirty();
    if (kind === 'ground') bed.dig(at, r.R, r.D);
    // 灰和渣
    const hard = r.stone > 0; if (hard) { fx.smoke(at, out, { n: Math.round(7 + power * 13), kind: tone, size: 0.32 + power * 0.42, speed: 2 + power * 2.6, life: 2.2 + power * 1.8, thick: 0.42 }); fx.smoke(at, out, { n: 5, kind: tone, size: 0.16, speed: 6, life: 0.6, thick: 0.75, spread: 0.45 }); fx.gravel(at, out, Math.round(50 + power * 130), tone, 3 + power * 3.4); }
    if (kind === 'metal' || r.bent > 60 && kind !== 'glass') fx.sparks(at, out, kind === 'metal' ? 26 + Math.round(power * 50) : 9, 4 + power * 3); if (r.shards.length) fx.glass(r.shards, dir, 3.6 + power * 2);
    // 声音
    const vol = 0.42 + power * 0.55, S = { at, inside: wet }; sound.play(dull, { ...S, vol, rate: 1.12 - power * 0.22 }); if (hard && kind === 'metal') sound.play('stone', { ...S, vol: vol * 0.6 }); if (!hard && kind !== 'metal' && kind !== 'glass') sound.play('rubble', { ...S, vol: 0.6 }); if (r.bent && hard && kind !== 'metal') sound.play('metal', { ...S, vol: 0.12, rate: 1.7 }); if (r.shards.length) sound.play('glass', { ...S, vol: Math.min(0.9, 0.35 + r.glass * 0.25) });
    later.push({ t: 0.05, f: () => { const l = (r.trees?.length ? r.trees : [null]).flatMap((tree) => wreck.loose({ P: at, R: r.R, D: r.D, tree })); for (const x of l) { const vol2 = (x.box[3] - x.box[0]) * (x.box[4] - x.box[1]) * (x.box[5] - x.box[2]); bodies.changed(x.box); bodies.spawn({ tris: x.tris, voxels: x.voxels, size: x.size, tree: x.tree, ...(x.tree && x.box[4] - x.box[1] > 2 && x.box[1] < at[1] + 1.2 ? { fixed: true, hinge: { at: [at[0] - N[0] * 0.2, x.box[1], at[2] - N[2] * 0.2], dir } } : {}), vel: dir.map((v) => v * 0.35), spin: x.tree ? [dir[2] * 0.7, 0, -dir[0] * 0.7] : [(Math.random() - 0.5) * 0.4, 0, (Math.random() - 0.5) * 0.4] }); if (vol2 > 0.6) { sound.play('fall', { at, vol: 0.35, rate: 1.3, inside: wet }); fx.smoke([(x.box[0] + x.box[3]) / 2, x.box[4], (x.box[2] + x.box[5]) / 2], [0, -0.4, 0], { n: 10, kind: tone, size: 0.5, speed: 1.2, life: 3, thick: 0.35 }); } tiles.update(x.box[0], -x.box[5], x.box[3], -x.box[2]); } soup.flush(); if (l.length) lights.dirty(); onChange(r.B, l);
      const c = hard || l.length ? load.check(at, r.B, { P: at, N, R: r.R, D: r.D }, l.map((x) => x.box)) : null; if (!c) return; if (mine) stat.use = c.use; if (c.fails) bring(c.b, c.at); else if (c.warn) { const k = (c.use - load.WARN) / (1 - load.WARN); sound.play('creak', { at: c.at, vol: 0.25 + k * 0.6, inside: wet }); shake += k * 0.35; for (let i = 0; i < 2 + k * 7; i++) trickle(c.b, c.at, 7); } } });
    if (mine) { stat.n += r.chunks.length; stat.t = 3; stop = 0.028 + power * 0.05; shake = Math.min(1.4, shake + 0.35 + power * 0.7); if (touch) navigator.vibrate?.(20 + power * 50); }
  }
  function strike(power) {
    const a = aim(), drop = me.air > 0 || me.vz < -2 ? Math.min(0.55, Math.abs(Math.min(0, me.vz || 0)) * 0.09) : 0; power = Math.min(1.5, power + drop); if (!a) { sound.play('whoosh', { vol: 0.35, inside: 0 }); return; }
    if (a.rock) { const o = a.rock, big2 = o.ext > 0.42 && o.gen < 2 && !o.tree; stop = 0.03; shake += 0.35; fx.smoke(a.P, a.N, { n: 6, size: 0.25, speed: 2, kind: o.kind }); fx.gravel(a.P, a.N, 30, o.kind, 3); sound.play('stone', { at: a.P, vol: 0.6, rate: 1.25 }); if (big2 && !o.fixed) smashUp(o, a.P, a.dir, 2 + power * 3); else bodies.blast(a.P, a.dir, 0.8, 5 + power * 6); return; }
    if (a.on.kind === 'ground') a.N = [0, 1, 0]; // 地上只往下挖
    const h = { P: a.P.map((v) => +v.toFixed(4)), N: a.N.map((v) => +v.toFixed(4)), dir: a.dir.map((v) => +v.toFixed(3)), power: +power.toFixed(2), seed: seed = (seed + 7919) | 0, kind: a.on.kind, name: a.on.m.name }; apply(h, true); wsSend({ t: 'room', m: line, k: 'hit', d: h });
  }
  // 大块摔在地上、或者被锤到:碎成几块
  function smashUp(o, at, dir, f, most = 16) {
    if (!bodies.live.has(o)) return; const tris = bodies.now(o), v = o.body.linvel(), n = Math.min(most, Math.max(most < 4 ? 2 : 4, Math.round(3 + o.ext * 3.2))), pts = []; for (let i = 0; i < 90 && pts.length < n; i++) { const t = tris[Math.floor(Math.random() * tris.length)], p = [0, 1, 2].map((k) => (t.v[0][k] + t.v[1][k] + t.v[2][k]) / 3 + (Math.random() - 0.5) * 0.12); if (pts.every((q) => Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) > o.ext / n * 1.1)) pts.push(p); } if (pts.length < 2) return;
    bodies.drop(o); for (const c of wreck.crumble(tris, pts)) { const e = c.at.map((q, k) => q - at[k]), l = Math.hypot(...e) || 1; bodies.spawn({ tris: c.tris, gen: o.gen + 1, metal: o.metal, block: o.block, vel: [v.x * 0.5 + e[0] / l * f * 0.4 + dir[0] * f * 0.3, v.y * 0.25 + Math.abs(e[1] / l) * f * 0.25, v.z * 0.5 + e[2] / l * f * 0.4 + dir[2] * f * 0.3], spin: [0, 0, 0].map(() => (Math.random() - 0.5) * 5) }); }
  }

  // 天花板往下掉灰
  function trickle(b, at, r) { const x = at[0] + (Math.random() - 0.5) * r * 2, z = at[2] + (Math.random() - 0.5) * r * 2, h = ray([x, at[1] + 0.2, z], [0, 1, 0], soup.gather([x - 0.1, at[1], z - 0.1, x + 0.1, at[1] + 7, z + 0.1]).filter((t) => t.kind === 'stone' || t.kind === 'core'), 7); if (!h) return; const p = [x, at[1] + 0.2 + h.d - 0.06, z]; fx.smoke(p, [0, -1, 0], { n: 4, size: 0.2, speed: 1.3, life: 1.9, thick: 0.42, spread: 0.25 }); fx.gravel(p, [0, -0.4, 0], 12, '', 1); }
  // ---- 整栋塌:先吱呀两秒(这会儿在后台把楼切开),再从撑不住的地方往外一片片垮
  function bring(b, at) { if (b.down) return; b.down = true; falling.add({ b, at, t: 0, job: load.split(b, lights.hi ? 300 : 150), stage: 0 }); say('撑不住了,快跑!'); sound.play('creak', { at, vol: 1, inside: 0.9 }); }
  function collapse(f, dt, real) {
    f.t += dt; const b = f.b, mid = [(b.box[0] + b.box[3]) / 2, (b.box[2] + b.box[5]) / 2], far = Math.max(0, Math.hypot(Math.max(b.box[0] - me.x, 0, me.x - b.box[3]), Math.max(b.box[2] + me.y, 0, -me.y - b.box[5]))), close = Math.max(0.12, 1 - far / 90);
    if (f.stage === 0) {
      const end = performance.now() + 7; while (!f.done && performance.now() < end) f.done = f.job.next().done; if (Math.random() < real * 14) trickle(b, f.at, 10); if (Math.random() < real * 1.7) sound.play('creak', { at: f.at, vol: 0.5 + Math.random() * 0.5, rate: 0.8 + Math.random() * 0.5, inside: 0.8 }); shake = Math.max(shake, (0.2 + Math.min(1, f.t / 2) * 0.4) * close);
      if (!f.done || f.t < 2) return; f.stage = 1; f.t = 0;
      const when = load.plan(b), glass = []; bodies.room(b.pieces.length + 260); for (const s of soup.leaves) if (s.part === b.part) soup.take(s); for (const s of b.sources) { if (!s.gone && s.kind === 'glass') for (const t of soup.open(s)) if (!t.gone && Math.random() < 0.5) glass.push(t.v[0].slice(0, 3)); soup.take(s); } for (const t of b.list) if (t.patch) soup.kill(t); soup.query([b.box[0] - 0.2, b.box[1], b.box[2] - 0.2, b.box[3] + 0.2, b.box[4] + 0.2, b.box[5] + 0.2], (t) => { if (t.kind === 'skin' && t.patch) soup.kill(t); }); fx.glass(glass, [0, 0.1, 0], 3); sound.play('glass', { at: f.at, vol: 1, inside: 0.6 }); sound.play('collapse', { at: f.at, vol: 1.2, inside: 0.9 });
      f.wait = []; for (const s of b.pieces) { const t = when(...s.p), o = bodies.spawn({ tris: s.tris, fixed: true, gen: 1, block: true }); if (!o) continue; if (t === null) { o.stay = true; } f.wait.push({ t: t ?? 1e9, o, y: s.p[1] }); } f.wait.sort((p, q) => p.t - q.t); f.last = f.wait.reduce((m, w) => (w.t < 1e8 ? Math.max(m, w.t) : m), 0); b.list = b.pieces = null; bodies.changed(b.box); soup.flush(); lights.dirty(); return;
    }
    let n = 0; while (f.wait.length && f.wait[0].t <= f.t) { const { o } = f.wait.shift(), p = o.body.translation(), dx = mid[0] - p.x, dz = mid[1] - p.z, l = Math.hypot(dx, dz) || 1, low = p.y < b.box[1] + 3.5; bodies.release(o, [dx / l * (low ? -1.6 : 0.5) + (Math.random() - 0.5) * 0.7, -0.4 - Math.random() * 0.8, dz / l * (low ? -1.6 : 0.5) + (Math.random() - 0.5) * 0.7], [0, 0, 0].map(() => (Math.random() - 0.5) * 0.7)); if (n++ < 6) { fx.smoke([p.x, p.y, p.z], [0, -0.4, 0], { n: 4, kind: Math.random() < 0.4 ? 'core_brick' : '', size: 2.4, speed: 2.4, life: 6, thick: 0.6, spread: 1, drag: 1.2 }); } if (n === 1 && Math.random() < 0.35) sound.play('fall', { at: [p.x, p.y, p.z], vol: 0.7, rate: 0.75 + Math.random() * 0.4, inside: 0.7 }); }
    // 贴着地往外滚的尘浪
    if (f.t > 0.7 && f.t < f.last + 4 && (f.puff = (f.puff || 0) + dt) > 0.05) { f.puff = 0; const a = Math.random() * 6.28, x = mid[0] + Math.cos(a) * (b.box[3] - b.box[0]) * 0.5 * Math.random() ** 0.4, z = mid[1] + Math.sin(a) * (b.box[5] - b.box[2]) * 0.5 * Math.random() ** 0.4, d = Math.hypot(x - f.at[0], z - f.at[2]); if (d < 9 + f.t * 11) fx.smoke([x, b.box[1] + 1 + Math.random() * 2, z], [Math.cos(a) * 0.9, 0.1, Math.sin(a) * 0.9], { n: 5, kind: Math.random() < 0.3 ? 'core_brick' : '', size: 4.2, speed: 11, life: 10, thick: 0.75, spread: 0.45, drag: 0.8 }); }
    shake = Math.max(shake, Math.min(1.25, 0.5 + f.t * 0.4) * close * Math.max(0, 1 - Math.max(0, f.t - f.last - 1) / 2.5));
    if (f.t > f.last + 3) { falling.delete(f); bodies.room(120); for (const w of f.wait) if (w.o.stay) w.o.asleep = 9; for (let x = Math.floor((b.box[0] - 8) / 2); x <= Math.floor((b.box[3] + 8) / 2); x++) for (let y = Math.floor((-b.box[5] - 8) / 2); y <= Math.floor((-b.box[2] + 8) / 2); y++) todo.add(`${x},${y}`); onChange(b.box, []); }
  }
  // 躺稳了的大块并进场景:走得上去、还能接着砸,也不再占物理
  let bakeAcc = 0; const kindAs = (m) => (/^(leaf_|membrane|straw)/.test(m.name) ? 'leaf' : /^core_(metal|rebar)/.test(m.name) ? 'metal' : /^core_/.test(m.name) ? 'core' : kindOf(m.name || '', { userData: {}, name: '' }) || 'stone');
  function bake(dt) {
    if ((bakeAcc += dt) < 0.4) return; bakeAcc = 0; let n = 0; const boxes = []; for (const o of [...bodies.live]) { if (n >= 22) break; const rest = o.fixed ? o.asleep : o.body.isSleeping(); if (!rest || o.ext < 0.75) { o.asleep = o.fixed ? o.asleep : 0; continue; } if ((o.asleep = (o.asleep || 0) + 0.4) < 1.2) continue; const b = [1e9, 1e9, 1e9, -1e9, -1e9, -1e9]; for (const t of bodies.now(o)) { const k = kindAs(t.m); if (k === 'glass') continue; const q = soup.put({ v: t.v, m: t.m, kind: k, rubble: !o.stay }); for (let i = 0; i < 3; i++) { b[i] = Math.min(b[i], q.box[i]); b[i + 3] = Math.max(b[i + 3], q.box[i + 3]); } } if (o.stay) bodies.drop(o); else bodies.leave(o); boxes.push(Object.assign(b, { stay: o.stay })); n++; }
    if (!n) return; soup.flush(); lights.dirty(); for (const b of boxes) { if (b.stay) bodies.changed(b); for (let x = Math.floor(b[0] / 2); x <= Math.floor(b[3] / 2); x++) for (let y = Math.floor(-b[5] / 2); y <= Math.floor(-b[2] / 2); y++) todo.add(`${x},${y}`); onChange(b, []); }
  }

  let fails = 0; const cant = () => { fails++; }, can = () => { if (document.pointerLockElement) fails = 0; }; document.addEventListener('pointerlockerror', cant); document.addEventListener('pointerlockchange', can); // 连着三次都锁不住鼠标,才当这台机器锁不了,直接点也能砸
  function press() { if (hammer.act === 'swing' || down) return; sound.wake(); down = hammer.raise(); hold = 0; }
  function lift() { if (!down) return; down = false; const c = hammer.charge, power = 0.3 + 0.7 * c; sound.play('whoosh', { vol: 0.14 + c * 0.2, rate: 1.2 - c * 0.35, inside: 0 }); hammer.swing(() => strike(power)); }
  function reset(quiet) { later.length = 0; falling.clear(); todo.clear(); bed.clear(); load.clear(); bodies.room(0); bodies.clear(); soup.restore(); tiles.clear(); wreck.clear(); fx.clear(); stat = { n: 0, t: 0 }; lights.dirty(); onChange(null, []); me.z = nav.surface(me.x, me.y, Math.max(0, me.h)).z; if (!quiet) say('全部复原了'); }

  let dirtyAcc = 0;
  const api = {
    load, bring, falling, soup, bodies, wreck, fx, hammer, tiles, mats, aim, apply, reset, strike,
    get slow() { return slow; },
    down(e) { if (e.pointerType === 'touch') return false; if (e.button !== 0) return false; if (document.pointerLockElement || fails > 2) { press(); return true; } return false; },
    up() { if (!down || touch) return false; lift(); return true; },
    key(e) { if (e.repeat) return false; if (e.code === 'KeyQ') { slow = !slow; return true; } if (e.code === 'KeyR') { reset(); wsSend({ t: 'room', m: line, k: 'reset', d: 1 }); return true; } return false; },
    message(m) { if (m.m !== line) return false; if (m.t === 'room') { if (m.k === 'hit' && m.d && [m.d.P, m.d.N, m.d.dir].every((v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite)) && Number.isFinite(m.d.power)) apply({ ...m.d, power: Math.min(1.5, Math.max(0, m.d.power)), seed: m.d.seed | 0, kind: String(m.d.kind), name: String(m.d.name) }, false); else if (m.k === 'reset') { reset(true); say('有人把楼复原了'); } } return true; },
    online() { wsSend({ t: 'mod-in', m: line }); },
    /** 每帧一次,在画之前。返回镜头该抖多少 */
    frame(dt) {
      const real = dt; if (stop > 0) { stop -= dt; dt *= 0.04; } else if (slow) dt *= 0.22; if (down) hold += real;
      for (let i = later.length - 1; i >= 0; i--) if ((later[i].t -= dt) <= 0) later.splice(i, 1)[0].f();
      for (const f of [...falling]) collapse(f, dt, real); bake(real); if (todo.size) { const end = performance.now() + 5; for (const k of [...todo]) { todo.delete(k); const [x, y] = k.split(',').map(Number); tiles.update(x * 2 + 0.5, y * 2 + 0.5, x * 2 + 1, y * 2 + 1); if (performance.now() > end) break; } }
      sound.listen({ x: camera.position.x, y: camera.position.y, z: camera.position.z, yaw: me.yaw }); const b = bodies.frame(dt, me); let n = 0;
      for (const k of b.knocks) { if (!bodies.live.has(k.o)) continue; const m = Math.min(1, k.o.ext), at = [k.p.x, k.p.y, k.p.z];
        if (k.o.block) { if (k.dv < 3.2) continue; if (n++ < 4) { sound.play('fall', { at, vol: 0.5, rate: 0.8 + Math.random() * 0.5, inside: 0.6 }); fx.smoke(at, [0, 0.4, 0], { n: 6, kind: Math.random() < 0.4 ? 'core_brick' : '', size: 2.6, speed: 5, life: 7, thick: 0.6, spread: 1.1, drag: 1.1 }); fx.gravel(at, [0, 0.7, 0], 26, k.o.kind, 4.5); } if (k.dv > 5 && k.o.gen < 2 && Math.random() < 0.3 && bodies.live.size < (lights.hi ? 440 : 200)) smashUp(k.o, at, [0, 0, 0], k.dv * 0.3, 3); continue; } if (k.o.tree) { if (k.dv > 2.2 && n++ < 3) { sound.play('fall', { at, vol: Math.min(1, k.dv * 0.1), rate: 1.2, inside: 0.2 }); fx.smoke(at, [0, 0.3, 0], { n: 18, kind: 'core_soil', size: 0.9, speed: 3, life: 3, thick: 0.35, spread: 1.4 }); } continue; } if (k.o.big && k.dv > 3.4) { sound.play('fall', { at, vol: Math.min(1.1, 0.4 + k.o.ext * 0.16), inside: inside(at) }); fx.smoke(at, [0, 0.3, 0], { n: 22, kind: k.o.kind, size: 0.5 + m * 0.6, speed: 3.2, life: 4, thick: 0.5, spread: 1 }); fx.gravel(at, [0, 0.6, 0], 90, k.o.kind, 3.5); const d = Math.hypot(at[0] - me.x, at[2] + me.y); shake += Math.max(0, 0.9 - d * 0.05) * Math.min(1, k.o.ext / 2); smashUp(k.o, [at[0], at[1] - k.o.ext * 0.4, at[2]], [0, 0, 0], k.dv * 0.6); continue; }
        if (k.o.ext > 0.75 && k.dv > 6 && k.o.gen < 2 && !k.o.metal) smashUp(k.o, at, [0, 0, 0], k.dv * 0.4); if (n++ < 5 && k.dv > 1.7) sound.play(k.o.metal ? 'metal' : 'rubble', { at, vol: Math.min(0.55, k.dv * 0.055 * (0.35 + m)), rate: 1.5 - m * 0.75, inside: 0.6 }); if (k.dv > 3.5 && m > 0.2) fx.smoke(at, [0, 0.4, 0], { n: 2, kind: k.o.kind, size: 0.16 + m * 0.25, speed: 0.8, life: 1.4, thick: 0.28 }); }
      fx.frame(dt); if (soup.frame(dt) || b.moving) { dirtyAcc += real; if (dirtyAcc > (b.moving > 120 ? 0.16 : lights.hi ? 0.06 : 0.12)) { dirtyAcc = 0; lights.dirty(); } calm = 0.3; } else if (calm > 0 && (calm -= real) <= 0) lights.dirty();
      // 从高处掉下来,落地也震一下
      if (me.air > 0) fallFrom = Math.max(fallFrom ?? -99, me.z + me.air); else if (fallFrom !== null) { const h = fallFrom - me.z; if (h > 1.4) { shake += Math.min(0.9, h * 0.14); sound.play('soil', { vol: 0.3, rate: 1.1 }); fx.smoke([me.x, me.z + 0.05, -me.y], [0, 0.1, 0], { n: 8, size: 0.35, speed: 1.6, life: 1.6, thick: 0.3, spread: 1.4 }); } fallFrom = null; }
      shake = Math.max(0, shake - real * 2.7); const s = shake * shake, t = performance.now() / 1000, q = (a, w) => Math.sin(t * w + a) * 0.6 + Math.sin(t * w * 1.73 + a * 3) * 0.4; if (s > 0.0005) { camera.rotation.x += q(1, 41) * 0.022 * s; camera.rotation.y += q(5, 37) * 0.017 * s; camera.rotation.z += q(9, 33) * 0.024 * s; camera.position.y += q(3, 45) * 0.018 * s; camera.updateMatrixWorld(); }
      hammer.frame(real, me, stop > 0); ring.style.setProperty('--c', down ? hammer.charge : 0); ring.classList.toggle('on', down);
      if (stat.t > 0) { stat.t -= real; info.textContent = `砸下来 ${stat.n} 块${stat.use > 1 / load.SPARE + 0.02 ? ` · 最吃力的柱子已经扛到极限的 ${Math.min(99, Math.round(stat.use * 100))}%` : ''}`; info.style.opacity = Math.min(1, stat.t); } ui.classList.toggle('slow', slow); if (big) big.style.setProperty('--c', down ? hammer.charge : 0);
    },
    close() { document.removeEventListener('pointerlockerror', cant); document.removeEventListener('pointerlockchange', can); clearInterval(prep); reset(true); wsSend({ t: 'mod-out', m: line }); me.canJump = jumpWas; soup.close(); bodies.close(); fx.close(); hammer.close(); sound.close(); ui.remove(); },
  };
  return api;
}
