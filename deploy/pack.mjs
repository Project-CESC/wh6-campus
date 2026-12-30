// push.mjs 用的打包步骤:挑对场景文件、把要传的东西先摆进临时文件夹、打包。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

export class Stop extends Error {}
const stop = (m) => { throw new Stop(m); };
export const NEED = ['campus_hi.glb', 'campus_lo.glb', 'sky.hdr', 'sky_lo.hdr', 'ground_ao.jpg', 'world.json', 'sky.json'];
// 12 月 29 日的旧网页版模型(办公楼靠网页现抬)。安装包里自带的比它新,认出来就提醒一声
export const OLD = { 'campus_hi.glb': '49b6ec57fc0529afefc1d1f109b4651cdf9056c50a3460abc13ee8895e75df4d', 'campus_lo.glb': '25acb277da81caa904d10e0509d988eddeb11d72ebf9c29d1703faf5717e396e' };
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const json = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\ufeff/, '')); } catch { return null; } };

// 办公楼主体在模型里的最低、最高点(米)。只读文件开头的目录,不解几何
export function officeHeight(glb) {
  const fd = fs.openSync(glb, 'r');
  try {
    const h = Buffer.alloc(20);
    fs.readSync(fd, h, 0, 20, 0);
    if (h.readUInt32LE(0) !== 0x46546c67) return null;
    const b = Buffer.alloc(h.readUInt32LE(12));
    fs.readSync(fd, b, 0, b.length, 20);
    const j = JSON.parse(b.toString('utf8'));
    const DIV = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 };
    let lo = Infinity, hi = -Infinity;
    const walk = (n, scale, move) => {
      const s = scale * (n.scale?.[1] ?? 1), t = move + scale * (n.translation?.[1] ?? 0);
      for (const p of j.meshes?.[n.mesh]?.primitives || []) {
        const a = j.accessors[p.attributes.POSITION], d = a.normalized ? DIV[a.componentType] : 1;
        lo = Math.min(lo, a.min[1] / d * s + t); hi = Math.max(hi, a.max[1] / d * s + t);
      }
      for (const c of n.children || []) walk(j.nodes[c], s, t);
    };
    for (const n of j.nodes) if (n.name === 'bld1_grey') walk(n, 1, 0);
    return Number.isFinite(lo) ? { lo, hi } : null;
  } finally { fs.closeSync(fd); }
}

// 上一版抬高脚本有错:world.json 写着抬过了,办公楼主体其实没动。它写的 raise 和新脚本一样没有 live,光看这个分不出来,
// 所以看两处:旧脚本的南边界是 -4.5(新的是 -3.55);办公楼主体还停在没抬时的高度(-2.35 到 19.4)。
export function rebuilt(dir) {
  const r = json(path.join(dir, 'world.json'))?.raise;
  if (!r || r.live) return { ok: false, why: '不是用新脚本重新打包的' };
  if (r.south === -4.5) return { ok: false, why: '是旧的抬高脚本打包的,办公楼只抬了一半' };
  for (const n of ['campus_hi.glb', 'campus_lo.glb']) {
    let h = null;
    try { h = officeHeight(path.join(dir, n)); } catch {}
    if (!h) return { ok: false, why: `${n} 里找不到办公楼` };
    if (Math.abs(h.lo + 2.35) < 0.05 && Math.abs(h.hi - 19.4) < 0.05) return { ok: false, why: `world.json 说抬过了,${n} 里的办公楼却没抬` };
  }
  return { ok: true };
}

// 平时用安装包自带的那套(campus 文件夹)。大天空图太大没放进包里:电脑上有就捎上,没有也行,服务器上原来的不会动
export function bundled(root, campus) {
  const files = Object.fromEntries(NEED.filter((n) => n !== 'sky.hdr').map((n) => [n, path.join(root, 'campus', n)]));
  for (const [n, f] of Object.entries(files)) if (!fs.existsSync(f)) stop(`安装包不完整,缺 campus/${n},重新解压一次`);
  const sky = campus && ['public/assets', 'dist/artifact/assets', '.'].map((p) => path.join(campus, p, 'sky.hdr')).find((f) => fs.existsSync(f));
  return { how: `安装包自带的最新校园${sky ? ',加上电脑里的大天空图' : ''}`, dir: path.join(root, 'campus'), files: { ...files, ...(sky && { 'sky.hdr': sky }) } };
}
// 以后自己重建了模型,用 --model 指过去。挑一套对得上的
export function pickAssets(campus, root, { force = false, old = OLD } = {}) {
  const places = ['public/assets', 'dist/artifact/assets', '.'].map((p) => path.join(campus, p)).filter((d) => fs.existsSync(path.join(d, 'campus_hi.glb')) && fs.existsSync(path.join(d, 'campus_lo.glb')));
  if (!places.length) stop(`${campus} 里没找到 campus_hi.glb 和 campus_lo.glb`);
  const from = (d, how) => ({ how, dir: d, files: Object.fromEntries(NEED.map((n) => [n, [path.join(d, n), path.join(root, 'campus', n)].find((f) => fs.existsSync(f))]).filter(([, f]) => f)) });
  const why = [];
  for (const d of places) {
    if (Object.entries(old).every(([n, h]) => sha(path.join(d, n)) === h)) { why.push(`${d}:是 12 月 29 日的旧模型,安装包里自带的比它新,去掉 --model 就行`); continue; }
    const r = rebuilt(d); if (r.ok) return from(d, '重新打包过的模型,办公楼已经抬好'); why.push(`${d}:${r.why}`);
  }
  if (force) return from(places[0], '没核对,按你说的硬用');
  return stop(`没找到能用的模型:\n  ${why.join('\n  ')}`);
}

// 自己一个个抄:Node 的 cpSync 在 Windows 上遇到中文路径会出错。脚本顺手把 CRLF 换成 LF,服务器只认 LF
function copy(from, to, keep = () => true) {
  if (fs.statSync(from).isDirectory()) {
    fs.mkdirSync(to, { recursive: true });
    for (const n of fs.readdirSync(from)) if (keep(path.join(from, n))) copy(path.join(from, n), path.join(to, n), keep);
    return;
  }
  fs.mkdirSync(path.dirname(to), { recursive: true });
  const unix = path.basename(path.dirname(from)) === 'deploy';
  fs.writeFileSync(to, unix ? fs.readFileSync(from, 'utf8').replace(/\r\n/g, '\n') : fs.readFileSync(from));
}
// Windows 自带的 tar 把命令行里的中文变成问号,所以命令行里只出现相对的英文名,位置靠 cwd 给
function tar(cwd, flags, out, names) {
  const r = spawnSync('tar', [flags, out, ...names], { cwd, stdio: 'inherit' });
  if (r.error) stop('找不到 tar');
  if (r.status !== 0) stop('tar 没成功');
}

export function pack({ root, out, assets, campus }) {
  const at = (...p) => path.join(out, ...p);
  const bulky = path.join(root, 'public', 'assets');
  for (const n of ['package.json', 'package-lock.json', 'server', 'public', 'deploy', 'tools']) copy(path.join(root, n), at('code', n), (f) => f !== bulky);
  copy(path.join(root, 'test/helpers.js'), at('code/test/helpers.js'));
  tar(at('code'), '-czf', '../code.tar.gz', fs.readdirSync(at('code')));
  if (assets) {
    for (const [n, f] of Object.entries(assets)) copy(f, at('assets', n));
    tar(at('assets'), '-cf', '../assets.tar', NEED.filter((n) => assets[n]));
  }
  // 建模脚本,给同学和他们的 AI 看。布局文件优先用电脑上的原件;去掉个人路径
  fs.mkdirSync(at('source'));
  for (const f of fs.readdirSync(path.join(root, 'source')).filter((n) => /^[\w-]+\.(py|json)$/.test(n))) copy(path.join(root, 'source', f), at('source', f));
  const own = campus && path.join(campus, 'blender/layout.json');
  if (own && fs.existsSync(own)) copy(own, at('source/layout.json'));
  for (const f of fs.readdirSync(at('source'))) fs.writeFileSync(at('source', f), fs.readFileSync(at('source', f), 'utf8').replace(/([A-Za-z]:[\\/]+Users[\\/]+)[^\\/\s'"]+/g, '$1you'));
  tar(at('source'), '-czf', '../all.tar.gz', fs.readdirSync(at('source')));
  fs.renameSync(at('all.tar.gz'), at('source/all.tar.gz'));
  tar(at('source'), '-cf', '../source.tar', fs.readdirSync(at('source')));
  copy(path.join(root, 'deploy/install.sh'), at('install.sh'));
  return ['install.sh', 'code.tar.gz', 'source.tar', ...(assets ? ['assets.tar'] : [])];
}
