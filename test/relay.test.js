// 走位近路:用一个最小的假 MQTT 服务,验证能互传、断了回香港、假位置不信、没密码不给、人多就停
import test from 'node:test';
import assert from 'node:assert/strict';
import WebSocket, { WebSocketServer } from 'ws';
import { start, tmp, until, sleep } from './helpers.js';
import { tinyCampus } from './fixture.js';
import * as R from '../public/relay.js';
import * as M from '../public/moves2.js';

const S = { x: 10, y: 10, a: 0, dir: 0, goal: 2, v: 2, w: 0 };
function broker(port, pass = 'pw') {
  const w = new WebSocketServer({ port }), subs = new Map(), log = { tries: 0, hz: [] };
  w.on('connection', (s) => {
    s.on('close', () => subs.delete(s)); s.on('error', () => {});
    const take = R.reader((h, b) => {
      const kind = h >> 4; if (kind === 1) { log.tries++; const ok = Buffer.from(b).toString('latin1').endsWith(pass); s.send(Buffer.from([0x20, 3, 0, ok ? 0 : 0x86, 0])); if (!ok) s.close(); }
      else if (kind === 8) { const n = b[3] << 8 | b[4]; subs.set(s, Buffer.from(b.subarray(5, 5 + n)).toString()); s.send(Buffer.from([0x90, 4, b[0], b[1], 0, 0])); }
      else if (kind === 12) s.send(Buffer.from([0xd0, 0]));
      else if (kind === 3) { const { topic, data } = R.payload(b); log.hz.push(performance.now()); const f = Buffer.from(R.publish(topic, data)); for (const [o, t] of subs) if (o !== s && t === topic) { o.send(f.subarray(0, 5)); o.send(f.subarray(5)); } } // 故意切成两半
    });
    s.on('message', (d) => take(d));
  });
  return { log, subs, stop: () => { for (const c of w.clients) c.terminate(); return new Promise((ok) => w.close(ok)); } };
}
const make = (id, port, pass = 'pw', topic = 't') => { const people = new Map(), r = R.createRelay({ id, now: () => performance.now() + 5000, find: (i) => people.get(i), conf: { url: `ws://localhost:${port}/mqtt`, user: 'u', pass, topic }, Socket: WebSocket }); return { r, people }; };

test('拆包:一条切碎了、几条粘一起都行;乱的报错', () => {
  const got = [], take = R.reader((h, b) => got.push([h, b.length])), one = R.publish('abc', new Uint8Array(200)); for (const x of one) take(new Uint8Array([x])); take(new Uint8Array([...one, ...R.PING])); assert.deepEqual(got.map((g) => g[0]), [0x30, 0x30, 0xc0]);
  assert.equal(R.payload(one.subarray(3)).data.length, 200); assert.throws(() => R.reader(() => {})(new Uint8Array([0x30, 255, 255, 255, 255, 1])));
});

test('互传、发得不超速、不信假位置、断了回香港、好了再连上', async () => {
  let b = broker(8191); const A = make(1, 8191), B = make(2, 8191), o = M.spawn(0, 0, 0); B.people.set(1, o);
  await sleep(100); assert.equal(A.r.on, false, '没人一起玩就不连'); A.r.set({ hz: 9.5 }); B.r.set({ hz: 9.5 }); await until(() => A.r.on && B.r.on, 3000, '连上'); await until(() => B.r.rtt != null, 2000, '延迟');
  assert.equal(B.r.check(1, o, S), false, '近路没来过就听香港的');
  const from = performance.now(); let n = 0; while (performance.now() - from < 2000) { if (A.r.ready()) { A.r.send({ ...S, x: 10 + n * 0.2 }); n++; } await sleep(10); }
  assert.ok(n >= 17 && n <= 23, `两秒发了 ${n} 条`); assert.ok(o.near && Math.abs(o.last.x - (10 + (n - 1) * 0.2)) < 0.3); assert.equal(B.r.check(1, o, { ...S, x: o.last.x - 0.5 }), true);
  for (let i = 0; i < 4; i++) { A.r.send({ ...S, x: 100 }); await sleep(20); B.r.check(1, o, S); } assert.equal(B.r.check(1, o, S), false, '差太远就不信'); assert.ok(!o.near);
  const was = o.last; A.r.send({ ...S, x: 100 }); await sleep(50); assert.equal(o.last, was);
  await b.stop(); await until(() => !A.r.on && !B.r.on, 2000, '发现断了'); b = broker(8191); await until(() => A.r.on && B.r.on, 9000, '又连上');
  A.r.set({ hz: 0 }); await sleep(100); assert.equal(A.r.on, false); assert.equal(b.subs.size, 1); A.r.close(); B.r.close(); await b.stop();
});

test('近路比香港还慢就不用,变快了再用', async () => {
  const b = broker(8194); let hk = 0.001; const people = new Map([[2, M.spawn(0, 0, 0)]]), A = R.createRelay({ id: 1, now: () => performance.now(), find: (i) => people.get(i), other: () => hk, conf: { url: 'ws://localhost:8194/mqtt', user: 'u', pass: 'pw', topic: 't' }, Socket: WebSocket });
  A.set({ hz: 9.5 }); await until(() => A.slow, 3000, '慢'); assert.equal(A.on, false); assert.equal(A.ready(), false);
  const B = make(2, 8194); B.r.set({ hz: 9.5 }); await until(() => B.r.ready(), 3000, '乙'); B.r.send(S); await sleep(60); assert.ok(!people.get(2).near, '慢的时候不听');
  hk = 500; await until(() => A.on && A.ready(), 5000, '又用上'); B.r.send(S); await until(() => people.get(2).near, 1000, '听到'); A.close(); B.r.close(); await b.stop();
});

test('密码不对:不狂试', async () => { const b = broker(8192), A = make(1, 8192, 'bad'); A.r.set({ hz: 9 }); await sleep(1500); assert.equal(b.log.tries, 1); assert.equal(A.r.on, false); A.r.close(); await b.stop(); });

test('服务器:新网页才给地址,一个人不开,两个人开,走了就关;老网页没有', async () => {
  const s = await start({ data: tmp('near'), assets: await tinyCampus(tmp('na')), port: 8193, env: { RELAY_URL: 'wss://relay.example.com:8084/mqtt', RELAY_USER: 'u', RELAY_PASS: 'secret-pw' } });
  try {
    const join = (m) => new Promise((ok, no) => { const ws = new WebSocket('ws://localhost:8193/ws'), msg = []; ws.on('error', no); ws.on('open', () => ws.send(JSON.stringify({ t: 'join', v: 1, name: '', ...m }))); ws.on('message', (d, bin) => { if (bin) return; const j = JSON.parse(d); msg.push(j); if (j.t === 'welcome') ok({ ws, msg, hi: j }); }); });
    const page = await fetch('http://localhost:8193/'); assert.match(page.headers.get('content-security-policy'), /connect-src[^;]*wss:\/\/relay\.example\.com:8084/); assert.ok(!(await page.text()).includes('secret-pw')); assert.equal((await fetch('http://localhost:8193/relay.js')).status, 200);
    const old = await join({}); assert.equal(old.hi.near, undefined); const a = await join({ m: 2, near: 1 }); assert.equal(a.hi.near.pass, 'secret-pw'); assert.match(a.hi.near.topic, /^wh6\/[0-9a-f]{24}$/); await sleep(300); assert.equal(a.msg.filter((m) => m.t === 'near').at(-1).hz, 0);
    const b = await join({ m: 2, near: 1 }); await until(() => a.msg.at(-1).t === 'near' && a.msg.at(-1).hz === 9.5, 2000, '开'); assert.equal(b.hi.near.topic, a.hi.near.topic); assert.ok(!old.msg.some((m) => m.t === 'near'));
    b.ws.close(); await until(() => a.msg.filter((m) => m.t === 'near').at(-1).hz === 0, 3000, '关'); a.ws.close(); old.ws.close();
  } finally { await s.stop(); }
});

test('人多了发慢,再多就停,总量不超', async () => { const { rate, hzOf } = await import('../server/relay.js'); for (let n = 2; n < 40; n++) { const h = hzOf(n, rate(new Map([['a', n]]))); assert.ok(h * n * n <= 905, `${n}人 ${h}`); assert.ok(h === 0 || h >= 5); } assert.equal(hzOf(8, rate(new Map([['a', 8]]))), 9.5); assert.equal(hzOf(20, rate(new Map([['a', 20]]))), 0); });
