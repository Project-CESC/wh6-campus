// 登录状态:输对码之后给浏览器一个随机的钥匙(cookie),网页代码读不到它,服务器只存指纹。
// 换码、停用之后,用旧码登录的那些立刻失效。
import path from 'node:path';
import crypto from 'node:crypto';
import { jsonFile } from './store.js';

const DAYS = 60, NAME = 'wh6';
const hash = (t) => crypto.createHash('sha256').update(t).digest('hex');
export function openSessions(dataDir, users) {
  const { data, save } = jsonFile(path.join(dataDir, 'sessions.json'), { list: {} });
  let dirty = false;
  const flush = () => { if (dirty) { dirty = false; save(); } };
  const tidy = () => { for (const [k, s] of Object.entries(data.list)) if (Date.now() - s.seen > DAYS * 864e5 || users.mark(s.u) !== s.mark) { delete data.list[k]; dirty = true; } flush(); };
  tidy(); setInterval(tidy, 36e5).unref();
  const tokenOf = (req) => /(?:^|;\s*)wh6=([\w-]{40,60})(?:;|$)/.exec(req.headers.cookie || '')?.[1];
  const cookie = (v, age, secure) => `${NAME}=${v}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secure ? '; Secure' : ''}`;
  return {
    find(req) {
      const t = tokenOf(req), s = t && data.list[hash(t)]; if (!s) return null;
      if (users.mark(s.u) !== s.mark) return null;
      if (Date.now() - s.seen > 36e5) { s.seen = Date.now(); dirty = true; }
      return users.byId(s.u);
    },
    open(user, secure) {
      const t = crypto.randomBytes(32).toString('base64url'), mine = Object.entries(data.list).filter(([, s]) => s.u === user.id).sort((a, b) => b[1].seen - a[1].seen);
      for (const [k] of mine.slice(9)) delete data.list[k]; // 一个人最多同时 10 台设备
      data.list[hash(t)] = { u: user.id, mark: users.mark(user.id), at: Date.now(), seen: Date.now() }; save();
      return cookie(t, DAYS * 86400, secure);
    },
    close(req, secure) { const t = tokenOf(req); if (t && data.list[hash(t)]) { delete data.list[hash(t)]; save(); } return cookie('', 0, secure); },
  };
}
