// 网页那一头(public/fast.js):服务器没声音了要自己发现;只有 UDP 活着、WebSocket 断了也要发现
import test from 'node:test';
import assert from 'node:assert/strict';
import { createFast } from '../public/fast.js';
import { sleep } from './helpers.js';
globalThis.location ??= { search: '' };
test('WebSocket 没回音就报断;有回音就一直好好的', async () => {
  let dead = 0, sent = 0; const mute = { readyState: 1, bufferedAmount: 0, send: () => { sent++; } };
  createFast({ sock: mute, signal() {}, got() {}, dead: () => { dead++; }, patience: 2 }); await sleep(4300); assert.equal(dead, 1); assert.ok(sent >= 3); const was = sent; await sleep(1200); assert.equal(sent, was, '断了就不再发');
  let fine = 0, lane; const good = { readyState: 1, bufferedAmount: 0, send: (b) => { const d = new DataView(b), r = new DataView(new ArrayBuffer(17)); r.setUint8(0, 3); r.setFloat64(1, d.getFloat64(1, true), true); r.setFloat64(9, performance.now() + 777, true); setTimeout(() => lane.read(r.buffer), 30); } };
  lane = createFast({ sock: good, signal() {}, got() {}, dead: () => { fine++; }, patience: 2 }); await sleep(4300); assert.equal(fine, 0); assert.ok(lane.clock.ready && lane.clock.rtt < 80); assert.ok(Math.abs(lane.clock.now(0) - 777) < 30); lane.close();
});
