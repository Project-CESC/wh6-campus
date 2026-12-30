// 没有码的访客:能进主世界逛,能玩主世界入口里的玩法,别的一律要码。
// 能看到什么在这里定死(服务器这边挡,不靠网页藏按钮)。同学的名字、聊天、批注、没公开进主世界的东西,访客一概拿不到。
import { Oops } from './store.js';

const env = process.env;
export const OPEN = env.VISITORS !== 'off';
export const VISITOR = Object.freeze({ id: '', name: '访客', role: 'visitor', visitor: true });
export const NEED = '这一步要邀请码,跟站长要一个';
const GB = 1e9, IP_DAY = Number(env.VISITOR_IP_GB || 3) * GB, ALL_DAY = Number(env.VISITOR_DAY_GB || 15) * GB;
export const MAX_VISITORS = Number(env.MAX_VISITORS || 60), PER_IP = Number(env.VISITORS_PER_IP || 40);

// ---------------------------------------------------------------- 名字
// 人人都看得到,所以管严一点:一行、12 个字以内、只留看得见的普通字;不许冒充站长、同学,不许夹长串数字和网址(多半是拉人的)
export function tidyName(s) {
  const t = String(s ?? '').slice(0, 200).normalize('NFKC').replace(/\p{M}{2,}/gu, '').replace(/[^\p{L}\p{N}\p{M}\p{Emoji_Presentation} ._·\-~!?]/gu, ' ').replace(/\s+/g, ' ').trim();
  return [...t].slice(0, 12).join('').trim();
}
export const nameKey = (s) => String(s ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''); // 比重名时不看空格、标点、大小写
export const badName = (s) => { const k = nameKey(s); return !k || /站长|站長|管理员|管理員|客服|官方|admin|owner|^(同学|同學|访客|訪客)\d*$|\d{5,}|https?|www|微信|weixin|vx/.test(k); };
// 名字用不了就给默认的;和谁重了就在后面加个数
export function nameOf(raw, taken, id) {
  const t = tidyName(raw); if (badName(t)) return `访客${id}`;
  const used = new Set([...taken].map(nameKey)); let n = t;
  for (let i = 2; used.has(nameKey(n)); i++) n = `${[...t].slice(0, 12 - String(i).length).join('')}${i}`;
  return n;
}

// 访客能调的接口,只有看的,没有写的
const MAY = [/^\/api\/(scene|records|objects|stats|worlds)$/, /^\/api\/worlds\/(main|e:G\d+)\/play$/, /^\/api\/worlds\/e:G\d+\/board$/, /^\/api\/gates\/G\d+\/spot$/];
export const may = (url) => MAY.some((r) => r.test(url));
export const mayEnter = (world) => world === 'main' || /^e:G\d+$/.test(world);

// 同一个网络(IPv6 按前 64 位算)的用量。学校里几十个人共用一个出口,所以给得宽
export function net(ip) {
  const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(ip); if (v4) return v4[1];
  const [a, b = ''] = ip.split('::'), l = a.split(':').filter(Boolean), r = b.split(':').filter(Boolean);
  return [...l, ...Array(Math.max(0, 8 - l.length - r.length)).fill('0'), ...r].slice(0, 4).join(':');
}
const calls = new Map(), joins = new Map(), used = new Map(); let total = 0, day = 0;
setInterval(() => { calls.clear(); joins.clear(); }, 60e3).unref();
const roll = () => { const d = Math.floor((Date.now() + 8 * 36e5) / 864e5); if (d !== day) { day = d; total = 0; used.clear(); } }; // 按北京时间零点重新算
const bump = (m, k, max, why) => { const n = (m.get(k) || 0) + 1; m.set(k, n); if (n > max) throw new Oops(429, why); };
export const pace = (ip) => bump(calls, net(ip), Number(env.VISITOR_CALLS || 600), '这个网络点得太快了,等一分钟');
export const knock = (ip) => bump(joins, net(ip), Number(env.VISITOR_JOINS || 120), '这个网络进出太频繁了,等一分钟');
// 下模型之前问一声还有没有额度,下的时候边下边记
export function meter(ip) {
  roll(); const k = net(ip);
  if (total >= ALL_DAY) throw new Oops(429, '今天来逛的人太多,访客的流量用完了。明天再来,或者用邀请码进');
  if ((used.get(k) || 0) >= IP_DAY) throw new Oops(429, '这个网络今天下得太多了。明天再来,或者用邀请码进');
  return (n) => { total += n; used.set(k, (used.get(k) || 0) + n); };
}
export const usage = () => { roll(); return { gb: Math.round(total / GB * 100) / 100, max: ALL_DAY / GB }; };

// 给访客看的,先把不该给的拿掉
const KEEP = ['id', 'type', 'kind', 'status', 'targets', 'item', 'label', 'pivot', 'move', 'rot', 'scale', 'hidden', 'color'];
const edit = (r) => Object.fromEntries(KEEP.filter((k) => r[k] !== undefined).map((k) => [k, r[k]]));
export const scene = (list) => ({ canEdit: false, records: list.map(edit), mine: [], queue: [], trash: [] });
const quiet = (o) => Object.fromEntries(Object.entries(o || {}).map(([k, { fix, note, ...x }]) => [k, x])); // 依据和备注里会写同学的话
const by = (o) => ({ ...o, ...(o.author && { author: '同学' }) }); // 谁做的也不给陌生人看真名
export const gate = by;
const layer = (l) => ({ ...by(l), name: l.gate ? l.name : '', doc: { ...l.doc, things: quiet(l.doc.things), base: quiet(l.doc.base) } });
export const world = (w) => ({ ...by(w), ...(w.gates && { gates: w.gates.map(by) }), ...(w.layer ? { layer: layer(w.layer) } : { layers: w.layers.map(layer) }) });
export const board = (b) => ({ rows: b.rows.map((r) => ({ ...r, name: '同学' })) });
// 群发的消息:批注不给,改动去掉名字和说明
export function news(o) {
  if (o.t === 'world' || o.t === 'scene') return o;
  if (o.t === 'rec' && o.rec.type === 'edit') return { t: 'rec', rec: edit(o.rec) };
  return null;
}
// 访客在玩法里传的话:不许夹带长句子,免得有人拿它当聊天刷屏
export function tame(v, depth = 0) {
  if (typeof v === 'string') return v.length <= 24;
  if (v === null || typeof v !== 'object') return true;
  return depth < 6 && (Array.isArray(v) ? v : [...Object.keys(v), ...Object.values(v)]).every((x) => tame(x, depth + 1));
}
