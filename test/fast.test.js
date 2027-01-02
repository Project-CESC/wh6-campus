// 第二版走位:写法、对钟、快车道真的接得通、断了能回 WebSocket、老网页照常
import test from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { RTCPeerConnection } from 'werift';
import { start, tmp, until, unpack, sleep } from './helpers.js';
import { tinyCampus } from './fixture.js';
import * as M from '../public/moves2.js';

const S = { x: 12.34, y: -5.67, a: 1, dir: -2, goal: 4.6, v: 3.2, w: -1.5, at: 123456 };
const close = (a, b, e, m) => assert.ok(Math.abs(a - b) <= e, `${m}: ${a} ${b}`);
test('打包再拆开,数都对得上', () => {
  const u = M.readUp(new DataView(M.packUp(S, 7))); assert.equal(u.seq, 7); assert.equal(u.at, 123456);
  for (const [k, e] of [['x', .006], ['y', .006], ['a', .02], ['dir', .02], ['goal', .03], ['v', .03], ['w', .04]]) close(u[k], S[k], e, k);
  let n = 0; assert.ok(M.readDown(new DataView(M.packDown([{ id: 9, ...S }], 123556)), (id, s) => { n++; assert.equal(id, 9); close(s.at, 123456, 2, 'at'); close(s.x, S.x, .006, 'x'); close(s.w, S.w, .04, 'w'); })); assert.equal(n, 1);
  assert.equal(M.readUp(new DataView(new ArrayBuffer(5))), null);
});
test('对钟:取最快那次,抖动带不偏', () => { const c = M.makeClock(); c.add(0, 5100, 200); c.add(1000, 6400, 1800); close(c.now(2000), 7000, 1, 'now'); assert.equal(c.rtt, 200); });
test('迟到的旧消息不要;太久没消息就停住,不弹回去', () => {
  const o = M.spawn(0, 0, 0), s = { ...S, x: 0, y: 0, dir: 0, goal: 2, v: 2, w: 0, at: 1000 }; M.heard2(o, s, 1000); assert.equal(M.heard2(o, { ...s, at: 900 }, 1010), false);
  let far = 0; for (let t = 1000; t < 4000; t += 16) { M.draw(o, t, .016); assert.ok(o.x >= far - 1e-6); far = o.x; } assert.equal(o.v, 0); assert.ok(far < 1);
});

test('只去敲公网地址的门', async () => {
  const { fine } = await import('../server/fast.js'), c = (ip, port = 50000, proto = 'udp', typ = 'srflx') => fine({ candidate: `candidate:1 1 ${proto} 123 ${ip} ${port} typ ${typ}` });
  assert.ok(c('114.114.114.114')); for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.1.1', '172.20.0.1', '169.254.169.254', '100.100.100.200', '224.0.0.1', '0.0.0.0', '198.18.0.5', '999.1.1.1', 'abc.local', '::1']) assert.ok(!c(ip), ip);
  assert.ok(!c('114.114.114.114', 53)); assert.ok(!c('114.114.114.114', 50000, 'tcp')); assert.ok(!c('114.114.114.114', 50000, 'udp', 'relay')); assert.ok(!fine(5));
});

const s = await start({ data: tmp('fast'), assets: await tinyCampus(tmp('fa')), port: 8177, env: { STUN: '', FAST_LAN: '1' } });
test.after(() => s.stop());
const visitor = (m) => new Promise((ok, no) => { const ws = new WebSocket('ws://localhost:8177/ws'), c = { ws, bin: [], msg: [] }; ws.on('open', () => ws.send(JSON.stringify({ t: 'join', v: 1, name: '', ...(m && { m }) }))); ws.on('error', no); ws.on('message', (d, b) => { if (b) return c.bin.push(Buffer.from(d)); const j = JSON.parse(d); c.msg.push(j); if (j.t === 'welcome') { c.id = j.id; ok(c); } if (j.t === 'denied') no(new Error(j.why)); }); });
const view = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength), where = (l, id) => { let r = null; for (const b of l) M.readDown(view(b), (i, x) => { if (i === id) r = x; }); return r; };

test('新老网页混着连,互相看得见;快车道接通后走 UDP,断了回 WebSocket', async () => {
  const old = await visitor(), a = await visitor(2), b = await visitor(2); await sleep(100);
  const ping = Buffer.alloc(9); ping[0] = 3; ping.writeDoubleLE(42.5, 1); b.ws.send(ping);
  const pong = await until(() => b.bin.find((x) => x[0] === 3), 3000, '对钟'); assert.equal(pong.readDoubleLE(1), 42.5); const server = pong.readDoubleLE(9);
  const say = (x, k) => Buffer.from(M.packUp({ ...S, x, y: 9, at: server + k }, 1));
  old.bin.length = b.bin.length = 0; a.ws.send(say(3, 1));
  await until(() => where(b.bin, a.id), 3000, '新网页收到'); close(where(b.bin, a.id).x, 3, .01, '新');
  await until(() => old.bin.some((d) => unpack(d).p.some((p) => p[0] === a.id && Math.abs(p[1] - 3) < .01)), 3000, '老网页收到');
  old.ws.send(JSON.stringify({ t: 'state', x: 5, y: 9, a: 0, v: 2 })); await until(() => Math.abs((where(b.bin, old.id)?.x ?? 0) - 5) < .01, 3000, '老发新收');
  // 快车道
  const pc = new RTCPeerConnection({ iceServers: [] }), dc = pc.createDataChannel('moves', { ordered: false, maxRetransmits: 0 }), udp = []; dc.onMessage.subscribe((d) => udp.push(Buffer.from(d)));
  pc.onIceCandidate.subscribe((c) => c?.candidate && b.ws.send(JSON.stringify({ t: 'rtc', c: { candidate: c.candidate } })));
  let n = 0, set = false; const feed = setInterval(async () => { while (n < b.msg.length) { const m = b.msg[n++]; if (m.t !== 'rtc') continue; if (m.sdp) { await pc.setRemoteDescription({ type: 'answer', sdp: m.sdp }); set = true; } else if (set) await pc.addIceCandidate(m.c).catch(() => {}); } }, 20);
  await pc.setLocalDescription(await pc.createOffer()); b.ws.send(JSON.stringify({ t: 'rtc', sdp: pc.localDescription.sdp }));
  const t0 = Date.now(); await until(() => dc.readyState === 'open', 15000, '快车道接通'); console.log('接通用了', Date.now() - t0, 'ms'); dc.send(ping); await until(() => udp.some((x) => x[0] === 3), 3000, 'UDP 对钟');
  b.bin.length = 0; a.ws.send(say(4, 500)); await until(() => where(udp, a.id)?.x > 3.9, 3000, '从 UDP 收到'); assert.equal(where(b.bin, a.id), null, '不重复发');
  dc.send(say(7, 600)); await until(() => Math.abs((where(a.bin, b.id)?.x ?? 0) - 7) < .01, 3000, '从 UDP 发出');
  await pc.close(); clearInterval(feed); await sleep(2700); a.ws.send(say(6, 3600)); await until(() => Math.abs((where(b.bin, a.id)?.x ?? 0) - 6) < .01, 3000, '回到 WebSocket');
  for (const bad of ['{"t":"rtc","sdp":"x"}', '{"t":"rtc","c":5}', Buffer.from([1, 2]), Buffer.alloc(17, 255)]) b.ws.send(bad); await sleep(200); assert.equal(b.ws.readyState, 1);
  for (const c of [old, a, b]) c.ws.close();
});

test('同学断线重连,旧的影子马上让位;别人冒用编号没用', async () => {
  const who = (was, v) => new Promise((ok, no) => { const ws = new WebSocket('ws://localhost:8177/ws'); ws.on('open', () => ws.send(JSON.stringify({ t: 'join', m: 2, was, ...(v ? { v: 1, name: '' } : { code: s.owner }) }))); ws.on('message', (d, b) => { if (b) return; const j = JSON.parse(d); if (j.t === 'welcome') ok({ ws, id: j.id, players: j.players }); if (j.t === 'denied') no(new Error(j.why)); }); });
  const a = await who(); let shut = false; a.ws.on('close', () => { shut = true; });
  const thief = await who(a.id, true); await sleep(100); assert.equal(shut, false);
  const b = await who(a.id); await until(() => shut, 2000, '旧的断开'); assert.ok(!b.players.some((p) => p.id === a.id)); b.ws.close(); thief.ws.close();
});
