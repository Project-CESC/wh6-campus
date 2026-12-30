// 平行世界:每个人(和他的 AI)自己的分支。里面怎么改都立即生效,不影响主世界。
//  分支只记“和主世界哪里不一样”,主世界更新了,分支里没动过的地方跟着变。文件按内容去重,相同的全站只存一份。
//  想让同学进来:本人点“公开”。想进主世界:交给站长,站长一条条挑:
//    地图改动 → 合成一层叠在主世界上(layers),能关掉、拿掉、退回上一版;
//    玩法     → 在主世界放一个入口(gates),走过去在原地玩,或者进到它自己的那份世界里,主世界不受影响。
//  世界里只存数据:摆的东西(things)、对原场景的改动(base)、画风天气(look)、文件(files,含玩法脚本)。脚本在这里只当文本存。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { clean, writeAtomic, jsonFile, Oops } from './store.js';
import { vetOps, PART, MAX_OPS, MAX_RECIPE } from './build.js';

const MAX_WORLDS = Number(process.env.WORLDS_PER_USER || 8), WORLD_BYTES = Number(process.env.WORLD_MB || 60) * 1e6, DAY_BYTES = Number(process.env.WORLD_DAY_MB || 300) * 1e6;
const sent = new Map(); // 每人今天传了多少
export const LIMITS = { things: 800, base: 300, files: 80, doc: 600e3, revs: 80, worlds: MAX_WORLDS };
const EMPTY = () => ({ things: {}, base: {}, look: {}, files: {} });
const ID = /^(?!__)[\w\u4e00-\u9fff-]{1,40}$/;
const num = (v, lo, hi) => { v = Number(v); return Number.isFinite(v) ? Math.round(Math.min(hi, Math.max(lo, v)) * 1000) / 1000 : undefined; };
const hex = (v) => (typeof v === 'string' && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v) ? v : undefined);
const vec = (v, n, lo, hi) => (Array.isArray(v) && v.length >= Math.min(n, 2) ? v.slice(0, n).map((x) => num(x, lo, hi) ?? 0) : undefined);
const FILE = /^(mods\/[a-z0-9][\w-]{0,30}\.js|files\/[\w\u4e00-\u9fff][\w\u4e00-\u9fff-]{0,40}\.(png|jpg|jpeg|webp|glb|mp3|ogg|wav)|parts\/[a-z0-9_]{2,20}\.glb|README\.md)$/;

// 一样东西能写哪些字段、各自的范围。写错的字段告诉对方,别悄悄吞掉
const S = (n) => (v) => (typeof v === 'string' ? clean(v, n) : undefined), B = (v) => (typeof v === 'boolean' ? v : undefined), N = (lo, hi) => (v) => num(v, lo, hi), H = hex;
const SV = (lo, hi) => (v) => (Array.isArray(v) ? vec(v, 3, lo, hi) : num(v, lo, hi)), PTS = (v) => (Array.isArray(v) && v.length <= 200 ? v.map((p) => vec(p, 3, -400, 400)).filter(Boolean) : undefined);
const FREF = (v) => (typeof v === 'string' && FILE.test(v) ? v : undefined);
const THING = { kind: (v) => (v === 'npc' ? v : undefined), shape: (v) => (['box', 'sphere', 'cylinder', 'cone', 'capsule', 'torus', 'plane', 'wall', 'poly', 'path', 'lathe', 'sign'].includes(v) ? v : undefined), item: S(40), model: FREF, at: (v) => vec(v, 3, -400, 400), rot: N(-3600, 3600), tilt: (v) => vec(v, 2, -360, 360), size: SV(0.001, 400), scale: SV(0.001, 500),
  color: H, glow: N(0, 20), opacity: N(0, 1), metal: N(0, 1), rough: N(0, 1), texture: FREF, repeat: SV(0.01, 500), flat: B, unlit: B, text: S(200), ink: H, back: (v) => (v === 'none' ? v : hex(v)), bold: B, face: (v) => (v === 'me' ? v : undefined), label: S(20), name: S(12),
  light: (v) => (v === true ? true : v && typeof v === 'object' ? { color: hex(v.color), power: num(v.power, 0, 200), range: num(v.range, 1, 60), up: num(v.up, -5, 20) } : undefined), solid: B, shadow: B, spin: N(-50, 50), bob: N(0, 20),
  array: (v) => (v && typeof v === 'object' ? { n: Array.isArray(v.n) ? v.n.slice(0, 3).map((x) => num(x, 1, 2000) || 1) : num(v.n, 1, 2000) || 1, step: vec(v.step, 3, -200, 200), ring: num(v.ring, 0.01, 300) } : undefined),
  points: PTS, profile: PTS, height: N(0.01, 100), radius: N(0.005, 10), closed: B, tube: N(0.005, 0.24), sides: N(3, 64), bevel: N(0, 2), look: (v) => (v && typeof v === 'object' ? Object.fromEntries(['top', 'bottom', 'hair', 'skin', 'hat'].map((k) => [k, hex(v[k])]).filter(([, x]) => x)) : undefined), note: S(200), fix: S(300) };
const SET = { hide: B, move: (v) => vec(v, 3, -300, 300), rot: N(-3600, 3600), scale: N(0.01, 50), color: H, texture: FREF, repeat: SV(0.01, 500), glow: N(0, 20), opacity: N(0, 1), rough: N(0, 1), metal: N(0, 1) };
const MATCH = { object: S(60), part: S(20), material: S(60), near: (v) => vec(v, 2, -400, 400), r: N(0.1, 500) };
const obj = (rule) => (v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(rule).filter(([k]) => v[k] !== undefined).map(([k, f]) => [k, f(v[k])]).filter(([, x]) => x !== undefined)) : undefined);
const LOOK = { time: (v) => (typeof v === 'number' ? num(v, 0, 24) : ['day', 'dawn', 'sunset', 'night', 'overcast', 'neon'].includes(v) ? v : undefined), sky: obj({ top: H, mid: H, low: H }), sun: obj({ az: N(-10, 10), el: N(-0.3, 1.57), color: H, power: N(0, 12) }), ambient: N(0, 4), fog: obj({ color: H, near: N(0, 500), far: N(5, 1200) }), exposure: N(0.1, 5), stars: N(0, 3), cloud: N(0, 1), lamps: B, wind: N(0, 10), cinema: B, smash: B,
  grade: obj({ saturate: N(0, 4), contrast: N(0.2, 3), brightness: N(0.2, 3), hue: N(-360, 360), sepia: N(0, 1), gray: N(0, 1), blur: N(0, 12) }), weather: obj({ kind: (v) => (['rain', 'snow', 'petals', 'leaves', 'fireflies', 'ash', 'bubbles', 'confetti'].includes(v) ? v : undefined), amount: N(0.05, 3), color: H, size: N(0.2, 5) }) };
function take(rule, o, where, odd) {
  const out = {};
  for (const [k, v] of Object.entries(o)) {
    if (!Object.hasOwn(rule, k)) { odd.push(`${where}: 没有 ${k} 这个字段`); continue; }
    if (v === null) { out[k] = null; continue; }
    const x = rule[k](v);
    if (x === undefined) odd.push(`${where}: ${k} 的值用不了`); else out[k] = x;
  }
  return out;
}
export const modMeta = (code) => { const f = (k) => new RegExp(`^\\s*//\\s*@${k}\\s+(.+)$`, 'm').exec(code.slice(0, 2000))?.[1].trim(); return { title: clean(f('title'), 24), about: clean(f('about'), 160), auto: f('auto') !== 'false', scope: f('scope') === 'spot' || f('spot') ? 'spot' : 'world', ...(f('spot') && { spot: spotOf(f('spot')) }), ...(f('entrance') && { entrance: spotOf(f('entrance'))?.slice(0, 2) }) }; };
const spotOf = (t) => { const v = String(t).split(/[\s,,]+/).map(Number).filter(Number.isFinite); return v.length >= 2 ? [num(v[0], -200, 200), num(v[1], -60, 260), num(v[2] ?? 25, 4, 80)] : undefined; };
export const STYLES = { arch: '拱门', ring: '光圈', sign: '牌子', booth: '小摊' };
const groupOf = (id) => id.split('_')[0].replace(/[-\d]+$/, '') || id;
const day = (t) => new Date(t + 8 * 36e5).toISOString().slice(5, 10).replace('-', '月') + '日';

export function openWorlds({ dataDir, log, emit, work, check, cover, part = () => null, edits = () => [], models = null }) {
  const dir = path.join(dataDir, 'worlds'), blobs = path.join(dataDir, 'blobs');
  for (const d of [dir, blobs]) fs.mkdirSync(d, { recursive: true });
  const worlds = new Map(), main = jsonFile(path.join(dataDir, 'main.json'), { seq: 0, layers: [], gates: [] });
  main.data.gates ??= [];
  for (const id of fs.readdirSync(dir)) { try { worlds.set(id, JSON.parse(fs.readFileSync(path.join(dir, id, 'world.json'), 'utf8'))); } catch (e) { console.error(`平行世界 ${id} 读不出来,先跳过:${e.message}`); } }
  const save = (w) => writeAtomic(path.join(dir, w.id, 'world.json'), JSON.stringify(w));
  const alive = () => [...worlds.values()].filter((w) => !w.gone);
  const mine = (user) => alive().filter((w) => w.by === user.id);
  const canEdit = (user, w) => w.by === user.id, canSee = (user, w) => canEdit(user, w) || user.role === 'owner' || (w.shared && !w.banned);
  function get(user, id, edit) {
    const w = worlds.get(String(id));
    if (!w || w.gone || !canSee(user, w)) throw new Oops(404, '没有这个世界,或者作者还没公开');
    if (edit && !canEdit(user, w)) throw new Oops(403, '这是别人的世界,不能直接改。可以照它开一个自己的(from)');
    return w;
  }
  const brief = (user) => (w) => ({ id: w.id, name: w.name, about: w.about, author: w.author, rev: w.rev, at: w.at, shared: !!w.shared, mine: w.by === user.id, cover: w.cover ? `/b/${w.cover}.webp` : null, mods: Object.keys(w.doc.files).filter((f) => f.startsWith('mods/')).length, things: Object.keys(w.doc.things).length, banned: !!w.banned,
    ...((w.by === user.id || user.role === 'owner') && { review: w.review || null }) });
  const bytes = (w) => Object.values(w.doc.files).reduce((a, f) => a + f.size, 0);
  const blobPath = (f) => path.join(blobs, `${f.sha}.${f.ext}`);
  const textOf = (f) => { try { return fs.readFileSync(blobPath(f), 'utf8'); } catch { return ''; } };
  function store(buf, ext) { const sha = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 32), to = path.join(blobs, `${sha}.${ext}`); if (!fs.existsSync(to)) writeAtomic(to, buf); return { sha, ext, size: buf.length }; }

  const revFile = (id, rev) => path.join(dir, id, 'rev', `${Number(rev)}.json.gz`), readRev = (id, rev) => JSON.parse(zlib.gunzipSync(fs.readFileSync(revFile(id, rev))));
  const revs = (id) => { try { return fs.readdirSync(path.join(dir, id, 'rev')).map((f) => parseInt(f, 10)).filter(Boolean).sort((a, b) => a - b); } catch { return []; } };
  // 旧版最多留 80 版;反复换大文件的,旧版里的文件加起来超过一个世界的上限就从最老的开始扔。正在等审的那版留着
  function trim(w) {
    const list = revs(w.id), have = new Set(Object.values(w.doc.files).map((f) => f.sha)); let size = 0, cut = false;
    list.reverse().forEach((r, i) => { if (!cut) { try { for (const f of Object.values(readRev(w.id, r).doc.files)) if (!have.has(f.sha)) { have.add(f.sha); size += f.size; } } catch {} } if (i >= LIMITS.revs || size > WORLD_BYTES) cut = true; if (cut && i > 2 && r !== w.review?.rev) fs.rmSync(revFile(w.id, r), { force: true }); });
  }
  // 存一版。旧版留着,能退回
  function commit(user, w, doc, note) {
    if (JSON.stringify(doc).length > LIMITS.doc) throw new Oops(413, '这个世界的内容太多了,合并一些:重复的东西用 array 一次摆出来');
    fs.mkdirSync(path.join(dir, w.id, 'rev'), { recursive: true });
    if (w.rev) writeAtomic(revFile(w.id, w.rev), zlib.gzipSync(JSON.stringify({ rev: w.rev, at: w.at, who: w.who, note: w.note, doc: w.doc })));
    trim(w);
    Object.assign(w, { doc, rev: w.rev + 1, at: Date.now(), who: user.name, note: clean(note, 120) });
    save(w); log('world', user, { world: w.id, rev: w.rev });
    emit.world(w.id, { t: 'world', id: w.id, rev: w.rev, text: user.agent ? `${user.name}改好了一版${w.note ? `:${w.note}` : ''}` : '' });
    return w.rev;
  }
  const layerOf = (l, mods) => ({ key: l.key, id: l.id, name: l.name, author: l.author, stamp: `${l.key}-${l.rev}`, doc: { ...l.doc, files: Object.fromEntries(Object.entries(l.doc.files).map(([k, f]) => [k, { sha: f.sha, ext: f.ext, ...(f.lo && { lo: f.lo }), ...(f.nav && { nav: f.nav }) }])) },
    mods: mods ? Object.fromEntries(Object.entries(l.doc.files).filter(([k]) => k.startsWith('mods/') && (mods === true || k === `mods/${mods}.js`)).map(([k, f]) => { const code = textOf(f), m = modMeta(code), n = k.slice(5, -3); return [n, { title: m.title || n, about: m.about, auto: m.auto, scope: m.scope, code }]; })) : {} });

  // 没人用的文件清掉(每天一次)
  function sweep() {
    const used = new Set(), eat = (doc) => { for (const f of Object.values(doc?.files || {})) { used.add(`${f.sha}.${f.ext}`); if (f.lo) used.add(`${f.lo}.${f.ext}`); if (f.nav) used.add(`${f.nav}.nav`); if (f.recipe) used.add(`${f.recipe}.json`); for (const u of f.uses || []) used.add(u); } };
    for (const w of worlds.values()) { if (w.gone && Date.now() - w.gone > 30 * 864e5) { fs.rmSync(path.join(dir, w.id), { recursive: true, force: true }); worlds.delete(w.id); continue; } eat(w.doc); if (w.cover) used.add(`${w.cover}.webp`); for (const r of revs(w.id)) { try { eat(readRev(w.id, r).doc); } catch {} } }
    for (const l of [...main.data.layers, ...main.data.gates]) { eat(l.doc); for (const h of l.was || []) eat(h.doc); }
    for (const f of fs.readdirSync(blobs)) if (!used.has(f) && Date.now() - fs.statSync(path.join(blobs, f)).mtimeMs > 864e5) fs.rmSync(path.join(blobs, f), { force: true });
  }
  setTimeout(() => { try { sweep(); } catch (e) { console.error('清理文件时出错', e); } }, Number(process.env.SWEEP_AFTER || 600e3)).unref();
  setInterval(() => { try { sweep(); } catch (e) { console.error('清理文件时出错', e); } }, 864e5).unref();

  // ---------------- 楼:原有的楼记在 base 里(part-代号),新盖的楼是一样东西(things[代号]),模型都叫 parts/代号.glb
  const buildingIn = (doc, id) => { for (const [k, b] of Object.entries(doc.base)) if (b.match.part === id && b.set.model && !b.match.object && !b.match.near) return { key: k, box: 'base', name: b.set.model, f: doc.files[b.set.model], item: b }; const t = doc.things[id]; return t?.model?.startsWith('parts/') ? { key: id, box: 'things', name: t.model, f: doc.files[t.model], item: t } : null; };
  const isNew = (t) => !!t?.model?.startsWith('parts/');
  // 同一栋楼好几层都改过的话只留最上面那一版,不然两栋叠在一起
  function single(layers) {
    const seen = new Set(), out = [...layers];
    for (let i = out.length - 1; i >= 0; i--) { const d = out[i].doc, base = {}, things = {}; for (const [k, b] of Object.entries(d.base)) { const id = b.set.model && b.match.part; if (id && seen.has(id)) continue; if (id) seen.add(id); base[k] = b; } for (const [k, t] of Object.entries(d.things)) { if (isNew(t)) { if (seen.has(k)) continue; seen.add(k); } things[k] = t; } out[i] = { ...out[i], doc: { ...d, base, things } }; }
    return out;
  }
  const recipeOf = (f) => { if (!f?.recipe) return null; try { return JSON.parse(fs.readFileSync(path.join(blobs, `${f.recipe}.json`), 'utf8')); } catch { return null; } };
  // 主世界现在用的是哪一版:先看并进来的平行世界,再看站长换上的
  const mainBuilding = (id, but) => { for (const l of [...main.data.layers].reverse()) if (l.on && l.id !== but) { const b = buildingIn(l.doc, id); if (b) return { ...b, author: l.author }; } return null; };
  function lineage(id, b) { // 从什么底子、经过哪些指令变成现在这样
    if (!b) return { base: part(id) ? { live: models.liveOf(id) } : { empty: true }, ops: [], uses: [] };
    const r = recipeOf(b.f); return r ? { base: r.base, ops: r.ops, uses: r.uses || {} } : { base: { sha: b.f.sha }, ops: [], uses: {} };
  }
  const busy = new Set();
  function knownPart(id, fresh) { if (!models?.base.ready) throw new Oops(503, '服务器刚启动,楼栋清单还在整理,一分钟后再试'); if (part(id)) return part(id); if (!PART.test(id) || !/^[a-z][a-z0-9]+$/.test(id)) throw new Oops(400, `没有 ${clean(id, 20)} 这栋楼。要盖新楼,代号用小写字母开头,只含字母和数字,比如 library`); if (!fresh) throw new Oops(404, `没有 ${id} 这栋楼。有这些:${models.base.parts.map((p) => p.id).join('、')}`); return null; }
  const tmpName = () => { const d = path.join(dataDir, 'tmp'); fs.mkdirSync(d, { recursive: true }); return path.join(d, crypto.randomBytes(6).toString('hex')); };
  const pay = (user, n) => { const d = Math.floor(Date.now() / 864e5), was = sent.get(user.id), u = was?.day === d ? was : { day: d, n: 0 }; if (u.n + n > DAY_BYTES) throw new Oops(429, `今天传的文件超过 ${DAY_BYTES / 1e6} MB 了,明天再来`); u.n += n; sent.set(user.id, u); };
  const roomy = () => { const st = fs.statfsSync(blobs); if (st.bavail * st.bsize < 1.5e9) throw new Oops(507, '服务器硬盘快满了,跟站长说一声'); };
  // 把做好的一栋楼放进世界
  function settle(user, w, id, t, info, { note, fix, title, more = {} }) {
    const name = `parts/${id}.glb`, hi = store(fs.readFileSync(`${t}.hi`), 'glb'), lo = store(fs.readFileSync(`${t}.lo`), 'glb'), nav = info.solid ? store(fs.readFileSync(`${t}.nav`), 'nav') : null;
    if (w.gone) throw new Oops(404, '这个世界刚被删了'); const doc = structuredClone(w.doc), was = buildingIn(doc, id), f = { ...hi, size: hi.size + lo.size + (nav?.size || 0), lo: lo.sha, ...(nav && { nav: nav.sha }), box: info.box, tris: info.tris, part: id, ...more };
    if (!doc.files[name] && Object.keys(doc.files).length >= LIMITS.files) throw new Oops(409, `一个世界最多 ${LIMITS.files} 个文件`);
    if (bytes(w) - (doc.files[name]?.size || 0) + f.size > WORLD_BYTES) throw new Oops(413, `这个世界的文件超过 ${WORLD_BYTES / 1e6} MB 了`);
    if (was && was.name !== name) delete doc.files[was.name]; doc.files[name] = f; fix = clean(fix, 300) || was?.item.fix;
    if (part(id)) { if (was) delete doc.base[was.key]; doc.base[`part-${id}`] = { match: { part: id }, set: { hide: true, model: name }, ...(fix && { fix }) }; } else {
      if (doc.things[id] && !isNew(doc.things[id])) throw new Oops(409, `这个世界里已经有一样叫 ${id} 的东西了,换个代号`);
      const from = was?.item || mainBuilding(id, w.id)?.item; doc.things[id] = { ...(from || { at: [0, 0, 0] }), model: name, name: clean(title, 12) || from?.name || id, ...(fix && { fix }) };
    }
    return { rev: commit(user, w, doc, note), size: f.size };
  }

  // ---------------- 挑着合并用的几个小工具
  const partName = (id) => part(id)?.name || id;
  function mapItems(doc) {
    const g = new Map(), out = [];
    for (const [k, t] of Object.entries(doc.things)) { const n = isNew(t) ? k : groupOf(k); if (!g.has(n)) g.set(n, []); g.get(n).push([k, t]); }
    for (const [n, l] of g) { const t = l[0][1], what = isNew(t) ? '新盖的楼' : t.kind === 'npc' ? '人物' : t.model ? '模型' : t.item || t.shape || (t.text ? '牌子' : '东西'); out.push({ key: `t:${n}`, kind: 'map', line: l.some(([, x]) => x.fix) ? 'fix' : 'free', title: t.label || t.name || (t.text && t.text.slice(0, 12)) || n, what: `${what}${l.length > 1 ? ` ×${l.length}` : ''}`, n: l.length, at: t.at, fix: l.find(([, x]) => x.fix)?.[1].fix }); }
    for (const [k, b] of Object.entries(doc.base)) { const m = b.match, s = b.set, f = s.model && doc.files[s.model], verb = [s.model && (f?.edits ? `改建模 ${f.edits} 处` : '换成新模型'), s.hide && !s.model && '去掉', s.move && '挪动', s.rot !== undefined && '转向', s.scale !== undefined && '改大小', (s.color || s.texture) && '换外观', s.glow !== undefined && '发光'].filter(Boolean).join('、') || '改动'; const whole = m.part && !m.object && !m.near; out.push({ key: `b:${k}`, kind: 'map', real: true, line: b.fix ? 'fix' : 'free', title: `${whole ? partName(m.part) : m.object || `全校的 ${m.material}`}:${verb}`, what: '学校原有的', at: m.near || (whole ? middle(m.part) : undefined), fix: b.fix }); }
    if (Object.keys(doc.look).length) out.push({ key: 'look', kind: 'map', line: 'free', title: '天气和画风', what: Object.keys(doc.look).join('、') });
    return out;
  }
  const middle = (id) => { const b = part(id)?.box; return b ? [Math.round((b[0] + b[3]) / 2), Math.round(-(b[2] + b[5]) / 2)] : undefined; };
  const idsOf = (doc, key) => { const [t, ...r] = key.split(':'), n = r.join(':'); return t === 't' ? Object.keys(doc.things).filter((k) => (isNew(doc.things[k]) ? k : groupOf(k)) === n) : t === 'b' ? (doc.base[n] ? [n] : []) : []; };
  const same = (a, b, { key }) => (key === 'look' ? JSON.stringify(a.look) === JSON.stringify(b.look) : (() => { const f = (d) => JSON.stringify(idsOf(d, key).sort().map((k) => { const x = key[0] === 't' ? d.things[k] : d.base[k]; return [k, x, ...[x.model, x.texture, x.set?.model, x.set?.texture].filter(Boolean).map((p) => d.files[p]?.sha)]; })); return f(a) === f(b); })());
  // 把 from 里挑中的几条并进 into。x: 开头的是从主世界拿掉
  function merge(into, from, keys, keepMods) {
    const out = structuredClone(into || EMPTY()), src = {}; out.files = { ...out.files };
    for (const key of keys) {
      if (key.startsWith('x:')) { const k = key.slice(2); if (k === 'look') out.look = {}; else for (const i of idsOf(out, k)) delete (k[0] === 't' ? out.things : out.base)[i]; continue; }
      if (key === 'look') { out.look = structuredClone(from.look); continue; }
      const box = key[0] === 't' ? 'things' : key[0] === 'b' ? 'base' : null; if (!box) continue;
      for (const i of idsOf(out, key)) delete out[box][i];
      for (const i of idsOf(from, key)) { const x = structuredClone(from[box][i]); for (const o of [x, x.set || {}]) for (const f of ['model', 'texture']) if (o[f] && from.files[o[f]]) { const n = into?.files[o[f]] && into.files[o[f]].sha !== from.files[o[f]].sha ? o[f].replace(/(\.\w+)$/, `-${from.files[o[f]].sha.slice(0, 5)}$1`) : o[f]; src[n] = from.files[o[f]]; o[f] = n; } out[box][i] = x; }
    }
    Object.assign(out.files, src);
    const used = new Set([...Object.values(out.things), ...Object.values(out.base).map((b) => b.set)].flatMap((x) => [x.model, x.texture]).filter(Boolean));
    out.files = Object.fromEntries(Object.entries(out.files).filter(([k]) => used.has(k)));
    if (keepMods) for (const [k, f] of Object.entries(from.files)) if (keys.includes(`m:${k.slice(5, -3)}`) || (/^files\//.test(k) && keys.some((x) => x.startsWith('m:')))) out.files[k] ??= f;
    return out;
  }
  // 主世界里别人已经动过同一处的,一条条说出来
  function clashes(w, doc, item) {
    const out = [], say = (l, t) => { const x = `${l.author}${l.at ? ` ${day(l.at)}` : ''} ${t}`; if (!out.includes(x)) out.push(x); };
    const hitBase = (a, b) => { const m = a.match, n = b.match; if (m.material && n.material && m.material !== n.material) return false; if (m.part && n.part && m.part !== n.part) return false; if (m.object && n.object && m.object !== n.object) return false; if (m.near && n.near) return Math.hypot(m.near[0] - n.near[0], m.near[1] - n.near[1]) < Math.min(m.r ?? 3, n.r ?? 3) + 0.5; const at = m.near || n.near, p = m.part || n.part; if (at && p) { const c = part(p)?.box; return !c || (at[0] > c[0] - 2 && at[0] < c[3] + 2 && -at[1] > c[2] - 2 && -at[1] < c[5] + 2); } return !!((m.object && n.object) || (m.part && n.part) || (m.material && n.material && !m.object === !n.object)); };
    const wide = (t) => { const s = Array.isArray(t.size) ? Math.min(t.size[0], t.size[1]) : typeof t.size === 'number' ? t.size : 1; return Math.max(0.3, Math.min(20, s)); };
    for (const l of main.data.layers) {
      if (!l.on || l.id === w.id) continue;
      if (item.key === 'look') { const k = Object.keys(doc.look).filter((x) => l.doc.look[x] !== undefined); if (k.length) say(l, `的“${l.name}”已经改过 ${k.join('、')}`); continue; }
      for (const i of idsOf(doc, item.key)) {
        if (item.key[0] === 't' && isNew(doc.things[i]) && isNew(l.doc.things[i])) say(l, `也改了 ${l.doc.things[i].name || i} 这栋楼`);
        if (item.key[0] === 'b') { for (const b of Object.values(l.doc.base)) if (hitBase(doc.base[i], b)) say(l, `的“${l.name}”也动了这里的 ${b.match.object || (b.match.part && partName(b.match.part)) || b.match.material}`); } else { const t = doc.things[i]; for (const u of Object.values(l.doc.things)) if (!t.array && !u.array && !t.model && !u.model && Math.hypot(t.at[0] - u.at[0], t.at[1] - u.at[1]) < (wide(t) + wide(u)) * 0.35 && Math.abs((t.at[2] ?? 0) - (u.at[2] ?? 0)) < 1.5) say(l, `的“${l.name}”在同一处放了东西`); }
      }
    }
    if (item.key[0] === 'b') { const b = doc.base[item.key.slice(2)]; for (const e of edits()) if ((!b.match.object || b.match.object === e.object) && (b.match.near ? Math.hypot(b.match.near[0] - e.at[0], b.match.near[1] - e.at[1]) <= (b.match.r ?? 3) + 1 : b.match.part ? e.part === b.match.part : !!b.match.object)) say({ author: e.name }, `的改动 #${e.id} 也动了这里的 ${e.object}`); }
    return out.slice(0, 5);
  }
  const gateOf = (g) => ({ key: g.key, world: g.id, mod: g.mod, name: g.name, about: g.about, author: g.author, at: g.at, rot: g.rot, style: g.style, mode: g.mode, r: g.r });

  const api = {
    LIMITS, blobs, sweep,
    waiting: () => alive().filter((w) => w.review?.status === 'pending').length,
    get, canEdit,
    list: (user, onlyMine) => (onlyMine ? mine(user) : alive().filter((w) => canSee(user, w) && (w.shared || w.by === user.id))).sort((a, b) => b.at - a.at).map(brief(user)),
    gates: () => main.data.gates.filter((g) => g.on).map((g) => ({ ...gateOf(g), id: `e:${g.key}`, cover: worlds.get(g.id)?.cover ? `/b/${worlds.get(g.id).cover}.webp` : null })),
    queue: (user) => (user.role === 'owner' ? { styles: STYLES, pending: alive().filter((w) => w.review?.status === 'pending').map((w) => ({ ...brief(user)(w), items: api.items(w, w.review.rev) })), shared: alive().filter((w) => w.shared || w.banned).map(brief(user)),
      layers: main.data.layers.map((l) => ({ key: l.key, id: l.id, name: l.name, author: l.author, rev: l.rev, on: l.on, at: l.at, older: (l.was || []).length, items: mapItems(l.doc) })), gates: main.data.gates.map((g) => ({ ...gateOf(g), on: g.on, older: (g.was || []).length, rev: g.rev })) } : {}),
    full(user, id) { const w = get(user, id); return { ...brief(user)(w), base: w.base, who: w.who, note: w.note, doc: w.doc, bytes: bytes(w), ...(canEdit(user, w) && { conflicts: api.items(w).filter((x) => x.clash).map((x) => `${x.title}:${x.clash.join(';')}`), feedback: (w.feedback || []).slice(-30), reports: (w.reports || []).slice(-30) }) }; },
    // 一个世界里能单独挑的每一条:地图改动按 id 的前缀归成一组,玩法一个算一条
    items(w, rev = w.rev) {
      let doc = w.doc; if (rev !== w.rev) { try { doc = readRev(w.id, rev).doc; } catch {} }
      const was = main.data.layers.find((l) => l.id === w.id), list = mapItems(doc).map((x) => ({ ...x, clash: clashes(w, doc, x), merged: was ? same(was.doc, doc, x) : false }));
      if (was) for (const x of mapItems(was.doc)) if (!list.some((y) => y.key === x.key)) list.push({ ...x, key: `x:${x.key}`, title: `去掉:${x.title}`, gone: true });
      for (const [k, f] of Object.entries(doc.files)) if (k.startsWith('mods/')) { const m = modMeta(textOf(f)), n = k.slice(5, -3), old = main.data.gates.find((g) => g.id === w.id && g.mod === n); list.push({ key: `m:${n}`, kind: 'mod', mod: n, title: m.title || n, about: m.about, scope: m.scope, spot: m.spot, entrance: m.entrance || m.spot?.slice(0, 2), gate: old ? gateOf(old) : null, merged: old?.doc.files[k]?.sha === f.sha }); }
      return list.map((x) => (x.clash?.length ? x : { ...x, clash: undefined }));
    },
    play(user, id, { pick, rev } = {}) {
      const on = main.data.layers.filter((l) => l.on), gates = main.data.gates.filter((g) => g.on);
      if (id === 'main') return { id: 'main', name: '主世界', author: '', rev: main.data.seq, canEdit: false, shared: true, layers: single(on.map((l) => layerOf(l, false))), gates: gates.map(gateOf) };
      const g = String(id).startsWith('e:') && gates.find((x) => `e:${x.key}` === id);
      if (g) return { id, name: g.name, about: g.about, author: g.author, rev: g.rev, canEdit: false, shared: true, gate: g.key, world: g.id, layers: single([...on.filter((l) => l.id !== g.id).map((l) => layerOf(l, false)), layerOf({ ...g, key: `e${g.key}`, id: `e:${g.key}` }, g.mod)]) };
      const w = get(user, id); let doc = w.doc;
      if (rev && Number(rev) !== w.rev) { if (user.role !== 'owner' && !canEdit(user, w)) throw new Oops(403, '只有作者和站长能看旧版'); try { doc = readRev(id, rev).doc; } catch { throw new Oops(404, '没有这一版'); } }
      const old = main.data.layers.find((l) => l.id === w.id);
      if (pick) doc = merge(old?.doc, doc, pick, true); // 站长看“只并这几条”之后的样子
      return { id: w.id, name: w.name, about: w.about, author: w.author, rev: w.rev, canEdit: canEdit(user, w), shared: !!w.shared, layers: single([...(w.base === 'clean' ? [] : on.filter((l) => l.id !== w.id).map((l) => layerOf(l, false))), layerOf({ ...w, doc, key: `w${w.id}`, rev: `${w.rev}${pick ? `-${pick.join()}` : ''}` }, true)]) };
    },
    // 主世界和开着的入口用到的文件,访客只能下这些
    stamp: () => `${main.data.seq}|${[...main.data.layers, ...main.data.gates].map((x) => `${x.key}${x.on ? '+' : '-'}${x.rev}`)}|${main.data.gates.map((g) => worlds.get(g.id)?.cover || '')}`,
    openFiles() { const out = new Set(); for (const l of [...main.data.layers, ...main.data.gates]) if (l.on) for (const f of Object.values(l.doc.files || {})) if (f.ext !== 'js') { out.add(`${f.sha}.${f.ext}`); if (f.lo) out.add(`${f.lo}.${f.ext}`); if (f.nav) out.add(`${f.nav}.nav`); } for (const g of main.data.gates) { const c = g.on && worlds.get(g.id)?.cover; if (c) out.add(`${c}.webp`); } return out; },
    // 在原地玩:只取这个玩法和它附近的摆设
    spot(user, key) {
      const g = main.data.gates.find((x) => x.key === key && x.on); if (!g) throw new Oops(404, '这个入口关了');
      const near = ([x, y], r) => Math.hypot(x - g.at[0], y - g.at[1]) <= r, r = g.r, was = main.data.layers.find((l) => l.id === g.id && l.on), skip = new Set(Object.keys(was?.doc.things || {}));
      const doc = { ...g.doc, look: {}, things: Object.fromEntries(Object.entries(g.doc.things).filter(([k, t]) => !skip.has(k) && near(t.at, r))), base: Object.fromEntries(Object.entries(g.doc.base).filter(([k, b]) => b.match.near && !was?.doc.base[k] && near(b.match.near, r))) };
      return { layer: { ...layerOf({ ...g, doc, key: `h${g.key}`, id: `e:${g.key}` }, g.mod), spot: [...g.at, g.r] } };
    },
    create(user, { name, about, from, base }) {
      if (user.role === 'guest') throw new Oops(403, '你的码只能逛和批注,想开世界跟站长说一声');
      if (mine(user).length >= MAX_WORLDS) throw new Oops(409, `每人最多 ${MAX_WORLDS} 个世界,先删掉一个`);
      name = clean(name, 20).replace(/[<>]/g, ''); if (!name) throw new Oops(400, '给世界起个名字');
      const src = from ? get(user, from) : null, id = crypto.randomBytes(5).toString('hex');
      const w = { id, name, about: clean(about, 120), by: user.id, author: user.name.replace(/的AI$/, ''), base: base === 'clean' ? 'clean' : 'main', shared: false, rev: 0, at: Date.now(), made: Date.now(), doc: src ? structuredClone(src.doc) : EMPTY(), ...(src && { from: { id: src.id, name: src.name, author: src.author } }) };
      worlds.set(id, w); commit(user, w, w.doc, src ? `照“${src.name}”开的` : '新开的');
      return brief(user)(w);
    },
    update(user, id, body) {
      const w = get(user, id, true);
      if (body.name !== undefined) w.name = clean(body.name, 20).replace(/[<>]/g, '') || w.name;
      if (body.about !== undefined) w.about = clean(body.about, 120);
      if (body.base !== undefined) w.base = body.base === 'clean' ? 'clean' : 'main';
      if (body.shared !== undefined && !!body.shared !== !!w.shared) {
        if (user.agent) throw new Oops(403, '公开世界要本人在网页的“创作工坊”里点,AI 不能替他决定');
        if (body.shared && w.banned) throw new Oops(403, `站长把这个世界收起来了${w.banned.reply ? `:${w.banned.reply}` : ''}`);
        w.shared = !!body.shared; log(w.shared ? 'world-share' : 'world-unshare', user, { world: id });
        if (w.shared) cover?.(w).then((sha) => { if (sha) { w.cover = sha; save(w); } }).catch(() => {});
      }
      save(w); emit.world(id, { t: 'world', id });
      return brief(user)(w);
    },
    remove(user, id) { if (user.agent) throw new Oops(403, '删世界要本人来'); const w = get(user, id, true); w.gone = Date.now(); w.shared = false; save(w); log('world-delete', user, { world: id }); emit.world(id, { t: 'world-gone', text: '这个世界被作者关掉了' }); return {}; },

    // 一次改一批。ops: put / set / remove / base / unbase / clear
    edit(user, id, ops, note) {
      const w = get(user, id, true), doc = structuredClone(w.doc), odd = [], done = [];
      if (!Array.isArray(ops) || !ops.length || ops.length > 400) throw new Oops(400, 'ops 是一个数组,一次 1 到 400 条');
      const fresh = (p, m) => { let n = Object.keys(m).length + 1; while (m[`${p}${n}`]) n++; return `${p}${n}`; };
      ops.forEach((o, i) => {
        const at = `第 ${i + 1} 条`; if (!o || typeof o !== 'object') { odd.push(`${at}: 不是对象`); return; }
        const { op, id: key, ...rest } = o;
        if (key !== undefined && !ID.test(key)) { odd.push(`${at}: id 只能用字母、数字、中文、- 和 _`); return; }
        if (op === 'put') {
          const t = take(THING, rest, at, odd); if (!t.at) { odd.push(`${at}: put 要有 at,写成 [x, y] 或 [x, y, h]`); return; }
          for (const f of ['model', 'texture']) if (t[f] && !doc.files[t[f]]) { odd.push(`${at}: 还没有文件 ${t[f]},先传`); delete t[f]; }
          if (!t.shape && !t.kind && !t.model && !t.item && !t.text) { odd.push(`${at}: 不知道摆什么。给 shape、item、model、text 之一,或者 kind: "npc"`); return; }
          const k = key || fresh('t', doc.things); if (!doc.things[k] && Object.keys(doc.things).length >= LIMITS.things) { odd.push(`${at}: 最多 ${LIMITS.things} 样东西`); return; }
          doc.things[k] = t; done.push(k);
        } else if (op === 'set') { const t = doc.things[key]; if (!t) { odd.push(`${at}: 没有 ${key}`); return; } for (const [k, v] of Object.entries(take(THING, rest, at, odd))) if (v === null) delete t[k]; else t[k] = v; done.push(key); }
        else if (op === 'remove') { const hit = Object.keys(doc.things).filter((k) => k === key || (rest.prefix && k.startsWith(String(rest.prefix)))); if (!hit.length) odd.push(`${at}: 没找到要去掉的`); for (const k of hit) delete doc.things[k]; done.push(...hit); }
        else if (op === 'base') { const m = take(MATCH, rest.match || {}, `${at} match`, odd), s = take(SET, rest.set || {}, `${at} set`, odd); if (!m.object && !m.part && !m.material) { odd.push(`${at}: match 里至少写 object、part、material 之一`); return; } if (!Object.keys(s).length) { odd.push(`${at}: set 是空的`); return; } const k = key || fresh('b', doc.base), fix = clean(rest.fix, 300); if (!doc.base[k] && Object.keys(doc.base).length >= LIMITS.base) { odd.push(`${at}: 最多 ${LIMITS.base} 处`); return; } if (s.texture && !doc.files[s.texture]) { odd.push(`${at}: 还没有文件 ${s.texture}`); delete s.texture; } doc.base[k] = { match: m, set: s, ...(fix && { fix }) }; done.push(k); }
        else if (op === 'unbase') { if (!doc.base[key]) odd.push(`${at}: 没有 ${key}`); delete doc.base[key]; done.push(key); }
        else if (op === 'clear') { doc.things = {}; doc.base = {}; done.push('全部'); }
        else odd.push(`${at}: 没有 ${op} 这种操作,只有 put、set、remove、base、unbase、clear`);
      });
      if (!done.length) throw new Oops(400, `一条都没成:${odd.slice(0, 6).join(';')}`);
      return { rev: commit(user, w, doc, note), done: done.slice(0, 60), count: done.length, warnings: odd.slice(0, 20), total: { things: Object.keys(doc.things).length, base: Object.keys(doc.base).length } };
    },
    look(user, id, look, note) { const w = get(user, id, true), odd = [], l = take(LOOK, look && typeof look === 'object' ? look : {}, 'look', odd); if (!Object.keys(l).length) throw new Oops(400, `没有能用的字段:${odd.join(';')}`); const doc = structuredClone(w.doc); for (const [k, v] of Object.entries(l)) if (v === null) delete doc.look[k]; else doc.look[k] = v && typeof v === 'object' && !Array.isArray(v) ? { ...doc.look[k], ...v } : v; return { rev: commit(user, w, doc, note || '调了画风'), look: doc.look, warnings: odd }; },

    // ---------------- 直接改楼的几何。每次都从底子重做一遍全部指令,所以改多少次贴图都不会糊,哪条指令都能单独撤掉
    building(user, id, pid) { // 这个世界里这栋楼现在的样子
      const p = knownPart(pid, true), w = id === 'main' ? null : get(user, id), own = w && buildingIn(w.doc, pid), up = w?.base === 'clean' ? null : mainBuilding(pid, w?.id), b = own || up, line = lineage(pid, b); if (!p && !b) throw new Oops(404, `还没有 ${pid} 这栋楼。用 building_edit 盖一栋`);
      const theirs = own && up ? lineage(pid, up).ops.filter((o) => !line.ops.some((x) => x.k === o.k)).length : 0;
      return { part: pid, name: p?.name || b.item.name || pid, own: !!own, by: own ? w.author : up?.author, behind: theirs, sha: b?.f.sha, file: b ? async () => blobPath(b.f) : () => models.baseFile(pid, models.liveOf(pid)), ops: line.ops };
    },
    async build(user, id, pid, { ops = [], drop, sync, note, fix, title, tag }) {
      const w = get(user, id, true), p = knownPart(pid, true), own = buildingIn(w.doc, pid), up = w.base === 'clean' ? null : mainBuilding(pid, w.id);
      if (!p && !own && !up && !ops.length) throw new Oops(400, '新楼还是空的,给 ops 或 script'); const { ok, odd } = vetOps(ops, tag); if (ops.length && !ok.length) throw new Oops(400, `一条都没成:${odd.slice(0, 8).join(';')}`);
      const lock = `${id}/${pid}`; if (busy.has(lock)) throw new Oops(409, '上一批还在做,等它回话再发下一批'); busy.add(lock); const t = tmpName();
      try {
        roomy(); let line = lineage(pid, own || up), took = 0, gone = 0;
        if (sync && own && up) { const u = lineage(pid, up), mine = line.ops.filter((o) => !u.ops.some((x) => x.k === o.k)); took = u.ops.filter((o) => !line.ops.some((x) => x.k === o.k)).length; line = { base: u.base, ops: [...u.ops, ...mine], uses: { ...u.uses, ...line.uses } }; }
        if (drop?.length) { const n = line.ops.length; line.ops = line.ops.filter((o) => !drop.some((d) => o.k === d || o.k.startsWith(`${d}.`) || (o.op !== 'remove' && o.name === d))); gone = n - line.ops.length; if (!gone) throw new Oops(404, `没找到要撤的:${drop.slice(0, 5).join('、')}。编号看 building_get 的 edits`); }
        const all = [...line.ops, ...ok]; if (all.length > MAX_OPS) throw new Oops(413, `一栋楼最多 ${MAX_OPS} 条指令。重复的用 array 或 copy,或者下载模型在 Blender 里做`);
        const uses = { ...line.uses }; for (const o of ok) if (o.texture) { const f = w.doc.files[o.texture]; if (!f) throw new Oops(404, `还没有 ${o.texture},先用 file_put 或 building_file 传上来`); const n = uses[o.texture] && uses[o.texture] !== `${f.sha}.${f.ext}` ? `files/${f.sha.slice(0, 8)}.${f.ext}` : o.texture; uses[n] = `${f.sha}.${f.ext}`; o.texture = n; }
        const recipe = { v: 1, base: line.base, ops: all, uses }, text = JSON.stringify(recipe); if (text.length > MAX_RECIPE) throw new Oops(413, '指令太大了。复杂的形状下载模型在 Blender 里做,再传回来');
        const file = line.base.sha ? path.join(blobs, `${line.base.sha}.glb`) : line.base.empty ? null : await models.baseFile(pid, line.base.live), orig = p ? await models.baseFile(pid, 0) : null, P = p?.box, at = P ? [(P[0] + P[3]) / 2, P[1] - 0.5, (P[2] + P[5]) / 2] : [0, -1, 0];
        const { ok: _, miss, ...info } = await work('sculpt', { file, pal: await models.palette(), ops: all, files: Object.fromEntries(Object.entries(uses).map(([k, f]) => [k, path.join(blobs, f)])), at, tmp: `${t}.glb`, part: { id: pid, box: P, free: true }, hi: `${t}.hi`, lo: `${t}.lo`, nav: `${t}.nav`, orig });
        pay(user, info.sizeHi + info.sizeLo); const r = store(Buffer.from(text), 'json'), done = settle(user, w, pid, t, info, { note: note || `改了 ${p?.name || title || pid} 的建模`, fix, title, more: { recipe: r.sha, edits: all.length, uses: [...Object.values(uses), ...(line.base.sha ? [`${line.base.sha}.glb`] : [])] } });
        const lost = miss.filter((k) => ok.some((o) => o.k === k)).map((k) => { const o = ok.find((x) => x.k === k); return `第 ${Number(k.split('.')[1]) + 1} 条 ${o.op}: 什么都没碰到,范围或名字可能不对`; });
        return { ...done, part: pid, batch: ok.length ? tag : undefined, applied: ok.length, ...(odd.length && { failed: odd.length }), ...(gone && { dropped: gone }), ...(sync && { synced: took }), total: all.length, tris: info.tris, box: info.box, warnings: [...odd, ...lost, ...info.notes.filter((x) => !/^高度从/.test(x))].slice(0, 30) };
      } finally { busy.delete(lock); for (const x of ['.glb', '.hi', '.lo', '.nav']) fs.rmSync(t + x, { force: true }); }
    },
    // 看由哪些小块组成;换成能下载的 .glb
    async inspect(user, id, pid, { box, material, limit }) { const b = api.building(user, id, pid); return { b, ...(await work('inspect', { file: await b.file(), box, material, limit })) }; },
    async plainFile(user, id, pid) { const b = api.building(user, id, pid); if (!b.sha) return { file: await b.file(), name: b.name }; for (const f of fs.readdirSync(models.cacheDir)) if (f.startsWith('plain-') && Date.now() - fs.statSync(path.join(models.cacheDir, f)).mtimeMs > 864e5) fs.rmSync(path.join(models.cacheDir, f), { force: true }); const out = path.join(models.cacheDir, `plain-${b.sha}.glb`); if (!fs.existsSync(out)) await work('unpack', { file: await b.file(), out }); return { file: out, name: b.name }; },

    async putFile(user, id, name, buf, note, fix, title) {
      const w = get(user, id, true);
      if (!FILE.test(name)) throw new Oops(400, '文件名要像 mods/tag.js、files/wall.png、files/ufo.glb、files/song.mp3 或 README.md,英文、数字、中文、- 和 _ 都行');
      if (!w.doc.files[name] && Object.keys(w.doc.files).length >= LIMITS.files) throw new Oops(409, `一个世界最多 ${LIMITS.files} 个文件`);
      if (bytes(w) + buf.length > WORLD_BYTES) throw new Oops(413, `这个世界的文件超过 ${WORLD_BYTES / 1e6} MB 了`);
      const st = fs.statfsSync(blobs); if (st.bavail * st.bsize < 1.5e9) throw new Oops(507, '服务器硬盘快满了,跟站长说一声');
      const ext = name.split('.').at(-1).toLowerCase(), whole = name.startsWith('parts/') ? name.slice(6, -4) : ''; let f, info = {};
      if (whole) knownPart(whole, true);
      pay(user, buf.length);
      if (whole) { // 在自己电脑上改好的整栋楼(或者一栋新楼)
        if (buf.length > 40e6) throw new Oops(413, '一栋楼最多 40 MB'); const t = tmpName(), lock = `${id}/${whole}`; if (busy.has(lock)) throw new Oops(409, '这栋楼上一批还在做,等一下再传'); busy.add(lock);
        try { fs.writeFileSync(t, buf); const p = part(whole), { ok, solid, ...r } = await work('check', { file: t, part: p ? { id: whole, box: p.box } : { id: whole, free: true }, hi: `${t}.hi`, lo: `${t}.lo`, nav: `${t}.nav`, orig: p ? await models.baseFile(whole, 0) : null }); return { ...settle(user, w, whole, t, { ...r, solid }, { note: note || `传了 ${p?.name || title || whole} 的模型`, fix, title }), file: name, ...r }; } finally { busy.delete(lock); for (const x of ['', '.hi', '.lo', '.nav']) fs.rmSync(t + x, { force: true }); }
      }
      if (ext === 'js' || ext === 'md') {
        const text = buf.toString('utf8'); if (buf.length > 200e3 || text.includes('\0')) throw new Oops(413, '文本最多 200 KB');
        if (ext === 'js') { const r = await check(text, name); if (r.error) throw new Oops(422, `脚本有语法错误,没存:${r.error}`); info = modMeta(text); }
        f = store(buf, ext);
      } else if (['mp3', 'ogg', 'wav'].includes(ext)) {
        const m = buf.toString('latin1', 0, 12); if (buf.length > 4e6) throw new Oops(413, '音频最多 4 MB');
        if (!(ext === 'wav' ? /^RIFF....WAVE/s.test(m) : ext === 'ogg' ? m.startsWith('OggS') : m.startsWith('ID3') || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0))) throw new Oops(415, `内容不是 ${ext}`);
        f = store(buf, ext);
      } else {
        if (buf.length > 15e6) throw new Oops(413, '图片和模型最多 15 MB');
        const tmp = path.join(dataDir, 'tmp', `${crypto.randomBytes(6).toString('hex')}`); fs.mkdirSync(path.dirname(tmp), { recursive: true }); fs.writeFileSync(tmp, buf);
        try { const { ok, ...r } = await work(ext === 'glb' ? 'model' : 'image', { file: tmp, out: `${tmp}.out` }); info = r; f = store(fs.readFileSync(`${tmp}.out`), ext === 'glb' ? 'glb' : 'webp'); } finally { for (const x of [tmp, `${tmp}.out`]) fs.rmSync(x, { force: true }); }
      }
      if (w.gone) throw new Oops(404, '这个世界刚被删了');
      const doc = structuredClone(w.doc); doc.files[name] = { ...f, ...(ext === 'glb' && { box: info.box, tris: info.tris }) };
      return { rev: commit(user, w, doc, note || `传了 ${name}`), file: name, size: f.size, ...info };
    },
    getFile(user, id, name) { const w = get(user, id), f = w.doc.files[name]; if (!f) throw new Oops(404, `没有 ${name}。有这些:${Object.keys(w.doc.files).join('、') || '一个都没有'}`); return { ...f, path: blobPath(f), ...(['js', 'md'].includes(f.ext) && { text: textOf(f) }) }; },
    dropFile(user, id, name) { const w = get(user, id, true); if (!w.doc.files[name]) throw new Oops(404, `没有 ${name}`); const doc = structuredClone(w.doc); delete doc.files[name]; for (const [k, b] of Object.entries(doc.base)) if (b.set.model === name) delete doc.base[k]; for (const [k, t] of Object.entries(doc.things)) if (t.model === name && isNew(t)) delete doc.things[k]; return { rev: commit(user, w, doc, `删了 ${name}`) }; },

    history(user, id) { const w = get(user, id, true), old = revs(id).filter((r) => r !== w.rev).map((r) => { try { const { rev, at, who, note } = readRev(id, r); return { rev, at, who, note }; } catch { return null; } }).filter(Boolean); return [{ rev: w.rev, at: w.at, who: w.who, note: w.note, now: true }, ...old.reverse()]; },
    rollback(user, id, rev) { const w = get(user, id, true); let r; try { r = readRev(id, rev); } catch { throw new Oops(404, '没有这一版'); } return { rev: commit(user, w, r.doc, `退回第 ${r.rev} 版`) }; },

    // ---------------- 进主世界
    submit(user, id, note) {
      const w = get(user, id, true), items = api.items(w); if (!items.length) throw new Oops(400, '这个世界还是空的');
      const bare = items.filter((x) => x.kind === 'map' && x.real && !x.fix).map((x) => x.title);
      w.review = { status: 'pending', rev: w.rev, at: Date.now(), note: clean(note, 500), who: user.name }; save(w);
      if (!fs.existsSync(revFile(id, w.rev))) { fs.mkdirSync(path.join(dir, id, 'rev'), { recursive: true }); writeAtomic(revFile(id, w.rev), zlib.gzipSync(JSON.stringify({ rev: w.rev, at: w.at, who: w.who, note: w.note, doc: w.doc }))); }
      log('world-submit', user, { world: id, rev: w.rev }); emit.owners({ t: 'queue', worlds: api.waiting() });
      return { review: w.review, items: items.map(({ key, title, clash, fix }) => ({ key, title, clash, fix })), warnings: [...(bare.length ? [`这几条动了学校原有的东西,但没写依据(fix),站长多半会问:${bare.join('、')}`] : []), ...items.filter((x) => x.clash).map((x) => `${x.title} 和主世界撞了:${x.clash.join(';')}`)] };
    },
    withdraw(user, id) { const w = get(user, id, true); if (w.review?.status !== 'pending') throw new Oops(409, '没有在等审的'); w.review = { ...w.review, status: 'withdrawn' }; save(w); emit.owners({ t: 'queue', worlds: api.waiting() }); return {}; },
    review(user, id, { act, reply, pick, gates = {}, force }) {
      if (user.role !== 'owner' || user.agent) throw new Oops(403, '要站长本人来审');
      const w = worlds.get(id); if (!w) throw new Oops(404, '没有这个世界');
      reply = clean(reply, 300);
      if (act === 'ban') { w.banned = { reply }; w.shared = false; save(w); log('world-ban', user, { world: id }); emit.user(w.by, { t: 'say', text: `站长把你的世界“${w.name}”收起来了${reply ? `:${reply}` : ''}` }); emit.world(id, { t: 'world-gone', text: '这个世界被站长收起来了' }); return {}; }
      if (act === 'unban') { delete w.banned; save(w); return {}; }
      if (w.review?.status !== 'pending') throw new Oops(409, '这份已经处理过了');
      let took = [];
      if (act === 'approve') {
        // 合并的是交上来那一版,不是作者后来又改的
        const rev = w.review.rev, doc = rev === w.rev ? w.doc : readRev(id, rev).doc, items = api.items(w, rev), want = Array.isArray(pick) ? items.filter((x) => pick.includes(x.key)) : items.filter((x) => !x.gone && !x.merged);
        if (!want.length) throw new Oops(400, '一条都没挑。不想要就点退回');
        const clash = want.filter((x) => x.clash?.length); if (clash.length && !force) throw new Oops(409, `和主世界里已有的改动撞了:${clash.map((x) => `${x.title}(${x.clash[0]})`).join(';')}。看过没问题就再点一次`, { clash: true });
        const map = want.filter((x) => x.kind !== 'mod').map((x) => x.key), old = main.data.layers.find((l) => l.id === id);
        if (map.length) {
          const l = { key: `L${++main.data.seq}`, id, name: w.name, author: w.author, by: w.by, rev, on: true, at: Date.now(), doc: merge(old?.doc, doc, map), was: old ? [{ rev: old.rev, doc: old.doc, at: old.at }, ...(old.was || [])].slice(0, 8) : [] };
          if (old) main.data.layers.splice(main.data.layers.indexOf(old), 1, l); else main.data.layers.push(l);
        }
        for (const x of want.filter((y) => y.kind === 'mod')) {
          const g0 = main.data.gates.find((g) => g.id === id && g.mod === x.mod), o = gates[x.mod] || {}, mode = ['here', 'enter'].includes(o.mode) ? o.mode : g0?.mode || (x.scope === 'spot' ? 'here' : 'enter');
          const at = vec(o.at, 3, -400, 400) || g0?.at || (x.entrance && vec(x.entrance, 2, -400, 400)); if (!at) throw new Oops(400, `“${x.title}”的入口放哪?走到想放的地方,点“放在我站的地方”`);
          const g = { key: g0?.key || `G${++main.data.seq}`, id, mod: x.mod, name: clean(o.name, 20).replace(/[<>]/g, '') || g0?.name || x.title, about: x.about, author: w.author, by: w.by, at, rot: num(o.rot, -3600, 3600) ?? g0?.rot ?? 0, style: STYLES[o.style] ? o.style : g0?.style || 'arch', mode, r: x.spot?.[2] || 25, rev, on: true, made: Date.now(), doc: structuredClone(doc), was: g0 ? [{ rev: g0.rev, doc: g0.doc }, ...(g0.was || [])].slice(0, 5) : [] };
          if (g0) main.data.gates.splice(main.data.gates.indexOf(g0), 1, g); else main.data.gates.push(g);
        }
        main.save(); took = want.map((x) => x.title);
        w.review.took = took; w.review.left = items.filter((x) => !want.includes(x) && !x.merged && !x.gone).map((x) => x.title);
      } else if (act !== 'reject') throw new Oops(400, '没这个操作');
      Object.assign(w.review, { status: act === 'approve' ? 'approved' : 'rejected', reply, doneAt: Date.now() }); save(w);
      log(`world-${act}`, user, { world: id, took }); emit.owners({ t: 'queue', worlds: api.waiting() });
      emit.user(w.by, { t: 'say', text: act === 'approve' ? `你的“${w.name}”有 ${took.length} 条进主世界了` : `你的“${w.name}”被退回${reply ? `:${reply}` : ''}` });
      if (act === 'approve') emit.all({ t: 'world', id: 'main', text: `主世界加了 ${w.author} 的“${took.slice(0, 2).join('、')}”${took.length > 2 ? `等 ${took.length} 条` : ''}` });
      return { took };
    },
    layer(user, key, { act, item }) {
      if (user.role !== 'owner' || user.agent) throw new Oops(403, '只有站长能动主世界');
      const L = main.data.layers, i = L.findIndex((l) => l.key === key); if (i < 0) throw new Oops(404, '没有这一层');
      if (act === 'on' || act === 'off') L[i].on = act === 'on'; else if (act === 'remove') L.splice(i, 1);
      else if (act === 'drop') { const doc = merge(L[i].doc, { things: {}, base: {}, look: {}, files: {} }, [`x:${item}`]); if (!mapItems(doc).length) L.splice(i, 1); else Object.assign(L[i], { was: [{ rev: L[i].rev, doc: L[i].doc, at: L[i].at }, ...(L[i].was || [])].slice(0, 8), doc, key: `L${++main.data.seq}` }); }
      else if (act === 'back') { const h = L[i].was?.shift(); if (!h) throw new Oops(409, '没有更早的一版'); Object.assign(L[i], { rev: h.rev, doc: h.doc, key: `L${++main.data.seq}` }); }
      else if (act === 'up' && i > 0) L.splice(i - 1, 0, L.splice(i, 1)[0]); else throw new Oops(400, '没这个操作');
      main.save(); log(`layer-${act}`, user, { layer: key, item }); emit.all({ t: 'world', id: 'main' });
      return {};
    },
    gate(user, key, o) {
      if (user.role !== 'owner' || user.agent) throw new Oops(403, '只有站长能动入口');
      const G = main.data.gates, i = G.findIndex((g) => g.key === key), g = G[i]; if (!g) throw new Oops(404, '没有这个入口');
      if (o.act === 'remove') G.splice(i, 1); else if (o.act === 'on' || o.act === 'off') g.on = o.act === 'on';
      else if (o.act === 'back') { const h = g.was?.shift(); if (!h) throw new Oops(409, '没有更早的一版'); Object.assign(g, { rev: h.rev, doc: h.doc }); }
      else if (o.act === 'set') { if (o.at) g.at = vec(o.at, 3, -400, 400) || g.at; if (o.rot !== undefined) g.rot = num(o.rot, -3600, 3600) ?? g.rot; if (o.name) g.name = clean(o.name, 20).replace(/[<>]/g, '') || g.name; if (STYLES[o.style]) g.style = o.style; if (['here', 'enter'].includes(o.mode)) g.mode = o.mode; } else throw new Oops(400, '没这个操作');
      main.save(); log(`gate-${o.act}`, user, { gate: key }); emit.all({ t: 'world', id: 'main' });
      return {};
    },

    // ---------------- 玩家那边来的。id 可以是世界,也可以是入口 e:G3(榜单分开记,作者自己试玩的分数进不了主世界的榜)
    owner(user, id) { const g = String(id).startsWith('e:') ? main.data.gates.find((x) => `e:${x.key}` === id) : null; if (g) return worlds.get(g.id) || null; return main.data.layers.some((l) => l.id === id) ? worlds.get(id) : get(user, id); },
    feedback(user, id, { text, at }) { const w = api.owner(user, id); text = clean(text, 300); if (!text) throw new Oops(400, '写点什么'); if (!w) return {}; (w.feedback ??= []).push({ at: Date.now(), who: user.name, text, where: vec(at, 2, -400, 400) }); w.feedback = w.feedback.slice(-60); save(w); emit.user(w.by, { t: 'say', text: `${user.name} 给“${w.name}”留了话:${text.slice(0, 40)}` }); return {}; },
    report(user, id, { mod, text }) { let w; try { w = api.owner(user, id); } catch { return {}; } if (!w || w.gone) return {}; const t = clean(text, 600), last = (w.reports ??= []).at(-1); if (last?.text === t && last.mod === mod) { last.times = (last.times || 1) + 1; last.at = Date.now(); } else w.reports.push({ at: Date.now(), mod: clean(mod, 40), text: t, rev: w.rev }); w.reports = w.reports.slice(-40); save(w); return {}; },
    board(user, id) { if (!api.seen(user, id) || id === 'main') throw new Oops(404, '没有榜'); return jsonFile(String(id).startsWith('e:') ? path.join(dataDir, 'boards', `${id.slice(2)}.json`) : path.join(dir, id, 'boards.json'), {}); },
    score(user, id, { name, order, score }) { const f = api.board(user, id); name = clean(name, 20).replace(/^__/, '') || '主榜'; score = Number(score); if (!Number.isFinite(score)) throw new Oops(400, '分数不对'); const b = (Object.hasOwn(f.data, name) ? f.data[name] : (Object.keys(f.data).length < 10 ? (f.data[name] = { order: order === 'low' ? 'low' : 'high', rows: [] }) : null)); if (!b) throw new Oops(409, '榜太多了,最多 10 个'); const better = (a, c) => (b.order === 'low' ? a < c : a > c), old = b.rows.find((r) => r.u === user.id); if (old) { if (better(score, old.score)) Object.assign(old, { score, at: Date.now(), name: user.name }); } else b.rows.push({ u: user.id, name: user.name, score, at: Date.now() }); b.rows.sort((x, y) => (better(x.score, y.score) ? -1 : 1)); b.rows = b.rows.slice(0, 100); f.save(); return { rank: b.rows.findIndex((r) => r.u === user.id) + 1 }; },
    top(user, id, name) { const f = api.board(user, id), b = Object.hasOwn(f.data, name) ? f.data[name] : null; return { rows: (b?.rows || []).slice(0, 20).map((r) => ({ name: r.name, score: r.score, me: r.u === user.id })) }; },
    seen: (user, id) => { try { return id === 'main' || main.data.gates.some((g) => g.on && `e:${g.key}` === id) || (!user.visitor && !!get(user, id)); } catch { return false; } },
  };
  return api;
}
