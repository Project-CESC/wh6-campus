// 给 AI 用的两样工具:照相(view-worker.js)和试跑玩法(playtest.js)。都在用完就退的子进程里做,一次只做一件,网站本身不受影响。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import vm from 'node:vm';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Oops } from './store.js';
import { gridsIn } from '../public/nav.js';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.dirname(HERE);
export const PLAYTEST = process.env.PLAYTEST !== 'off'; // 站长不想让服务器跑任何别人的脚本,就关掉它
let chain = Promise.resolve(), waiting = 0;
function run(args, { input, seconds, heap }) {
  if (waiting >= 12) throw new Oops(503, '排队的人太多了,过半分钟再试');
  waiting++;
  const go = () => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [`--max-old-space-size=${heap}`, ...args], { cwd: ROOT, stdio: ['pipe', 'pipe', 'pipe'], env: { PATH: '', UV_THREADPOOL_SIZE: '1', ...(process.env.SystemRoot && { SystemRoot: process.env.SystemRoot }) } });
    try { os.setPriority(child.pid, 10); } catch {}
    let out = '', err = '';
    child.stdout.on('data', (d) => { if (out.length < 8e6) out += d; }); child.stderr.on('data', (d) => { if (err.length < 3000) err += d; });
    child.stdin.on('error', () => {}); child.stdin.end(input || '');
    const timer = setTimeout(() => child.kill('SIGKILL'), seconds * 1000);
    child.on('error', reject);
    child.on('close', (code, sig) => { clearTimeout(timer); let r = null; try { r = JSON.parse(out.trim().split('\n').at(-1)); } catch {} if (r?.ok) return resolve(r); if (err.trim()) console.error('[lab]', err.trim()); reject(new Oops(422, sig ? '跑得太久或者内存不够,被停掉了' : r?.why || '没做成,换个写法再试')); });
  });
  const next = chain.then(go, go).finally(() => { waiting--; });
  chain = next.catch(() => {});
  return next;
}

export function openLab({ cacheDir, blobs }) {
  let campus = null, baking = null, pictures = 0;
  const heights = new Map();
  // 试跑进程锁着:只能读网站自己的代码,不能写文件、起进程、开线程、装原生模块
  const LOCK = ['--permission', ...['public', 'server', 'node_modules', 'package.json'].map((p) => `--allow-fs-read=${path.join(fs.realpathSync(ROOT), p)}${fs.statSync(path.join(ROOT, p)).isDirectory() ? `${path.sep}*` : ''}`), path.join(fs.realpathSync(HERE), 'playtest.js')];
  const ready = async () => { if (!campus) throw new Oops(503, '服务器刚启动,场景还在整理,一两分钟后再试'); const out = path.join(cacheDir, `bake-${campus.key}.bin`); if (!fs.existsSync(out)) await (baking ??= run([path.join(HERE, 'view-worker.js'), 'bake', JSON.stringify({ glb: campus.glb, out, parts: campus.parts, live: campus.live })], { seconds: 180, heap: 700 }).finally(() => { baking = null; })); return out; };
  return {
    PLAYTEST,
    // 每次主世界换了楼,底片重做一份
    setCampus(c) { campus = c; for (const f of fs.readdirSync(cacheDir)) if (f.startsWith('bake-') && f !== `bake-${c.key}.bin`) fs.rmSync(path.join(cacheDir, f), { force: true }); },
    get world() { return campus?.world; },
    async view({ layers, cam, top, w = 960, h = 540, mark, only, pins }) {
      const bake = await ready(), dir = path.join(cacheDir, 'shots'); fs.mkdirSync(dir, { recursive: true });
      const id = `${Date.now().toString(36)}${pictures++}`, out = path.join(dir, `${id}.jpg`), arg = path.join(dir, `${id}.json`);
      const { nav } = campus, world = {}; for (const l of layers) for (const [k, t] of Object.entries(l.things || {})) if (t.at.length < 3) t.at = [...t.at, nav.ground(t.at[0], t.at[1])];
      try { fs.writeFileSync(arg, JSON.stringify({ bake, layers, blobs, cam, top, out, w, h, mark, world, only, pins })); const r = await run([path.join(HERE, 'view-worker.js'), 'view', `@${arg}`], { seconds: 60, heap: 600 }); return { jpg: fs.readFileSync(out), seen: r.seen, pins: r.pins }; } finally { fs.rmSync(arg, { force: true }); fs.rmSync(out, { force: true }); }
    },
    // 改过的楼的碰撞网格,交给试跑的进程
    grids(layers) { return layers.flatMap(gridsIn).map((g) => ({ ...g, file: path.join(blobs, `${g.sha}.nav`) })); },
    async playtest(o) {
      if (!PLAYTEST) throw new Oops(403, '站长关掉了服务器试跑。请本人进这个世界里试,出的错在 world_get 的 reports 里');
      if (!campus) throw new Oops(503, '服务器刚启动,场景还在整理');
      return run(LOCK, { input: JSON.stringify({ ...o, world: campus.world, objects: o.mods.some((m) => /\.\s*find\s*\(/.test(m.code)) ? campus.objects : [] }), seconds: 28, heap: 220 });
    },
    // 跑建模脚本,拿回一串指令
    async script(code) { if (!PLAYTEST) throw new Oops(403, '站长关掉了在服务器上跑脚本。把指令直接写进 ops,或者下载模型在自己电脑上改'); return run(LOCK, { input: JSON.stringify({ build: code }), seconds: 24, heap: 220 }); },
    async check(code, name) {
      if (!PLAYTEST) { try { new vm.Script(`(async()=>{${code}\n})`, { filename: name }); return {}; } catch (e) { return { error: `${e.name}: ${e.message}` }; } }
      return run(LOCK, { input: JSON.stringify({ check: code, name }), seconds: 10, heap: 120 });
    },
    // 平行世界的封面:从摆得最密的地方拍一张
    async cover(w) {
      while (waiting > 0) await new Promise((r) => setTimeout(r, 2000 + Math.random() * 2000)); // 封面不急,让着正在等的人
      const pts = [...Object.values(w.doc.things).map((t) => t.at), ...Object.values(w.doc.base).map((b) => b.match.near).filter(Boolean)]; let c = [-1, 58];
      if (pts.length) c = pts.map((p) => [p, pts.filter((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 12).length]).sort((a, b) => b[1] - a[1])[0][0];
      const h = campus?.nav.ground(c[0], c[1]) ?? 0, from = [c[0] + 5, c[1] - 13], { jpg } = await this.view({ layers: w.layers, cam: { at: [...from, h + 4.5], look: [c[0], c[1], h + 1.4], fov: 62 }, w: 800, h: 450 });
      const { default: sharp } = await import('sharp'), buf = await sharp(jpg).webp({ quality: 74 }).toBuffer(), sha = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 32);
      fs.writeFileSync(path.join(blobs, `${sha}.webp`), buf); return sha;
    },
  };
}
