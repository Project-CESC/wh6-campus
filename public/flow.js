// 分批下校园:先下一小份就能走,其余的边逛边补。拆包在服务器那边(server/flow.js),最后画面和整份下完一样。
// 断网、慢网、某一包坏了:下好的都留着,只重下没下好的那一包;没补上之前东西是糊的,但不会少墙少地。
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

const wait = (ms) => new Promise((ok) => { const t = setTimeout(done, ms); function done() { clearTimeout(t); removeEventListener('online', done); ok(); } addEventListener('online', done); });
const later = (n) => Math.min(20000, 600 * 2 ** n) * (0.8 + Math.random() * 0.4);

async function once(url, { raw, tell, accept, fresh, patience }) {
  const ctl = new AbortController(); let timer = 0; const alive = () => { clearTimeout(timer); timer = setTimeout(() => ctl.abort(), patience); };
  alive();
  try {
    const res = await fetch(url, { signal: ctl.signal, credentials: 'same-origin', headers: accept ? { Accept: accept } : {}, ...(fresh && { cache: 'reload' }) });
    if (!res.ok) throw Object.assign(new Error((await res.json().catch(() => ({}))).error || `服务器返回 ${res.status}`), { status: res.status });
    let out;
    if (res.body?.getReader) {
      const parts = [], r = res.body.getReader(); let n = 0;
      for (;;) { const { done, value } = await r.read(); if (done) break; parts.push(value); n += value.length; alive(); tell?.(n); }
      out = new Uint8Array(n); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; }
    } else out = new Uint8Array(await res.arrayBuffer());
    if (raw && out.length !== raw) throw new Error('没下全');
    return out;
  } finally { clearTimeout(timer); }
}
// 一直试到下来为止。对方明说不给的(没权限、没这个文件、额度用完)才不试
export async function fetchBytes(url, { tries = Infinity, onTrouble, stall = 25000, ...o } = {}) { // stall:多久一个字节都没来就算断了
  let patience = stall;
  for (let n = 0; ; n++) {
    try { return await once(url, { ...o, patience }); } catch (e) {
      if (e.status && e.status < 500 && e.status !== 408) throw e;
      if (e.name === 'AbortError') patience = Math.min(120000, patience * 2);
      if (n + 1 >= tries) throw Object.assign(new Error('网络断断续续,没下完。下好的都留着,再试一次会接着下'), { cause: e });
      o.tell?.(0); onTrouble?.(n + 1);
      await wait(later(n));
    }
  }
}
// 分流:大贴图包在别处(EdgeOne)也放了一份,从那边下,把直连的路让给联机。那边慢了、断了、内容不对,立刻改走直连;连着坏两回,歇 20 秒再试它。
// 包名就是内容的指纹,下完对一遍,对不上当没下过。
const MIRROR = { base: '', has: new Set(), busy: 0, bad: 0, badAt: -1e9, most: 4, idle: 20, slow: 40e3 }; // 同时最多几个 / 看了几次(每次 0.25 秒)都没动静就换 / 低于每秒多少字节就换
export function mirror(m) { const ok = m && /^(https:\/\/[\w.-]+|http:\/\/localhost:\d+)$/.test(m.base) && crypto?.subtle; MIRROR.base = ok ? m.base : ''; MIRROR.has = new Set(ok ? m.n : []); }
export const mirrored = { ok: 0, bad: 0, bytes: 0 };
async function aside(p, tell) {
  const M = MIRROR; if (!M.base || !p.n || !M.has.has(p.n) || (M.bad >= 2 && performance.now() - M.badAt < 20000) || M.busy >= M.most) return null;
  M.busy++; const ctl = new AbortController(), t0 = performance.now(); let n = 0, still = 0, looks = 0; const watch = setInterval(() => { looks++; if (++still > M.idle || (looks > 20 && n / looks * 4 < M.slow)) ctl.abort(); }, 250); // 数次数不看钟:刚进校园时画面会卡几秒,那不是网断了
  try {
    const res = await fetch(`${M.base}/f/${p.n}`, { signal: ctl.signal, credentials: 'omit', mode: 'cors', referrerPolicy: 'no-referrer' }); if (!res.ok) throw new Error(String(res.status));
    const out = new Uint8Array(p.size), r = res.body.getReader(); for (;;) { const { done, value } = await r.read(); if (done) break; if (n + value.length > p.size) throw new Error('长度不对'); out.set(value, n); n += value.length; still = 0; tell(n); }
    if (n !== p.size) throw new Error('没下全');
    const sum = [...new Uint8Array(await crypto.subtle.digest('SHA-256', out))].map((x) => x.toString(16).padStart(2, '0')).join(''); if (!sum.startsWith(p.n.slice(0, 20))) throw new Error('内容不对');
    M.bad = 0; mirrored.ok++; mirrored.bytes += n; return out;
  } catch (e) { ctl.abort(); if (t0 > M.badAt) { M.bad = performance.now() - M.badAt > 60000 ? 1 : M.bad + 1; M.badAt = performance.now(); } mirrored.bad++; /* 同时在下的几个一起断,只算一回 */ tell(0); console.info('分流那边没下成,改走直连', p.n, e.message); return null; } finally { clearInterval(watch); M.busy--; }
}
async function pool(list, n, fn) { let i = 0, stop = null; await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => { while (i < list.length && !stop) { const x = list[i++]; try { await fn(x); } catch (e) { stop ??= e; } } })); if (stop) throw stop; }

const got = new Map(), busy = new Map(), done = new Map(); // 网址 -> 下好的 / 正在下的 / 已经下了多少
let trouble = 0; const watchers = new Set();
const url = (p) => p.url || `/f/${p.n}`;
function pull(p, o = {}) {
  const u = url(p); if (got.has(u)) return Promise.resolve(got.get(u));
  if (!busy.has(u)) busy.set(u, (async () => (!o.fresh && await aside(p, (n) => { if (n) trouble = 0; done.set(u, Math.min(p.size, n)); for (const f of watchers) f(); })) || fetchBytes(u, { raw: p.raw, accept: p.accept, tries: 9, ...o, tell: (n) => { if (n) trouble = 0; done.set(u, Math.min(p.size, p.raw ? n / p.raw * p.size : n)); for (const f of watchers) f(); }, onTrouble: (n) => { trouble = n; for (const f of watchers) f(); } }))().then((b) => { got.set(u, b); done.set(u, p.size); return b; }).finally(() => busy.delete(u)));
  return busy.get(u);
}
export async function fetchPack(p) { const b = await pull(p); got.delete(url(p)); return b; } // 单独下一包,不留着
const J = (b) => JSON.parse(new TextDecoder().decode(b));

let asking = null, asked = null; // 上一次问到的场景清单
function info(q) { // 登录页在问、点进去又问:合成一次
  if (asked?.q === q && Date.now() - asked.at < 90e3) return Promise.resolve(asked.data);
  if (asking?.q !== q) { const p = ask(q).finally(() => { if (asking?.p === p) asking = null; }); asking = { q, p }; }
  return asking.p;
}
async function ask(q) {
  const e = globalThis.wh6scene; globalThis.wh6scene = null; // 首页一打开就问过了,直接用
  const data = (e?.q === q && Date.now() - e.at < 60e3 && await Promise.race([e.p, new Promise((ok) => setTimeout(ok, 8000, null))])) || J(await fetchBytes(`/api/scene?flow=${q}`, { tries: 5 })); asked = { q, at: Date.now(), data }; mirror(data.flow?.mirror); return data;
}
function first(s) { // 进门前要的,按先后
  const A = s.assets, F = s.flow, small = (a, kind) => ({ url: a.url, size: a.size, ...(kind && { accept: kind }) });
  return { world: small(A.world), sun: small(A.sun), sky: F.sky || small(A.skyLo), ao: F.ao || small(A.ao, 'image/webp,image/jpeg'), frame: F.frame, shape: F.packs.filter((p) => p.kind === 'a') };
}
const flat = (o) => Object.values(o).flat();

// 还在登录页、菜单的时候就先下起来
export async function prefetch(q) { const s = await info(q); if (s.flow) await pool(flat(first(s)), 16, (p) => pull(p)); } // 都是小包,一起要;几个几个地要,时间全花在路上

export async function openFlow(q, tell) {
  const s = await info(q); if (!s.flow) return { info: s, flow: null };
  const F = s.flow, need = first(s), all = flat(need), sum = all.reduce((n, p) => n + p.size, 0);
  const show = () => { const n = all.reduce((k, p) => k + (done.get(url(p)) || 0), 0); tell(n / sum, trouble > 1 ? `网不太稳,正在接着下 ${(n / 1e6).toFixed(1)}/${(sum / 1e6).toFixed(1)} MB` : `${(n / 1e6).toFixed(1)}/${(sum / 1e6).toFixed(1)} MB`); };
  watchers.add(show); show();
  try { await pool(all, 16, (p) => pull(p)); } finally { watchers.delete(show); }
  await MeshoptDecoder.ready;

  // ---------------------------------------------------------------- 形状:先占好位置,数据到了原地填进去
  const bufs = new Map(), filled = new Set(), waits = new Map(); // 数据块号 -> 内存 / 到了没 / 到了以后要做的
  const buf = (i, n) => { if (!bufs.has(i)) bufs.set(i, new ArrayBuffer(n)); return bufs.get(i); };
  const fill = (p, data) => { let at = 0; const out = []; for (const [i, n, count, stride, mode] of p.views) { const from = data.subarray(at, at + n), to = new Uint8Array(buf(i, count * stride)); at += n; if (mode === 'RAW') to.set(from); else MeshoptDecoder.decodeGltfBuffer(to, count, stride, from, mode); out.push(i); } return out; };
  // 解不开就是下坏了(比如浏览器缓存坏了):绕开缓存重下
  async function safeFill(p) { for (let n = 0; ; n++) { const data = await pull(p, n ? { fresh: true } : {}); try { const l = fill(p, data); got.delete(url(p)); return l; } catch (e) { got.delete(url(p)); if (n > 3) throw e; } } }
  for (const p of need.shape) for (const i of await safeFill(p)) filled.add(i);
  const frame = await new Blob(need.frame.map((p) => got.get(url(p)))).arrayBuffer();

  const plugin = (parser) => { bitmaps = !!parser.textureLoader?.isImageBitmapLoader; return { name: 'WH6_flow', loadBufferView: (i) => { const v = parser.json.bufferViews[i]; return v.extras?.f ? Promise.resolve(buf(i, v.byteLength)) : null; } }; };
  const bytes = (p) => got.get(url(p)), rest = [], A = s.assets, kind = (k) => F.packs.filter((p) => p.kind === k), t = kind('t');
  rest.push(...kind('b'), ...kind('u'), ...(F.sky ? [{ kind: 'sky', url: A[q === 'hi' ? 'sky' : 'skyLo'].url, size: A.skyLo.size * 0.6 }] : []), ...t.slice(0, 12), ...(F.ao ? [{ kind: 'ao', url: A.ao.url, size: A.ao.size * 0.7, accept: 'image/webp,image/jpeg' }] : []), ...t.slice(12));
  const restSum = rest.reduce((n, p) => n + p.size, 0);

  let byBuf = null, byImage = null, bitmaps = true, ready = [], acting = 0, put = [], left = rest.length, shapes = rest.filter((p) => p.views).length, hooks = {}, failed = null, shapeOk; const shape = new Promise((ok) => { shapeOk = ok; });
  if (!shapes) shapeOk();
  const flow = {
    plugin, frame, shape, picture: (b, type = 'image/webp') => decode(new Blob([b], { type })), files: { world: J(bytes(need.world)), sun: J(bytes(need.sun)), sky: bytes(need.sky), ao: bytes(need.ao) },
    get left() { return left; }, get failed() { return failed; },
    get part() { return restSum ? rest.reduce((n, p) => n + (p.over ? p.size : done.get(url(p)) || 0), 0) / restSum : 1; },
    // 这个形状的顶点到了再做一遍 fn;已经到了就不用
    after(geo, fn) { const b = home(geo.attributes.position), i = [...bufs].find(([, x]) => x === b)?.[0]; if (i === undefined || filled.has(i)) return false; if (!waits.has(i)) waits.set(i, []); waits.get(i).push(fn); return true; },
    async attach(gltf) { // 记下每块数据、每张贴图用在哪
      byBuf = new Map(); byImage = new Map();
      const texs = new Map(), seen = new Set();
      gltf.scene.traverse((o) => {
        if (!o.isMesh || seen.has(o.geometry) && seen.has(o.material)) return; seen.add(o.geometry).add(o.material);
        for (const a of [o.geometry.index, ...Object.values(o.geometry.attributes)]) if (a) { const b = home(a); if (!byBuf.has(b)) byBuf.set(b, new Set()); byBuf.get(b).add(a.isInterleavedBufferAttribute ? a.data : a); }
        for (const v of Object.values(o.material)) if (v?.isTexture) { if (!texs.has(v.source)) texs.set(v.source, new Set()); texs.get(v.source).add(v); }
      });
      for (const [i, p] of Object.entries(gltf.parser.sourceCache)) { const x = await p; if (x && texs.has(x.source)) byImage.set(Number(i), { source: x.source, texs: texs.get(x.source) }); }
    },
    // 进了门以后开始补。on: { shape 形状补了一批, sky 大天空到了, ao 大阴影图到了 }
    start(on) { hooks = on; pool(rest, MIRROR.has.size ? MIRROR.most + 2 : 3, // 直连的始终只有两三个,给联机留着路
       async (p) => {
      while (ready.length > 6) await new Promise((r) => setTimeout(r, 120)); // 补得比画得快就等等,别占着内存
      try { await pull(p, { tries: Infinity }); ready.push(p); } catch (e) { giveUp(p, e); }
    }).catch(() => {}); },
    // 每帧补一点,一次只做一件,免得卡
    step() {
      if (put.length) { put.shift()(); return; }
      if (!ready.length || acting >= 2) return;
      const p = ready.shift(); acting++;
      act(p).catch((e) => giveUp(p, e)).then(() => { acting--; finish(p); });
    },
  };
  const home = (a) => (a.isInterleavedBufferAttribute ? a.data.array : a.array).buffer;
  function giveUp(p, e) { console.warn('这一包先不补了', url(p), e.message); if (p.views) failed = e; if (!p.over && !ready.includes(p) && !p.acted) finish(p); }
  function finish(p) { if (p.over) return; p.over = true; left--; got.delete(url(p)); if (p.views && !--shapes && !failed) shapeOk(); if (!left) hooks.done?.(); }
  const decode = (blob) => (bitmaps ? createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }) : new Promise((ok, no) => { const i = new Image(), u = URL.createObjectURL(blob); i.onload = () => { URL.revokeObjectURL(u); ok(i); }; i.onerror = () => { URL.revokeObjectURL(u); no(new Error('图解不开')); }; i.src = u; }));
  const turn = (fn) => new Promise((ok) => put.push(() => { try { fn(); } catch (e) { console.warn(e); } ok(); }));
  async function act(p) {
    p.acted = true;
    if (p.views) {
      const l = await safeFill(p); let moved = false;
      for (const i of l) { filled.add(i); for (const a of byBuf.get(bufs.get(i)) || []) a.needsUpdate = true; }
      for (const i of l) { const w = waits.get(i); if (w) { waits.delete(i); for (const fn of w) fn(); } moved = true; }
      if (moved) hooks.shape?.(p.kind); return;
    }
    if (p.kind === 'sky') { const b = bytes(p); await turn(() => hooks.sky?.(b)); return; }
    if (p.kind === 'ao') { const im = await decode(new Blob([bytes(p)], { type: 'image/webp' })); await turn(() => hooks.ao?.(im)); return; }
    let data = bytes(p), at = 0;
    for (const [i, n, mime] of p.images) {
      const from = data.subarray(at, at + n); at += n; const to = byImage.get(i); if (!to) continue;
      let im; try { im = await decode(new Blob([from], { type: mime })); } catch { continue; } // 这张解不开就留着糊的
      await turn(() => swapImage(to.source, to.texs, im));
    }
  }
  return { info: s, flow };
}
// 换贴图里的图。大小变了,显卡上那张得先扔掉重建
export function swapImage(source, texs, im) { for (const t of texs) t.dispose(); source.data = im; for (const t of texs) t.needsUpdate = true; }
