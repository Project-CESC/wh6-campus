import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const tmp = (n) => fs.mkdtempSync(path.join(os.tmpdir(), `wh6-${n}-`));
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function until(fn, ms = 20000, what = '条件') {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`等不到:${what}`); await sleep(50); }
}

export async function start({ data, assets, port, env = {}, ready = true }) {
  const child = spawn(process.execPath, ['server/server.js'], { cwd: ROOT, env: { ...process.env, DATA_DIR: data, ASSETS_DIR: assets, PORT: port, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  const s = { child, port, data, assets, log: '', base: `http://localhost:${port}`, stop: () => new Promise((r) => { if (child.exitCode !== null) return r(); child.on('exit', r); child.kill('SIGTERM'); }) };
  process.on('exit', () => child.kill('SIGKILL'));
  child.stdout.on('data', (d) => { s.log += d; });
  child.stderr.on('data', (d) => { s.log += d; });
  await until(async () => { if (child.exitCode !== null) throw new Error(s.log); try { const h = await (await fetch(`${s.base}/healthz`)).json(); return !ready || h.ready; } catch { return false; } }, 60000, `启动\n${s.log}`);
  s.owner = /\s([0-9a-z]{4}-[0-9a-z]{4}-[0-9a-z]{4})\s/.exec(s.log)?.[1];
  // 用某个码说话
  s.as = (code, ip) => async (url, body, headers = {}) => {
    const raw = body instanceof Uint8Array;
    const res = await fetch(s.base + url, { method: body ? 'POST' : 'GET', headers: { 'x-invite': code, ...(ip && { 'x-forwarded-for': ip }), ...(body && { 'Content-Type': raw ? 'model/gltf-binary' : 'application/json' }), ...headers }, body: body && (raw ? body : JSON.stringify(body)) });
    const type = res.headers.get('content-type') || '';
    return { status: res.status, headers: res.headers, data: type.includes('json') ? await res.json() : new Uint8Array(await res.arrayBuffer()) };
  };
  return s;
}
export function unpack(d) { // 位置包,写法见 server.js
  const p = [];
  for (let i = 0; i + 8 <= d.length; i += 8) p.push([d.readUInt16LE(i), d.readUInt16LE(i + 2) / 100 - 200, d.readUInt16LE(i + 4) / 100 - 50, d[i + 6] / 256 * Math.PI * 2, d[i + 7] / 20]);
  return { t: 's', p };
}
export function join(s, code, headers = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://localhost:${s.port}/ws`, { headers });
    const c = { ws, got: [], of: (t) => c.got.filter((m) => m.t === t), send: (o) => ws.send(JSON.stringify(o)), bytes: 0 };
    ws.on('open', () => c.send({ t: 'join', code }));
    ws.on('message', (d, bin) => { c.bytes += d.length; const m = bin ? unpack(d) : JSON.parse(d); c.got.push(m); if (m.t === 'welcome') { c.hello = m; resolve(c); } if (m.t === 'denied') reject(new Error(m.why)); });
    ws.on('close', (code) => { c.closed = code; });
    ws.on('error', reject);
  });
}
