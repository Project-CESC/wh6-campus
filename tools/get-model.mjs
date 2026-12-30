// 把校园模型仓库里的 campus 和 source 抄到这里。模型仓库只有团队成员能下。
//   node tools/get-model.mjs [模型仓库的位置,默认 ../wh6-campus-model]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const from = path.resolve(process.argv[2] || path.join(ROOT, '../wh6-campus-model'));
for (const n of ['campus', 'source']) if (!fs.existsSync(path.join(from, n))) { console.error(`${from} 里没有 ${n}。先把模型仓库 clone 下来,放在这个仓库旁边`); process.exit(1); }
for (const n of ['campus', 'source']) {
  fs.mkdirSync(path.join(ROOT, n), { recursive: true });
  for (const f of fs.readdirSync(path.join(from, n))) { const x = path.join(from, n, f); if (fs.statSync(x).isFile()) fs.copyFileSync(x, path.join(ROOT, n, f)); }
}
console.log('校园模型放好了。试跑:node deploy/push.mjs --local');
