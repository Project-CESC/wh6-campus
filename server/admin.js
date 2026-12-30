// 命令行小工具:node server/admin.js <命令>
//   owner-code            给站长重发一个码(旧码作废)
//   add <名字> [editor|guest|owner]   加一个人
//   list                  列出成员
//   import-notes <目录>    把原来电脑上 notes/ 里的批注和改动搬进来(先停网站)
//   export-scripts <目录>  把已经收下的脚本拿出来,交给隔离环境去重建模型
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openUsers, ROLES } from './users.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'));
const [, , cmd, a, b] = process.argv;
fs.mkdirSync(DATA, { recursive: true });
const users = openUsers(DATA);
const owner = () => users.owners()[0] || users.add('站长', 'owner').user;

if (cmd === 'owner-code') console.log(`站长码(只显示这一次): ${users.recode(owner().id).code}`);
else if (cmd === 'add') { const r = users.add(a, b || 'editor'); console.log(`${r.user.name}(${ROLES[r.user.role]}): ${r.code}`); }
else if (cmd === 'list') for (const u of users.list()) console.log(`${u.id}\t${u.name}\t${ROLES[u.role]}${u.disabled ? '\t已停用' : ''}`);
else if (cmd === 'import-notes') {
  const { openRecords } = await import('./records.js');
  const none = () => {};
  console.log(`搬进来 ${openRecords({ dataDir: DATA, log: none, emit: { all: none, user: none, owners: none } }).importOld(owner(), path.resolve(a))} 条`);
} else if (cmd === 'export-scripts') {
  const { items } = JSON.parse(fs.readFileSync(path.join(DATA, 'models.json'), 'utf8'));
  let n = 0;
  for (const m of items.filter((x) => x.type === 'script' && x.status === 'approved')) {
    const from = path.join(DATA, 'scripts', `s${m.id}`), to = path.join(path.resolve(a), `s${m.id}-${m.part}`);
    fs.mkdirSync(to, { recursive: true });
    for (const f of fs.readdirSync(from)) fs.copyFileSync(path.join(from, f), path.join(to, f));
    fs.writeFileSync(path.join(to, '说明.md'), `# ${m.part} · ${m.name}\n\n${m.text}\n\n改动:${m.changes.map((c) => `${c.name} +${c.add} -${c.del}`).join(',')}\n\n要留心的行:\n${m.risky.map((r) => `- \`${r}\``).join('\n') || '- 没有'}\n`);
    n++;
  }
  console.log(`拿出 ${n} 份。这些是别人写的代码,别在自己电脑或服务器上直接运行。`);
} else console.log('用法见 server/admin.js 开头的说明');
