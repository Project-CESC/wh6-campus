// 接 AI 的说明:命令顺序对,给 AI 的话里网址和码都填好了
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { SETUP } from '../public/workshop.js';

test('直接发给 AI 的话:网址、码、接线员地址都在', () => {
  const t = SETUP('https://example.com/mcp', 'ai-xxxx');
  assert.match(t, /网址:https:\/\/example\.com\/mcp\n/); assert.match(t, /Authorization: Bearer ai-xxxx/); assert.match(t, /https:\/\/example\.com\/wh6-mcp\.mjs/);
});
test('Claude Code 的命令:--header 在名字和网址后面', () => {
  const line = fs.readFileSync(new URL('../public/workshop.js', import.meta.url), 'utf8').split('\n').find((l) => l.includes('claude mcp add'));
  assert.ok(line.indexOf(' wh6 ') < line.indexOf('--header') && line.indexOf(' wh6 ') > 0);
});
