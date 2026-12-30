// 数据落盘。每个文件先写临时文件再改名,断电也不会写坏一半;文件坏了就停下,不覆盖。
import fs from 'node:fs';
import path from 'node:path';

export function writeAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  const fd = fs.openSync(tmp, 'w', 0o640);
  try { fs.writeFileSync(fd, data); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(tmp, file);
}

export function jsonFile(file, init) {
  let data = init;
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) {
    if (e.code !== 'ENOENT') throw new Error(`${file} 读不出来,先别覆盖它,用备份恢复:${e.message}`);
  }
  return { data, save: () => writeAtomic(file, JSON.stringify(data)) };
}

// 谁在什么时候做了什么。按月分文件,一行一条,留 200 天(网络日志至少要留六个月)
export function journal(dir) {
  const tidy = () => {
    try {
      for (const f of fs.readdirSync(dir)) {
        if (/^\d{4}-\d\d\.jsonl$/.test(f) && Date.now() - fs.statSync(path.join(dir, f)).mtimeMs > 200 * 864e5) fs.unlinkSync(path.join(dir, f));
      }
    } catch {}
  };
  fs.mkdirSync(dir, { recursive: true });
  tidy();
  setInterval(tidy, 864e5).unref();
  return (act, user, more = {}) => {
    const at = new Date().toISOString();
    fs.appendFile(path.join(dir, `${at.slice(0, 7)}.jsonl`), `${JSON.stringify({ at, act, by: user?.id, name: user?.name, ...more })}\n`, () => {});
  };
}

export const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, n);
export const nowText = (d = new Date()) => new Date(d.getTime() + 8 * 36e5).toISOString().slice(0, 16).replace('T', ' '); // 北京时间
export class Oops extends Error { constructor(status, message, more) { super(message); this.status = status; this.more = more; } }
