import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { Document, NodeIO } from '@gltf-transform/core';
import { ROOT, tmp } from './helpers.js';
import { bundled, officeHeight, pickAssets, rebuilt } from '../deploy/pack.mjs';
if (!fs.existsSync(new URL('../campus/world.json', import.meta.url))) { console.log('没有校园模型,这一组跳过。要跑的话先运行 node tools/get-model.mjs'); process.exit(0); }

// 一个只有办公楼的模型,底、顶高度可调;extra 让两份文件指纹不同
async function office(file, lo, hi, extra = '') {
  const doc = new Document(), buf = doc.createBuffer();
  const pos = doc.createAccessor().setType('VEC3').setArray(new Float32Array([0, -1, 0, 1, 1, 0, 0, 1, 1])).setBuffer(buf);
  const mesh = doc.createMesh(`m${extra}`).addPrimitive(doc.createPrimitive().setAttribute('POSITION', pos));
  doc.createScene().addChild(doc.createNode('bld1_grey').setMesh(mesh).setScale([1, (hi - lo) / 2, 1]).setTranslation([0, (hi + lo) / 2, 0]));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await new NodeIO().write(file, doc);
}
const R = { h: 1, x0: -37, x1: -22, xw: -68.6, y0: -1, y1: 33, north: 43 };
async function place(dir, lo, hi, raise, extra) {
  await office(path.join(dir, 'campus_hi.glb'), lo, hi, `h${extra}`);
  await office(path.join(dir, 'campus_lo.glb'), lo, hi, `l${extra}`);
  fs.writeFileSync(path.join(dir, 'sky.hdr'), 'x');
  fs.writeFileSync(path.join(dir, 'world.json'), JSON.stringify({ bounds: [], ...(raise && { raise }) }));
}
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const old = { ...R, south: -4.5 }, fixed = { ...R, south: -3.55 };

test('读得出办公楼的高度', async () => {
  const f = path.join(tmp('h'), 'a.glb');
  await office(f, -2.35, 19.4);
  const h = officeHeight(f);
  assert.ok(Math.abs(h.lo + 2.35) < 1e-3 && Math.abs(h.hi - 19.4) < 1e-3);
});

test('平时用安装包自带的校园:模型真的抬好了;电脑里有大天空图就捎上', () => {
  const b = bundled(ROOT); assert.deepEqual(Object.keys(b.files).sort(), ['campus_hi.glb', 'campus_lo.glb', 'ground_ao.jpg', 'sky.json', 'sky_lo.hdr', 'world.json']);
  assert.deepEqual(rebuilt(path.join(ROOT, 'campus')), { ok: true });
  const c = tmp('sky'); fs.mkdirSync(path.join(c, 'public/assets'), { recursive: true }); fs.writeFileSync(path.join(c, 'public/assets/sky.hdr'), 'x'); assert.ok(bundled(ROOT, c).files['sky.hdr']);
});

test('--model 指的是抬到一半的旧版,不收;是 12 月 29 日那份,提醒用自带的', async () => {
  const c = tmp('half'), pub = path.join(c, 'public/assets'), dist = path.join(c, 'dist/artifact/assets');
  await place(pub, -2.35, 19.4, old, 'half');
  assert.throws(() => pickAssets(c, ROOT), /只抬了一半/);
  await place(dist, -2.35, 19.4, null, 'live');
  const was = Object.fromEntries(['campus_hi.glb', 'campus_lo.glb'].map((n) => [n, sha(path.join(dist, n))]));
  assert.throws(() => pickAssets(c, ROOT, { old: was }), /旧模型/);
});

test('新 world.json 配了没抬的模型,也不收', async () => {
  const c = tmp('mix');
  await place(path.join(c, 'public/assets'), -2.35, 19.4, fixed, 'mix');
  assert.throws(() => pickAssets(c, ROOT), /办公楼却没抬/);
});

test('新脚本重新打包的,优先用', async () => {
  const c = tmp('new'), pub = path.join(c, 'public/assets'), dist = path.join(c, 'dist/artifact/assets');
  await place(pub, -1.35, 20.4, fixed, 'new');
  await place(dist, -2.35, 19.4, null, 'live');
  assert.equal(pickAssets(c, ROOT).dir, pub);
});

test('放在中文文件夹里也打得了包:命令行里一个中文、一个绝对路径都没有', { skip: process.platform === 'win32' }, async () => {
  const top = path.join(tmp('cn'), '六中 共建网站'), scene = path.join(top, '场景'), temp = path.join(top, '临时'), bin = path.join(top, 'bin');
  for (const n of ['deploy', 'server', 'public', 'tools', 'source', 'campus']) execFileSync('mkdir', ['-p', path.join(top, 'pkg', n)]);
  const pkg = path.join(top, 'pkg');
  for (const n of ['deploy', 'server', 'public', 'tools', 'source', 'campus']) for (const f of fs.readdirSync(path.join(ROOT, n))) if (fs.statSync(path.join(ROOT, n, f)).isFile()) fs.copyFileSync(path.join(ROOT, n, f), path.join(pkg, n, f));
  fs.mkdirSync(path.join(pkg, 'test')); fs.copyFileSync(path.join(ROOT, 'test/helpers.js'), path.join(pkg, 'test/helpers.js'));
  for (const f of ['package.json', 'package-lock.json']) fs.copyFileSync(path.join(ROOT, f), path.join(pkg, f));
  fs.writeFileSync(path.join(pkg, 'deploy/wh6'), fs.readFileSync(path.join(ROOT, 'deploy/wh6'), 'utf8').replace(/\n/g, '\r\n')); // Windows 上存过一遍
  await place(path.join(scene, 'public/assets'), -1.35, 20.4, fixed, 'cn');
  fs.mkdirSync(temp); fs.mkdirSync(bin);
  const real = execFileSync('sh', ['-c', 'command -v tar']).toString().trim();
  // 学 Windows 的 tar:参数里有中文就找不到;盘符开头的路径也不许出现
  fs.writeFileSync(path.join(bin, 'tar'), `#!/bin/sh\nfor a in "$@"; do case "$a" in /*) echo "absolute: $a" >&2; exit 9;; esac; printf %s "$a" | LC_ALL=C grep -q '[^ -~]' && { echo "could not chdir" >&2; exit 9; }; done\nexec ${real} "$@"\n`, { mode: 0o755 });
  const r = spawnSync(process.execPath, ['deploy/push.mjs', '--dry', '--campus', scene], { cwd: pkg, env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, TMPDIR: temp } });
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  const out = /打好了:(.+)/.exec(r.stdout.toString())[1].trim();
  const list = (f) => execFileSync(real, ['-tf', path.join(out, f)]).toString().trim().split('\n');
  const code = list('code.tar.gz');
  for (const f of ['package.json', 'server/server.js', 'deploy/wh6', 'deploy/pack.mjs', 'public/main.js', 'public/lift.js']) assert.ok(code.includes(f), f);
  assert.ok(!code.some((f) => f.includes('.glb') || f.includes('node_modules')));
  assert.equal(list('assets.tar').length, 7);
  assert.ok(list('source.tar').includes('all.tar.gz') && list('source.tar').includes('build.py'));
  assert.ok(!execFileSync(real, ['-xOf', path.join(out, 'code.tar.gz'), 'deploy/wh6']).includes('\r'), '传上去的是 LF');
});
