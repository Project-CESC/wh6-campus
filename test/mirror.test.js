// 分流:贴图包从别处下;内容坏、卡住、整个挂掉,都能自己改走直连,画面补得齐
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { tinyCampus } from './fixture.js';
import { start, tmp, until } from './helpers.js';
import { open } from './browser.js';

const assets = await tinyCampus(tmp('assets'), { pot: true }), one = await start({ data: tmp('mir'), assets, port: 8178 });
const F = (await until(async () => { const r = (await one.as('')('/api/scene?flow=hi')).data; return r.flow && r; }, 60000, '拆包')).flow; assert.equal(F.mirror, undefined, '没设就没有');
const names = F.packs.filter((p) => p.n.endsWith('.bin')).map((p) => p.n), files = new Map(); for (const n of names) files.set(n, Buffer.from(await (await fetch(`${one.base}/f/${n}`)).arrayBuffer())); await one.stop();
let mode = 'ok'; const hits = [], cors = { 'Access-Control-Allow-Origin': '*' };
const far = http.createServer((q, r) => { if (q.url === '/list.json') return r.writeHead(200, cors).end(JSON.stringify({ f: [...names, '../../etc/passwd', 5] })); const b = files.get(q.url.slice(3)); hits.push({ u: q.url, cookie: q.headers.cookie }); if (mode === 'hang') { r.writeHead(200, cors); r.write(b.subarray(0, 5)); return; } r.writeHead(200, cors).end(mode === 'bad' ? Buffer.alloc(b.length, 7) : b); }).listen(8179);
const two = await start({ data: tmp('mir2'), assets, port: 8178, env: { MIRROR: 'http://localhost:8179' } });
test.after(async () => { far.closeAllConnections(); far.close(); await two.stop(); });

test('服务器只转告像样的包名,安全策略放行那一个网址', async () => {
  const s = await until(async () => { const r = (await two.as('')('/api/scene?flow=hi')).data; return r.flow?.mirror && r; }, 60000, '清单'); assert.deepEqual(s.flow.mirror, { base: 'http://localhost:8179', n: names }); assert.ok(names.length >= 1);
  assert.match((await fetch(two.base)).headers.get('content-security-policy'), /connect-src 'self' blob: data: http:\/\/localhost:8179;/);
});
test('从分流那边下,不带 cookie;内容坏、卡住就改走直连', async () => {
  const p = await open({ base: two.base, code: '' }), flow = await import('../public/flow.js'); await until(() => p.campus.flow.left === 0, 20000, '补完'); assert.equal(p.campus.flow.failed, null);
  assert.equal(flow.mirrored.ok, names.length); assert.ok(hits.every((h) => !h.cookie)); assert.deepEqual(p.errors, []);
  const again = async (m, q) => { mode = m; const b = flow.mirrored.bad, t = Date.now(); await flow.prefetch(q); const P = F.packs.find((x) => x.n === names[0]), got = await flow.fetchPack({ ...P }); assert.equal(Buffer.compare(Buffer.from(got), files.get(names[0])), 0, '拿到的是对的'); assert.equal(flow.mirrored.bad, b + 1); return Date.now() - t; };
  await again('bad', 'hi'); assert.ok(await again('hang', 'hi') < 9000, '几秒内就换');
  const old = performance.now; const n = hits.length; mode = 'ok'; await flow.fetchPack({ ...F.packs.find((x) => x.n === names[0]) }); assert.equal(hits.length, n, '连着坏两回就先歇着');
  performance.now = () => old.call(performance) + 21000; try { await flow.fetchPack({ ...F.packs.find((x) => x.n === names[0]) }); } finally { performance.now = old; } assert.equal(hits.length, n + 1, '歇够了再用'); p.close();
});
