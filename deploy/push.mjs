// 在你自己的电脑上运行:把网站和场景文件打包,传到服务器装好。第一次安装和以后更新都用它。
//   node deploy/push.mjs root@服务器IP                      装上,或者升级(数据不动,升坏了自动退回)
//   node deploy/push.mjs --local                            先在自己电脑上试跑,不碰服务器。加 --lan 同一 Wi-Fi 的手机也能进
//   加 --campus D:\\wh6-campus   把电脑里的大天空图也捎上(只有新装时有用)
//   加 --model D:\\wh6-campus    不用包里自带的校园,用你自己重建的那套
//   加 --dry 只打包不上传。
// 用到系统自带的 tar、scp、ssh(Windows 10 以后都有)。密码由 ssh 自己问你,这个脚本碰不到。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Stop, bundled, pack, pickAssets } from './pack.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const val = (n) => (args.indexOf(n) >= 0 ? args[args.indexOf(n) + 1] : '');
const campusArg = val('--campus'), modelArg = val('--model');
const target = args.find((a, i) => !a.startsWith('--') && !['--campus', '--model'].includes(args[i - 1]));
const run = (cmd, a, opt = {}) => { const r = spawnSync(cmd, a, { stdio: 'inherit', ...opt }); if (r.error) throw new Stop(`找不到 ${cmd}`); if (r.status !== 0) throw new Stop(`${cmd} 没成功`); };

function main() {
  if (!flag('--local') && !flag('--dry') && !/^[\w.-]+@[\w.:-]+$/.test(target || '')) throw new Stop('写上服务器,比如 node deploy/push.mjs root@1.2.3.4');
  const campus = campusArg && path.resolve(campusArg);
  const pick = modelArg ? pickAssets(path.resolve(modelArg), ROOT, { force: flag('--force') }) : bundled(ROOT, campus);
  console.log(`校园用的是:${pick.how}`);

  if (flag('--local')) {
    const dir = path.join(ROOT, 'local-test');
    fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
    for (const [n, f] of Object.entries(pick.files)) fs.copyFileSync(f, path.join(dir, 'assets', n));
    if (!fs.existsSync(path.join(ROOT, 'node_modules/three'))) throw new Stop(`先在 ${ROOT} 里运行 npm ci`);
    console.log('试跑中,按 Ctrl+C 结束。数据在 local-test 文件夹,删掉就从头来。');
    run(process.execPath, ['server/server.js', ...(flag('--lan') ? ['--lan'] : [])], { cwd: ROOT, env: { ...process.env, DATA_DIR: path.join(dir, 'data'), ASSETS_DIR: path.join(dir, 'assets'), SOURCE_DIR: path.join(ROOT, 'source') } });
    return;
  }

  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'wh6-push-'));
  console.log('打包……');
  const files = pack({ root: ROOT, out, assets: pick.files, campus });
  for (const f of files) console.log(`  ${f}  ${(fs.statSync(path.join(out, f)).size / 1e6).toFixed(1)} MB`);
  if (flag('--dry')) { console.log(`打好了:${out}`); return; }

  const remote = `/tmp/wh6-push-${Date.now().toString(36)}`;
  console.log(`传到 ${target}。没配密钥的话,中间会问两三次密码……`);
  run('ssh', [target, `mkdir -m 700 ${remote}`]);
  run('scp', [...files, `${target}:${remote}/`], { cwd: out }); // 同样只给相对的英文名
  run('ssh', ['-t', target, `sudo bash ${remote}/install.sh`]);
}
try { main(); } catch (e) {
  if (!(e instanceof Stop)) throw e;
  console.error(`\n停下了:${e.message}`);
  process.exitCode = 1;
}
