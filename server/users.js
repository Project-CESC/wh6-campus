// 每人一个码。文件里只存码的指纹,码本身只在发的时候显示一次。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { jsonFile, clean, Oops } from './store.js';

const ABC = '23456789abcdefghjkmnpqrstuvwxyz'; // 去掉容易看错的 0 1 i l o
export const ROLES = { owner: '站长', editor: '共建', guest: '只逛和批注' };
const newCode = () => Array.from({ length: 12 }, () => ABC[crypto.randomInt(ABC.length)]).join('').replace(/(.{4})(?=.)/g, '$1-');
const digest = (code) => crypto.createHash('sha256').update(String(code).toLowerCase().replace(/[^a-z0-9]/g, '')).digest('hex');

export function openUsers(dataDir) {
  const file = path.join(dataDir, 'users.json');
  const stamp = () => { try { return fs.statSync(file).mtimeMs; } catch { return 0; } };
  let mtime = stamp(), db = jsonFile(file, { seq: 0, users: [] }), data = db.data;
  const byHash = new Map();
  // AI 用的码单独发:算在本人名下,但永远没有站长的权限,交上来的都要审
  const agentOf = (u) => ({ id: u.id, name: `${u.name}的AI`, role: u.role === 'guest' ? 'guest' : 'editor', agent: true });
  const index = () => {
    byHash.clear();
    for (const u of data.users) {
      if (u.disabled) continue;
      byHash.set(u.hash, u);
      if (u.agentHash) byHash.set(u.agentHash, agentOf(u));
    }
  };
  const save = () => { db.save(); mtime = stamp(); };
  // 命令行工具(admin.js)改过文件就重新读一遍
  const fresh = () => { const t = stamp(); if (t !== mtime) { mtime = t; db = jsonFile(file, { seq: 0, users: [] }); data = db.data; index(); } };
  index();
  const seen = new Map(); // id -> 最近一次来的时间,只放内存

  function add(name, role = 'editor') {
    fresh();
    name = clean(name, 12).replace(/[<>]/g, '');
    if (!name) throw new Oops(400, '名字不能空着');
    if (!ROLES[role]) throw new Oops(400, '没有这种身份');
    if (data.users.filter((u) => !u.disabled).length >= 500) throw new Oops(507, '成员太多了');
    if (data.users.some((u) => u.name === name && !u.disabled)) throw new Oops(409, `已经有人叫“${name}”了,换个名字好认`);
    const code = newCode();
    const user = { id: `u${++data.seq}`, name, role, hash: digest(code), at: Date.now() };
    data.users.push(user);
    save(); index();
    return { user, code };
  }
  function get(id) {
    fresh();
    const u = data.users.find((x) => x.id === id);
    if (!u) throw new Oops(404, '没有这个人');
    return u;
  }
  const owners = () => data.users.filter((u) => u.role === 'owner' && !u.disabled);
  return {
    add,
    find: (code) => { fresh(); const u = code ? byHash.get(digest(code)) : null; if (u) seen.set(u.id, Date.now()); return u || null; },
    agentCode(id, off) { const u = get(id), code = off ? '' : `ai-${newCode()}`; if (off) delete u.agentHash; else u.agentHash = digest(code); save(); index(); return { code }; },
    mark: (id) => { fresh(); const u = data.users.find((x) => x.id === id); return u && !u.disabled ? u.hash.slice(0, 16) : ''; },
    byId: (id) => { fresh(); const u = data.users.find((x) => x.id === id && !x.disabled); if (u) seen.set(id, Date.now()); return u || null; },
    hasAgent: (id) => !!data.users.find((x) => x.id === id)?.agentHash,
    names: () => { fresh(); return data.users.filter((u) => !u.disabled).flatMap((u) => [u.name, u.show]).filter(Boolean); },
    // 给没有码的人看的名字。不设就只显示“同学”
    setShow(id, name) { const u = get(id); if (name) u.show = name; else delete u.show; save(); index(); return u; },
    alive: (id) => data.users.some((u) => u.id === id && !u.disabled),
    owners,
    list: () => data.users.map(({ id, name, role, at, disabled, agentHash, show }) => ({ id, name, role, at, ...(show && { show }), agent: !!agentHash, disabled: !!disabled, seen: seen.get(id) || 0 })),
    recode(id) { const u = get(id), code = newCode(); u.hash = digest(code); delete u.agentHash; delete u.disabled; save(); index(); return { user: u, code }; },
    update(id, { role, disabled }) {
      const u = get(id);
      const losing = u.role === 'owner' && ((role && role !== 'owner') || disabled);
      if (losing && owners().length < 2) throw new Oops(409, '至少要留一个站长');
      if (role) { if (!ROLES[role]) throw new Oops(400, '没有这种身份'); u.role = role; }
      if (disabled !== undefined) u.disabled = !!disabled;
      save(); index();
      return u;
    },
  };
}
