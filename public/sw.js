// 网页本身(不含模型和数据)存一份在浏览器里,下次打开先用它,不用等香港。版本和清单由服务器填,网页一改 V 就变。
// 有新版:后台悄悄下齐,还停在标题页就换上并刷新;已经进校园的不打断,下次打开再换。
// 服务器切回了没有这个文件的旧版:自己退出,免得新网页对着旧服务器。
const V = '{{V}}', LIST = {{LIST}}, NAME = `wh6-page-${V}`, mine = new Set(LIST);
self.addEventListener('install', (e) => e.waitUntil(caches.open(NAME).then((c) => Promise.all(LIST.map(async (u) => { const r = await fetch(u, { cache: 'no-cache', credentials: 'same-origin' }); if (!r.ok) throw new Error(`${u} ${r.status}`); await c.put(u, r); })))));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((l) => Promise.all(l.filter((n) => n.startsWith('wh6-page-') && n !== NAME).map((n) => caches.delete(n))))));
self.addEventListener('message', (e) => { if (e.data === 'go') self.skipWaiting().then(() => self.clients.claim()); });
async function quit() { await new Promise((r) => setTimeout(r, 5000)); for (const n of await caches.keys()) if (n.startsWith('wh6-page-')) await caches.delete(n); await self.registration.unregister(); } // 网页自己会先清、先刷新(见 boot.js),这里等几秒再兜底,免得网页下到一半被抽走
self.addEventListener('fetch', (e) => {
  const q = e.request, u = new URL(q.url); if (q.method !== 'GET' || u.origin !== location.origin || !mine.has(u.pathname)) return;
  if (q.mode === 'navigate') e.waitUntil(fetch('/sw.js', { cache: 'no-store' }).then((r) => { if (r.status === 404) return quit(); }).catch(() => {}));
  if (q.cache === 'reload' && q.mode !== 'navigate') return;
  e.respondWith(caches.match(u.pathname, { cacheName: NAME, ignoreVary: true }).then((r) => r || fetch(q)));
});
