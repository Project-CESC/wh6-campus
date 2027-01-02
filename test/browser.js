// 没有真浏览器时的替身:jsdom 跑网页代码,three.js 是真的,只有画图那一步是空的。
// 能查操作逻辑和场景里东西的位置,查不了画面好不好看、手机卡不卡。
import { registerHooks } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import WebSocket from 'ws';
import { ROOT, until } from './helpers.js';

const at = (p) => pathToFileURL(path.join(ROOT, p)).href;
const STUB = `export * from ${JSON.stringify(at('node_modules/three/build/three.module.js'))};
import { Texture } from ${JSON.stringify(at('node_modules/three/build/three.module.js'))};
export class WebGLRenderer {
  constructor() { this.domElement = document.createElement('canvas'); this.domElement.width = 800; this.domElement.height = 600; this.shadowMap = {}; this.frames = 0; this.capabilities = { getMaxAnisotropy: () => 16, maxTextureSize: 8192 }; this.toneMappingExposure = 1;
    this.domElement.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600 }); this.domElement.setPointerCapture = () => {}; }
  setRenderTarget() {} clear() {} readRenderTargetPixels() {} setPixelRatio() {} getPixelRatio() { return 1; } setSize() {} async compileAsync() {} render(s) { s.updateMatrixWorld(); this.frames++; }
  setAnimationLoop(fn) { clearInterval(this.timer); if (fn) this.timer = setInterval(() => fn(performance.now()), 16); }
}
export class PMREMGenerator { fromEquirectangular() { return { texture: new Texture() }; } fromScene() { return { texture: new Texture(), dispose() {} }; } }`;
registerHooks({
  resolve(spec, ctx, next) {
    const inPage = ctx.parentURL?.startsWith(at('public/')) || ctx.parentURL?.includes('/three/examples/');
    if (spec === 'three' && inPage) return { url: 'stub:three', shortCircuit: true, format: 'module' };
    if (spec.startsWith('three/addons/')) return { url: at(`node_modules/three/examples/jsm/${spec.slice(13)}`), shortCircuit: true, format: 'module' };
    if (inPage && ['/main.js', '/flow.js'].includes(spec)) return { url: at(`public${spec}`), shortCircuit: true, format: 'module' };
    return next(spec, ctx);
  },
  load(url, ctx, next) { return url === 'stub:three' ? { format: 'module', source: STUB, shortCircuit: true } : next(url, ctx); },
});

// 玩法线程的替身:沙箱是真的 QuickJS,只是不另开线程
const { newQuickJSWASMModuleFromVariant, newVariant } = await import('quickjs-emscripten-core');
const { default: engine } = await import('@jitl/quickjs-ng-wasmfile-release-sync');
class FakeWorker {
  constructor() { this.on = true; }
  async postMessage(m) {
    m = structuredClone(m);
    if (m.t === 'start') { const { createVM } = await import(at('public/play/vm.js')), { createNav } = await import(at('public/nav.js')), Q = await newQuickJSWASMModuleFromVariant(newVariant(engine, {})); this.vm = createVM(Q, { nav: createNav(m.world), objects: () => m.objects || [] }); const r = this.vm.start(m.code, m.init, m.file); setTimeout(() => this.on && this.onmessage?.({ data: { t: 'ops', first: true, ...r } })); }
    else { const r = this.vm.tick(m.state); setTimeout(() => this.on && this.onmessage?.({ data: { t: 'ops', ...r } })); }
  }
  terminate() { this.on = false; this.vm?.dispose(); this.vm = null; }
}

export async function open({ base, code, search = '', hash = '', enter = true, tamper, nick = '' }) { // code 留空就是访客;tamper 用来捣乱网络
  const html = await (await fetch(`${base}/`)).text();
  const dom = new JSDOM(html, { url: `${base}/${search}${code || hash ? `#${code ? `code=${code}` : ''}${hash}` : ''}`, pretendToBeVisual: true });
  const w = dom.window, said = [], errors = [];
  const ctx2d = new Proxy({}, { get: (_, k) => (k === 'measureText' ? (t) => ({ width: t.length * 20 }) : k === 'createRadialGradient' ? () => ({ addColorStop() {} }) : () => {}), set: () => true });
  w.HTMLCanvasElement.prototype.getContext = () => ctx2d;
  w.HTMLCanvasElement.prototype.toDataURL = () => 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEAAAAAAAD/2Q==';
  Object.defineProperty(w.HTMLImageElement.prototype, 'src', { set(v) { this._src = v; setTimeout(() => this.dispatchEvent(new w.Event('load')), 0); }, get() { return this._src; } });
  w.Element.prototype.scrollIntoView = () => {};
  const realFetch = globalThis.fetch;
  const url = (u) => (typeof u === 'string' && u.startsWith('/') ? base + u : u);
  let cookie = ''; const jumps = [];
  const loc = new Proxy({}, { get: (_, k) => (typeof w.location[k] === 'function' ? w.location[k].bind(w.location) : w.location[k]), set: (_, k, v) => { jumps.push([k, v]); return true; } });
  const globals = { window: w, document: w.document, location: loc, localStorage: w.localStorage, HTMLElement: w.HTMLElement, ProgressEvent: w.ProgressEvent, Option: w.Option, Image: w.Image, navigator: w.navigator,
    matchMedia: () => ({ matches: false, addEventListener() {} }), requestAnimationFrame: w.requestAnimationFrame.bind(w), cancelAnimationFrame: w.cancelAnimationFrame.bind(w), history: w.history, removeEventListener: w.removeEventListener.bind(w), Worker: FakeWorker, KeyboardEvent: w.KeyboardEvent, devicePixelRatio: 1, innerWidth: 800, innerHeight: 600, addEventListener: w.addEventListener.bind(w), self: globalThis, prompt: () => '',
    createImageBitmap: async (blob) => ({ width: 4, height: 4, blob, close() {} }),
    fetch: async (u, o = {}) => { if (tamper) { const r = await tamper(typeof u === 'string' ? u : u.url, o); if (r) return r; } const more = { ...(cookie && { cookie }), origin: base }, r = await (u instanceof Request ? realFetch(url(u.url), { headers: { ...Object.fromEntries(u.headers), ...more } }) : realFetch(url(u), { ...o, headers: { ...o.headers, ...more } })); const c = r.headers.get('set-cookie'); if (c) cookie = c.split(';')[0]; return r; },
    Request: class extends Request { constructor(u, o) { super(url(u), o); } },
    WebSocket: class extends WebSocket { constructor(u) { super(u, { origin: base, headers: { cookie } }); } } };
  for (const [k, v] of Object.entries(globals)) Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  console.error = (...a) => { errors.push(a.map((x) => x?.stack || String(x)).join(' ')); };
  new w.MutationObserver((list) => { for (const m of list) for (const n of m.addedNodes) said.push(n.textContent); }).observe(w.document.querySelector('#log'), { childList: true });
  await import(at('public/boot.js'));
  const $ = (s) => w.document.querySelector(s), $$ = (s) => [...w.document.querySelectorAll(s)];
  const title = () => $('#title')?.dataset.at;
  if (!code) { await until(() => title() === 'press', 9000, '等开场'); $('#title .press').dispatchEvent(new w.Event('pointerup', { bubbles: true })); }
  await until(() => ['menu', 'load', 'login'].includes(title()) || $('#title .err')?.textContent || w.__campus, 9000, `登录 ${title()} ${errors.join('\n')}`);
  if (!enter || title() === 'login') return { $, $$, w, title, errors, said, get cookie() { return cookie; } };
  if (title() === 'menu') [...$$('#title nav button')][0].click();
  if (!code) { await until(() => title() === 'name', 4000, '起名字'); if (nick) $('#nick').value = nick; $('#title .name-s').dispatchEvent(new w.Event('submit', { cancelable: true })); }
  await until(() => w.__campus || title() === 'sheet', 60000, `进场 ${errors.join('\n')}`);
  if (!w.__campus) throw new Error($('#title .body').textContent + errors.join('\n'));
  const studio = await until(() => w.__campus.studio, 20000, `批注面板 ${errors.join('\n')}`), { me, scene } = w.__campus;
  const page = {
    $, $$, w, me, scene, studio, campus: w.__campus, get cookie() { return cookie; }, said, errors, jumps,
    text: () => $('#studio').textContent,
    click: async (label, box = $('#studio')) => { const b = await until(() => [...box.querySelectorAll('button')].find((x) => !x.disabled && x.textContent.trim().startsWith(label)), 5000, `按钮“${label}”,现在有:${[...box.querySelectorAll('button')].map((x) => x.textContent).join(' | ')}`); b.click(); return b; },
    sure: async (label, box) => { const b = await page.click(label, box); b.click(); }, // 要点两下的
    look(x, y, up, yaw, pitch) { Object.assign(me, { x, y, up, yaw, pitch, h: undefined, z: undefined }); return new Promise((r) => setTimeout(r, 60)); },
    tap: () => studio.tap(400, 300),
    close() { w.__campus.renderer.setAnimationLoop(null); w.close(); setTimeout(() => process.exit(), 200).unref(); },
  };
  return page;
}
