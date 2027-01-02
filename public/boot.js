// 门口:登录、菜单、选世界。这里不下任何校园场景的东西,验过码、点了进去才下载 main.js 和模型。
import { createTitle } from './title.js';
import { createWorkshop } from './workshop.js';

async function call(url, body) {
  let res; try { res = await fetch(url, { method: body ? 'POST' : 'GET', credentials: 'same-origin', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body && JSON.stringify(body) }); } catch { throw new Error('连不上服务器,看看网络'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `服务器返回 ${res.status}`), { status: res.status });
  return data;
}
const query = new URLSearchParams(location.search), hash = new URLSearchParams(location.hash.slice(1));
const code = hash.get('code') || query.get('code') || '', preview = query.get('preview'), world = hash.get('w');
// 链接里的码放在 # 后面(不会进服务器日志),读完就从地址栏拿掉
if (hash.has('code') || query.has('code')) { const u = new URL(location.href); hash.delete('code'); u.hash = hash.toString(); u.searchParams.delete('code'); history.replaceState(null, '', u.href); }
const open = document.body.dataset.open === '1', stranger = () => ({ id: '', name: '访客', want: myName(), role: 'visitor', roleName: '访客' }), myName = () => { try { return localStorage.getItem('name') || ''; } catch { return ''; } }; // 不用码也能进主世界逛
let next = preview ? { world: 'main', preview, title: '预览' } : world ? { world, title: '正在过去' } : null, account = null;
const login = async (c) => { account = (await call('/api/login', { code: c })).me; localStorage.removeItem('code'); return account; };

// 网页一打开就把校园最要紧的那一小份下起来,点“进校园”时多半已经好了
let warmed = null;
const quality = () => query.get('q') || localStorage.getItem('q') || (matchMedia('(pointer: coarse)').matches ? 'lo' : 'hi');
const warm = () => (warmed ??= (async () => {
  if (!open && !account || navigator.connection?.saveData) { warmed = null; return; }
  if (!open) for (const u of ['vendor/three/build/three.core.js', 'vendor/three/build/three.module.js', 'vendor/three/jsm/loaders/GLTFLoader.js', 'vendor/three/jsm/loaders/HDRLoader.js', 'vendor/three/jsm/utils/BufferGeometryUtils.js', 'vendor/three/jsm/utils/SkeletonUtils.js', 'main.js', 'studio.js', 'collab.js', 'lift.js', 'nav.js', 'people.js', 'merge.js', ...['play', 'gates', 'core', 'looks', 'shapes', 'stage', 'audio'].map((n) => `play/${n}.js`)]) { const l = document.createElement('link'); l.rel = 'modulepreload'; l.href = `/${u}`; document.head.append(l); }
  await (await import('/flow.js')).prefetch(quality());
})().catch((e) => { warmed = null; console.warn('没提前下成,点进去再下', e.message); }));

if (open) warm();
// 网页存一份在浏览器里,下次先用它(public/sw.js)。还停在标题页时来了新版就换上;带着链接进来的、正在填字的、已经进去的不打断
let entered = false;
if ('serviceWorker' in navigator && isSecureContext) {
  const sw = navigator.serviceWorker, had = !!sw.controller, calm = () => !entered && !next && !code && ![...document.querySelectorAll('#title input, .title input, input')].some((i) => i.value);
  const offer = (w) => { if (had && calm()) w.postMessage('go'); };
  if (had) sw.addEventListener('controllerchange', () => { if (calm()) location.reload(); });
  if (had) fetch('/sw.js', { cache: 'no-store' }).then(async (r) => { if (r.status !== 404) return; for (const x of await sw.getRegistrations()) await x.unregister(); for (const n of await caches.keys()) await caches.delete(n); if (calm()) location.reload(); }).catch(() => {}); // 服务器换回了没有这一份的旧版
  const keep = () => sw.register('/sw.js', { updateViaCache: 'none' }).then((r) => { if (r.waiting) offer(r.waiting); r.addEventListener('updatefound', () => { const w = r.installing; w?.addEventListener('statechange', () => { if (w.state === 'installed') offer(w); }); }); }).catch((e) => console.info('没存成,不耽误用', e.message));
  if (had) keep(); else setTimeout(keep, 20000); // 第一次来,先让校园下完
}

createTitle({ base: '/title/', name: document.body.dataset.title, beian: document.querySelector('#beian').content.childNodes.length ? [...document.querySelector('#beian').content.cloneNode(true).childNodes] : null, hooks: {
  inLink: code, open, warm, free: (id) => id === 'main' || /^e:G\d+$/.test(id),
  next: () => { const n = next; next = null; return n; },
  // 上次登录过的直接认出来;旧版把码存在浏览器里,用它换成新的登录方式再删掉
  resume: async () => { if (code) return null; try { return account = (await call('/api/me')).me; } catch (e) { const old = localStorage.getItem('code'); if (e.status === 401 && old) { try { return await login(old); } catch { localStorage.removeItem('code'); } } return null; } },
  name: { get: myName, set: (n) => { try { localStorage.setItem('name', n); } catch {} } }, // 没有码的人自己起的名字,只存在这个浏览器里
  setShow: async (name) => { const { me } = await call('/api/my/show', { name }); if (account) Object.assign(account, me); return me; },
  join: async (name) => { account = (await call('/api/join', { name })).me; return account; }, // 站长开着“全部放行”时,起个名字就是成员
  login, logout: async () => { account = null; await call('/api/logout', {}); }, stats: () => call('/api/stats'),
  worlds: async () => { const { gates, worlds } = await call('/api/worlds'), inMain = new Set(gates.map((g) => g.world)); return [...gates.map((g) => ({ ...g, about: `${g.about || '主世界里的玩法'}${g.mode === 'here' ? '(也可以在主世界的入口原地玩)' : ''}`, gate: true })), ...worlds.filter((w) => !inMain.has(w.id) || w.mine)]; },
  workshop: createWorkshop({ get: call, post: call }),
  enter: async (target, progress) => { entered = true; progress(0.01, '开门'); const m = await import('/main.js').catch((e) => { console.error(e); const gl = /WebGL|context/i.test(e?.message || ''); throw Object.assign(new Error(gl ? '这个浏览器画不了 3D。换 Chrome、Edge 或 Safari 的新版,或者在设置里打开硬件加速' : '网页自己的文件没下完,网络不太稳'), { reload: true }); }); if (!account?.id) account = open ? stranger() : (await call('/api/me')).me; await m.enter({ account, world: target.world, preview: target.preview, progress }); },
} });
