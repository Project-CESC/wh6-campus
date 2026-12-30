#!/usr/bin/env node
// 接线员:给只认“本地命令”的 AI 软件用。它从标准输入收话,转给六中网站的 MCP,再把回话写到标准输出。
//   node wh6-mcp.mjs https://网站地址/mcp        AI 码放在环境变量 WH6_CODE 里
import readline from 'node:readline';

const url = process.argv[2], code = process.env.WH6_CODE;
if (!url || !code) { console.error('用法:WH6_CODE=你的AI码 node wh6-mcp.mjs https://网站地址/mcp'); process.exit(2); }
let version = '';
const enc = (v) => (/^[\x21-\x7e]+$/.test(v) ? v : `=?base64?${Buffer.from(v, 'utf8').toString('base64')}?=`);
const say = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
async function pass(m) {
  const own = m.params?._meta?.['io.modelcontextprotocol/protocolVersion'], v = own || version;
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${code}`, ...(v && { 'MCP-Protocol-Version': v }), ...(own && m.method && { 'Mcp-Method': m.method, ...(m.params?.name && { 'Mcp-Name': enc(m.params.name) }) }) };
  try {
    const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(m) }), text = await res.text();
    if (m.id === undefined) return;
    let r; try { r = JSON.parse(text); } catch { r = { jsonrpc: '2.0', id: m.id, error: { code: -32000, message: `网站返回 ${res.status}` } }; }
    if (m.method === 'initialize' && r.result?.protocolVersion) version = r.result.protocolVersion;
    say({ ...r, id: m.id });
  } catch (e) { if (m.id !== undefined) say({ jsonrpc: '2.0', id: m.id, error: { code: -32000, message: `连不上网站:${e.cause?.code || e.message}` } }); }
}
let line = Promise.resolve(), left = 0;
readline.createInterface({ input: process.stdin }).on('line', (l) => { let m; try { m = JSON.parse(l); } catch { return; } left++; const go = () => pass(m).finally(() => { left--; }); if (m.method === 'initialize') line = go(); else line.then(go); }).on('close', () => { const t = setInterval(() => { if (!left) { clearInterval(t); process.exit(0); } }, 50); });
