// 楼栋:认领 → 下载 → 改 → 传回来 → 站长审 → 换上;随时能换回任何一版或原版。
// 传回来的可以是模型(.glb),也可以是改过的建模脚本(.py)。脚本只存着给站长看,这台服务器绝不运行它。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { jsonFile, clean, nowText, writeAtomic, Oops } from './store.js';

const WORKER = path.join(path.dirname(fileURLToPath(import.meta.url)), 'glb-worker.js');
const MAX_UPLOAD = Number(process.env.UPLOAD_MB || 40) * 1e6;
const QUOTA = Number(process.env.MODEL_QUOTA_MB || 600) * 1e6;
const CLAIM_DAYS = 14;
const HEAP = Number(process.env.WORKER_MB || 900);

// 一次只干一件重活,小服务器才扛得住
let chain = Promise.resolve();
export function work(cmd, arg, seconds = 150) {
  const run = () => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [`--max-old-space-size=${HEAP}`, WORKER, cmd, '-'], { stdio: ['pipe', 'pipe', 'pipe'], // 参数从标准输入给,几千条建模指令命令行放不下
      env: { PATH: process.env.PATH, HOME: process.env.HOME, TEMP: process.env.TEMP, SystemRoot: process.env.SystemRoot, UV_THREADPOOL_SIZE: '1' } });
    try { os.setPriority(child.pid, 10); } catch {} // 让着网站本身
    let out = '', err = '';
    child.stdin.on('error', () => {}); child.stdin.end(JSON.stringify(arg));
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { if (err.length < 4000) err += d; });
    const timer = setTimeout(() => child.kill('SIGKILL'), seconds * 1000);
    child.on('error', reject);
    child.on('close', () => {
      clearTimeout(timer);
      let r = null;
      try { r = JSON.parse(out.trim().split('\n').at(-1)); } catch {}
      if (r?.ok) return resolve(r);
      if (err) console.error(`[${cmd}]`, err.trim());
      reject(new Oops(422, r?.why || '这个文件处理不了:太大,或者内容不正常'));
    });
  });
  const next = chain.then(run, run);
  chain = next.catch(() => {});
  return next;
}

// 逐行比对,给站长看脚本改了哪些
export function diff(a, b, keep = 3) {
  const A = a.split(/\r?\n/), B = b.split(/\r?\n/);
  let s = 0, e = 0;
  while (s < A.length && s < B.length && A[s] === B[s]) s++;
  while (e < A.length - s && e < B.length - s && A[A.length - 1 - e] === B[B.length - 1 - e]) e++;
  const x = A.slice(s, A.length - e), y = B.slice(s, B.length - e), ops = [];
  if (x.length * y.length <= 9e6) {
    const w = y.length + 1, L = new Uint16Array((x.length + 1) * w);
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) L[i * w + j] = x[i] === y[j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);
    let i = 0, j = 0;
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) { ops.push([' ', x[i++]]); j++; }
      else if (j < y.length && (i >= x.length || L[i * w + j + 1] >= L[(i + 1) * w + j])) ops.push(['+', y[j++]]);
      else ops.push(['-', x[i++]]);
    }
  } else { for (const l of x) ops.push(['-', l]); for (const l of y) ops.push(['+', l]); }
  const all = [...A.slice(Math.max(0, s - keep), s).map((l) => [' ', l]), ...ops, ...A.slice(A.length - e, A.length - e + keep).map((l) => [' ', l])];
  const near = all.map((_, i) => all.slice(Math.max(0, i - keep), i + keep + 1).some(([k]) => k !== ' '));
  const lines = [];
  all.forEach(([k, l], i) => { if (near[i]) lines.push(k + l); else if (near[i - 1]) lines.push('  ……'); });
  return { add: ops.filter(([k]) => k === '+').length, del: ops.filter(([k]) => k === '-').length, lines };
}
// 建模脚本用不着的东西。只是提醒,不是保证安全,所以脚本仍然只能在隔离环境里跑
const RISKY = /\b(subprocess|socket|urllib|requests|http\.client|ftplib|ctypes|shutil|eval|exec|__import__|compile|getattr|globals|pickle|marshal|base64|os\.(system|popen|remove|unlink|rmdir|environ|exec\w*|spawn\w*)|open)\b/;

export function openModels({ dataDir, cacheDir, source: src, log, emit, saveImage }) {
  const dir = path.join(dataDir, 'models');
  const scripts = path.join(dataDir, 'scripts');
  const tmp = path.join(dataDir, 'tmp');
  for (const d of [dir, scripts, cacheDir]) fs.mkdirSync(d, { recursive: true });
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });
  const { data, save } = jsonFile(path.join(dataDir, 'models.json'), { seq: 0, items: [], live: {}, history: [], claims: {} });
  let base = { ready: false, parts: [], objects: [], glb: '', key: '' };

  const getPart = (id) => { const p = base.parts.find((x) => x.id === id); if (!p) throw new Oops(404, base.ready ? '没有这栋楼' : '服务器刚启动,楼栋清单还在整理,一分钟后再试'); return p; };
  const getItem = (id) => { const m = data.items.find((x) => x.id === Number(id)); if (!m) throw new Oops(404, '没有这份提交'); return m; };
  const claimOf = (id) => { const c = data.claims[id]; return c && c.until > Date.now() ? c : null; };
  const touch = (id) => { if (data.claims[id]) data.claims[id].until = Date.now() + CLAIM_DAYS * 864e5; };
  const fileOf = (m, q) => path.join(dir, `m${m.id}-${m.key}.${q}.glb`);
  const url = (m, q) => `/a/model/m${m.id}-${m.key}.${q}.glb`;
  const pub = (m) => ({ ...m, time: nowText(new Date(m.at)), key: undefined, ...(m.type === 'glb' && { url: { hi: url(m, 'hi'), lo: url(m, 'lo') } }) });
  const waiting = () => data.items.filter((m) => m.status === 'pending');
  const sourceFiles = () => { try { return fs.readdirSync(src).filter((f) => /^[\w-]+\.(py|json)$/.test(f)); } catch { return []; } };
  const wake = () => emit.owners({ t: 'queue', models: waiting().length });

  function needClaim(user, part) {
    const c = claimOf(part.id);
    if (user.role === 'owner') return;
    if (user.role === 'guest') throw new Oops(403, '你的码只能逛和批注,想动手改跟站长说一声');
    if (!c) throw new Oops(409, `先认领“${part.name}”再传,免得和别人撞车`);
    if (c.by !== user.id) throw new Oops(409, `“${part.name}”现在是 ${c.name} 在弄`);
  }
  function room(user) {
    const sum = data.items.filter((m) => m.by === user.id).reduce((a, m) => a + (m.bytes || 0), 0);
    if (sum > QUOTA) throw new Oops(507, '你传的模型太多了,跟站长说一声清一清');
    const st = fs.statfsSync(dir);
    if (st.bavail * st.bsize < 1.5e9) throw new Oops(507, '服务器硬盘快满了,跟站长说一声');
    if (data.items.filter((m) => m.by === user.id && m.status === 'pending').length >= 5) throw new Oops(409, '你已经有 5 份在等审核了,等站长看完再传');
  }

  return {
    waiting: () => waiting().length,
    setBase(next) { base = { ...next, ready: true }; },
    cacheDir,
    get base() { return base; },
    parts: () => base.parts.map(({ nodes, ...p }) => ({ ...p, things: nodes.length, live: data.live[p.id] || 0, claim: claimOf(p.id) })),
    // 现在换上的楼:网页据此把原来的那些物体拿掉,换成新的
    live: () => Object.entries(data.live).filter(([id, m]) => m && base.parts.some((p) => p.id === id)).map(([id, mid]) => {
      const m = getItem(mid);
      return { part: id, id: m.id, name: m.name, nodes: getPart(id).nodes, url: { hi: url(m, 'hi'), lo: url(m, 'lo') } };
    }),
    items: (user) => data.items.filter((m) => user.role === 'owner' || m.by === user.id || (m.type === 'glb' && m.status === 'approved')).map(pub).reverse(),
    preview(user, id) {
      const m = getItem(id);
      if (m.type !== 'glb') throw new Oops(400, '脚本没法直接预览');
      if (user.role !== 'owner' && m.by !== user.id && m.status !== 'approved') throw new Oops(403, '还没通过审核,只有站长和本人能看');
      return { part: m.part, id: m.id, name: m.name, status: m.status, nodes: getPart(m.part).nodes, url: { hi: url(m, 'hi'), lo: url(m, 'lo') } };
    },
    // 模型文件:没通过的只给站长和本人
    file(user, name) {
      const x = /^m(\d+)-([0-9a-f]{12})\.(hi|lo)\.glb$/.exec(name);
      const m = x && data.items.find((i) => i.id === Number(x[1]) && i.key === x[2]);
      if (!m) throw new Oops(404, '没有这个文件');
      if (user.role !== 'owner' && m.by !== user.id && m.status !== 'approved') throw new Oops(403, '还没通过审核');
      return fileOf(m, x[3]);
    },

    claim(user, id, act) {
      const p = getPart(id), c = claimOf(id);
      if (act === 'release') {
        if (!c) return {};
        if (c.by !== user.id && user.role !== 'owner') throw new Oops(403, `这是 ${c.name} 认领的`);
        delete data.claims[id];
      } else {
        if (user.role === 'guest') throw new Oops(403, '你的码只能逛和批注,想动手改跟站长说一声');
        if (c && c.by !== user.id) throw new Oops(409, `“${p.name}”已经有 ${c.name} 在弄了`);
        if (user.role !== 'owner' && !c && Object.entries(data.claims).filter(([k, x]) => x.by === user.id && k !== id && x.until > Date.now()).length >= 3) throw new Oops(409, '一次最多认领 3 处,先放掉一处');
        data.claims[id] = { by: user.id, name: user.name, at: Date.now(), until: Date.now() + CLAIM_DAYS * 864e5 };
      }
      save();
      log(act === 'release' ? 'release' : 'claim', user, { part: id });
      emit.all({ t: 'parts' });
      return { claim: claimOf(id) };
    },

    // 下载来改:默认给现在换上的那一版,?base=1 给原版
    async download(user, id, original) {
      const p = getPart(id), m = !original && data.live[id] ? getItem(data.live[id]) : null;
      if (m) return { file: path.join(dir, `m${m.id}-${m.key}.src.glb`), name: `${id}-v${m.id}.glb` };
      const out = path.join(cacheDir, `part-${id}-${base.key}.glb`);
      if (!fs.existsSync(out)) await work('extract', { glb: base.glb, nodes: p.nodes, out, raise: base.raise });
      return { file: out, name: `${id}-base.glb` };
    },

    // 改楼的底子:live 是第几份提交(0 是最初那版)
    liveOf: (id) => data.live[id] || 0,
    async baseFile(id, live) {
      const p = getPart(id), m = live && data.items.find((i) => i.id === live && i.part === id); if (m) return path.join(dir, `m${m.id}-${m.key}.src.glb`);
      const out = path.join(cacheDir, `part-${id}-${base.key}.glb`); if (!fs.existsSync(out)) await work('extract', { glb: base.glb, nodes: p.nodes, out, raise: base.raise }); return out;
    },
    async palette() { if (!base.ready) throw new Oops(503, '服务器刚启动,楼栋清单还在整理,一分钟后再试'); const out = path.join(cacheDir, `palette-${base.key}.glb`); if (!fs.existsSync(out) || !fs.existsSync(`${out}.json`)) await work('palette', { glb: base.glb, out }); return out; },

    async upload(user, id, req, { note, images }) {
      const p = getPart(id);
      needClaim(user, p); room(user);
      if (Number(req.headers['content-length']) > MAX_UPLOAD) throw new Oops(413, `文件太大,最多 ${MAX_UPLOAD / 1e6} MB`);
      const key = crypto.randomBytes(6).toString('hex'), up = path.join(tmp, `${key}.glb`);
      let size = 0;
      const hash = crypto.createHash('sha256');
      try {
        await pipeline(req, new Transform({ transform(c, _, cb) { size += c.length; if (size > MAX_UPLOAD) return cb(new Oops(413, `文件太大,最多 ${MAX_UPLOAD / 1e6} MB`)); hash.update(c); cb(null, c); } }), fs.createWriteStream(up));
        const hi = path.join(tmp, `${key}.hi.glb`), lo = path.join(tmp, `${key}.lo.glb`);
        const { ok, ...info } = await work('check', { file: up, part: { id, box: p.box }, hi, lo });
        const m = { id: data.seq + 1, type: 'glb', part: id, key, by: user.id, name: user.name, at: Date.now(), status: 'pending', text: clean(note, 1000), reply: '', images: (images || []).slice(0, 8), sha: hash.digest('hex').slice(0, 16), bytes: size + info.sizeHi + info.sizeLo, info, was: p.tris };
        fs.renameSync(hi, fileOf(m, 'hi')); fs.renameSync(lo, fileOf(m, 'lo')); fs.renameSync(up, path.join(dir, `m${m.id}-${key}.src.glb`));
        data.seq = m.id;
        data.items.push(m);
        touch(id);
        save();
        log('upload', user, { model: m.id, part: id, sha: m.sha });
        wake();
        return pub(m);
      } finally { for (const f of fs.readdirSync(tmp)) if (f.startsWith(key)) fs.rmSync(path.join(tmp, f), { force: true }); }
    },

    // 改过的建模脚本。只当文本存
    script(user, id, body) {
      const p = getPart(id);
      needClaim(user, p); room(user);
      const files = Object.entries(body.files || {});
      if (!files.length || files.length > 8) throw new Oops(400, '一次交 1 到 8 个脚本文件');
      const have = sourceFiles();
      if (!have.length) throw new Oops(409, '站长还没把建模脚本放上来');
      const text = clean(body.text, 2000);
      if (text.length < 5) throw new Oops(400, '写一句改了什么、依据是什么');
      const images = Array.isArray(body.images) ? body.images.slice(0, 8).map((v) => saveImage(user, v)).filter(Boolean) : [];
      if (images.length < 2) throw new Oops(400, '附上改前、改后的图,至少各一张');
      const out = {}, changes = [], risky = [];
      for (const [name, content] of files) {
        if (!/^[\w-]{1,40}\.py$/.test(name)) throw new Oops(400, '只收 .py 文件,文件名用字母数字');
        if (typeof content !== 'string' || content.length > 400e3 || content.includes('\0')) throw new Oops(400, `${name} 太大或者不是文本`);
        const old = have.includes(name) ? fs.readFileSync(path.join(src, name), 'utf8') : '';
        const d = diff(old, content);
        if (!d.add && !d.del) continue;
        out[name] = content;
        changes.push({ name, add: d.add, del: d.del, isNew: !old });
        for (const l of d.lines) if (l[0] === '+' && RISKY.test(l)) risky.push(`${name}: ${l.slice(1).trim().slice(0, 160)}`);
      }
      if (!changes.length) throw new Oops(400, '和现在的脚本一模一样');
      const key = crypto.randomBytes(6).toString('hex');
      const m = { id: data.seq + 1, type: 'script', part: id, key, by: user.id, name: user.name, at: Date.now(), status: 'pending', text, reply: '', images, bytes: Object.values(out).reduce((a, s) => a + s.length, 0), changes, risky: risky.slice(0, 40), sourceKey: base.sourceKey };
      for (const [name, content] of Object.entries(out)) writeAtomic(path.join(scripts, `s${m.id}`, `${name}.txt`), content); // 加 .txt,免得谁手滑双击跑起来
      data.seq = m.id;
      data.items.push(m);
      touch(id);
      save();
      log('script', user, { model: m.id, part: id });
      wake();
      return pub(m);
    },
    scriptDiff(user, id) {
      const m = getItem(id);
      if (m.type !== 'script') throw new Oops(400, '这份是模型');
      if (user.role !== 'owner' && m.by !== user.id) throw new Oops(403, '只有站长和本人能看');
      return { files: m.changes.map((c) => {
        const now = fs.readFileSync(path.join(scripts, `s${m.id}`, `${c.name}.txt`), 'utf8');
        let old = '';
        try { old = fs.readFileSync(path.join(src, c.name), 'utf8'); } catch {}
        return { name: c.name, ...diff(old, now), text: now };
      }) };
    },
    source: { files: sourceFiles, dir: src },

    act(user, id, { act, reply }) {
      const m = getItem(id);
      if (act === 'withdraw') {
        if (m.by !== user.id) throw new Oops(403, '只能收回自己传的');
        if (m.status !== 'pending') throw new Oops(409, '已经审过了');
        m.status = 'withdrawn';
      } else {
        if (user.role !== 'owner') throw new Oops(403, '要站长来审');
        if (m.status !== 'pending') throw new Oops(409, '这份已经处理过了');
        if (!['approve', 'reject'].includes(act)) throw new Oops(400, '没这个操作');
        Object.assign(m, { status: act === 'approve' ? 'approved' : 'rejected', reply: clean(reply, 500), doneAt: Date.now(), okBy: user.id });
        if (act === 'approve' && m.type === 'glb') this.setLive(user, m.part, m.id);
        const what = `“${base.parts.find((p) => p.id === m.part)?.name || m.part}”`;
        emit.user(m.by, { t: 'model', text: act === 'approve' ? (m.type === 'glb' ? `你传的${what}换上了` : `你改的${what}脚本收下了,等下次重建模型时并进去`) : `你交的${what}被退回${m.reply ? `:${m.reply}` : ''}` });
      }
      save();
      log(`model-${act}`, user, { model: m.id });
      wake();
      return pub(m);
    },
    setLive(user, id, mid) {
      if (user.role !== 'owner') throw new Oops(403, '只有站长能换');
      const p = getPart(id);
      if (mid) {
        const m = getItem(mid);
        if (m.part !== id || m.type !== 'glb' || m.status !== 'approved') throw new Oops(409, '这一版没通过审核');
      }
      if ((data.live[id] || 0) === (mid || 0)) return { live: mid || 0 };
      data.live[id] = mid || 0;
      data.history.push({ part: id, to: mid || 0, at: Date.now(), by: user.name });
      save();
      log('live', user, { part: id, to: mid || 0 });
      emit.all({ t: 'scene', text: `“${p.name}”${mid ? '换了新模型' : '换回了原版'},刷新就能看到` });
      return { live: mid || 0 };
    },
  };
}
