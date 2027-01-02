// 登录、主菜单、载入画面。只负责好看和流程;登录、下场景这些事由 boot.js 传进来的函数做。
// 画面是我们自己的校园模型预先渲染的几张图,配一张远近图,在显卡上错开一点,就有镜头在动的感觉。没登录时只下载这些图。
export const SCENES = {
  gate: { file: 'plaza', at: [0.62, 0.5], where: '三号楼', when: '傍晚六点一刻' },
  court: { file: 'court', at: [0.5, 0.55], where: '操场', when: '晚自习前' },
  steps: { file: 'steps', at: [0.5, 0.5], where: '楼前广场', when: '灯刚亮' },
  pond: { file: 'pond', at: [0.62, 0.5], where: '景观池边', when: '天快黑了' },
};
const TIPS = ['按住 Shift 是跑,滚轮拉远拉近,V 换成用眼睛看。', '点开左上角的小地图,能直接跳到孔子像、二层平台这些地方。', '每个人都能开自己的平行世界,在里面随便改,主世界不会动。', '你的 AI 也能进来干活:回主菜单点“创作工坊”。', '哪里和记忆里不一样?对着它点一下,写条批注。', '有人在的时候,回车就能聊天。'];

const el = (tag, props = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) if (k === 'class') n.className = v; else if (k in n) n[k] = v; else n.setAttribute(k, v);
  n.append(...kids.flat().filter((x) => x || x === 0));
  return n;
};

// ---------------------------------------------------------------- 会动的画面
const VS = 'attribute vec2 p;varying vec2 v;void main(){v=p*.5+.5;gl_Position=vec4(p,0.,1.);}';
const FS = `precision highp float;varying vec2 v;uniform sampler2D a,da,b,db;uniform vec2 res,ca,cb,sa,sb,fa,fb;uniform float mixv,t,za,zb;
vec3 look(sampler2D c,sampler2D d,vec2 cam,vec2 s,vec2 f,float z,out float dep){
  vec2 u=(v-.5)*s/z+f;vec2 q=u;
  for(int i=0;i<7;i++){float h=texture2D(d,vec2(q.x,1.-q.y)).r;q=u+cam*(h-.18);}
  q=clamp(q,.001,.999);dep=texture2D(d,vec2(q.x,1.-q.y)).r;return texture2D(c,vec2(q.x,1.-q.y)).rgb;}
float n2(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}
void main(){float d1,d2;vec3 x=look(a,da,ca,sa,fa,za,d1);
  if(mixv>0.){vec3 y=look(b,db,cb,sb,fb,zb,d2);float k=smoothstep(0.,1.,mixv*1.7-.7*(1.-d1));x=mix(x,y,k);}
  x+=(n2(gl_FragCoord.xy+fract(t)*91.)-.5)*.034;gl_FragColor=vec4(x,1.);}`;

function backdrop(root, base) {
  const pick = () => (innerWidth / innerHeight < 0.82 ? 'p' : 'w');
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const still = el('img', { class: 'still', alt: '' });
  root.prepend(still);
  const canvas = el('canvas');
  let gl = null;
  if (!calm) try { gl = canvas.getContext('webgl', { antialias: false, alpha: false, powerPreference: 'low-power' }); } catch {}
  let now = null, next = null, mix = 0, alive = true, raf = 0, last = 0, wanted = null, U = null;
  const mouse = [0, 0], eye = [0, 0], cache = new Map();
  const load = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });
  if (gl) {
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const p = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) gl = null;
    else {
      gl.useProgram(p);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(p, 'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      U = Object.fromEntries(['a', 'da', 'b', 'db', 'res', 'ca', 'cb', 'sa', 'sb', 'fa', 'fb', 'mixv', 't', 'za', 'zb'].map((k) => [k, gl.getUniformLocation(p, k)]));
      ['a', 'da', 'b', 'db'].forEach((k, i) => gl.uniform1i(U[k], i));
      canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); gl = null; canvas.remove(); });
      still.after(canvas);
      canvas.style.opacity = 0; canvas.style.transition = 'opacity .8s';
    }
  }
  const tex = (img) => {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img);
    for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    return t;
  };
  const get = (key, wide) => {
    const s = SCENES[key], tall = !wide && pick() === 'p' && s.file !== 'pond', name = `${s.file}${tall ? '-p' : ''}`;
    if (!cache.has(name)) cache.set(name, Promise.all([load(`${base}${name}.webp`), gl ? load(`${base}${name}-d.webp`) : null]).then(([img, dep]) => ({ key, name, img, focus: tall ? [0.5, 0.5] : s.at, w: img.width, h: img.height, born: performance.now(), ...(gl && dep && { c: tex(img), d: tex(dep) }) })).catch((e) => { cache.delete(name); throw e; }));
    return cache.get(name).then((x) => ({ ...x, born: performance.now() }), (e) => { if (tall) return get(key, true); throw e; });
  };
  function size() {
    const k = Math.min(devicePixelRatio || 1, matchMedia('(pointer: coarse)').matches ? 1.4 : 1.6);
    canvas.width = Math.round(innerWidth * k); canvas.height = Math.round(innerHeight * k);
    gl?.viewport(0, 0, canvas.width, canvas.height);
  }
  const cover = (s) => { const A = canvas.width / canvas.height, B = s.w / s.h; return A > B ? [1, B / A] : [A / B, 1]; };
  function frame(t) {
    if (!alive) return;
    raf = requestAnimationFrame(frame);
    if (!gl || !now?.c || document.hidden || t - last < 24) return; // 画面慢慢动,每秒三四十帧够了,省电
    const dt = Math.min(0.1, (t - last) / 1000); last = t;
    if (next) { mix += dt / 1.7; if (mix >= 1) { now = next; next = null; mix = 0; } }
    for (const i of [0, 1]) eye[i] += (mouse[i] - eye[i]) * Math.min(1, dt * 2.5);
    [now, next].forEach((s, i) => {
      if (!s) return;
      const k = i ? 'b' : 'a', age = (t - s.born) / 1000, sc = cover(s), z = 1.07 + 0.05 * (1 - Math.exp(-age / 14));
      const room = [0.5 - sc[0] / z / 2, 0.5 - sc[1] / z / 2], f = s.focus.map((v, j) => Math.min(0.5 + room[j], Math.max(0.5 - room[j], v)));
      gl.activeTexture(gl.TEXTURE0 + i * 2); gl.bindTexture(gl.TEXTURE_2D, s.c); gl.activeTexture(gl.TEXTURE1 + i * 2); gl.bindTexture(gl.TEXTURE_2D, s.d);
      gl.uniform2f(U[`c${k}`], Math.sin(age * 0.16 + 0.6) * 0.021 + eye[0] * 0.013, Math.sin(age * 0.11) * 0.007 + eye[1] * 0.008);
      gl.uniform2f(U[`s${k}`], ...sc); gl.uniform2f(U[`f${k}`], f[0], 1 - f[1]); gl.uniform1f(U[`z${k}`], z);
    });
    gl.uniform1f(U.mixv, next ? mix : 0); gl.uniform1f(U.t, t / 1000 % 61); gl.uniform2f(U.res, canvas.width, canvas.height);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  addEventListener('resize', () => { size(); if (now && wanted) show(wanted, true); });
  addEventListener('pointermove', (e) => { mouse[0] = e.clientX / innerWidth * 2 - 1; mouse[1] = 1 - e.clientY / innerHeight * 2; });
  async function show(key, again) {
    if (key === wanted && !again) return;
    wanted = key;
    let s;
    try { s = await get(key); } catch { return; }
    if (wanted !== key || !alive || s.name === (next || now)?.name) return;
    if (!gl) { now = s; still.style.opacity = 0; setTimeout(() => { still.src = s.img.src; still.style.opacity = 1; }, still.src ? 500 : 0); return; }
    if (!now) { now = s; canvas.style.opacity = 1; } else if (next) { now = next; next = s; mix = 0; } else { next = s; mix = 0; }
  }
  size();
  raf = requestAnimationFrame(frame);
  return { show, warm: (key) => get(key).catch(() => {}), stop() { alive = false; cancelAnimationFrame(raf); gl?.getExtension('WEBGL_lose_context')?.loseContext(); canvas.remove(); still.remove(); cache.clear(); } };
}

// ---------------------------------------------------------------- 声音:第一次来是现场合成的,不占下载;以后来放真乐器录的那首
function sound() {
  let on = localStorage.getItem('sound') !== '0', ctx = null, out = null, timer = 0, step = 0, at = 0, real = null, over = false;
  const hz = (m) => 440 * 2 ** ((m - 69) / 12);
  const CHORDS = [[45, 52, 57, 60, 64, 71], [41, 48, 57, 60, 64, 67], [48, 55, 59, 64, 67, 74], [43, 50, 57, 59, 62, 69]];
  const BAR = 60 / 76 * 4;
  function wake() {
    if (!on || ctx) return;
    try { ctx = new AudioContext(); } catch { return; }
    out = ctx.createGain(); out.gain.value = 0; out.gain.linearRampToValueAtTime(0.5, ctx.currentTime + 3);
    const lim = ctx.createDynamicsCompressor(); out.connect(lim).connect(ctx.destination);
    const len = ctx.sampleRate * 3, ir = ctx.createBuffer(2, len, ctx.sampleRate); // 一个大房间的回声
    for (const c of [0, 1]) { const d = ir.getChannelData(c); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3; }
    const room = ctx.createConvolver(); room.buffer = ir; const wet = ctx.createGain(); wet.gain.value = 0.32; room.connect(wet).connect(out);
    out.room = room;
    at = ctx.currentTime + 0.1; step = 0;
    const synth = () => { if (ctx && !timer && !over) { timer = setInterval(plan, 250); plan(); } };
    if (!navigator.serviceWorker?.controller || navigator.connection?.saveData) return synth(); // 第一次来,网留给校园模型
    setTimeout(() => { if (!real?.playing) synth(); }, 2500); // 一会儿还没下来就先用合成的垫着
    import('/music.js').then(({ createMusic }) => { if (!over) real = createMusic({ pick: () => 'gate', allowed: () => on, level: 0.55, onStart: () => { clearInterval(timer); timer = -1; } }); }).catch(() => synth());
  }
  function voice(f, t, len, { type = 'sawtooth', vol = 0.05, cut = 900, q = 0.6, atk = 0.02, pan = 0, open = cut } = {}) {
    const o = ctx.createOscillator(), g = ctx.createGain(), l = ctx.createBiquadFilter(), p = ctx.createStereoPanner();
    o.type = type; o.frequency.value = f; l.type = 'lowpass'; l.Q.value = q; l.frequency.setValueAtTime(cut, t); l.frequency.linearRampToValueAtTime(open, t + len * 0.6); p.pan.value = pan;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + atk); g.gain.setTargetAtTime(0, t + len * 0.72, len * 0.16);
    o.connect(l).connect(g).connect(p); p.connect(out); p.connect(out.room); o.start(t); o.stop(t + len * 1.5);
  }
  function plan() {
    if (!ctx || ctx.state !== 'running') return;
    if (at < ctx.currentTime) at = ctx.currentTime + 0.05;
    while (at < ctx.currentTime + 1) {
      const c = CHORDS[Math.floor(step / 8) % 4], beat = step % 8, bar = Math.floor(step / 8), E = BAR / 8;
      if (beat === 0) {
        c.slice(1).forEach((m, i) => { for (const d of [-0.07, 0.06]) voice(hz(m + d), at, BAR * 1.05, { vol: 0.021, cut: 420, open: 1500, atk: 0.9, pan: (i - 2) * 0.3 }); });
        voice(hz(c[0] - 12), at, BAR * 0.95, { type: 'triangle', vol: 0.17, cut: 500, atk: 0.03 });
      }
      if (bar >= 4 && (step * 5) % 8 < 5) voice(hz(c[2 + (step * 3) % 4] + 12), at, 0.5, { type: 'triangle', vol: 0.05, cut: 2600, pan: Math.sin(step) * 0.6 });
      if (bar >= 8 && (beat === 0 || beat === 3 || beat === 6)) thump(at);
      step++; at += E;
    }
  }
  function thump(t) { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.setValueAtTime(105, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.11); g.gain.setValueAtTime(0.2, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.3); o.connect(g).connect(out); o.start(t); o.stop(t + 0.32); }
  const tick = (f = 760, vol = 0.05) => { if (ctx?.state === 'running') voice(f, ctx.currentTime, 0.09, { type: 'triangle', vol, cut: 3000, atk: 0.003 }); };
  return {
    get on() { return on; }, wake, tick,
    ok() { tick(660, 0.07); setTimeout(() => tick(990, 0.07), 90); }, no() { tick(190, 0.12); },
    toggle() { on = !on; localStorage.setItem('sound', on ? '1' : '0'); if (on) { if (ctx) { ctx.resume(); out.gain.setTargetAtTime(0.5, ctx.currentTime, 0.4); } else wake(); real?.tick(); } else out?.gain.setTargetAtTime(0, ctx.currentTime, 0.15); return on; },
    stop() { over = true; real?.stop(); clearInterval(timer); if (ctx) { const c = ctx; out.gain.setTargetAtTime(0, c.currentTime, 0.5); setTimeout(() => c.close(), 2500); ctx = null; } },
  };
}

// ---------------------------------------------------------------- 流程
export function createTitle({ base = '/title/', name = '六中', beian = null, hooks }) {
  const root = el('div', { id: 'title' });
  root.dataset.at = 'boot';
  const s = sound();
  const $ = (q) => root.querySelector(q);
  const h1 = el('h1', { textContent: name, class: [...name].length > 4 ? 'long' : '' });
  const mute = el('button', { type: 'button', onclick: () => { mute.textContent = s.toggle() ? '声音:开' : '声音:关'; } });
  mute.textContent = s.on ? '声音:开' : '声音:关';
  const code = el('input', { id: 'code', name: 'invite', autocomplete: 'off', autocapitalize: 'none', spellcheck: false, maxLength: 40, placeholder: '站长发给你的码' });
  const err = el('p', { class: 'err', role: 'alert' }), go = el('button', { class: 'go', textContent: '进门' });
  const label = el('label', { htmlFor: 'code', textContent: '报上你的邀请码' }), skip = el('button', { class: 'skip', type: 'button', textContent: '先不填,直接逛', onclick: () => { then = null; welcome(null); } }); skip.hidden = !hooks.open;
  const form = el('form', { class: 'stage login-s' }, label, el('div', { class: 'code' }, code, go), err, el('p', { class: 'fine', textContent: '每人一个,别转给别人。聊天和改动都记在你名下。' }), skip);
  // 没有码的人进门前起个名字,浏览器记着,下次自动填好
  const nick = el('input', { id: 'nick', name: 'nick', autocomplete: 'nickname', spellcheck: false, maxLength: 12, placeholder: '比如 三班小王' });
  const nerr = el('p', { class: 'err', role: 'alert' }), nfine = el('p', { class: 'fine' }), ngo = el('button', { class: 'go', textContent: '进去' }), nameForm = el('form', { class: 'stage login-s name-s' }, el('label', { htmlFor: 'nick', textContent: '里面怎么叫你?' }), el('div', { class: 'code' }, nick, ngo), nerr, nfine);
  let going = null, admit = false; // admit:站长开着“全部放行”,起个名字就是成员,整个菜单不提邀请码
  nameForm.addEventListener('submit', async (e) => {
    e.preventDefault(); const t = going, n = nick.value.trim(); if (ngo.disabled || (!t && !then)) return; nerr.textContent = '';
    if (admit && (n || !t)) {
      ngo.disabled = true; s.wake();
      try { me = await hooks.join(n); hooks.name.set(n); s.ok(); going = null; label.textContent = '报上你的邀请码'; if (t) enter(t, true); else { const fn = then; then = null; fn(); } return; } catch (x) { if (x.status !== 403) { nerr.textContent = x.message; s.no(); return; } admit = false; words(); if (!t) { need(x.message, then); return; } } finally { ngo.disabled = false; } // 刚好关上了:逛照样能逛,别的要码
    }
    if (!t) return; going = null; hooks.name.set(n); s.wake(); s.ok(); enter(t, true);
  });
  const hello = el('p'), nav = el('nav', { ariaLabel: '主菜单' }), menu = el('div', { class: 'stage menu-s' }, hello, nav);
  const sheetTitle = el('h2'), body = el('div', { class: 'body' }), sheet = el('section', { class: 'stage sheet-s' }, el('header', {}, el('button', { class: 'back', type: 'button', textContent: '‹ 返回', onclick: () => goto('menu') }), sheetTitle), body);
  const lt = el('h2'), lp = el('p'), li = el('i'), ln = el('span'), lw = el('span'), loading = el('div', { class: 'stage load-s' }, lt, lp, el('div', { class: 'line' }, li), el('div', { class: 'num' }, lw, ln));
  const place = el('div', { class: 'place' }), press = el('button', { class: 'press stage press-s', type: 'button', textContent: matchMedia('(pointer: coarse)').matches ? '点一下屏幕' : '按任意键' });
  root.append(el('div', { class: 'shade' }), h1, press, form, nameForm, menu, sheet, loading, place, el('div', { class: 'corner' }, mute), el('footer', { class: 'foot' }, beian || '', el('span', { textContent: '同学自制,非学校官方' })));
  document.body.append(root);
  const back = backdrop(root, base);
  let me = null, wheel = 0, sel = 0, closed = false, then = null; // then:填完码接着做的事

  const caption = (key) => { const c = SCENES[key]; place.replaceChildren(el('b', { textContent: c.where }), c.when); };
  const scene = (key) => { back.show(key); caption(key); };
  function goto(at) {
    root.dataset.at = at;
    clearInterval(wheel);
    if (at === 'press') { const order = ['gate', 'steps', 'court', 'pond']; let i = 0; wheel = setInterval(() => scene(order[++i % 4]), 11000); }
    if (at === 'login') { scene('steps'); setTimeout(() => code.focus({ preventScroll: true }), 350); }
    if (at === 'name') { nerr.textContent = ''; nfine.textContent = admit ? '起了名字就能一起聊天、一起改,都记在这个名字下。别写手机号这类东西。' : '在里面的人都看得到,别写手机号这类东西。空着也行,给你起一个。'; nick.value = hooks.name.get(); scene('gate'); setTimeout(() => { nick.focus({ preventScroll: true }); nick.select(); }, 350); }
    if (at === 'menu') { mark(sel, true); setTimeout(() => nav.children[sel]?.focus({ preventScroll: true }), 60); }
  }

  // 要码的事:先去填,填完接着做
  const need = (why, fn) => { if (me) return fn(); then = fn; if (admit) { going = null; goto('name'); return; } label.textContent = why; goto('login'); };

  // 主菜单:选到哪项,背后就换到哪处
  const items = [
    { t: '进校园', s: '大家都在的主世界', bg: 'gate', do: () => enter({ world: 'main', title: '进校园' }) },
    { t: '平行世界', s: '同学和他们的 AI 改出来的', bg: 'court', do: () => worlds() },
    { t: '创作工坊', s: '开一个自己的世界,把 AI 接进来', bg: 'pond', do: () => need('开世界、接 AI,要邀请码', workshop) },
    { t: '设置', s: '画质、声音、换码', bg: 'steps', do: () => settings() },
  ];
  items.forEach((x, i) => nav.append(el('button', { type: 'button', onclick: () => { s.wake(); s.ok(); mark(i, true); x.do(); }, onpointerenter: (e) => { if (e.pointerType === 'mouse') mark(i); }, onfocus: () => mark(i) }, x.t, el('small', { textContent: x.s }))));
  const words = () => { nav.children[3].querySelector('small').textContent = admit && !me ? '画质、声音' : items[3].s; }, tailOf = () => (me ? '' : admit ? '起个名字就能一起改、一起聊。' : '想改东西、聊天,再填邀请码。');
  function mark(i, quiet) {
    if (i !== sel && !quiet) s.tick(520 + i * 60);
    sel = i;
    [...nav.children].forEach((b, k) => b.classList.toggle('on', k === i));
    scene(items[i].bg);
  }

  function welcome(account) {
    me = account; label.textContent = '报上你的邀请码';
    const next = hooks.next?.(); // 从同学发的链接来的,直接进那个世界
    if (next) { if (me || (!next.preview && hooks.free(next.world))) enter(next); else need('这个世界要邀请码才能进', () => enter(next)); return; }
    if (me && then) { const fn = then; then = null; sel = Math.max(0, sel); fn(); return; }
    const hiOf = () => (me ? `${me.name},回来了。` : admit ? '直接进去就行。' : '不用码,直接进去逛。'), hi = hiOf(), tail = tailOf();
    words(); hello.textContent = hi + tail;
    hooks.stats?.().then((x) => { if (x) { admit = !!x.admit; words(); } if (x) hello.textContent = `${hiOf()}${x.online ? `现在 ${x.online} 个人在里面。` : me ? '现在校园里没人,你是第一个。' : ''}${tailOf()}`; }).catch(() => {});
    if (me) hooks.warm?.();
    goto('menu');
  }
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (go.disabled) return;
    s.wake();
    const fail = (m) => { err.textContent = m; s.no(); form.classList.remove('shake'); void form.offsetWidth; form.classList.add('shake'); };
    if (!code.value.trim()) return fail('先填码。');
    go.disabled = true; err.textContent = '';
    try { const a = await hooks.login(code.value.trim()); code.value = ''; s.ok(); welcome(a); } catch (x) { fail(x.message); code.select(); }
    go.disabled = false;
  });

  function open(title, ...kids) { sheetTitle.textContent = title; body.replaceChildren(...kids.flat().filter(Boolean)); body.scrollTop = 0; goto('sheet'); sheet.querySelector('.back').focus({ preventScroll: true }); }
  const wait = (t = '正在拿……') => el('p', { textContent: t });
  async function worlds() {
    open('平行世界', wait());
    let list;
    try { list = await hooks.worlds(); } catch (e) { body.replaceChildren(wait(e.message)); return; }
    body.replaceChildren(...[el('p', { textContent: !me ? `${list.length ? '这几个是主世界里的玩法入口,不用码就能玩。' : '主世界里还没放玩法入口。'}${admit ? '起个名字,就能看同学们自己开的世界。' : '同学们自己开的世界要邀请码才能看。'}` : list.length ? '每个世界都是从主世界分出去的,里面怎么折腾都不影响大家。' : '还没人公开世界。去“创作工坊”开第一个?' }), !me && el('p', {}, el('button', { class: 'chip', type: 'button', textContent: admit ? '起个名字' : '填邀请码', onclick: () => need('报上你的邀请码', worlds) })),
      el('div', { class: 'worlds' }, list.map((w) => {
        const pic = el('i');
        if (w.cover) pic.style.backgroundImage = `url("${w.cover}")`;
        return el('button', { class: 'world', type: 'button', onclick: () => { s.ok(); enter({ world: w.id, title: w.name }); } }, pic, el('div', {}, el('b', { textContent: w.name }), el('span', { textContent: w.about || '作者没写介绍' }), el('em', { textContent: `${w.author}${w.online ? ` · ${w.online} 人在里面` : ''}${w.mine ? w.shared ? ' · 你的' : ' · 你的,还没公开' : ''}` })));
      }))].filter(Boolean));
  }
  async function workshop() {
    open('创作工坊', wait());
    try { body.replaceChildren(...await hooks.workshop({ el, enter, refresh: workshop, copy })); } catch (e) { body.replaceChildren(wait(e.message)); }
  }
  async function copy(text, b) { const was = b.textContent; try { await navigator.clipboard.writeText(text); b.textContent = '复制好了'; } catch { b.textContent = '复制不了,长按选中'; } setTimeout(() => { b.textContent = was; }, 1600); }
  function settings() {
    const q = localStorage.getItem('q') || (matchMedia('(pointer: coarse)').matches ? 'lo' : 'hi');
    const chips = (list, now, set) => list.map(([v, t]) => { const b = el('button', { class: `chip ${v === now ? 'on' : ''}`, type: 'button', textContent: t, onclick: () => { s.tick(); set(v); for (const c of b.parentNode.querySelectorAll('.chip')) c.classList.toggle('on', c === b); } }); return b; });
    open('设置', el('div', { class: 'panel' },
      el('div', { class: 'row' }, el('span', { textContent: '画质' }), chips([['hi', '高'], ['lo', '省流']], q, (v) => localStorage.setItem('q', v)), el('span', { textContent: '手机、旧电脑选省流。' })),
      el('div', { class: 'row' }, el('span', { textContent: '音乐' }), chips([['1', '开'], ['0', '关']], s.on ? '1' : '0', (v) => { if (s.on !== (v === '1')) mute.click(); })),
      el('div', { class: 'row' }, el('span', { textContent: me?.name || '访客' }), me ? el('button', { class: 'chip', type: 'button', textContent: admit ? '退出' : '退出,换个码', onclick: async () => { await hooks.logout().catch(() => {}); me = null; if (admit) welcome(null); else goto('login'); } }) : el('button', { class: 'chip', type: 'button', textContent: admit ? '起个名字' : '填邀请码', onclick: () => need('报上你的邀请码', settings) }),
        !me && admit && el('button', { class: 'chip', type: 'button', textContent: '我是老成员', onclick: () => { then = settings; label.textContent = '报上你的邀请码'; goto('login'); } })), // 站长换了台电脑也得进得来
      me && hooks.setShow && showRow()));
  }

  // 有码的人:没有码的人看到我叫什么。不设就是“同学”
  function showRow() {
    const box = el('input', { class: 'text', id: 'show', maxLength: 12, placeholder: '同学', autocomplete: 'off', value: me.show || '' }), out = el('span', { role: 'status', textContent: '不填就显示“同学”,真名不会给他们看。' });
    box.setAttribute('aria-label', '没有码的人看到的名字');
    return el('div', { class: 'row' }, el('span', { textContent: '对外的名字' }), box, el('button', { class: 'chip', type: 'button', textContent: '记下', onclick: async () => { try { Object.assign(me, await hooks.setShow(box.value.trim())); box.value = me.show; out.textContent = me.show ? `没有码的人看到你叫“${me.show}”。` : '没有码的人看到你叫“同学”。'; } catch (e) { out.textContent = e.message; } } }), out);
  }

  // 载入:一边下模型,一边放校园的画面
  async function enter(target, named) {
    if (!me && !named && hooks.name) { going = target; goto('name'); return; }
    goto('load');
    lt.textContent = target.title;
    const order = Object.keys(SCENES);
    const tips = me ? TIPS : TIPS.filter((x) => !/AI|批注|聊天|自己的平行世界/.test(x)).concat('主世界里会发光的门是同学做的小游戏,走近就能玩。', admit ? '想聊天、想动手改,点右上角的按钮起个名字。' : '想聊天、想动手改,点右上角的按钮填邀请码。');
    let i = Math.floor(Math.random() * tips.length), shown = 0;
    const turn = () => { scene(order[i % 4]); lp.textContent = tips[i++ % tips.length]; };
    turn(); wheel = setInterval(turn, 6500);
    const progress = (k, what = '正在搬教学楼') => { shown = Math.max(shown, Math.min(1, k)); li.style.transform = `scaleX(${shown})`; ln.textContent = `${Math.round(shown * 100)}%`; lw.textContent = what; };
    li.style.transition = 'none'; li.style.transform = 'scaleX(0)'; void li.offsetWidth; li.style.transition = ''; shown = 0; progress(0, '开门');
    try { await hooks.enter(target, progress); progress(1, '到了'); close(); } catch (e) { console.error(e); clearInterval(wheel); open('没进去', el('p', { textContent: e.message }), el('button', { class: 'chip hot', type: 'button', textContent: '再试一次', onclick: () => (e.reload ? location.reload() : enter(target, true)) })); }
  }
  function close() { closed = true; clearInterval(wheel); root.classList.add('gone'); root.classList.remove('open'); s.stop(); removeEventListener('keydown', onKey, true); setTimeout(() => { back.stop(); root.remove(); }, 1600); }

  const start = () => { if (root.dataset.at !== 'press') return; s.wake(); s.ok(); if (me || hooks.open) welcome(me); else goto('login'); };
  function onKey(e) {
    if (closed || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key !== 'Tab') e.stopPropagation(); // 别让场景里的按键跟着动
    const at = root.dataset.at;
    if (at === 'press' && e.key !== 'Tab') { e.preventDefault(); start(); }
    else if ((at === 'sheet' || at === 'name' || at === 'login' && hooks.open) && e.key === 'Escape') { then = going = null; goto('menu'); }
    else if (at === 'menu') { const d = { ArrowDown: 1, ArrowUp: -1, s: 1, w: -1 }[e.key]; if (d) { e.preventDefault(); mark((sel + d + items.length) % items.length); nav.children[sel].focus({ preventScroll: true }); } }
  }
  addEventListener('keydown', onKey, true);
  root.addEventListener('pointerup', (e) => { if (root.dataset.at === 'press' && !e.target.closest('.corner,.foot')) start(); });

  (async () => {
    const ready = back.show('gate'); caption('gate');
    const [a] = await Promise.all([hooks.resume().catch(() => null), Promise.race([Promise.resolve(hooks.stats?.()).then((x) => { admit = !!x?.admit; }).catch(() => {}), new Promise((r) => setTimeout(r, 3000))]), Promise.race([ready, new Promise((r) => setTimeout(r, 4000))])]);
    me = a;
    root.dataset.at = 'press';
    requestAnimationFrame(() => { root.classList.add('open'); goto(hooks.inLink ? 'login' : 'press'); if (hooks.inLink) { code.value = hooks.inLink; form.requestSubmit(); } });
    const more = () => { for (const k of ['steps', 'court', 'pond']) back.warm(k); }; // 先下校园,再下别的背景图
    Promise.race([hooks.warm?.(), new Promise((r) => setTimeout(r, 9000))]).then(more, more);
  })();
  return { root, goto, enter, el, refreshWorkshop: workshop, get at() { return root.dataset.at; } };
}
