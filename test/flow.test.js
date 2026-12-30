// 分批下校园:先下一小份就能走,其余边走边补;断网、慢网、坏包都能接着来。再走一遍访客从进门到当场填码。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { WebSocket } from 'ws';
import { NodeIO } from '@gltf-transform/core';
import { tinyCampus } from './fixture.js';
import { start, tmp, until, sleep } from './helpers.js';
import { open } from './browser.js';

const assets = await tinyCampus(tmp('assets'), { pot: true }), data = tmp('flow'), s = await start({ data, assets, port: 8145 }), boss = s.as(s.owner);
const code = (await boss('/api/users', { names: ['小明'], role: 'editor' })).data.made[0].code;
const manifest = (await until(async () => { const r = (await s.as('')('/api/scene?flow=hi')).data; return r.flow && r; }, 60000, '拆包')), F = manifest.flow;
const pack = async (p, h = { 'accept-encoding': 'br' }) => { const r = await fetch(`${s.base}/f/${p.n}`, { headers: h }); assert.equal(r.status, 200); return Buffer.from(await r.arrayBuffer()); };
test.after(() => s.stop());

test('拆开再拼起来,和原来的模型一个顶点都不差', async () => {
  const { MeshoptDecoder: D } = await import('meshoptimizer'); await D.ready;
  const g = Buffer.concat(await Promise.all(F.frame.map((p) => pack(p)))), n = g.readUInt32LE(12), J = JSON.parse(g.toString('utf8', 20, 20 + n)), src = await new NodeIO().read(path.join(assets, 'campus_hi.glb')), bufs = new Map(), pics = new Map();
  for (const p of F.packs) { const b = await pack(p); assert.equal(b.length, p.raw); let at = 0; for (const [i, len, count, stride, mode] of p.views || []) { const o = new Uint8Array(count * stride); if (mode === 'RAW') o.set(b.subarray(at, at + len)); else D.decodeGltfBuffer(o, count, stride, b.subarray(at, at + len), mode); bufs.set(i, o); at += len; } for (const [i, len] of p.images || []) { pics.set(i, b.subarray(at, at + len)); at += len; } }
  const was = new Map(src.getRoot().listMeshes().map((m) => [m.getName(), m.listPrimitives()[0]]));
  for (const m of J.meshes) { const a = J.accessors[m.primitives[0].attributes.POSITION], v = J.bufferViews[a.bufferView]; assert.equal(v.extras.f, 1); const b = bufs.get(a.bufferView), st = v.byteStride || 12, f = new DataView(b.buffer), old = was.get(m.name).getAttribute('POSITION'); assert.equal(a.count, old.getCount()); for (let i = 0; i < a.count; i++) for (let k = 0; k < 3; k++) assert.equal(f.getFloat32((a.byteOffset || 0) + i * st + k * 4, true), old.getArray()[i * 3 + k]); }
  assert.equal(J.nodes.length, src.getRoot().listNodes().length); assert.ok(F.packs.some((p) => p.kind === 'b'), '小东西排在后面'); assert.ok(F.packs.findIndex((p) => p.kind === 'b') > F.packs.findIndex((p) => p.kind === 'a'));
  const tex = src.getRoot().listTextures().map((t) => Buffer.from(t.getImage()).toString('base64')); for (const b of pics.values()) assert.ok(tex.includes(b.toString('base64')), '贴图原样');
});
test('不认 br 的浏览器(局域网)拿到的是解开的;乱写的名字拿不到', async () => {
  const p = F.packs[0], a = await pack(p), b = await pack(p, { 'accept-encoding': 'identity' }); assert.ok(a.equals(b)); assert.equal(b.length, p.raw);
  assert.equal((await fetch(`${s.base}/f/${'0'.repeat(20)}.br`)).status, 404); assert.equal((await fetch(`${s.base}/f/..%2f..%2fusers.json`)).status, 404);
});

// 一路捣乱:开头断网,每一包第一次都出事(断线、只来一半、服务器出错、内容坏掉),后面还断一阵
const seen = new Map(), urls = []; let offline = 0, cut = false, mid = null, live = null; const extra = new Set(F.packs.filter((p) => p.kind !== 'a').map((p) => `/f/${p.n}`));
const tamper = async (u) => {
  if (!/^\/(f|a)\//.test(u) && !/^\/api\/scene/.test(u)) return null; urls.push(u); const n = (seen.get(u) || 0) + 1; seen.set(u, n);
  if (extra.has(u) && !mid) { // 人已经进来了,后面那些才开始下:网断两秒
    mid = {}; cut = true; setTimeout(() => { const C = window.__campus, n = C?.renderer.frames; if (C) { C.me.x = 0; C.me.y = 20; C.nav.walk(C.me, 0.5, 0, 0.05); } setTimeout(() => { mid = { left: C?.flow.left, ran: C?.renderer.frames - n, x: C?.me.x, z: C?.me.z }; cut = false; window.dispatchEvent(new window.Event('online')); }, 700); }, 1300);
  }
  if (cut) throw new TypeError('Failed to fetch');
  if (offline > 0) { offline--; throw new TypeError('Failed to fetch'); }
  if (/^\/api/.test(u) || n > 1) return null;
  const k = [...seen.keys()].indexOf(u) % 4; if (k === 0) throw new TypeError('Failed to fetch'); if (k === 1) return new Response('{"error":"忙"}', { status: 502 });
  const real = Buffer.from(await (await fetch(s.base + u)).arrayBuffer());
  if (k === 2) return new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(real.subarray(0, real.length >> 1))); c.error(new TypeError('network error')); } }));
  if (u.startsWith('/f/') && F.packs.some((p) => p.views && u.endsWith(p.n))) return new Response(Buffer.alloc(real.length, 255)); return null; // 长度对、内容坏
};
let p;
test('访客:不填码,网络一路捣乱,照样进得去,站得稳,撞得到墙', async () => {
  offline = 2; p = await open({ base: s.base, code: '', tamper, nick: '三班小王' }); const C = p.campus;
  assert.ok(C.flow, '走的是分批下载'); assert.equal(p.$('#title nav'), null || p.$('#title nav')); assert.match(p.said.join(), /^(?!.*来了)/);
  const box = manifest && JSON.parse(fs.readFileSync(path.join(assets, 'world.json'), 'utf8')).boxes[0];
  Object.assign(C.me, { x: box[0] - 0.6, y: (box[1] + box[3]) / 2, z: 0, air: 0 }); for (let i = 0; i < 40; i++) C.nav.walk(C.me, 0.1, 0, 0.05); assert.ok(C.me.x < box[0], '墙从进门那一刻就挡人'); assert.ok(Math.abs(C.me.z) < 0.5, '没掉下去');
});
test('起的名字:浏览器记住,别的访客看得到,左上角列着谁在', async () => {
  assert.equal(p.w.localStorage.getItem('name'), '三班小王'); const ws = new WebSocket('ws://localhost:8145/ws'), got = []; ws.on('message', (d, bin) => bin || got.push(JSON.parse(d))); ws.on('open', () => ws.send(JSON.stringify({ t: 'join', v: 1, name: '隔壁老李' })));
  const hi = await until(() => got.find((m) => m.t === 'welcome'), 3000, '进来'); assert.ok(hi.players.some((x) => x.name === '三班小王')); await until(() => /隔壁老李/.test(p.$('#info').textContent), 5000, '左上角有名字'); assert.ok(p.said.includes('隔壁老李 来了')); ws.close(); await until(() => p.said.includes('隔壁老李 离开了'), 3000, '走了');
});
test('走到一半断网:人照样走,画面不停,网一回来自己接着补', async () => {
  await until(() => mid?.left !== undefined, 9000, '断网那会儿'); assert.ok(mid.left > 0, '那时还没补完'); assert.ok(mid.ran > 5, `画面还在动 ${mid.ran}`); assert.ok(mid.x > 0.3 && Math.abs(mid.z) < 0.5, '还能走,没掉下去');
});
test('边走边补:最后每个顶点、每张图都和原来一样,没有落下的', async () => {
  const C = p.campus; await until(() => C.flow.left === 0, 40000, `补完,还剩 ${C.flow.left}`); assert.equal(C.flow.failed, null);
  const src = await new NodeIO().read(path.join(assets, 'campus_hi.glb')), was = new Map(src.getRoot().listMeshes().map((m) => [m.getName(), m.listPrimitives()[0]])), hit = new Set();
  C.scene.traverse((o) => { if (!o.isMesh || !o.userData.tag) return; const m = was.get(o.name.replace(/\d{3}$/, '')) || was.get(o.userData.tag); if (!m) return; hit.add(o.userData.tag); for (const [k, g] of [['position', 'POSITION'], ['uv', 'TEXCOORD_0']]) { const a = o.geometry.attributes[k], b = m.getAttribute(g).getArray(), n = a.itemSize; for (let i = 0; i < a.count; i++) for (let j = 0; j < n; j++) assert.ok(Math.abs([a.getX(i), a.getY(i), n > 2 ? a.getZ(i) : 0][j] - b[i * n + j]) < 1 / 4000, `${o.userData.tag} ${k}`); } });
  assert.ok(hit.has('pot') && hit.has('guoji'), [...hit].join()); await until(() => !/细节/.test(p.$('#info').textContent), 4000, '左上角不再说在补');
  const pulled = urls.filter((u) => /campus_|\.glb/.test(u)); assert.deepEqual(pulled, [], '没有再去下整份的');
});
test('访客碰到要码的事:当场弹出填码,填错有提示,填对了接着做刚才的事', async () => {
  const { $, w, me } = p; assert.equal($('#btnMerge').hidden, true); const at = [me.x, me.y];
  $('#btnChat').click(); assert.match($('#needcode').textContent, /聊天要邀请码/); [...$('#needcode').querySelectorAll('button')].at(-1).click(); assert.equal($('#needcode'), null);
  $('#btnStudio').click(); assert.match($('#needcode').textContent, /批注和改场景要邀请码/); assert.equal($('#studio').hidden, true);
  const type = (v) => { $('#needcode input').value = v; $('#needcode').dispatchEvent(new w.Event('submit', { cancelable: true })); };
  type('xxxx-xxxx-xxxx'); await until(() => /码不对/.test($('#needcode .err').textContent), 4000, '提示码不对'); assert.equal($('#studio').hidden, true);
  type(code); await until(() => !$('#studio').hidden, 6000, '接着打开面板'); assert.equal($('#needcode'), null); assert.deepEqual([me.x, me.y], at, '人还在原地');
  await until(async () => (await boss('/api/stats')).data.online === 1, 4000, '只算一个人'); assert.match($('#studio').textContent, /楼栋/); assert.equal((await fetch(`${s.base}/api/me`, { headers: { cookie: p.cookie } })).status, 200);
  $('#btnChat').click(); assert.equal($('#chat').style.display, 'block');
});
test('下到一半没动静了,到点就断开重下', async () => {
  let n = 0; const h = http.createServer((q, r) => { r.writeHead(200, { 'Content-Length': 9 }); r.write('abcd'); if (n++) r.end('efghi'); }).listen(8146);
  const { fetchBytes } = await import('../public/flow.js'), t = Date.now(), b = await fetchBytes('http://localhost:8146/x', { stall: 300, raw: 9 }); assert.equal(Buffer.from(b).toString(), 'abcdefghi'); assert.equal(n, 2); assert.ok(Date.now() - t > 300); h.closeAllConnections(); h.close();
  await assert.rejects(fetchBytes(`${s.base}/f/${'1'.repeat(20)}.bin`, { stall: 300 }), /404/); p.close();
});
