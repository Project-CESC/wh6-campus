// 联机走路:服务器有人动就马上转发,画面断包时会往前推
import test from 'node:test';
import assert from 'node:assert/strict';
import { heard, guess } from '../public/moves.js';

const fresh = () => ({ tx: 0, ty: 0, ta: 0, v: 0, vx: 0, vy: 0, at: 0 });

test('走着的往前推,停下就停在原地', () => {
  const o = fresh();
  heard(o, 0.1, 0, 0, 2, 1000);
  assert.ok(Math.abs(guess(o, 1000).x - 0.3) < 1e-9);
  assert.ok(Math.abs(guess(o, 1200).x - 0.7) < 1e-9);
  assert.ok(Math.abs(guess(o, 1800).x - 1.0) < 1e-9, '最多推 0.45 秒');
  assert.deepEqual(guess(o, 2000), { x: 0.1, y: 0, v: 0 }, '太久没消息就回到最后的位置,腿也停');
  heard(o, 0.2, 0, 0, 0, 2100);
  assert.deepEqual(guess(o, 2150), { x: 0.2, y: 0, v: 0 });
});

test('顶着墙和一下跳很远的不推', () => {
  const o = fresh();
  heard(o, 0, 0, 1, 2, 1000); assert.equal(guess(o, 1100).x, 0);
  heard(o, 50, 0, 1, 2, 1100); assert.equal(guess(o, 1200).x, 50);
});
