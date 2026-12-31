// 来过的访客。进场时给他的浏览器一把随机钥匙(cookie,网页代码读不到),这里只存指纹;站长点了授权,拿着这把钥匙的浏览器就能直接登录。
// 只认钥匙,不认名字:名字谁都能起。换码、停用之后,授权跟着失效。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { jsonFile, nowText, Oops } from './store.js';
import { nameKey } from './visitors.js';

const NAME = 'wh6v', MAX = 500, MOST = 100; // MOST:开一次“全部放行”最多自动收这么多人,满了自己关上
const nameless = (n) => /^访客\d*$/.test(n);
const hash = (t) => crypto.createHash('sha256').update(t).digest('hex');
const cookie = (v, age, secure) => `${NAME}=${v}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secure ? '; Secure' : ''}`;
const tokenOf = (req) => /(?:^|;\s*)wh6v=([\w-]{43})(?:;|$)/.exec(req.headers.cookie || '')?.[1];

export function openGuests(dataDir, users) {
  const { data, save } = jsonFile(path.join(dataDir, 'guests.json'), { seq: 0, list: [], old: null });
  let timer = null;
  const soon = () => { timer ??= setTimeout(() => { timer = null; save(); }, 1000).unref(); };
  if (!data.old) { data.old = fromLog(path.join(dataDir, 'log')); save(); }
  const byToken = (t) => { const h = t && hash(t); return h ? data.list.find((g) => g.hash === h) : null; };
  const member = (g) => { const u = g?.user && users.byId(g.user); return u && users.mark(u.id) === g.mark ? u : null; };
  // 点过“退出”的浏览器:钥匙留着,只是不自动登录。再填原来的名字就还是原来那个人,填别的名字算换了个人
  const same = (g, name) => { const u = member(g), k = nameKey(name); return u && k && [u.name, u.show, g.name, g.said].some((n) => n && nameKey(n) === k) ? u : null; };
  const opened = () => { const o = data.open; if (o && (Date.now() > o.until || o.n >= MOST)) { data.open = null; save(); } return data.open || null; };
  const bind = (g, made) => { g.user = made.user.id; g.mark = users.mark(made.user.id); };
  // 全部放行开着的时候,起了名字的访客直接变成成员。重名就在后面加个数
  function auto(g) {
    const o = opened(); if (!o || g.user || g.hidden || nameless(g.name)) return null;
    for (let i = 1; i < 50; i++) {
      const name = i === 1 ? g.name : `${[...g.name].slice(0, 12 - String(i).length).join('')}${i}`;
      try { const made = users.add(name, o.role); bind(g, made); o.n++; save(); return made.user; } catch (e) { if (e.status !== 409) return null; }
    }
    return null;
  }
  return {
    auto, nameless,
    // 放行期间在门口起个名字就算成员。没有钥匙的先发一把
    join(req, name, secure) {
      const old = byToken(tokenOf(req)), mine = member(old) && (!old.out || same(old, name));
      if (mine) { if (old.out) { delete old.out; save(); } return { user: member(old), set: [] }; }
      if (!opened()) throw new Oops(403, '放行刚刚关上了,要邀请码才行');
      let t = old?.out ? null : tokenOf(req), set = []; if (!t) { t = crypto.randomBytes(32).toString('base64url'); set = [cookie(t, 365 * 86400, secure)]; }
      const g = this.came(t, name, name), u = auto(g); if (!u) throw new Oops(403, '这次放行的名额满了,跟站长说一声'); return { user: u, set, fresh: true };
    },
    opening: () => { const o = opened(); return o && { until: nowText(new Date(o.until)), role: o.role, n: o.n, max: MOST }; },
    // 开:来过的(认得出浏览器的)当场全收进来,返回收了谁
    open(role, days) {
      if (!['editor', 'guest'].includes(role)) throw new Oops(400, '只能放行成“共建”或“只逛和批注”');
      if (![1, 3, 7].includes(days)) throw new Oops(400, '只能开 1 天、3 天或 7 天');
      data.open = { until: Date.now() + days * 864e5, role, n: 0 }; save();
      return data.list.filter((g) => auto(g)).map((g) => g.id);
    },
    shut() { data.open = null; save(); },
    // 联机握手时调:没有钥匙就发一把
    greet(req, headers, secure) { req.guest = tokenOf(req); if (!req.guest) { req.guest = crypto.randomBytes(32).toString('base64url'); headers.push(`Set-Cookie: ${cookie(req.guest, 365 * 86400, secure)}`); } },
    came(token, name, said) {
      if (!token) return null;
      let g = byToken(token); if (g?.out) { if (!same(g, said)) return null; delete g.out; } const now = Date.now();
      if (!g) { g = { id: `V${++data.seq}`, hash: hash(token), first: now, times: 0 }; data.list.push(g); }
      Object.assign(g, { ...(!member(g) && { name, said }), last: now, times: g.times + 1 });
      if (data.list.length > MAX) { const drop = data.list.filter((x) => !x.user && x !== g).sort((a, b) => a.last - b.last)[0]; if (drop) data.list.splice(data.list.indexOf(drop), 1); }
      soon(); return g;
    },
    granted: (g) => !!member(g),
    claim: (req) => { const g = byToken(tokenOf(req)); return g?.out ? null : member(g); },
    leave(req) { const g = byToken(tokenOf(req)); if (member(g)) { g.out = true; save(); } },
    list(online) {
      const here = data.list.filter((g) => !g.user && !g.hidden).sort((a, b) => b.last - a.last), known = new Set(data.list.map((g) => nameKey(g.name)));
      return [...here.map((g) => ({ id: g.id, name: g.name, last: nowText(new Date(g.last)), times: g.times, online: online.has(g.id) })),
        ...data.old.filter((o) => !o.hidden && !known.has(nameKey(o.name))).map((o) => ({ id: o.id, name: o.name, last: nowText(new Date(o.last)), times: o.times, old: true }))];
    },
    grant(id, name, role) {
      const g = data.list.find((x) => x.id === id), o = g ? null : data.old.find((x) => x.id === id);
      if (!g && !o) throw new Oops(404, '没有这个访客');
      if (g && member(g)) throw new Oops(409, '已经授权过了');
      if (!['editor', 'guest'].includes(role)) throw new Oops(400, '只能授权成“共建”或“只逛和批注”');
      const made = users.add(name, role);
      if (g) bind(g, made); else o.hidden = true;
      save(); return { ...made, old: !!o };
    },
    hide(id) { const g = data.list.find((x) => x.id === id) || data.old.find((x) => x.id === id); if (!g) throw new Oops(404, '没有这个访客'); g.hidden = true; save(); },
  };
}
// 有这个功能之前来过的人:日志里只有名字。只整理一次
function fromLog(dir) {
  const seen = new Map();
  let files = []; try { files = fs.readdirSync(dir).filter((f) => /^\d{4}-\d\d\.jsonl$/.test(f)).sort(); } catch {}
  for (const f of files) for (const line of fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) {
    let r; try { r = JSON.parse(line); } catch { continue; }
    if (r?.act !== 'in' || !/^v\d+$/.test(r.by) || typeof r.name !== 'string') continue;
    const name = r.name.replace(/^访客 /, ''), k = nameKey(name); if (!k || /^访客\d+$/.test(name)) continue;
    const o = seen.get(k) || { name, times: 0 }; o.times++; o.last = Date.parse(r.at) || 0; seen.set(k, o);
  }
  return [...seen.values()].sort((a, b) => b.last - a.last).slice(0, 200).map((o, i) => ({ id: `L${i + 1}`, ...o }));
}
