// 照浏览器的规矩把网页的模块图走一遍:先后对不对、每个文件在不在、类型对不对、要的名字对方有没有导出。
// 只查到“能接上”为止:不真的运行、不画图。画面、显卡、手机要靠真浏览器看。
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { tinyCampus } from './fixture.js';
import { start, tmp } from './helpers.js';

const s = await start({ data: tmp('mods'), assets: await tinyCampus(tmp('assets')), port: 8149 });
test.after(() => s.stop());
const res = await fetch(`${s.base}/`), html = await res.text(), csp = res.headers.get('content-security-policy');

test('importmap 在所有模块前面,而且安全策略认它', () => {
  const at = html.search(/<script[^>]*type="importmap"/), first = html.search(/modulepreload|<script[^>]*type="module"/); assert.ok(at > 0 && first > at, `importmap 在 ${at},第一个模块在 ${first}`); assert.equal(html.match(/type="importmap"/g).length, 1);
  const map = /<script type="importmap">([\s\S]*?)<\/script>/.exec(html)[1]; assert.ok(csp.includes(`'sha256-${crypto.createHash('sha256').update(map).digest('base64')}'`), '安全策略里的指纹对得上'); assert.match(csp, /script-src 'self'/);
});
test('从首页出发,每个模块都下得到、接得上;提前下的都是真用得着的', () => {
  // 用 Node 自带的模块链接器,规矩和浏览器一样:名字对不上就报错
  const run = `
    import vm from 'node:vm';
    const B = process.argv[1], html = await (await fetch(B + '/')).text(), map = JSON.parse(/type="importmap">([\\s\\S]*?)<\\/script>/.exec(html)[1]).imports, all = new Map();
    const find = (spec, from) => { if (map[spec]) return new URL(map[spec], B).href; for (const [k, v] of Object.entries(map)) if (k.endsWith('/') && spec.startsWith(k)) return new URL(v + spec.slice(k.length), B).href; if (!/^(\\/|\\.\\.?\\/|https?:)/.test(spec)) throw new Error(from + ' 要的“' + spec + '”没处找'); return new URL(spec, from).href; };
    const load = (url) => { if (!all.has(url)) all.set(url, (async () => { const r = await fetch(url), t = r.headers.get('content-type') || ''; if (r.status !== 200 || !t.startsWith('text/javascript')) throw new Error(url + ' ' + r.status + ' ' + t); const code = await r.text(); return { code, m: new vm.SourceTextModule(code, { identifier: url }) }; })()); return all.get(url); };
    const link = async (url) => { const { m } = await load(url); if (m.status === 'unlinked') await m.link(async (spec, from) => (await load(find(spec, from.identifier))).m); };
    const start = [...html.matchAll(/<script[^>]*type="module"[^>]*src="([^"]+)"/g)].map((x) => find(x[1], B)), todo = [...start, B + '/play/worker.js'], done = new Set();
    while (todo.length) { const u = todo.pop(); if (done.has(u)) continue; done.add(u); await link(u); for (const [k, p] of [...all]) for (const x of (await p).code.matchAll(/\\bimport\\(\\s*'([^']+)'\\s*\\)/g)) todo.push(find(x[1], k)); }
    const boot = (await load(B + '/boot.js')).code, ahead = [...html.matchAll(/modulepreload" href="([^"]+)"/g)].map((x) => x[1]), list = /for \\(const u of (\\[[\\s\\S]*?\\])\\) \\{ const l/.exec(boot); ahead.push(...vm.runInNewContext(list[1]).map((x) => '/' + x));
    console.log(JSON.stringify({ all: [...all.keys()].map((u) => u.slice(B.length)), ahead }));`;
  const r = spawnSync(process.execPath, ['--experimental-vm-modules', '--no-warnings', '--input-type=module', '-e', run, s.base], { encoding: 'utf8', timeout: 60000 }); assert.equal(r.status, 0, r.stderr.slice(0, 900));
  const { all, ahead } = JSON.parse(r.stdout); for (const f of ['/boot.js', '/main.js', '/flow.js', '/studio.js', '/play/worker.js', '/vendor/three/build/three.core.js', '/vendor/three/jsm/loaders/GLTFLoader.js']) assert.ok(all.includes(f), `${f} 在图里`);
  assert.ok(ahead.length > 15); for (const f of ahead) assert.ok(all.includes(f), `提前下的 ${f} 没人用`);
});
