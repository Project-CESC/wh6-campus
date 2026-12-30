// 玩法的“现场”:收沙箱发来的指令,管着摆出来的东西、走路的人物、球、触发区,再把结果告诉沙箱。
// 画面、声音交给 view(网页里是 stage.js;服务器试跑时只记一笔账)。这个文件网页和服务器共用,所以试跑的结果和真玩一致。
export const LIMIT = { things: 400, opsPerTick: 400, opBytes: 24000, text: 300, room: 12 };
const num = (v, lo, hi, d = 0) => { v = Number(v); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d; };
const str = (v, n = LIMIT.text) => String(v ?? '').slice(0, n);
const pos = (p) => [num(p?.[0], -400, 400), num(p?.[1], -400, 400), num(p?.[2], -30, 300)];
const RAD = Math.PI / 180;
const HUD_AT = ['top', 'left', 'right', 'bottom', 'center'];

// 能碰的形状,交给 nav 去挡人、站人
export function solidOf(id, spec, at, rot) {
  const [sx, sy, sh] = sizeOf(spec), a = rot * RAD, round = ['cylinder', 'cone', 'sphere', 'capsule'].includes(spec.shape);
  return { id, x: at[0], y: at[1], cos: Math.cos(a), sin: Math.sin(a), hx: sx / 2, hy: sy / 2, r: round ? Math.max(sx, sy) / 2 : 0, z0: at[2], z1: at[2] + sh };
}
export function sizeOf(spec) {
  const s = spec.size, k = num(spec.scale, 0.01, 100, 1), d = spec.box || { sign: [2, 0.08, 0.6], plane: [1, 1, 0.02], npc: [0.5, 0.5, 1.75] }[spec.shape || spec.kind] || [1, 1, 1];
  const v = Array.isArray(s) ? s : typeof s === 'number' ? [s, s, s] : d;
  return [0, 1, 2].map((i) => num(v[i], 0.001, 400, d[i]) * k);
}

export function createCore({ nav, view, me, say, save, saved = {}, board, room, state = {}, places, files = [], world = '', players = () => [], host = () => true, name = '', id = 0, seekMs = 4 }) {
  const things = new Map(), events = [], moved = new Set(), listen = new Set();
  let now = 0, count = 0, alive = true, budget = 0, warned = 0, frozen = false, sent = 0;
  const push = (e) => { if (events.length < 500) events.push(e); };
  const warn = (t) => { if (warned++ < 20) view.log('warn', t); };
  const solid = (t) => { if (t.spec.solid) nav.extra.set(t.key, solidOf(t.key, t.spec, t.at, t.rot)); else nav.extra.delete(t.key); };
  const place = (t) => { view.pose(t.id, t.at, t.rot); if (t.spec.solid) solid(t); moved.add(t.id); };
  const key = (i) => `${world}/${name}/${i}`;

  const RUN = {
    log: (o) => view.log(['warn', 'error'].includes(o.level) ? o.level : 'log', str(o.text, 2000)),
    put(o) {
      if (things.size >= LIMIT.things) return warn(`一个玩法最多同时摆 ${LIMIT.things} 样东西,多出来的没摆`);
      const spec = { ...o.spec, kind: o.kind }, t = { id: o.id, key: key(o.id), kind: o.kind, spec, at: pos(spec.at), rot: num(spec.rot, -1e5, 1e5), watch: new Set(), v: [0, 0, 0] };
      if (o.kind === 'ball') { t.r = num(spec.r, 0.05, 5, 0.12); t.at[2] = Math.max(t.at[2], nav.ground(t.at[0], t.at[1]) + t.r); spec.shape = 'sphere'; spec.size = t.r * 2; spec.solid = false; }
      if (o.kind === 'npc') { t.speed = num(spec.speed, 0.1, 12, 1.5); t.route = Array.isArray(spec.walk) ? spec.walk.slice(0, 60).map(pos) : null; t.leg = 0; t.body = { x: t.at[0], y: t.at[1], z: t.at[2] }; }
      things.set(t.id, t); count++;
      view.put(t.id, spec, t.at, t.rot); solid(t);
    },
    set(o) {
      const t = things.get(o.id); if (!t) return;
      Object.assign(t.spec, o.spec);
      if (o.spec.at) { t.at = pos(o.spec.at); t.tween = null; if (t.body) t.body = { x: t.at[0], y: t.at[1], z: t.at[2] }; }
      if (o.spec.rot !== undefined) t.rot = num(o.spec.rot, -1e5, 1e5);
      view.set(t.id, o.spec, t.spec); place(t);
    },
    go(o) { const t = things.get(o.id); if (t) t.tween = { from: [...t.at], to: pos(o.to), t: 0, secs: num(o.secs, 0.02, 3600, 1), ease: o.ease, loop: !!o.loop }; },
    turn(o) { const t = things.get(o.id); if (t) t.spin = { from: t.rot, to: t.rot + num(o.deg, -1e5, 1e5), t: 0, secs: num(o.secs, 0, 3600) || 0.001 }; },
    say(o) { const t = things.get(o.id); if (t) view.say(t.id, str(o.text, 120), num(o.secs, 0.3, 30, 3)); },
    watch(o) { things.get(o.id)?.watch.add(o.name); },
    remove(o) { const t = things.get(o.id); if (!t) return; things.delete(o.id); nav.extra.delete(t.key); if (t.kind !== 'zone') view.remove(o.id); },
    zone(o) { if (things.size >= LIMIT.things) return warn('东西太多了'); const p = pos(o.at); things.set(o.id, { id: o.id, kind: 'zone', key: key(o.id), at: p, flat: o.at.length < 3, r: num(o.r, 0.2, 200, 2), h: num(o.h, 0.2, 200, 3), spec: {}, watch: new Set(['touch', 'leave']) }); },
    walk(o) { const t = things.get(o.id); if (t?.body) { t.goal = pos(o.to); t.route = null; t.chase = null; if (o.speed) t.speed = num(o.speed, 0.1, 12, 1.5); } },
    follow(o) { const t = things.get(o.id); if (t?.body) { t.chase = o.who; t.gap = num(o.gap, 0.3, 50, 1.5); t.route = t.goal = null; if (o.speed) t.speed = num(o.speed, 0.1, 12, 1.5); } },
    halt(o) { const t = things.get(o.id); if (t) { t.goal = t.route = t.chase = t.tween = null; } },
    kick(o) { const t = things.get(o.id); if (t?.kind === 'ball') { t.v = o.v.map((v) => num(v, -40, 40)); t.rest = false; } },
    base: (o) => view.base(o.match && typeof o.match === 'object' ? o.match : {}, o.set),
    look: (o) => view.look(o.look && typeof o.look === 'object' ? o.look : {}),
    hud(o) {
      if (o.type === 'point' && typeof o.to === 'number') o.to = { thing: o.to };
      if (o.at && !HUD_AT.includes(o.at)) o.at = 'top';
      view.hud({ ...o, text: o.text === null ? null : str(o.text, 200), sub: str(o.sub, 120), label: str(o.label, 40), secs: num(o.secs, 0.3, 60, 2.5) });
    },
    ask: (o) => view.ask({ title: str(o.title, 40), text: str(o.text, 500), choices: o.choices.slice(0, 6).map((c) => str(c, 40)) }, (value) => push({ ask: o.ask, value })),
    path: (o) => { if (routes.length > 8) { push({ ask: o.ask, value: { ok: false, points: [], length: 0 } }); return; } routes.push({ ask: o.ask, seek: nav.seek(pos2(o.from), pos2(o.to)) }); },
    top: (o) => Promise.resolve(board?.top(str(o.name, 20)) ?? []).then((value) => push({ ask: o.ask, value }), () => push({ ask: o.ask, value: [] })),
    board: (o) => board?.add({ name: str(o.name, 20), order: o.order === 'low' ? 'low' : 'high', score: num(o.score, -1e9, 1e9) }),
    sound: (o) => view.sound(o), camera: (o) => view.camera(o), fx: (o) => view.fx({ ...o, at: o.at.length > 2 ? pos(o.at) : [...pos(o.at).slice(0, 2), nav.ground(o.at[0], o.at[1]) + 1] }),
    save(o) { const k = str(o.key, 40); if (o.value === null) delete saved[k]; else saved[k] = o.value; if (JSON.stringify(saved).length > 50000) { delete saved[k]; return warn('存的东西超过 50 KB 了,这条没存'); } save?.(saved); },
    room(o) { if (++sent > LIMIT.room) return warn('room.send 太快了,每秒最多十来条'); room?.send(str(o.type, 30), o.data ?? null); },
    state(o) { state[o.key] = o.value; room?.set(str(o.key, 40), o.value ?? null); },
    listen: (o) => listen.add(o.name),
    me(o) {
      if (o.act === 'go') { const p = pos(o.at); me.x = p[0]; me.y = p[1]; me.z = o.at.length > 2 ? nav.surface(p[0], p[1], p[2]).z : nav.ground(p[0], p[1]); me.air = o.at.length > 2 ? Math.max(0, p[2] - me.z) : 0; me.vz = 0; me.h = me.z + me.air; if (o.face !== undefined && o.face !== null) me.yaw = num(o.face, -20, 20) ; }
      else if (o.act === 'push') { me.slide = [num(o.v[0], -30, 30), num(o.v[1], -30, 30)]; if (o.v[2]) me.vz = num(o.v[2], -30, 30); }
      else if (o.act === 'jump') { if (!(me.air > 0)) me.vz = num(o.v, 0, 25, 5.2); }
      else if (o.act === 'jumping') me.canJump = o.on ? num(o.v, 1, 25, 5.2) : 0;
      else if (o.act === 'speed') me.boost = num(o.k, 0, 8, 1);
      else if (o.act === 'gravity') me.gravity = num(o.k, 0.05, 5, 1);
      else if (o.act === 'freeze') me.frozen = frozen = !!o.on;
      else if (o.act === 'view') me.third = o.mode === 'third';
      else if (o.act === 'ride') { me.ride = o.id && things.has(o.id) ? { t: things.get(o.id), h: num(o.h, -5, 20, 0.6) } : null; me.boost = me.ride ? num(o.speed, 0.1, 40, 6) / 1.9 : 1; view.wear?.(null, 'ride'); }
      else if (o.act === 'wear') view.wear?.(o.spec);
    },
    end: () => view.end?.(),
  };

  // 沙箱这一轮发来的全部指令
  function run(list) {
    for (const s of list) {
      if (!alive) return;
      if (++budget > LIMIT.opsPerTick) { if (budget === LIMIT.opsPerTick + 1) warn(`一帧里发了超过 ${LIMIT.opsPerTick} 条指令,后面的丢掉了。别在 tick 里反复 put 或 set 同样的东西`); return; }
      if (s.length > LIMIT.opBytes) { warn('有一条指令太长,丢掉了'); continue; }
      let o; try { o = JSON.parse(s); } catch { continue; }
      if (!Object.hasOwn(RUN, o.k)) continue;
      try { RUN[o.k](o); } catch (e) { warn(`${o.k}: ${e.message}`); }
    }
  }
  const EASE = { linear: (t) => t, smooth: (t) => t * t * (3 - 2 * t), in: (t) => t * t, out: (t) => 1 - (1 - t) ** 2, bounce: (t) => { const n = 7.5625, d = 2.75; if (t < 1 / d) return n * t * t; if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75; if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375; return n * (t -= 2.625 / d) * t + 0.984375; } };

  const routes = [], pos2 = (p) => { const l = Array.isArray(p) ? p.slice(0, 3).map(Number) : []; if (l.length < 2 || !l.every(Number.isFinite)) throw new Error('path 要两个位置'); return l; };
  let seekLeft = 0; // 每一拍分给找路的时间,所有人合用
  function npc(t, dt) {
    let goal = t.goal, stopAt = 0.2;
    if (t.chase) { const w = t.chase === 'me' ? me : typeof t.chase === 'number' ? things.get(t.chase) && { x: things.get(t.chase).at[0], y: things.get(t.chase).at[1], z: things.get(t.chase).at[2] } : players().find((p) => `p${p.id}` === t.chase); if (w) { goal = [w.x, w.y, w.z ?? t.body.z]; stopAt = t.gap; } }
    else if (t.route?.length) goal = t.route[t.leg % t.route.length];
    let v = 0;
    if (goal) { // 隔着楼就找路:上楼梯、绕花坛都会。跟着人走时平时直走,被挡住了才找
      const last = t.aim, moved = !last || Math.hypot(last[0] - goal[0], last[1] - goal[1]) > (t.chase ? 5 : 0.5);
      t.rest2 = (t.rest2 || 0) - dt; const apart = t.chase && Math.abs(goal[2] - t.body.z) > 1.1; // 人在楼上,它在楼下
      if (t.chase ? (t.stuck > 0.6 || apart) && !t.seek && !t.trail && t.rest2 <= 0 : moved) { t.aim = [...goal]; t.rest2 = 1.5; t.tries = 0; t.trail = null; t.seek = Math.hypot(goal[0] - t.body.x, goal[1] - t.body.y) > 1.5 ? nav.seek([t.body.x, t.body.y, t.body.z], goal) : null; } else if (moved && t.chase) { t.trail = null; t.seek = null; t.aim = [...goal]; }
      if (t.seek && seekLeft > 0) { const t0 = performance.now(), r = t.seek.run(seekLeft); seekLeft -= performance.now() - t0; if (r) { t.seek = null; let k = 1; for (let i = 1; i < r.points.length; i++) if (Math.hypot(r.points[i][0] - t.body.x, r.points[i][1] - t.body.y, r.points[i][2] - t.body.z) < 0.3) k = i + 1; t.trail = r.points.slice(k); if (t.chase) { if (!r.ok) t.trail = null; } else { const e = r.points.at(-1).slice(0, 2); if (t.route) t.route[t.leg % t.route.length] = e; else t.goal = e; t.aim = [...e]; goal = e; }} }
      while (t.trail?.length && Math.hypot(t.trail[0][0] - t.body.x, t.trail[0][1] - t.body.y) < 0.08) t.trail.shift();
      if (t.trail?.length && t.stuck > 0.7 && (t.tries = (t.tries || 0) + 1) < 5) { t.stuck = 0; t.trail = null; t.seek = nav.seek([t.body.x, t.body.y, t.body.z], goal); } // 被挤偏了,从这儿重新找
      if (t.trail?.length) { goal = t.trail[0]; stopAt = 0; }
      if (t.trail && !t.trail.length) t.trail = null;
    }
    if (goal) {
      const dx = goal[0] - t.body.x, dy = goal[1] - t.body.y, d = Math.hypot(dx, dy);
      if (d <= stopAt && !(t.chase && t.trail)) { if (t.route) t.leg++; else if (t.goal) { t.goal = null; push({ id: t.id, name: 'arrive' }); } } else {
        v = t.speed; const s = Math.min(d, v * dt), ox = t.body.x, oy = t.body.y;
        nav.walk(t.body, (dx / d) * s, (dy / d) * s, dt);
        if (Math.hypot(t.body.x - ox, t.body.y - oy) < s * 0.3) { // 撞墙了:往旁边绕着试
          t.stuck = (t.stuck || 0) + dt; const side = Math.floor(t.stuck / 1.2) % 2 ? 1 : -1; nav.walk(t.body, (-dy / d) * s * side, (dx / d) * s * side, 0);
          if (t.stuck > 8) { t.stuck = 0; t.trail = null; if (t.route) t.leg++; else if (t.goal) { t.goal = null; push({ id: t.id, name: 'arrive' }); } }
        } else t.stuck = 0;
        t.rot = Math.atan2(-dx, dy) / RAD; t.at = [t.body.x, t.body.y, t.body.z + (t.body.air || 0)]; place(t);
      }
    }
    if (v !== t.was) { t.was = v; view.gait?.(t.id, v); }
  }
  function ball(t, dt) {
    if (t.rest) return;
    const b = num(t.spec.bounce, 0, 1, 0.55), p = { x: t.at[0] + t.v[0] * dt, y: t.at[1] + t.v[1] * dt, z: t.at[2] - t.r }, q = { x: p.x, y: p.y, z: p.z };
    nav.collide(p, null, t.r, p.z, t.r * 2);
    const nx = p.x - q.x, ny = p.y - q.y, n = Math.hypot(nx, ny);
    if (n > 1e-5) { const k = (t.v[0] * nx + t.v[1] * ny) / n; if (k < 0) { t.v[0] -= (1 + b) * k * nx / n; t.v[1] -= (1 + b) * k * ny / n; } }
    t.v[2] -= 9.8 * dt; let h = t.at[2] + t.v[2] * dt; const g = nav.surface(p.x, p.y, t.at[2] - t.r).z + t.r;
    if (h <= g) { h = g; if (t.v[2] < -0.6) { t.v[2] *= -b; if (t.watch.has('land')) push({ id: t.id, name: 'land' }); } else t.v[2] = 0; const f = Math.exp(-num(t.spec.friction, 0, 10, 0.8) * dt); t.v[0] *= f; t.v[1] *= f; if (Math.hypot(...t.v) < 0.05) { t.v = [0, 0, 0]; t.rest = true; } }
    t.at = [p.x, p.y, h]; place(t);
    if (!t.spec.still && Math.hypot(me.x - p.x, me.y - p.y) < t.r + 0.38 && Math.abs(h - (me.z + (me.air || 0)) - 0.4) < 1 && !(t.free > now)) { // 人碰到就带一脚
      const d = Math.hypot(p.x - me.x, p.y - me.y) || 1, k = 2.2 + (me.speed || 0) * 1.35; t.v = [(p.x - me.x) / d * k, (p.y - me.y) / d * k, Math.min(3, 0.5 + (me.speed || 0) * 0.35)]; t.free = now + 0.25; t.rest = false;
    }
  }

  // 每帧推进一次。返回要送进沙箱的情况
  function step(dt) {
    now += dt; budget = 0; if (Math.floor(now) !== Math.floor(now - dt)) sent = 0;
    seekLeft = seekMs;
    if (routes.length) { const t0 = performance.now(), r = routes[0].seek.run(seekLeft); seekLeft -= performance.now() - t0; if (r) push({ ask: routes.shift().ask, value: { ok: r.ok, points: r.points, length: r.length } }); }
    for (const t of things.values()) {
      if (t.tween) {
        const w = t.tween, from = [...t.at]; w.t += dt / w.secs; const k = w.loop ? 1 - Math.abs((w.t % 2) - 1) : Math.min(1, w.t), e = (EASE[w.ease] || EASE.smooth)(k);
        t.at = w.from.map((a, i) => a + (w.to[i] - a) * e); if (!w.loop && w.t >= 1) { t.tween = null; push({ id: t.id, name: 'arrive' }); }
        if (me.on === t.key) { me.x += t.at[0] - from[0]; me.y += t.at[1] - from[1]; me.z += t.at[2] - from[2]; }
        place(t);
      }
      if (t.spin) { const w = t.spin; w.t = Math.min(1, w.t + dt / w.secs); t.rot = w.from + (w.to - w.from) * w.t; if (w.t >= 1) t.spin = null; place(t); }
      if (t.kind === 'npc') npc(t, dt); else if (t.kind === 'ball') ball(t, dt);
      if (t.watch.has('touch') || t.watch.has('leave')) {
        const feet = me.z + (me.air || 0), [sx, sy, sh] = t.kind === 'zone' ? [0, 0, 0] : sizeOf(t.spec);
        const r = t.kind === 'zone' ? t.r : Math.max(sx, sy) / 2 + 0.55, high = t.kind === 'zone' ? t.flat || (feet > t.at[2] - 1.5 && feet < t.at[2] + t.h) : feet < t.at[2] + sh + 0.3 && feet + 1.7 > t.at[2];
        const inside = high && Math.hypot(me.x - t.at[0], me.y - t.at[1]) <= r;
        if (inside !== !!t.inside) { t.inside = inside; push({ id: t.id, name: inside ? 'touch' : 'leave' }); }
      }
    }
    if (me.ride) { const t = me.ride.t; if (!things.has(t.id)) me.ride = null; else { t.at = [me.x, me.y, me.z + (me.air || 0)]; t.rot = me.yaw / RAD; place(t); } }
    const r2 = (v) => Math.round(v * 100) / 100;
    const out = { dt, now, me: { x: r2(me.x), y: r2(me.y), h: r2(me.z + (me.air || 0)), face: r2(me.yaw || 0), speed: r2(me.speed || 0), air: r2(me.air || 0), name, id: typeof id === 'function' ? id() : id }, players: players().map((p) => ({ id: p.id, name: p.name, x: r2(p.x), y: r2(p.y), h: r2(p.z || 0), face: r2(p.a || 0), speed: r2(p.v || 0) })), host: host(),
      pose: [...moved].map((i) => things.get(i)).filter(Boolean).map((t) => [t.id, r2(t.at[0]), r2(t.at[1]), r2(t.at[2]), r2(t.rot)]), events: events.splice(0) };
    moved.clear();
    return out;
  }
  function stop() {
    alive = false;
    for (const t of things.values()) { nav.extra.delete(t.key); if (t.kind !== 'zone') view.remove(t.id); }
    things.clear();
    if (frozen) me.frozen = false;
    Object.assign(me, { ride: null, boost: 1, gravity: 1, canJump: 0, slide: null });
    view.clear?.();
  }
  return { run, step, stop, push, things, saved, get now() { return now; }, get listens() { return listen; }, get made() { return count; },
    start: () => ({ ...step(0), places, files, world, saved, state }),
    key: (k, down) => { if (listen.has('key')) push({ name: 'key', args: [k, down] }); },
    click: (at, thing) => { if (thing && things.get(thing)?.watch.has('click')) push({ id: thing, name: 'click' }); if (listen.has('click')) push({ name: 'click', at, thing }); } };
}
