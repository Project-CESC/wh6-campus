// 打开得快:首页把后面要用的全列出来;存在浏览器里的那份跟着内容换版本
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { start, tmp } from './helpers.js';
import { tinyCampus } from './fixture.js';
const at = (p) => `http://localhost:${p}`, assets = await tinyCampus(tmp('ea'));
const s = await start({ data: tmp('early'), assets, port: 8201 }); test.after(() => s.stop());

test('main.js 一路引用到的文件,首页都提前列了', async () => {
  const html = await (await fetch(at(8201))).text(), listed = new Set(JSON.parse(/for\(const u of (\[.*?\])\)/.exec(html)[1])), map = JSON.parse(/importmap">([\s\S]*?)<\/script>/.exec(html)[1]).imports, seen = new Set();
  const walk = async (u) => { if (seen.has(u)) return; seen.add(u); const r = await fetch(at(8201) + u); assert.equal(r.status, 200, u); const code = await r.text(); for (const m of code.matchAll(/(?:^|[;\n}])\s*(?:import|export)\s*(?:[\w*{][^'"()]*?from\s*)?["']([^"']+)["']/g)) { const n = m[1]; await walk(n === 'three' ? map.three : n.startsWith('three/addons/') ? map['three/addons/'] + n.slice(13) : new URL(n, at(8201) + u).pathname); } };
  await walk('/main.js'); assert.ok(seen.size > 20, `只找到 ${seen.size} 个`); for (const u of seen) assert.ok(listed.has(u), `首页没列 ${u}`); for (const u of listed) assert.equal((await fetch(at(8201) + u)).status, 200, u);
  assert.ok(!/rel="stylesheet"/.test(html)); assert.match(html, /url\("\/title\/show\.woff2"\)/);
});
test('首页里的小段代码都在安全策略里', async () => { const r = await fetch(at(8201)), html = await r.text(), csp = r.headers.get('content-security-policy'); let n = 0; for (const m of html.matchAll(/<script(?: type="importmap")?>([\s\S]*?)<\/script>/g)) { n++; assert.ok(csp.includes(crypto.createHash('sha256').update(m[1]).digest('base64'))); } assert.equal(n, 2); });
test('存一份的清单都拿得到;设置变了版本跟着变;能一键关掉', async () => {
  const get = async (p) => (await fetch(`${at(p)}/sw.js`)).text(), a = await get(8201), v = (x) => /const V = '(\w+)'/.exec(x)[1], list = JSON.parse(/LIST = (\[.*?\]),/.exec(a)[1]); assert.ok(list.includes('/') && list.includes('/main.js')); for (const u of list) assert.equal((await fetch(at(8201) + u)).status, 200, u);
  const b = await start({ data: tmp('e2'), assets, port: 8202, env: { SITE_TITLE: '别的名字' } }); try { assert.notEqual(v(await get(8202)), v(a)); } finally { await b.stop(); }
  const c = await start({ data: tmp('e3'), assets, port: 8203, env: { SW: 'off' } }); try { assert.match(await get(8203), /unregister/); assert.doesNotMatch(await get(8203), /respondWith/); } finally { await c.stop(); }
});
