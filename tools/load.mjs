// 压力测试:一群假同学同时在校园里走。
// 用法: node tools/load.mjs <地址> <站长码> <人数> [秒] [在走动的比例 0-1]
// 会在那台服务器上建一批叫“测试1、测试2……”的成员,测完停用。别对着正有人玩的网站跑。
import { execSync } from 'node:child_process';
import WebSocket from 'ws';
import { unpack } from '../test/helpers.js';

const [base, owner, count = '32', secs = '15', busy = '1'] = process.argv.slice(2);
const N = Number(count), T = Number(secs) * 1000;
const api = async (url, body) => {
  const r = await fetch(base + url, { method: body ? 'POST' : 'GET', headers: { 'x-invite': owner, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  return r.json();
};
const tag = Math.random().toString(36).slice(2, 5);
const codes = [];
while (codes.length < N) {
  const names = Array.from({ length: Math.min(60, N - codes.length) }, (_, i) => `测${tag}${codes.length + i}`);
  codes.push(...(await api('/api/users', { names, role: 'guest' })).made.map((x) => x.code));
}
const pid = Number(process.env.SERVER_PID || 0); // 在同一台机器上测时填网站的进程号,才量得到内存和 CPU
const usage = () => {
  if (!pid) return { cpu: 0, mb: 0 };
  const st = execSync(`cat /proc/${pid}/stat`).toString().split(') ')[1].split(' ');
  return { cpu: (Number(st[11]) + Number(st[12])) / 100, mb: Number(execSync(`ps -o rss= -p ${pid}`)) / 1024 };
};
const list = [];
let msgs = 0;
await Promise.all(codes.map((code, i) => new Promise((ok, no) => setTimeout(() => {
  const ws = new WebSocket(`${base.replace('http', 'ws')}/ws`);
  const p = { ws, x: (i % 10) * 8 - 40, y: 100 + Math.floor(i / 10) * 5, k: i, last: 0 };
  ws.on('open', () => ws.send(JSON.stringify({ t: 'join', code })));
  ws.on('message', (d, bin) => { msgs++; const m = bin ? unpack(d) : JSON.parse(d); if (m.t === 'welcome') { p.id = m.id; list.push(p); ok(); } else if (m.t === 'denied') no(new Error(m.why)); else if (m.t === 's' && p.ping && m.p.some((r) => r[0] === p.id && Math.abs(r[1] - p.ping.x) < 0.006)) { p.lag = performance.now() - p.ping.at; p.ping = null; lags.push(p.lag); } });
  ws.on('error', no);
}, i * 15))));
const lags = [];
const bytes = () => list.reduce((a, p) => a + p.ws._socket.bytesRead, 0);
const walk = setInterval(() => {
  for (const p of list) {
    if (p.k >= N * Number(busy)) continue;
    p.x += Math.sin(Date.now() / 3000 + p.k) * 0.15; p.y += Math.cos(Date.now() / 3000 + p.k) * 0.15;
    const x = +p.x.toFixed(2);
    if (!p.ping && Math.random() < 0.02) p.ping = { x, at: performance.now() };
    p.ws.send(JSON.stringify({ t: 'state', x, y: +p.y.toFixed(2), a: 1.234, v: 1.9 }));
  }
}, 100);
await new Promise((r) => setTimeout(r, 1500));
const a = usage(), b0 = bytes(), m0 = msgs, t0 = performance.now();
let peak = 0;
const watch = setInterval(() => { peak = Math.max(peak, usage().mb); }, 1000);
await new Promise((r) => setTimeout(r, T));
const z = usage(), dt = (performance.now() - t0) / 1000;
clearInterval(watch); clearInterval(walk);
const wire = (bytes() - b0) + (msgs - m0) * 80; // 每条消息再算上 TCP、IP、TLS 的壳
lags.sort((x, y) => x - y);
console.log(JSON.stringify({ 人数: N, 走动的: Math.round(N * Number(busy)), 出口Mbps: +(wire * 8 / dt / 1e6).toFixed(2), 每人KBps: +(wire / dt / N / 1000).toFixed(1), CPU占一核的: `${((z.cpu - a.cpu) / dt * 100).toFixed(0)}%`, 内存MB: Math.round(peak), 延迟中位ms: Math.round(lags[lags.length >> 1] || 0), 延迟95ms: Math.round(lags[Math.floor(lags.length * 0.95)] || 0) }));
for (const p of list) p.ws.close();
const { users } = await api('/api/users');
for (const u of users.filter((x) => x.name.startsWith(`测${tag}`))) await api(`/api/users/${u.id}`, { disabled: true });
process.exit(0);
