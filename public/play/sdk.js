// 玩法脚本能用的全部东西。这段代码在沙箱(QuickJS)里、脚本之前先跑一遍,给它准备好 wh6 这个对象。
// 沙箱里没有网页、没有网络、没有文件,只能通过 __op 往外发指令、由 __tick 把外面的情况送进来。
export const SDK = String.raw`
(() => {
  const op = __op, ops = (k, o) => op(JSON.stringify({ k, ...o }));
  const text = (a) => a.map((x) => { try { return typeof x === 'string' ? x : x instanceof Error ? x.name + ': ' + x.message + '\n' + x.stack : JSON.stringify(x); } catch { return String(x); } }).join(' ');
  globalThis.console = { log: (...a) => ops('log', { level: 'log', text: text(a) }), warn: (...a) => ops('log', { level: 'warn', text: text(a) }), error: (...a) => { for (const x of a) if (x instanceof Error) told.add(x); ops('log', { level: 'error', text: text(a) }); } };
  // async 里没接住的错误,引擎不会吭声,玩法就悄悄停在那儿。这里在错误出生时记一笔,下一拍还没人报过就替它报出来
  const told = new WeakSet(); let born = [];
  Error.prepareStackTrace = (e, st) => { const at = [...st].slice(0, 8).map((f) => '    at ' + (f.getFunctionName?.() || '<顶层>') + ' (' + f.getFileName?.() + ':' + f.getLineNumber?.() + ')').join('\n'); if (e && e.name !== 'Error' && born.length < 20) born.push([e, at]); return at; };
  const confess = () => { const l = born; born = []; for (const [e, at] of l) if (!told.has(e)) { told.add(e); ops('log', { level: 'error', text: e.name + ': ' + e.message + '\n' + at + '\n(出在 async 里没人接住,那一段停在这行了。要是你自己 catch 过,不用管)' }); } };
  const strict = (o, name) => new Proxy(o, { get(t, k) { if (typeof k === 'string' && !(k in t) && k !== 'then' && k !== 'toJSON') throw new TypeError(name + '.' + k + ' 不存在。' + name + ' 里有:' + Object.keys(t).join('、')); return t[k]; } });
  const guard = (fn, ...a) => { try { const r = fn(...a); if (r && typeof r.then === 'function') r.then(null, (e) => console.error(e)); return r; } catch (e) { console.error(e); } };

  // 定时器,跟着游戏时间走
  let now = 0, seq = 1; const timers = new Map();
  globalThis.setTimeout = (fn, ms = 0) => { timers.set(seq, { at: now + ms / 1000, fn }); return seq++; };
  globalThis.setInterval = (fn, ms = 0) => { const every = Math.max(0.02, ms / 1000); timers.set(seq, { at: now + every, every, fn }); return seq++; };
  globalThis.clearTimeout = globalThis.clearInterval = (id) => { timers.delete(id); };

  const hears = new Map(), on = (map, name, fn) => { if (typeof fn !== 'function') throw new TypeError('on(' + name + ') 要给一个函数'); if (!map.has(name)) map.set(name, []); map.get(name).push(fn); return () => { const l = map.get(name); const i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); }; };
  const fire = (map, name, ...a) => { for (const fn of [...(map.get(name) || [])]) guard(fn, ...a); };
  const v3 = (p) => { if (Array.isArray(p)) return p.length > 2 ? p : [p[0], p[1]]; if (p && typeof p === 'object') return p.h === undefined ? [p.x, p.y] : [p.x, p.y, p.h]; throw new TypeError('位置要写成 [x, y] 或 [x, y, h]'); };
  const waits = new Map(); let ask = 1;
  const wait = (k, o) => new Promise((done) => { const id = ask++; waits.set(id, done); ops(k, { ...o, ask: id }); });

  const things = new Map(); let tid = 1;
  class Thing {
    constructor(kind, spec) {
      this.id = tid++; this.kind = kind; this.spec = spec; this.alive = true; this.data = {}; this.hears = new Map();
      const p = v3(spec.at); this.x = p[0]; this.y = p[1]; this.h = p[2] ?? wh6.ground(p[0], p[1]); this.rot = spec.rot || 0;
      things.set(this.id, this); ops('put', { id: this.id, kind, spec: { ...spec, at: [this.x, this.y, this.h] } });
    }
    get at() { return [this.x, this.y, this.h]; }
    set(o) { if (o.at) { const p = v3(o.at); this.x = p[0]; this.y = p[1]; this.h = p[2] ?? wh6.ground(p[0], p[1]); o = { ...o, at: this.at }; } if (o.rot !== undefined) this.rot = o.rot; Object.assign(this.spec, o); if (this.alive) ops('set', { id: this.id, spec: o }); return this; }
    go(to, secs = 1, { ease = 'smooth', loop = false } = {}) { const p = v3(to); if (p.length < 3) p[2] = this.h; ops('go', { id: this.id, to: p, secs, ease, loop }); return new Promise((done) => { this.hears.set('arrive', [() => { this.hears.delete('arrive'); done(this); }]); }); }
    turn(deg, secs = 0) { ops('turn', { id: this.id, deg, secs }); return this; }
    say(t, secs = 3) { ops('say', { id: this.id, text: String(t), secs }); return this; }
    on(name, fn) { if (['touch', 'leave', 'click', 'land', 'arrive'].includes(name)) ops('watch', { id: this.id, name }); on(this.hears, name, fn); return this; }
    near(r = 2, who = wh6.me) { return Math.hypot(who.x - this.x, who.y - this.y) <= r; }
    remove() { if (this.alive) { this.alive = false; things.delete(this.id); ops('remove', { id: this.id }); } }
    // 人物
    walkTo(x, y, speed) { if (Array.isArray(x)) { speed = y; y = x[1]; x = x[0]; } ops('walk', { id: this.id, to: [x, y], speed }); return new Promise((done) => { this.hears.set('arrive', [() => { this.hears.delete('arrive'); done(this); }]); }); }
    follow(who, gap = 1.5, speed) { ops('follow', { id: this.id, who: who === wh6.me ? 'me' : who instanceof Thing ? who.id : 'p' + who.id, gap, speed }); return this; }
    stop() { ops('halt', { id: this.id }); return this; }
    // 球
    kick(vx, vy, vh = 0) { ops('kick', { id: this.id, v: [vx, vy, vh] }); return this; }
  }

  const me = { x: 0, y: 0, h: 0, face: 0, speed: 0, air: 0, name: '', id: 0, on: 0,
    go(x, y, face) { const p = v3(Array.isArray(x) ? x : [x, y]); me.x = p[0]; me.y = p[1]; ops('me', { act: 'go', at: p, face }); return me; },
    push(vx, vy, vh = 0) { ops('me', { act: 'push', v: [vx, vy, vh] }); return me; },
    jump(v = 5.2) { ops('me', { act: 'jump', v }); return me; },
    jumping(on = true, v = 5.2) { ops('me', { act: 'jumping', on, v }); return me; },
    speedup(k = 1) { ops('me', { act: 'speed', k }); return me; },
    gravity(k = 1) { ops('me', { act: 'gravity', k }); return me; },
    freeze(on = true) { ops('me', { act: 'freeze', on }); return me; },
    wear(spec) { ops('me', { act: 'wear', spec: spec || null }); return me; },
    ride(thing, o = {}) { ops('me', { act: 'ride', id: thing ? thing.id : 0, ...o }); return me; },
    view(mode) { ops('me', { act: 'view', mode }); return me; } };
  let others = [];
  const NOTE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const midi = (n) => { if (typeof n === 'number') return n; const m = /^([A-G])([#b]?)(-?\d)$/.exec(n); if (!m) throw new TypeError('音名写成 C4、F#5 这样'); return 12 * (Number(m[3]) + 1) + NOTE[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0); };
  const saved = {}, state = {};

  globalThis.wh6 = {
    me, get time() { return now; }, get players() { return others; }, get isHost() { return host; }, places: [], files: [], world: '',
    on: (name, fn) => { if (['key', 'click'].includes(name)) ops('listen', { name }); return on(hears, name, fn); },
    put: (spec) => new Thing('thing', spec), npc: (spec) => new Thing('npc', spec), ball: (spec) => new Thing('ball', spec),
    zone({ at, r = 2, h }, { enter, leave } = {}) { const id = tid++; const z = { id, hears: new Map(), remove() { things.delete(id); ops('remove', { id }); } }; if (enter) on(z.hears, 'touch', enter); if (leave) on(z.hears, 'leave', leave); things.set(id, z); ops('zone', { id, at: v3(at), r, h }); return z; },
    base: (match) => ({ set(o) { ops('base', { match: typeof match === 'string' ? { object: match } : match, set: o }); return this; }, reset() { ops('base', { match: typeof match === 'string' ? { object: match } : match, set: null }); return this; } }),
    ground: (x, y) => __ground(+x, +y), walkable: (x, y) => __walkable(+x, +y), find: (tag, { near = [me.x, me.y], r = 30 } = {}) => JSON.parse(__find(String(tag || ''), +near[0], +near[1], +r)),
    look: (o) => ops('look', { look: o }), weather: (kind, amount = 1) => ops('look', { look: { weather: kind ? { kind, amount } : null } }),
    hud: {
      text: (id, t, o = {}) => ops('hud', { id: String(id), type: 'text', text: t === null || t === undefined ? null : String(t), ...o }),
      bar: (id, v, o = {}) => ops('hud', { id: String(id), type: 'bar', value: v === null ? null : Math.max(0, Math.min(1, +v || 0)), ...o }),
      clock: (id, secs, end) => { ops('hud', { id: String(id), type: 'clock', until: secs === null ? null : now + secs }); clearTimeout(clocks[id]); if (secs !== null && end) clocks[id] = setTimeout(end, secs * 1000); },
      toast: (t, secs = 2.5) => ops('hud', { type: 'toast', text: String(t), secs }), banner: (t, sub = '', secs = 3) => ops('hud', { type: 'banner', text: String(t), sub: String(sub), secs }),
      ask: (title, t, choices = ['好']) => wait('ask', { title: String(title), text: String(t || ''), choices: choices.map(String).slice(0, 6) }),
      point: (to, label = '') => ops('hud', { type: 'point', to: to === null ? null : to instanceof Thing ? to.id : v3(to), label }),
      clear: () => ops('hud', { type: 'clear' }) },
    sound: { note: (n, secs = 0.3, o = {}) => ops('sound', { act: 'note', midi: midi(n), secs, ...o }), fx: (name, o = {}) => ops('sound', { act: 'fx', name, ...o }), play: (file, o = {}) => ops('sound', { act: 'play', file, ...o }), stop: (file) => ops('sound', { act: 'stop', file }) },
    camera: { shake: (k = 0.3, secs = 0.4) => ops('camera', { act: 'shake', power: k, secs }), to: (at, look, secs = 1) => ops('camera', { act: 'to', at: v3(at), look: v3(look), secs }), back: (secs = 0.6) => ops('camera', { act: 'back', secs }), fov: (v = null) => ops('camera', { act: 'fov', v }) },
    fx: { burst: (at, o = {}) => ops('fx', { at: v3(at), ...o }) },
    save: (key, v) => { saved[key] = v; ops('save', { key: String(key), value: v }); }, load: (key, or = null) => (saved[key] === undefined ? or : saved[key]),
    board: { add: (score, o = {}) => ops('board', { score: +score, name: '主榜', order: 'high', ...o }), top: (name = '主榜') => wait('top', { name }) },
    room: { send: (type, data) => ops('room', { type: String(type), data }), set: (key, v) => { state[key] = v; ops('state', { key: String(key), value: v }); }, get: (key, or = null) => (state[key] === undefined ? or : state[key]) },
    dist: (a, b) => { const p = v3(a), q = v3(b); return Math.hypot(p[0] - q[0], p[1] - q[1]); }, rand: (a = 1, b) => (b === undefined ? Math.random() * a : a + Math.random() * (b - a)), pick: (l) => l[Math.floor(Math.random() * l.length)],
    path: (from, to) => wait('path', { from: v3(from), to: v3(to) }), wait: (secs = 1) => new Promise((done) => setTimeout(done, secs * 1000)), end: () => ops('end', {}),
  };
  for (const k of ['hud', 'sound', 'camera', 'fx', 'board', 'room']) wh6[k] = strict(wh6[k], 'wh6.' + k);
  globalThis.wh6 = strict(wh6, 'wh6');
  let host = true; const clocks = {};

  globalThis.__start = (json) => { const s = JSON.parse(json); Object.assign(wh6, { places: s.places, files: s.files, world: s.world }); Object.assign(saved, s.saved); Object.assign(state, s.state); sync(s); };
  const sync = (s) => { Object.assign(me, s.me); others = s.players; host = s.host; now = s.now; };
  globalThis.__tick = (json) => {
    const s = JSON.parse(json); sync(s); confess();
    for (const [id, x, y, h, rot] of s.pose) { const t = things.get(id); if (t) { t.x = x; t.y = y; t.h = h; t.rot = rot; } }
    for (const e of s.events) {
      if (e.id) { const t = things.get(e.id); if (t) fire(t.hears, e.name, e.who === undefined ? t : e.who); }
      else if (e.ask) { const done = waits.get(e.ask); waits.delete(e.ask); if (done) done(e.value); }
      else if (e.name === 'state') { if (e.value === null) delete state[e.key]; else state[e.key] = e.value; fire(hears, 'state', e.key, e.value); }
      else if (e.name === 'click') fire(hears, 'click', { at: e.at, thing: things.get(e.thing) || null });
      else fire(hears, e.name, ...(e.args || []));
    }
    for (const [id, t] of [...timers].sort((a, b) => a[1].at - b[1].at)) { if (t.at > now || !timers.has(id)) continue; if (t.every) t.at = Math.max(t.at + t.every, now); else timers.delete(id); guard(t.fn); }
    if (s.dt > 0) fire(hears, 'tick', s.dt, now);
  };
  globalThis.__run = () => fire(hears, 'start');
})();
`;
