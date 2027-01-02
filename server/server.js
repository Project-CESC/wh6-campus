// 六中校园共建版:静态文件 + 联机 + 批注 + 改动审核 + 楼栋认领。
// 用法: node server/server.js [--lan]      环境变量见 部署说明.md
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { pipeline } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { openUsers, ROLES } from './users.js';
import { openRecords } from './records.js';
import { openModels, work } from './models.js';
import { openSessions } from './sessions.js';
import { openWorlds } from './worlds.js';
import { openLab } from './lab.js';
import { openMcp } from './mcp.js';
import { createNav } from '../public/nav.js';
import { journal, clean, Oops } from './store.js';
import * as V from './visitors.js';
import { openGuests } from './guests.js';
import { FLOW, tidy } from './flow-files.js';
import * as fast from './fast.js';
import * as near from './relay.js';
import { readUp, packDown } from '../public/moves2.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = process.env;
const MIRROR = /^(https:\/\/[\w.-]+|http:\/\/localhost:\d+)$/.test(env.MIRROR || '') ? env.MIRROR : ''; // 大贴图另放一份的地方,见 askMirror
const PORT = Number(env.PORT || 8016);
const HOST = env.HOST || (process.argv.includes('--lan') ? '0.0.0.0' : '127.0.0.1');
const DATA = path.resolve(env.DATA_DIR || path.join(ROOT, 'data'));
const CACHE = path.resolve(env.CACHE_DIR || path.join(DATA, 'cache'));
const ASSET_DIR = path.resolve(env.ASSETS_DIR || path.join(ROOT, 'public/assets')); // 场景文件
const SOURCE = path.resolve(env.SOURCE_DIR || path.join(ROOT, 'source')); // 建模脚本,all.tar.gz 是打好的整包
const PROXY = env.TRUST_PROXY === '1'; // 前面有 Caddy 时才打开
const MAX_PLAYERS = Number(env.MAX_PLAYERS || 40);
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
fs.mkdirSync(CACHE, { recursive: true });

const log = journal(path.join(DATA, 'log'));
const users = openUsers(DATA), sessions = openSessions(DATA, users), guests = openGuests(DATA, users);
const sockets = new Map(); // ws -> 玩家
const send = (ws, o) => ws.readyState === 1 && ws.send(typeof o === 'string' ? o : JSON.stringify(o));
const emit = {
  all: (o) => { const s = JSON.stringify(o), v = V.news(o), t = v && JSON.stringify(v); for (const [ws, p] of sockets) if (!p.visitor) send(ws, s); else if (t) send(ws, t); },
  user: (id, o) => { for (const [ws, p] of sockets) if (p.user === id) send(ws, o); },
  owners: (o) => { for (const [ws, p] of sockets) if (p.role === 'owner') send(ws, o); },
  world: (id, o) => { const s = JSON.stringify(o); for (const [ws, p] of sockets) if (p.world === id) send(ws, s); },
};
const records = openRecords({ dataDir: DATA, log, emit });
const models = openModels({ dataDir: DATA, cacheDir: CACHE, source: SOURCE, log, emit, saveImage: (u, v) => records.saveImage(u, v) });
fs.mkdirSync(path.join(DATA, 'blobs'), { recursive: true });
const lab = openLab({ cacheDir: CACHE, blobs: path.join(DATA, 'blobs') });
const worlds = openWorlds({ dataDir: DATA, log, emit, work, check: lab.check, models, part: (id) => models.base.parts.find((p) => p.id === id),
  cover: (w) => lab.cover({ ...w, layers: worlds.play({ id: w.by, role: 'editor' }, w.id).layers.map((l) => l.doc) }),
  edits: () => records.live().map((r) => ({ id: r.id, name: r.author, object: r.targets?.[0]?.object || r.item, part: r.targets?.[0]?.part, at: (r.targets?.[0]?.center || r.pivot || [1e9, 1e9]).slice(0, 2) })) });

// ---------------------------------------------------------------- 来访者
const LOOP = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
function ipOf(req) {
  const direct = req.socket.remoteAddress || '';
  if (!PROXY || !LOOP.has(direct)) return direct;
  return (req.headers['x-forwarded-for'] || '').split(',').at(-1).trim() || direct; // 最后一段是 Caddy 自己写的,伪造不了
}
// 只限制输错的:同学们常在同一个校园网出口后面,一个人乱试不能连累拿着对的码的人
const fails = new Map();
setInterval(() => fails.clear(), 60000).unref();
function who(code, ip) {
  const u = users.find(code);
  if (u) return u;
  const n = (fails.get(ip) || 0) + 1;
  fails.set(ip, n);
  throw n > 20 ? new Oops(429, '试得太多了,等一分钟') : new Oops(401, '码不对,问站长要一个新的');
}
const codeOf = (req) => { const b = /^Bearer\s+(\S{6,60})$/i.exec(req.headers.authorization || ''); if (b) return b[1]; try { return decodeURIComponent(req.headers['x-invite'] || ''); } catch { return ''; } };
const https = (req) => (PROXY && req.headers['x-forwarded-proto'] === 'https') || /^https:/.test(env.SITE_ORIGIN || '') && !/^(localhost|127\.|\[::1\])/.test(req.headers.host || '');
// 是谁:带了码就认码(AI 和脚本用),没带就看登录状态(网页用)。用登录状态写东西的,必须是从本站网页发出来的
function userOf(req) {
  const code = codeOf(req); if (code) return who(code, ipOf(req));
  const u = sessions.find(req); if (!u) throw new Oops(401, '还没登录,或者登录过期了');
  if (req.method !== 'GET' && req.method !== 'HEAD') { let same = false; try { same = new URL(req.headers.origin).host === req.headers.host; } catch {} if (!same) throw new Oops(403, '不能从别的网站调用'); }
  return u;
}
// 只给看的地方:有码认码,登录了认登录,都没有就当访客
function guestOf(req) {
  if (!V.OPEN || codeOf(req)) return userOf(req);
  const u = sessions.find(req); if (u) return u;
  V.pace(ipOf(req)); return V.VISITOR;
}
// 每个码的写入次数;AI 的更紧
const quota = new Map();
setInterval(() => { const day = Date.now() - 864e5; for (const [k, q] of quota) if (q.day < day) quota.delete(k); }, 36e5).unref();
function spend(user, cost = 1, kind = '') { // kind 'eye' 是照相和试跑,'dig' 是看楼和改楼,都费 CPU,单独算
  const key = `${user.id}${user.agent ? '-ai' : ''}${kind}`, now = Date.now(), [perMin, perDay] = kind === 'dig' ? [Number(env.DIG_PER_MIN || 30), 2000] : kind ? [Number(env.EYE_PER_MIN || 12), 1200] : user.agent ? [40, 3000] : [180, 20000];
  const q = quota.get(key) || { min: now, day: now, m: 0, d: 0 };
  if (now - q.min > 60e3) { q.min = now; q.m = 0; }
  if (now - q.day > 864e5) { q.day = now; q.d = 0; }
  q.m += cost; q.d += cost;
  quota.set(key, q);
  if (q.m > perMin || q.d > perDay) throw new Oops(429, user.agent ? kind ? `${kind === 'dig' ? '看楼和改楼' : '看图和试跑'}每分钟最多 ${perMin} 次、每天 ${perDay} 次,等一会儿` : `太快了:AI 每分钟最多写 ${perMin} 次、每天 ${perDay} 次` : '太快了,歇一会儿');
}

// ---------------------------------------------------------------- 场景文件:名字带指纹,浏览器存一年
const ASSETS = { hi: 'campus_hi.glb', lo: 'campus_lo.glb', sky: 'sky.hdr', skyLo: 'sky_lo.hdr', ao: 'ground_ao.jpg', world: 'world.json', sun: 'sky.json' };
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.glb': 'model/gltf-binary', '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.hdr': 'application/octet-stream', '.md': 'text/markdown; charset=utf-8', '.gz': 'application/gzip', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.nav': 'application/octet-stream', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.m4a': 'audio/mp4' };
const assets = new Map(); // 名字 -> { file, sha, size, br?, webp? }
const fileSha = (f) => new Promise((res, rej) => { const h = crypto.createHash('sha256'); fs.createReadStream(f).on('data', (d) => h.update(d)).on('error', rej).on('end', () => res(h.digest('hex').slice(0, 16))); });
let missing = [];
async function prepare() {
  missing = [];
  for (const [key, name] of Object.entries(ASSETS)) {
    const file = path.join(ASSET_DIR, name);
    if (!fs.existsSync(file)) { if (key === 'sky') continue; missing.push(name); continue; }
    assets.set(key, { name, file, sha: await fileSha(file), size: fs.statSync(file).size });
  }
  if (!assets.has('sky') && assets.has('skyLo')) assets.set('sky', assets.get('skyLo')); // 没有大天空图就用小的
  if (missing.length) { console.error(`缺场景文件: ${missing.join('、')}。放到 ${ASSET_DIR} 再启动`); return; }
  // 下面几步第一次要一两分钟,期间网站照常能用,只是传得慢一点
  const hi = assets.get('hi'), out = path.join(CACHE, `parts-${hi.sha}-${assets.get('world').sha}.json`), objects = out.replace('parts-', 'objects-');
  const { raise } = JSON.parse(fs.readFileSync(assets.get('world').file, 'utf8')); // 模型没抬、靠网页现抬的那种,这边算坐标要跟着抬
  if (!fs.existsSync(out) || !fs.existsSync(objects)) await work('parts', { glb: hi.file, out, objects, raise });
  const src = path.join(SOURCE, 'all.tar.gz');
  models.setBase({ parts: JSON.parse(fs.readFileSync(out, 'utf8')), objects: JSON.parse(fs.readFileSync(objects, 'utf8')), glb: hi.file, raise, key: `${hi.sha}-${assets.get('world').sha}`, sourceKey: fs.existsSync(src) ? await fileSha(src) : '' });
  campus = { world: JSON.parse(fs.readFileSync(assets.get('world').file, 'utf8')), parts: out };
  campus.nav = createNav(campus.world); develop();
  if (env.FLOW !== 'off' && !raise?.live) try { // 拆成先下的一小份和后面补的(flow.js)。拆不成就照旧整份下
    const dir = path.join(CACHE, 'flow'), list = {}, spawn = [0, 8.5];
    for (const q of ['lo', 'hi']) { const a = assets.get(q), to = path.join(CACHE, `flow${FLOW}-${a.sha}.json`); if (!fs.existsSync(to)) await work('flow', { file: a.file, out: to, dir, spawn }, 600); list[q] = JSON.parse(fs.readFileSync(to, 'utf8')); }
    const s = assets.get('skyLo'), g = assets.get('ao'), to = path.join(CACHE, `tiny${FLOW}-${s.sha}-${g.sha}.json`); if (!fs.existsSync(to)) await work('tiny', { sky: s.file, ao: g.file, out: to, dir }); list.tiny = JSON.parse(fs.readFileSync(to, 'utf8'));
    for (const m of Object.values(list)) for (const p of [...(m.frame || []), ...(m.packs || []), m.sky, m.ao]) if (p && !fs.existsSync(path.join(dir, p.n))) { fs.rmSync(path.join(CACHE, `flow${FLOW}-${assets.get('lo').sha}.json`), { force: true }); fs.rmSync(path.join(CACHE, `flow${FLOW}-${assets.get('hi').sha}.json`), { force: true }); fs.rmSync(to, { force: true }); throw new Error(`缺 ${p.n},下次启动重拆`); }
    tidy(dir, Object.values(list)); flows = { dir, ...list }; console.log('分批下载准备好了');
  } catch (e) { console.error('校园没拆成小包,照旧整份下:', e.message); }
  for (const [key, a] of assets) {
    const kind = key === 'ao' ? 'webp' : 'br', to = path.join(CACHE, `${a.sha}.${kind}`);
    if (!fs.existsSync(to)) await work('asset', { file: a.file, out: to, kind });
    if (kind === 'webp') a.webp = to; else if (fs.statSync(to).size < a.size * 0.97) a.br = to;
  }
  console.log('场景准备好了');
}

// 给 AI 照相用的底片。站长换了哪栋楼,就跟着重做
let campus = null, flows = null;
// 分流:MIRROR 填了网址,就去那边问有哪些包(list.json),告诉网页可以从那边下。问不到就当没有,一切照旧
let mirror = [];
async function askMirror() { try { const r = await fetch(`${MIRROR}/list.json`, { signal: AbortSignal.timeout(15000), redirect: 'error' }); if (!r.ok) throw new Error(String(r.status)); const l = (await r.json()).f; mirror = Array.isArray(l) ? l.filter((n) => typeof n === 'string' && /^[0-9a-f]{20}\.bin$/.test(n)).slice(0, 300) : []; } catch (e) { mirror = []; console.log('分流那边问不到,先都走直连:', e.message); } }
if (MIRROR) { askMirror(); setInterval(askMirror, 600e3).unref(); }
function develop() {
  if (!campus) return;
  const live = models.live().map((l) => ({ part: l.part, file: models.file({ role: 'owner' }, l.url.hi.split('/').at(-1)) }));
  lab.setCampus({ ...campus, glb: models.base.glb, objects: models.base.objects, live, key: crypto.createHash('sha256').update(models.base.key + JSON.stringify(live) + 'v1').digest('hex').slice(0, 16) });
}

const etagOk = (req, etag) => (req.headers['if-none-match'] || '').split(/,\s*/).includes(etag);
function stream(req, res, file, head, status = 200, count = null) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404).end('not found'); return; }
    res.writeHead(status, { ...head, 'Content-Length': st.size });
    if (req.method === 'HEAD') { res.end(); return; }
    const from = fs.createReadStream(file); if (count) from.on('data', (d) => count(d.length));
    pipeline(from, res, () => {});
  });
}
const FOREVER = 'private, max-age=31536000, immutable';

// ---------------------------------------------------------------- 网页本身
const SITE = { title: env.SITE_TITLE || '六中校园', icp: env.ICP || '', police: env.POLICE || '' };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function indexHtml() {
  let html = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8').replace('<body ', `<body data-open="${V.OPEN ? 1 : 0}" `);
  const n = SITE.police.match(/\d{8,}/)?.[0];
  const foot = [
    SITE.icp && `<a href="https://beian.miit.gov.cn/" target="_blank" rel="noopener">${esc(SITE.icp)}</a>`,
    SITE.police && `<a href="https://beian.mps.gov.cn/#/query/webSearch?code=${n || ''}" target="_blank" rel="noopener">${esc(SITE.police)}</a>`,
  ].filter(Boolean).join(' · ');
  html = html.replaceAll('{{TITLE}}', esc(SITE.title)).replaceAll('<!--BEIAN-->', foot);
  // 来回一趟香港要零点几秒,所以首页一到就把后面要用的全列出来一起下,不等一个文件到了才知道下一个。样式直接写进首页
  html = html.replace(/<link rel="stylesheet" href="\/([\w.]+)">/g, (_, f) => `<style>${fs.readFileSync(path.join(ROOT, 'public', f), 'utf8').replace(/url\("?(title\/[\w.]+)"?\)/g, 'url("/$1")')}</style>`);
  const art = '<link rel="preload" href="/title/show.woff2" as="font" type="font/woff2" crossorigin><link rel="preload" href="/title/plaza.webp" as="image"><link rel="preload" href="/title/plaza-d.webp" as="image">', mods = '<link rel="modulepreload" href="/boot.js">';
  const ask = V.OPEN ? '<script>try{if(!(navigator.connection&&navigator.connection.saveData)){let q=new URLSearchParams(location.search).get("q")||localStorage.getItem("q")||(matchMedia("(pointer: coarse)").matches?"lo":"hi");window.wh6scene={q,at:Date.now(),p:fetch("/api/scene?flow="+q,{credentials:"same-origin"}).then(r=>r.ok?r.json():null).catch(()=>null)}}}catch{}setTimeout(()=>{for(const u of ' + JSON.stringify(EARLY) + '){const l=document.createElement("link");l.rel="modulepreload";l.href=u;document.head.append(l)}},150)</script>' : ''; // 晚一点点再要大的,让标题页的小文件先走
  html = html.replace('<!--EARLY-->', art + ask + mods);
  return { html, hash: [...html.matchAll(/<script(?: type="importmap")?>([\s\S]*?)<\/script>/g)].map((m) => `'sha256-${crypto.createHash('sha256').update(m[1]).digest('base64')}'`).join(' ') };
}
const EARLY = ['main', 'flow', 'studio', 'collab', 'lift', 'nav', 'people', 'look', 'ui', 'map', 'roomlight', 'merge', 'moves2', 'fast', 'relay', ...['play', 'gates', 'core', 'looks', 'shapes', 'stage', 'audio'].map((n) => `play/${n}`)].map((n) => `/${n}.js`).concat(['build/three.core.js', 'build/three.module.js', ...['loaders/GLTFLoader', 'loaders/HDRLoader', 'libs/meshopt_decoder.module', 'utils/BufferGeometryUtils', 'utils/SkeletonUtils'].map((n) => `jsm/${n}.js`)].map((n) => `/vendor/three/${n}`)); // main.js 一路会用到的
const index = indexHtml();
const HTML_HEAD = {
  'Content-Security-Policy': `default-src 'none'; script-src 'self' ${index.hash} 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; font-src 'self'; media-src 'self' blob:; img-src 'self' blob: data:; connect-src 'self' blob: data:${MIRROR ? ` ${MIRROR}` : ''}${near.ORIGIN ? ` ${near.ORIGIN}` : ''}; worker-src 'self' blob:; form-action 'none'; base-uri 'none'; frame-ancestors 'none'`,
  'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex', 'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};
const pages = new Map([['/', { buf: Buffer.from(index.html), type: '.html' }], ['/robots.txt', { buf: Buffer.from('User-agent: *\nDisallow: /\n'), type: '.md' }]]);
for (const f of ['boot.js', 'main.js', 'studio.js', 'collab.js', 'lift.js', 'roomlight.js', 'nav.js', 'people.js', 'look.js', 'ui.js', 'map.js', 'moves.js', 'moves2.js', 'fast.js', 'relay.js', 'flow.js', 'title.js', 'workshop.js', 'merge.js', 'music.js', 'wh6-mcp.mjs', ...['audio', 'gates', 'core', 'looks', 'play', 'sdk', 'shapes', 'stage', 'vm'].map((n) => `play/${n}.js`)]) pages.set(`/${f}`, { buf: fs.readFileSync(path.join(ROOT, 'public', f)), type: '.js' });
for (const d of ['smash', 'cinema']) for (const f of fs.readdirSync(path.join(ROOT, 'public', d))) if (f.endsWith('.js')) pages.set(`/${d}/${f}`, { buf: fs.readFileSync(path.join(ROOT, 'public', d, f)), type: '.js' }); // 只有开了拆楼、电影画面的世界才会下
pages.set('/vendor/rapier.mjs', { file: path.join(ROOT, 'node_modules/@dimforge/rapier3d-simd-compat/dist/rapier.mjs'), type: '.js', old: 'public, max-age=86400' });
for (const f of ['title.css', 'hud.css']) pages.set(`/${f}`, { buf: fs.readFileSync(path.join(ROOT, 'public', f)), type: '.css' });
for (const f of fs.readdirSync(path.join(ROOT, 'public/title'))) if (/\.(webp|woff2)$/.test(f)) pages.set(`/title/${f}`, { file: path.join(ROOT, 'public/title', f), type: path.extname(f), old: 'public, max-age=604800' });
for (const f of fs.readdirSync(path.join(ROOT, 'public/people'))) pages.set(`/people/${f}`, { file: path.join(ROOT, 'public/people', f), type: f.endsWith('.bin') ? '.hdr' : path.extname(f), old: 'public, max-age=3600' });
for (const f of fs.readdirSync(path.join(ROOT, 'public/music'))) if (f.endsWith('.m4a')) pages.set(`/music/${f}`, { file: path.join(ROOT, 'public/music', f), type: '.m4a', raw: true, old: 'public, max-age=2592000' }); // 配乐,换曲子就换个文件名
// 玩法的线程和沙箱引擎。线程自己一条安全策略:就算脚本钻出沙箱,也连不上网
const CAGE = { 'Content-Security-Policy': "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'none'; worker-src 'none'", 'Cross-Origin-Resource-Policy': 'same-origin' };
pages.set('/play/worker.js', { buf: fs.readFileSync(path.join(ROOT, 'public/play/worker.js')), type: '.js', head: CAGE });
{ // 线程里用不了 importmap,所以把引擎里的包名换成网址
  const M = path.join(ROOT, 'node_modules'), core = path.join(M, 'quickjs-emscripten-core/dist'), eng = path.join(M, '@jitl/quickjs-ng-wasmfile-release-sync/dist');
  const swap = (f) => Buffer.from(fs.readFileSync(f, 'utf8').replaceAll('"@jitl/quickjs-ffi-types"', '"/vendor/qjs/types.mjs"').replaceAll('"@jitl/quickjs-ng-wasmfile-release-sync/emscripten-module"', '"/vendor/qjs/emscripten.mjs"').replace(/^\/\/# sourceMappingURL.*$/m, ''));
  const put = (n, f) => pages.set(`/vendor/qjs/${n}`, { buf: swap(f), type: '.js', old: 'public, max-age=86400' });
  put('core.mjs', path.join(core, 'index.mjs')); for (const f of fs.readdirSync(core)) if (/^(chunk|module)-.*\.mjs$/.test(f)) put(f, path.join(core, f));
  put('variant.mjs', path.join(eng, 'index.mjs')); put('ffi.mjs', path.join(eng, 'ffi.mjs')); put('emscripten.mjs', path.join(eng, 'emscripten-module.browser.mjs')); put('types.mjs', path.join(M, '@jitl/quickjs-ffi-types/dist/index.mjs'));
  pages.set('/vendor/qjs/qjs.wasm', { file: path.join(eng, 'emscripten-module.wasm'), type: '.wasm', old: 'public, max-age=86400' });
}
for (const f of fs.readdirSync(path.join(ROOT, 'public/samples'))) pages.set(`/samples/${f}`, { file: path.join(ROOT, 'public/samples', f), type: '.js' });
pages.set('/samples/', { buf: Buffer.from(fs.readdirSync(path.join(ROOT, 'public/samples')).map((f) => `- /samples/${f}`).join('\n')), type: '.md' });
for (const f of ['ai.md', 'play.md']) pages.set(`/${f}`, { buf: Buffer.from(fs.readFileSync(path.join(ROOT, 'public', f), 'utf8').replaceAll('{{ORIGIN}}', env.SITE_ORIGIN || `http://localhost:${PORT}`)), type: '.md' });
const THREE = path.join(ROOT, 'node_modules/three'), SLIM = path.join(ROOT, 'public/three', JSON.parse(fs.readFileSync(path.join(THREE, 'package.json'), 'utf8')).version); // 瘦过身的 three,版本对得上才用
for (const f of ['build/three.module.js', 'build/three.core.js', 'examples/jsm/loaders/GLTFLoader.js', 'examples/jsm/loaders/HDRLoader.js', 'examples/jsm/libs/meshopt_decoder.module.js', 'examples/jsm/utils/BufferGeometryUtils.js', 'examples/jsm/utils/SkeletonUtils.js']) {
  pages.set(`/vendor/three/${f.replace('examples/', '')}`, { file: fs.existsSync(path.join(SLIM, f)) ? path.join(SLIM, f) : path.join(THREE, f), type: '.js', old: 'public, max-age=86400' });
}
{ // 存在浏览器里的那份网页,说明见 public/sw.js。SW=off:让已经存了的也删掉
  const list = ['/', '/boot.js', '/title.js', '/workshop.js', '/music.js', ...EARLY, ...[...pages.keys()].filter((u) => u.startsWith('/title/'))], h = crypto.createHash('sha256').update(JSON.stringify(HTML_HEAD));
  for (const u of list) { const p = pages.get(u); p.buf ??= fs.readFileSync(p.file); h.update(u).update(p.buf); }
  const code = env.SW === 'off' ? "self.addEventListener('install',()=>self.skipWaiting());self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(l=>Promise.all(l.filter(n=>n.startsWith('wh6-page-')).map(n=>caches.delete(n)))).then(()=>self.registration.unregister())))" : fs.readFileSync(path.join(ROOT, 'public/sw.js'), 'utf8').replace("'{{V}}'", `'${h.digest('hex').slice(0, 16)}'`).replace('{{LIST}}', JSON.stringify(list));
  pages.set('/sw.js', { buf: Buffer.from(code), type: '.js' });
}
function page(req, res, p) {
  p.buf ??= fs.readFileSync(p.file);
  p.etag ??= `"${crypto.createHash('sha1').update(p.buf).digest('hex').slice(0, 16)}"`;
  const head = { 'Content-Type': TYPES[p.type], 'Cache-Control': p.old || 'no-cache', ETag: p.etag, 'X-Content-Type-Options': 'nosniff', Vary: 'Accept-Encoding', ...(p.type === '.html' && HTML_HEAD), ...p.head };
  if (etagOk(req, p.etag)) { res.writeHead(304, head).end(); return; }
  let body = p.buf;
  const accept = req.headers['accept-encoding'] || '';
  if (p.raw) {} else if (/\bbr\b/.test(accept)) { body = p.br ??= zlib.brotliCompressSync(p.buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9 } }); head['Content-Encoding'] = 'br'; }
  else if (/\bgzip\b/.test(accept)) { body = p.gz ??= zlib.gzipSync(p.buf); head['Content-Encoding'] = 'gzip'; }
  head['Content-Length'] = body.length;
  res.writeHead(200, head).end(req.method === 'HEAD' ? undefined : body);
}

// ---------------------------------------------------------------- 接口
let bodies = 0; // 正在收的请求体,防止几十兆的图把内存撑满
function readJson(req, max = 14e6) {
  return new Promise((resolve, reject) => {
    if (!/^application\/json\b/.test(req.headers['content-type'] || '')) return reject(new Oops(415, '要用 JSON'));
    if (Number(req.headers['content-length']) > max) return reject(new Oops(413, '内容太大了,图少放几张'));
    if (bodies >= 12) return reject(new Oops(503, '这会儿太忙,过几秒再试'));
    bodies++;
    const chunks = [];
    let size = 0, over = false;
    req.on('data', (c) => { size += c.length; if (size > max) { over = true; chunks.length = 0; reject(new Oops(413, '内容太大了,图少放几张')); req.destroy(); } else if (!over) chunks.push(c); });
    req.on('end', () => {
      try { const v = JSON.parse(Buffer.concat(chunks).toString('utf8')); if (!v || typeof v !== 'object' || Array.isArray(v)) throw 0; resolve(v); } catch { reject(new Oops(400, '内容格式不对')); }
    });
    req.on('error', reject);
    req.on('close', () => { bodies--; });
  });
}
let uploads = 0;
function readRaw(req, max) { return new Promise((ok, no) => { const l = []; let n = 0; req.on('data', (c) => { n += c.length; if (n > max) { no(new Oops(413, '文件太大')); req.destroy(); } else l.push(c); }); req.on('end', () => ok(Buffer.concat(l))); req.on('error', no); req.on('close', () => no(new Oops(400, '没传完'))); }); }
let publicFiles = { seq: -1, set: null }; // 访客能下的:主世界和入口里真用到的那些文件
function isPublic(name) { const seq = worlds.stamp(); if (publicFiles.seq !== seq) publicFiles = { seq, set: worlds.openFiles() }; return publicFiles.set.has(name); }
const needOwner = (u) => { if (u.role !== 'owner') throw new Oops(403, '只有站长能做'); };
const whoami = (u) => ({ id: u.id, name: u.name, role: u.role, roleName: ROLES[u.role], agent: !!u.agent, ...(!u.agent && !u.visitor && { show: u.show || '' }) });

async function api(req, res, url, query) {
  // 站长授权过的访客:没登录也没带码,但浏览器里有那把钥匙,就直接登录
  const back = url === '/api/me' && req.method === 'GET' && !codeOf(req) && !sessions.find(req) && guests.claim(req);
  const user = back ? back : url === '/api/login' || url === '/api/logout' || url === '/api/join' ? null : (req.method === 'GET' || req.method === 'HEAD') && V.may(url) ? guestOf(req) : userOf(req);
  const json = (data, status = 200, more = {}) => {
    const raw = Buffer.from(JSON.stringify(data)), head = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', Vary: 'Accept-Encoding', ...more };
    if (raw.length > 2000 && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) { head['Content-Encoding'] = 'gzip'; res.writeHead(status, head).end(zlib.gzipSync(raw)); } else res.writeHead(status, head).end(raw);
  };
  const seg = url.split('/').slice(2); // ['parts','guoji','claim']
  if (!user) {
    if (req.method !== 'POST' || req.headers['sec-fetch-site'] === 'cross-site') throw new Oops(405, '只收 POST');
    if (seg[0] === 'logout') { guests.leave(req); return json({}, 200, { 'Set-Cookie': sessions.close(req, https(req)) }); }
    if (seg[0] === 'join') { // 全部放行开着:不用码,起个名字就进
      V.knock(ipOf(req)); const name = V.tidyName((await readJson(req, 2000)).name); if (V.badName(name)) throw new Oops(400, name ? '这个名字用不了,换一个' : '先起个名字');
      const r = guests.join(req, name, https(req)); if (r.fresh) log('guest-auto', r.user, { ip: ipOf(req) }); log('login', r.user, { ip: ipOf(req) });
      return json({ me: whoami(r.user), missing }, 200, { 'Set-Cookie': [sessions.open(r.user, https(req)), ...r.set] });
    }
    const u = who((await readJson(req, 2000)).code, ipOf(req)); if (u.agent) throw new Oops(403, '这是给 AI 用的码,进校园要用你自己的');
    log('login', u, { ip: ipOf(req) });
    return json({ me: whoami(u), missing }, 200, { 'Set-Cookie': sessions.open(u, https(req)) });
  }
  if (req.method === 'GET' || req.method === 'HEAD') {
    if (back) { log('login', user, { ip: ipOf(req) }); return json({ me: whoami(user), missing }, 200, { 'Set-Cookie': sessions.open(user, https(req)) }); }
    if (url === '/api/me') { if (codeOf(req)) log('login', user, { ip: ipOf(req) }); return json({ me: whoami(user), missing }); }
    if (url === '/api/scene') {
      if (missing.length) throw new Oops(503, `站长还没把场景文件放上来(缺 ${missing.join('、')})`);
      return json({ assets: Object.fromEntries([...assets].map(([k, a]) => [k, { url: `/a/${a.sha}/${a.name}`, size: a.size }])), replaced: models.live(), ready: models.base.ready, nodes: Object.fromEntries(models.base.parts.map((p) => [p.id, p.nodes])), flow: flows && ['hi', 'lo'].includes(query.get('flow')) ? { ...flows[query.get('flow')], sky: flows.tiny.sky, ao: flows.tiny.ao, ...(mirror.length && { mirror: { base: MIRROR, n: mirror } }) } : null });
    }
    if (url === '/api/records' && user.visitor) return json(V.scene(records.live()));
    if (url === '/api/records') return json({ canEdit: user.role !== 'guest', ...records.list(user) });
    if (seg[0] === 'records' && seg[2] === 'history') return json(records.history(seg[1]));
    if (seg[0] === 'img' && /^[\w-]+\.(jpg|png|webp)$/.test(seg[1] || '')) return stream(req, res, path.join(records.imgDir, seg[1]), { 'Content-Type': TYPES[path.extname(seg[1])], 'X-Content-Type-Options': 'nosniff', 'Cache-Control': FOREVER });
    if (url === '/api/parts') return json({ ready: models.base.ready, parts: models.parts(), items: models.items(user), source: models.source.files().length > 0, waiting: user.role === 'owner' ? models.waiting() : 0 });
    if (seg[0] === 'parts' && seg[2] === 'download') {
      if (user.role === 'guest') throw new Oops(403, '你的码只能逛和批注');
      spend(user);
      const f = await models.download(user, seg[1], query.get('base') === '1');
      log('download', user, { part: seg[1] });
      return stream(req, res, f.file, { 'Content-Type': TYPES['.glb'], 'Content-Disposition': `attachment; filename="${f.name}"`, 'Cache-Control': 'no-store' });
    }
    if (seg[0] === 'models' && seg[2] === 'preview') return json(models.preview(user, seg[1]));
    if (seg[0] === 'models' && seg[2] === 'diff') return json(models.scriptDiff(user, seg[1]));
    if (seg[0] === 'objects') {
      const num = (k) => { const v = query.get(k); return v === null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v); };
      const [x, y, r = 10] = [num('x'), num('y'), num('r') ?? 10], part = query.get('part'), object = query.get('object');
      const hit = models.base.objects.filter((o) => (!part || o.part === part) && (!object || o.object === object) && (x === null || y === null || Math.hypot(o.center[0] - x, o.center[1] - y) <= r));
      return json({ total: hit.length, objects: query.get('all') === '1' ? hit : hit.slice(0, 300) });
    }
    if (seg[0] === 'source') {
      if (user.role === 'guest') throw new Oops(403, '你的码只能逛和批注');
      if (seg[1] === 'all.tar.gz') return stream(req, res, path.join(SOURCE, 'all.tar.gz'), { 'Content-Type': TYPES['.gz'], 'Content-Disposition': 'attachment; filename="blender-source.tar.gz"' });
      const files = models.source.files();
      if (!seg[1]) return json({ files, key: models.base.sourceKey });
      if (!files.includes(seg[1])) throw new Oops(404, '没有这个脚本');
      return stream(req, res, path.join(models.source.dir, seg[1]), { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
    }
    if (url === '/api/stats') { const all = [...sockets.values()]; return json({ online: new Set(all.filter((p) => !p.visitor).map((p) => p.user)).size + all.filter((p) => p.visitor).length, admit: !!guests.opening() }); }
    if (url === '/api/my/agent') return json({ agent: !user.agent && users.hasAgent(user.id) });
    if (url === '/api/worlds') { const n = {}; for (const p of sockets.values()) n[p.world] = (n[p.world] || 0) + 1; return json({ worlds: user.visitor ? [] : worlds.list(user, query.get('mine') === '1').map((w) => ({ ...w, online: n[w.id] || 0 })), gates: worlds.gates().map((g) => ({ ...(user.visitor ? V.gate(g) : g), online: n[g.id] || 0 })), limit: user.visitor ? 0 : worlds.LIMITS.worlds }); }
    if (url === '/api/worlds/queue') { needOwner(user); return json(worlds.queue(user)); }
    if (seg[0] === 'worlds' && seg[1]) {
      if (seg[2] === 'play' && user.visitor) { if (!worlds.seen(user, seg[1])) throw new Oops(404, '这个入口关了'); return json(V.world(worlds.play(user, seg[1]))); }
      if (seg[2] === 'board' && user.visitor) return json(V.board(worlds.top(user, seg[1], query.get('name') || '主榜')));
      if (seg[2] === 'play') return json(worlds.play(user, seg[1], { pick: query.get('pick')?.split(',').filter(Boolean), rev: query.get('rev') }));
      if (seg[2] === 'board') return json(worlds.top(user, seg[1], query.get('name') || '主榜'));
      if (seg[2] === 'history') return json({ revs: worlds.history(user, seg[1]) });
      if (seg[2] === 'file') { const f = worlds.getFile(user, seg[1], query.get('name') || ''); return stream(req, res, f.path, { 'Content-Type': f.text === undefined ? TYPES[`.${f.ext}`] : 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'attachment' }); }
      if (!seg[2]) return json(worlds.full(user, seg[1]));
    }
    if (seg[0] === 'gates' && seg[2] === 'spot') { const x = worlds.spot(user, seg[1]); return json(user.visitor ? V.world(x) : x); }
    if (url === '/api/users') { needOwner(user); return json({ users: users.list(), roles: ROLES, open: guests.opening(), guests: guests.list(new Set([...sockets.values()].map((p) => p.guest).filter(Boolean))) }); }
    throw new Oops(404, '没有这个接口');
  }
  if (req.method !== 'POST') throw new Oops(405, '只收 GET 和 POST');
  if (req.headers['sec-fetch-site'] === 'cross-site') throw new Oops(403, '不能从别的网站调用');
  spend(user);
  if (seg[0] === 'parts' && seg[2] === 'upload') {
    spend(user, user.agent ? 5 : 10);
    if (!/^(model\/gltf-binary|application\/octet-stream)/.test(req.headers['content-type'] || '')) throw new Oops(415, '只收 .glb 文件');
    { const item = await models.upload(user, seg[1], req, { note: query.get('note') }); develop(); return json({ item }); }
  }
  if (seg[0] === 'worlds' && seg[2] === 'file' && !/^application\/json/.test(req.headers['content-type'] || '')) { // 传文件:正文就是文件本身
    spend(user, 3); const max = 41e6; if (Number(req.headers['content-length'] || max + 1) > max) throw new Oops(413, '要写明大小,最多 40 MB');
    if (uploads >= 3) throw new Oops(503, '这会儿传文件的人多,过几秒再试'); uploads++;
    try { return json(await worlds.putFile(user, seg[1], query.get('name') || '', await readRaw(req, max), query.get('note'), query.get('fix'), query.get('title'))); } finally { uploads--; }
  }
  const body = await readJson(req);
  if (url === '/api/worlds') return json({ world: worlds.create(user, body) });
  if (seg[0] === 'worlds' && seg[1]) {
    const [, id, act] = seg;
    if (!act) return json({ world: worlds.update(user, id, body) });
    if (act === 'delete') return json(worlds.remove(user, id));
    if (act === 'edit') return json(worlds.edit(user, id, body.ops, body.note));
    if (act === 'look') return json(worlds.look(user, id, body.look, body.note));
    if (act === 'file' && body.delete) return json(worlds.dropFile(user, id, String(body.delete)));
    if (act === 'rollback') return json(worlds.rollback(user, id, body.rev));
    if (act === 'submit') return json(worlds.submit(user, id, body.note));
    if (act === 'withdraw') return json(worlds.withdraw(user, id));
    if (act === 'review') return json(worlds.review(user, id, body));
    if (act === 'feedback') return json(worlds.feedback(user, id, body));
    if (act === 'report') return json(worlds.report(user, id, body));
    if (act === 'board') return json(worlds.score(user, id, body));
  }
  if (seg[0] === 'layers' && seg[1]) return json(worlds.layer(user, seg[1], body));
  if (seg[0] === 'gates' && seg[1]) return json(worlds.gate(user, seg[1], body));
  if (url === '/api/records') {
    // 老写法 type:'edit' 也认
    if (body.type === 'edit') { const { rec, proposal } = records.edit(user, { ...body, rec: body.id }); return json(rec || proposal); }
    return json(records.note(user, body));
  }
  if (url === '/api/edits') {
    const out = records.edit(user, checkItem(body));
    if (body.send && out.proposal) { records.send(user, [out.proposal.id]); out.proposal.status = 'pending'; }
    return json(out);
  }
  if (url === '/api/proposals/send') return json(records.send(user, body.ids));
  if (seg[0] === 'proposals') return json(records.act(user, seg[1], body));
  if (seg[0] === 'records' && seg[2] === 'rollback') return json(records.rollback(user, seg[1], body.rev));
  if (seg[0] === 'parts' && seg[2] === 'claim') return json(models.claim(user, seg[1], body.act));
  if (seg[0] === 'parts' && seg[2] === 'script') { spend(user, 5); return json({ item: models.script(user, seg[1], body) }); }
  if (seg[0] === 'parts' && seg[2] === 'live') { const r = models.setLive(user, seg[1], Number(body.model) || 0); develop(); return json(r); }
  if (seg[0] === 'models') { const item = models.act(user, seg[1], body); develop(); return json({ item }); }
  if (url === '/api/my/show') { // 给没有码的人看的名字
    if (user.agent) throw new Oops(403, '这个要本人来设');
    const name = V.tidyName(body.name);
    if (name && (V.badName(name) && !(user.role === 'owner' && /^站长$/.test(name)))) throw new Oops(400, '这个名字用不了,换一个');
    if (name && users.list().some((u) => u.id !== user.id && !u.disabled && [u.name, u.show].some((n) => n && V.nameKey(n) === V.nameKey(name)))) throw new Oops(409, '有人叫这个名字了,换一个');
    const u = users.setShow(user.id, name); log('show', user, { show: name });
    for (const p of sockets.values()) if (p.user === u.id) { p.show = name; for (const [to, o] of room(p.world)) if (o.visitor) send(to, { t: 'name', id: p.id, name: name || '同学' }); }
    return json({ me: whoami(u) });
  }
  if (url === '/api/my/agent') {
    if (user.agent) throw new Oops(403, 'AI 的码不能再发码');
    const out = users.agentCode(user.id, body.off);
    log(body.off ? 'agent-off' : 'agent-on', user);
    return json(out);
  }
  if (seg[0] === 'guests' && seg[1]) { // 来过的访客:授权成成员,或者从名单里拿掉
    needOwner(user);
    if (seg[1] === 'open') { // 全部放行的开关
      const tellAll = (on) => { for (const [ws, p] of sockets) if (p.visitor) send(ws, { t: 'admit', on }); };
      if (!body.on) { guests.shut(); tellAll(false); log('guest-shut', user); return json({ made: 0 }); }
      const made = new Set(guests.open(body.role, body.days)); log('guest-open', user, { role: body.role, days: body.days, made: made.size }); tellAll(true);
      for (const [ws, p] of sockets) if (made.has(p.guest)) send(ws, { t: 'granted' }); else if (p.visitor && guests.nameless(p.name)) send(ws, { t: 'say', text: '站长放行了:点“聊天”或“批注/改”,起个名字就能一起改' });
      return json({ made: made.size });
    }
    if (body.act === 'hide') { guests.hide(seg[1]); return json({}); }
    const r = guests.grant(seg[1], body.name, body.role); log('guest-grant', user, { guest: seg[1], user: r.user.id, role: r.user.role });
    let online = false; for (const [ws, p] of sockets) if (p.guest === seg[1]) { online = true; send(ws, { t: 'granted' }); }
    return json({ name: r.user.name, code: r.code, old: r.old, online });
  }
  if (seg[0] === 'users') {
    needOwner(user);
    if (!seg[1]) {
      const names = [...new Set((Array.isArray(body.names) ? body.names : [body.name]).map((n) => clean(n, 12)).filter(Boolean))].slice(0, 60);
      if (!names.length) throw new Oops(400, '写上名字');
      const made = [], failed = [];
      for (const n of names) { try { const r = users.add(n, body.role); made.push({ name: r.user.name, code: r.code }); } catch (e) { failed.push({ name: n, why: e.message }); } }
      log('users-add', user, { names: made.map((x) => x.name) });
      return json({ made, failed });
    }
    if (body.act === 'recode') { const r = users.recode(seg[1]); kick(seg[1]); log('recode', user, { user: seg[1] }); return json({ name: r.user.name, code: r.code }, 200, seg[1] === user.id && !codeOf(req) ? { 'Set-Cookie': sessions.open(r.user, https(req)) } : {}); }
    users.update(seg[1], { role: body.role, disabled: body.disabled });
    kick(seg[1]);
    log('user-set', user, { user: seg[1], role: body.role, disabled: body.disabled });
    return json({});
  }
  throw new Oops(404, '没有这个接口');
}
function kick(id) { for (const [ws, p] of sockets) if (p.user === id) ws.close(4004, 'changed'); }
// 新摆的东西只能是方块、圆柱、文字牌,或者校园里已有的小件
function checkItem(body) {
  if (body.kind === 'add' && Object.hasOwn(body, 'item') && !['box', 'cylinder', 'sign'].includes(body.item) && models.base.ready && !models.base.objects.some((o) => o.object === body.item)) throw new Oops(400, `没有“${clean(body.item, 20)}”这种东西`);
  return body;
}

// 限时链接:AI 用它把模型下到自己电脑、改好再传回来,不用带码。每条只管一件事,两小时作废;原主人的码停了,链接也跟着停
const tickets = new Map();
setInterval(() => { for (const [k, t] of tickets) if (t.until < Date.now()) tickets.delete(k); }, 600e3).unref();
function issue(code, o) { if (tickets.size > 5000) throw new Oops(503, '链接发得太多了,过一会儿再要'); const k = crypto.randomBytes(18).toString('base64url'); tickets.set(k, { code, ...o, until: Date.now() + 2 * 36e5 }); return `${env.SITE_ORIGIN || `http://localhost:${PORT}`}/t/${k}`; }
async function ticket(req, res, k) {
  const t = tickets.get(k), user = t && t.until > Date.now() && users.find(t.code); if (!user) throw new Oops(404, '这条链接过期了,再要一条');
  if (t.act === 'up') {
    if (!['POST', 'PUT'].includes(req.method)) throw new Oops(405, '这条链接是用来上传的:curl -T 文件 网址'); spend(user, 3);
    if (Number(req.headers['content-length'] || 0) > 41e6) throw new Oops(413, '最多 40 MB'); if (uploads >= 3) throw new Oops(503, '这会儿传文件的人多,过几秒再试'); uploads++;
    try { const r = await worlds.putFile(user, t.world, t.file, await readRaw(req, 41e6), t.note, t.fix, t.title); res.writeHead(200, { 'Content-Type': TYPES['.json'], 'Cache-Control': 'no-store' }).end(JSON.stringify(r)); } finally { uploads--; }
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') throw new Oops(405, '这条链接是用来下载的'); spend(user);
  const f = t.what === 'source' ? { file: path.join(SOURCE, 'all.tar.gz'), name: 'blender-source.tar.gz' } : t.what === 'campus' ? { file: await campusPlain(), name: 'campus.glb' } : { ...(await worlds.plainFile(user, t.world, t.part)), name: `${t.part}.glb` };
  log('download', user, { part: t.part || t.what }); return stream(req, res, f.file, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${f.name}"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
}
async function campusPlain() { if (!models.base.ready) throw new Oops(503, '服务器刚启动,一分钟后再试'); const out = path.join(CACHE, `campus-${models.base.key}.glb`); if (!fs.existsSync(out)) await work('unpack', { file: models.base.glb, out }, 400); return out; }

const mcp = openMcp({ issue, who, codeOf, ipOf, spend, readJson, worlds, lab, models, records, campus: () => campus, develop, log, checkItem, root: ROOT, version: VERSION, origin: () => env.SITE_ORIGIN || `http://localhost:${PORT}` });
const server = http.createServer({ requestTimeout: 15 * 60e3, headersTimeout: 20e3 }, async (req, res) => {
  let url, query;
  try { const u = new URL(req.url, 'http://x'); url = decodeURIComponent(u.pathname); query = u.searchParams; } catch { res.writeHead(400).end(); return; }
  try {
    if (url.startsWith('/api/')) return await api(req, res, url, query);
    if (url === '/mcp') return await mcp(req, res);
    if (url.startsWith('/t/')) return await ticket(req, res, url.slice(3));
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
    const p = pages.get(url === '/index.html' ? '/' : url);
    if (p) return page(req, res, p);
    { const m = /^\/light\/(index\.json|[0-9a-f]{32}\.bin)$/.exec(url); if (m) { // 离线算好的室内光照(tools/bake-light.mjs)。随程序带一份在 public/light,数据目录里有的优先
      const own = path.join(DATA, 'light', m[1]), kit = path.join(ROOT, 'public/light', m[1]), read = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return {}; } };
      if (m[1] === 'index.json') { res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' }); return res.end(JSON.stringify({ ...read(kit), ...read(own) })); }
      return stream(req, res, fs.existsSync(own) ? own : kit, { 'Content-Type': 'application/octet-stream', 'Cache-Control': FOREVER, 'X-Content-Type-Options': 'nosniff' }); } }
    if (url === '/healthz') return res.writeHead(200, { 'Content-Type': TYPES['.json'], 'Cache-Control': 'no-store' }).end(JSON.stringify({ ok: true, version: VERSION, ready: models.base.ready, missing: missing.length }));
    if (url.startsWith('/a/')) { // 场景文件:访客也能下,但记着流量
      const user = guestOf(req), count = user.visitor ? V.meter(ipOf(req)) : null;
      const [, , sha, name] = url.split('/');
      if (sha === 'model' && user.visitor && !models.live().some((m) => Object.values(m.url).some((u) => u.endsWith(`/${name}`)))) throw new Oops(401, V.NEED);
      if (sha === 'model') return stream(req, res, models.file(user, name), { 'Content-Type': TYPES['.glb'], 'Cache-Control': FOREVER, 'X-Content-Type-Options': 'nosniff' }, 200, count);
      const a = [...assets.values()].find((x) => x.sha === sha && x.name === name);
      if (!a) throw new Oops(404, '没有这个文件');
      const head = { 'Content-Type': TYPES[path.extname(name)], 'Cache-Control': FOREVER, ETag: `"${a.sha}"`, Vary: 'Accept-Encoding, Accept', 'X-Content-Type-Options': 'nosniff', 'X-File-Size': a.size };
      if (etagOk(req, `"${a.sha}"`)) { res.writeHead(304, head).end(); return; }
      if (a.webp && /image\/webp/.test(req.headers.accept || '')) { delete head['X-File-Size']; return stream(req, res, a.webp, { ...head, 'Content-Type': 'image/webp' }, 200, count); }
      if (a.br && /\bbr\b/.test(req.headers['accept-encoding'] || '')) return stream(req, res, a.br, { ...head, 'Content-Encoding': 'br' }, 200, count);
      return stream(req, res, a.file, head, 200, count);
    }
    if (/^\/f\/[0-9a-f]{20}\.(br|bin)$/.test(url)) { // 拆开的校园,一包一包的
      const user = guestOf(req), count = user.visitor ? V.meter(ipOf(req)) : null, name = url.slice(3), br = name.endsWith('.br'), head = { 'Content-Type': 'application/octet-stream', 'Cache-Control': FOREVER, ETag: `"${name}"`, Vary: 'Accept-Encoding', 'X-Content-Type-Options': 'nosniff' };
      if (!flows) throw new Oops(404, '没有这个文件');
      if (etagOk(req, `"${name}"`)) { res.writeHead(304, head).end(); return; }
      const file = path.join(flows.dir, name); if (!br || /\bbr\b/.test(req.headers['accept-encoding'] || '')) return stream(req, res, file, { ...head, ...(br && { 'Content-Encoding': 'br' }) }, 200, count);
      let z; try { z = await fs.promises.readFile(file); } catch { throw new Oops(404, '没有这个文件'); } // 不带 https 的局域网里,浏览器不认 br
      const raw = await new Promise((ok, no) => zlib.brotliDecompress(z, (e, d) => (e ? no(e) : ok(d)))); count?.(raw.length); res.writeHead(200, { ...head, 'Content-Length': raw.length }).end(req.method === 'HEAD' ? undefined : raw); return;
    }
    if (/^\/b\/[0-9a-f]{32}\.(glb|webp|mp3|ogg|wav|nav)$/.test(url)) { const user = guestOf(req), name = url.slice(3); if (user.visitor && !isPublic(name)) throw new Oops(401, V.NEED); return stream(req, res, path.join(worlds.blobs, name), { 'Content-Type': TYPES[path.extname(url)], 'Cache-Control': FOREVER, 'X-Content-Type-Options': 'nosniff', 'Accept-Ranges': 'none' }, 200, user.visitor ? V.meter(ipOf(req)) : null); }
    if (url === '/favicon.ico') return res.writeHead(204, { 'Cache-Control': 'max-age=604800' }).end();
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('没有这个页面');
  } catch (e) {
    if (!(e instanceof Oops) && e.code !== 'ECONNRESET' && e.code !== 'ERR_STREAM_PREMATURE_CLOSE') console.error(req.method, url, e);
    if (res.headersSent || res.destroyed) { res.destroy(); return; }
    res.writeHead(e instanceof Oops ? e.status : 500, { 'Content-Type': TYPES['.json'], 'Cache-Control': 'no-store', ...(!req.complete && { Connection: 'close' }) });
    res.end(JSON.stringify({ error: e instanceof Oops ? e.message : '服务器出错了,稍后再试', ...(e.more || {}) }));
  }
});

// ---------------------------------------------------------------- 联机
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 6000,
  verifyClient: ({ origin, req }) => { if (!origin) return true; try { return new URL(origin).host === req.headers.host; } catch { return false; } } });
wss.on('headers', (headers, req) => { if (V.OPEN && !sessions.find(req)) guests.greet(req, headers, https(req)); });
let nextId = 1;
const newId = () => { do nextId = (nextId % 65000) + 1; while ([...sockets.values()].some((p) => p.id === nextId)); return nextId; };
const plain = (s, n) => clean(s, n).replace(/[\n\t<>]/g, ' ').trim();
const num = (v, lo, hi) => Math.min(hi, Math.max(lo, Number(v) || 0));
const row = (p) => [p.id, Math.round(p.x * 100) / 100, Math.round(p.y * 100) / 100, Math.round(p.a * 100) / 100, Math.round(p.v * 10) / 10];

// 每个世界一间房,只看得见、听得见同一间的人
const room = (world) => [...sockets].filter(([, p]) => p.world === world);
const toRoom = (world, o, but) => { const s = JSON.stringify(o); for (const [ws, p] of sockets) if (p.world === world && ws !== but) send(ws, s); };
// 正在跑的玩法:谁在玩、谁当主机、大家共享的状态。人走光就清掉
const games = new Map(); // `世界|玩法` -> { set: Set(ws), state }
const tell = (k, g) => { const all = [...g.set].map((ws) => sockets.get(ws)).filter(Boolean).sort((a, b) => !!a.visitor - !!b.visitor || a.id - b.id), ids = all.map((p) => p.id).sort((a, b) => a - b), s = JSON.stringify({ t: 'mod', m: k.slice(k.indexOf('|') + 1), host: all[0]?.id || 0, ids }); // 有码的同学优先当主机
  for (const ws of g.set) send(ws, s); };
function leaveGames(ws, only) { for (const [k, g] of games) if ((!only || k === only) && g.set.delete(ws)) { if (g.set.size) tell(k, g); else games.delete(k); } }
// 访客眼里的同学都叫“同学”,真名不给陌生人看;本人自己设了给外人看的名字就用那个
const card = (p, eye) => ({ id: p.id, name: eye.visitor && !p.visitor ? p.show || '同学' : p.name, p: row(p), ...(p.visitor && { v: 1 }), ...(p.look && { l: p.look }) });
const lookIn = (v) => (typeof v === 'string' && /^[a-e][yb]$/.test(v) ? v : ''); // 自己选的形象,见 public/people.js
function moveTo(ws, p, world) {
  if (p.world) { leaveGames(ws); toRoom(p.world, { t: 'out', id: p.id }, ws); }
  p.world = world; p.moved = true; near.changed(sockets, send);
  for (const [to, o] of room(world)) if (to !== ws) send(to, { t: 'in', ...card(p, o) });
  return room(world).map(([, o]) => card(o, p));
}

wss.on('connection', (ws, req) => {
  const ip = ipOf(req);
  ws.alive = true;
  ws.budget = 130;
  const from = V.net(ip); ws.from = from;
  if ([...wss.clients].filter((x) => x.from === from && !sockets.has(x)).length > 40) return ws.close(4002, 'busy'); // 一堆连上来又不说话的
  const late = setTimeout(() => { if (!sockets.has(ws)) ws.close(4000, 'join first'); }, 10000);
  ws.on('pong', () => { ws.alive = true; });
  ws.on('error', () => {});
  ws.on('message', (raw, bin) => {
    if (--ws.budget < 0) return;
    if (bin) { quick(ws, raw); return; }
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== 'object') return;
    const p = sockets.get(ws);
    if (!p) {
      if (m.t !== 'join') return;
      const deny = (why, code) => { send(ws, { t: 'denied', why }); ws.close(code); };
      let user;
      try { user = m.code ? who(m.code, ip) : sessions.find(req); if (!user && m.v && V.OPEN) { V.knock(ip); user = V.VISITOR; } if (!user) throw new Oops(401, m.v ? '现在要邀请码才能进' : '登录过期了,刷新页面重新输码'); } catch (e) { return deny(e.message, 4001); }
      if (user.agent) return deny('AI 的码不能进场,用接口就行', 4001);
      if (user.visitor && typeof m.back === 'string') for (const [old, x] of sockets) if (x.visitor && x.key === m.back) { gone(old); old.terminate(); } // 断线重连的同一个人:旧的先让位,名字才不会变成“小王2”
      if (!user.visitor && m.was) for (const [old, x] of sockets) if (x.user === user.id && x.id === m.was) { gone(old); old.terminate(); } // 同学断线重连也一样,不然旧的影子要站几十秒
      const all = [...sockets.values()], strangers = all.filter((x) => x.visitor); // 访客和同学各算各的名额,谁也挤不掉谁
      if (user.visitor && (strangers.length >= V.MAX_VISITORS || strangers.filter((x) => x.from === from).length >= V.PER_IP)) return deny('联机的访客满了', 4010);
      if (!user.visitor && all.length - strangers.length >= MAX_PLAYERS) return deny('人满了,等会儿再来', 4002);
      if (!user.visitor && all.filter((x) => x.user === user.id).length >= 3) return deny('你已经开了 3 个窗口,关掉一个再进', 4002);
      const world = String(m.world || 'main'); if (user.visitor && !V.mayEnter(world)) return deny('这个世界要邀请码才能进', 4003); if (!worlds.seen(user, world)) return deny('这个世界进不去了,作者可能收回去了', 4003);
      const id = newId(), me = { id, user: user.id, role: user.role, name: user.visitor ? V.nameOf(m.name, ['站长', ...users.names(), ...all.map((x) => x.name)], id) : user.name, ...(user.visitor ? { visitor: true, from, key: crypto.randomBytes(9).toString('hex') } : { show: user.show || '' }), x: num(m.x, -160, 118), y: num(m.y ?? 8.5, -19, 208), a: 0, v: 0, moved: true, world: '', look: lookIn(m.l), two: m.m === 2, near: near.ON && m.near === 1, at: performance.now(), dir: 0, goal: 0, w: 0 };
      const guest = user.visitor ? guests.came(req.guest, me.name, V.tidyName(m.name)) : null; if (guest) me.guest = guest.id;
      sockets.set(ws, me);
      const players = moveTo(ws, me, world);
      send(ws, { t: 'welcome', id: me.id, world, me: user.visitor ? { ...whoami(user), name: me.name, roleName: '访客' } : whoami(user), players, ...(me.key && { key: me.key, admit: !!guests.opening() }), ...(me.near && { near: near.conf(world) }), ...(user.role === 'owner' && { queue: records.waiting(), models: models.waiting(), worlds: worlds.waiting() }) });
      if (guest) { const u = guests.auto(guest); if (u) log('guest-auto', u, { ip, guest: guest.id }); if (u || guests.granted(guest)) send(ws, { t: 'granted' }); else if (guests.opening() && guests.nameless(me.name)) send(ws, { t: 'say', text: '点“聊天”或“批注/改”,起个名字就能一起改' }); }
      log('in', user.visitor ? { id: `v${id}`, name: `访客 ${me.name}` } : user, { ip, world });
    } else if (m.t === 'state') {
      const was = row(p).join(), from = [p.x, p.y];
      p.x = num(m.x, -160, 118); p.y = num(m.y, -19, 208); p.a = num(m.a, -10, 10); p.v = num(m.v, 0, 10);
      if (row(p).join() !== was) { const d = Math.hypot(p.x - from[0], p.y - from[1]), go = p.v > 0 && d > 0.02 && d < 8; Object.assign(p, { at: performance.now(), goal: go ? p.v : 0, w: 0, ...(go && { dir: Math.atan2(p.y - from[1], p.x - from[0]) }) }); p.moved = true; nudge(); }
    } else if (m.t === 'look') {
      const l = lookIn(m.l); if (l && l !== p.look) { p.look = l; toRoom(p.world, { t: 'look', id: p.id, l }, ws); }
    } else if (m.t === 'rtc') {
      if (m.sdp) fast.offer(ws, m.sdp, send, (w, d) => { if (--w.budget >= 0) quick(w, d, true); }); else if (m.c) fast.candidate(ws, m.c);
    } else if (m.t === 'go') {
      const world = String(m.world || 'main'), user = p.visitor ? V.VISITOR : users.byId(p.user);
      if (p.visitor && !V.mayEnter(world)) return send(ws, { t: 'world-gone', text: '这个世界要邀请码才能进' });
      if (!user || !worlds.seen(user, world)) return send(ws, { t: 'world-gone', text: '这个世界进不去了' });
      p.x = num(m.x ?? p.x, -160, 118); p.y = num(m.y ?? p.y, -19, 208);
      send(ws, { t: 'room-in', world, players: moveTo(ws, p, world) });
      if (!p.visitor) log('go', user, { world });
    } else if (m.t === 'chat') {
      const text = plain(m.text, 80);
      if (!text) return;
      if (p.visitor) return send(ws, { t: 'say', text: guests.opening() ? '起个名字就能聊天' : '聊天要邀请码' });
      { const s = JSON.stringify({ t: 'chat', id: p.id, name: p.name, text }); for (const [to, o] of room(p.world)) if (!o.visitor) send(to, s); } // 同学聊天不给访客看
      log('chat', { id: p.user, name: p.name }, { text, ip, world: p.world });
    } else if (typeof m.m === 'string' && m.m.length < 90) { // 玩法之间传话
      const k = `${p.world}|${m.m}`, g = games.get(k);
      if (m.t === 'mod-in') { if (!g && games.size > 400) return; const n = g || { set: new Set(), state: {} }; games.set(k, n); n.set.add(ws); send(ws, { t: 'mod-state', m: m.m, state: n.state }); tell(k, n); return; }
      if (!g?.set.has(ws)) return;
      if (p.visitor && (raw.length > 1500 || !V.tame([m.k, m.d]))) return;
      if (m.t === 'mod-out') leaveGames(ws, k);
      else if (m.t === 'room') { const s = JSON.stringify({ t: 'room', m: m.m, k: String(m.k).slice(0, 30), d: m.d ?? null, from: p.id }); for (const o of g.set) if (o !== ws) send(o, s); }
      else if (m.t === 'state-set') {
        const key = String(m.k).slice(0, 40); if (key === '__proto__' || (!Object.hasOwn(g.state, key) && Object.keys(g.state).length >= 64)) return;
        if (m.d === null || m.d === undefined) delete g.state[key]; else g.state[key] = m.d;
        const s = JSON.stringify({ t: 'state-set', m: m.m, k: key, d: m.d ?? null }); for (const o of g.set) if (o !== ws) send(o, s);
      }
    }
  });
  ws.on('close', () => { clearTimeout(late); gone(ws); });
});
// 走位和对钟,二进制的。从 WebSocket 来和从快车道来都一样,写法见 public/moves2.js
function quick(ws, raw, udp) {
  const p = sockets.get(ws); if (!p) return;
  const d = new DataView(raw.buffer, raw.byteOffset, raw.byteLength), now = performance.now();
  if (d.byteLength === 9 && d.getUint8(0) === 3) { const b = Buffer.alloc(17); b[0] = 3; raw.copy(b, 1, 1, 9); b.writeDoubleLE(now, 9); if (!udp) send2(ws, b); else fast.push(ws, b); return; } // 从哪条路问的就从哪条路答,不然对方分不清哪条断了
  const s = readUp(d); if (!s) return;
  const at = now - Math.min(1000, Math.max(0, (now >>> 0) - s.at)); if (at <= p.at && p.fresh) return; // 迟到的旧消息不要
  Object.assign(p, { x: num(s.x, -160, 118), y: num(s.y, -19, 208), a: s.a, v: num(s.v, 0, 10), goal: num(s.goal, 0, 10), dir: s.dir, w: s.w, at, fresh: true, moved: true }); nudge();
}
const send2 = (ws, b) => { if (ws.readyState === 1 && ws.bufferedAmount < 60000) ws.send(b); };
function gone(ws) {
    fast.close(ws);
    const p = sockets.get(ws);
    if (!p) return;
    leaveGames(ws);
    sockets.delete(ws); near.changed(sockets, send);
    toRoom(p.world, { t: 'out', id: p.id });
    log('out', p.visitor ? { id: `v${p.id}`, name: `访客 ${p.name}` } : { id: p.user, name: p.name });
}
setInterval(() => { for (const ws of wss.clients) ws.budget = 130; }, 2000).unref();
// 只发动过的人,而且只发给同一个世界里的,省带宽。有人动了就马上发,不等固定的钟;两次之间至少隔 50 毫秒,人多时隔 100,免得占满带宽
let pushed = 0, pushing = null;
function nudge() { pushing ??= setTimeout(push, Math.max(0, pushed + (sockets.size > 30 ? 66 : sockets.size > 10 ? 50 : 20) - performance.now())); }
function push() {
  pushing = null; pushed = performance.now();
  const by = new Map();
  for (const p of sockets.values()) if (p.moved) { p.moved = false; if (!by.has(p.world)) by.set(p.world, []); by.get(p.world).push(p); }
  for (const [world, list] of by) {
    const here = room(world); if (here.length < 2) continue;
    // 每人 8 字节:编号、x、y(厘米)、朝向(一圈 256 份)、速度。人一多,这里占的带宽最大,所以不用 JSON
    const buf = Buffer.alloc(list.length * 8);
    list.forEach((p, i) => {
      const o = i * 8, turn = p.a / (Math.PI * 2);
      buf.writeUInt16LE(p.id, o); buf.writeUInt16LE(Math.round((p.x + 200) * 100), o + 2); buf.writeUInt16LE(Math.round((p.y + 50) * 100), o + 4);
      buf[o + 6] = Math.round((turn - Math.floor(turn)) * 256) & 255; buf[o + 7] = Math.round(p.v * 20);
    });
    for (const [ws, me] of here) { // 网太差、堆着没发完的先跳过
      if (!me.two) { send2(ws, buf); continue; }
      const l = list.filter((p) => p !== me); for (let i = 0; i < l.length; i += 80) { const b = Buffer.from(packDown(l.slice(i, i + 80), pushed)); if (!fast.push(ws, b)) send2(ws, b); }
    }
  }
}
setInterval(() => { for (const ws of wss.clients) { if (!ws.alive) { ws.terminate(); continue; } ws.alive = false; ws.ping(); } }, 12000).unref();

// ---------------------------------------------------------------- 启动
if (!users.owners().length) {
  const { code } = users.add('站长', 'owner');
  console.log(`\n第一次运行,这是你的站长码,只显示这一次,记下来:\n\n    ${code}\n\n丢了就运行 node server/admin.js owner-code 重发。\n`);
}
{ // 端口被占时说人话。ws 会把同一个错误再抛一遍,两边都接住
  const busy = (e) => { if (e.code !== 'EADDRINUSE') throw e; console.error(`\n${PORT} 端口已经被占着:多半是已经开着一个,或者 ssh -L 的窗口还没关。关掉那个再来。`); process.exit(1); };
  server.on('error', busy); wss.on('error', busy);
}
server.listen(PORT, HOST, () => {
  console.log(`已启动: http://localhost:${PORT}/${V.OPEN ? '' : '(不收访客,都要码)'}`);
  if (HOST === '0.0.0.0') for (const list of Object.values(os.networkInterfaces())) for (const i of list || []) if (i.family === 'IPv4' && !i.internal) console.log(`局域网设备: http://${i.address}:${PORT}/`);
  prepare().catch((e) => console.error('整理场景文件时出错:', e));
});
function stop() {
  for (const ws of wss.clients) ws.close(1012, 'restart');
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 4000).unref();
}
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
