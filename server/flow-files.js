// 拆开的校园放在哪、什么时候清。和 flow.js 分开,免得网站本身也要装着处理图片的库
import fs from 'node:fs';
import path from 'node:path';

export const FLOW = 4; // 改了拆法就加一,旧的自动重做

// 换过校园以后,三天没人用的旧包清掉
export function tidy(dir, manifests) {
  const used = new Set(manifests.flatMap((m) => [...(m.frame || []), ...(m.packs || []), m.sky, m.ao].filter(Boolean).map((p) => p.n)));
  for (const f of fs.readdirSync(dir)) { const p = path.join(dir, f); if (!used.has(f) && Date.now() - fs.statSync(p).mtimeMs > 3 * 864e5) fs.rmSync(p, { force: true }); }
}
