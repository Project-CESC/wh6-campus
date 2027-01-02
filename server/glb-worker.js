// 处理模型的重活都在这个子进程里做:就算有人传了个坏文件把它弄崩,网站也不受影响。
// 用法(由 models.js 调用): node glb-worker.js parts|extract|check|asset|model|image|flow|tiny|sculpt|inspect|unpack|palette <json 参数>;结果打印成一行 JSON。
import fs from 'node:fs';
import zlib from 'node:zlib';
import { NodeIO, getBounds } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, prune, dequantize, meshopt, textureCompress, unpartition } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import validator from 'gltf-validator';
import sharp from 'sharp';
import { PARTS, FITTINGS } from './parts.config.js';
import { raised } from '../public/lift.js';
import { flow, tiny } from './flow.js';
import * as S from './sculpt.js';

class Bad extends Error {} // 给上传的人看的话
const bad = (m) => { throw new Bad(m); };
sharp.cache(false);
sharp.concurrency(1);

async function io() {
  await MeshoptDecoder.ready;
  await MeshoptEncoder.ready;
  return new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
}
const base = (name) => name.replace(/\.\d+$/, '');
const r2 = (v) => Math.round(v * 100) / 100;

// 每个顶层物体的世界包围盒。和网页一样按“每种材质一块”分别转到世界坐标再合并,转过角度的物体两边才对得上
function boxes(scene) {
  const cache = new Map();
  const local = (p) => {
    if (!cache.has(p)) { const a = p.getAttribute('POSITION'); cache.set(p, { b: [...a.getMinNormalized([]), ...a.getMaxNormalized([])], tris: (p.getIndices() || a).getCount() / 3 }); }
    return cache.get(p);
  };
  return scene.listChildren().map((top) => {
    const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    let tris = 0;
    top.traverse((n) => {
      if (!n.getMesh()) return;
      const m = n.getWorldMatrix();
      for (const prim of n.getMesh().listPrimitives()) {
        const { b, tris: t } = local(prim);
        tris += t;
        for (let c = 0; c < 8; c++) {
          const p = [b[c & 1 ? 3 : 0], b[c & 2 ? 4 : 1], b[c & 4 ? 5 : 2]];
          for (let i = 0; i < 3; i++) {
            const v = m[i] * p[0] + m[4 + i] * p[1] + m[8 + i] * p[2] + m[12 + i];
            box[i] = Math.min(box[i], v); box[i + 3] = Math.max(box[i + 3], v);
          }
        }
      }
    });
    return { name: top.getName(), box, tris };
  });
}

// 网页加载时会把办公楼一带抬高(public/lift.js)。这里对单个物体照样抬,算出来的坐标、下载的模型才和看到的一致。
// 整块弯曲的大网格(地面、围墙)不在认领范围里,不用管。规则改了的话两边要一起改。
function applyLift(scene, r) {
  if (!r?.live) return;
  const feet = new Map(), names = scene.listChildren().map((n) => n.getName());
  if (![...r.live.bend, ...r.live.office].every((k) => names.includes(k))) return;
  const foot = (p) => {
    if (!feet.has(p)) {
      const a = p.getAttribute('POSITION'), lo = a.getMinNormalized([])[1], lim = lo + (a.getMaxNormalized([])[1] - lo) * 0.03, s = [0, 0, 0], v = [];
      let n = 0;
      for (let i = 0; i < a.getCount(); i++) { a.getElement(i, v); if (v[1] <= lim) { s[0] += v[0]; s[1] += v[1]; s[2] += v[2]; n++; } }
      feet.set(p, s.map((x) => x / (n || 1)));
    }
    return feet.get(p);
  };
  for (const top of scene.listChildren()) {
    const name = top.getName();
    if (r.live.bend.includes(name) || r.live.keep.includes(name)) continue;
    let dz = 0;
    if (r.live.office.includes(name)) dz = r.h;
    else {
      let low = null;
      top.traverse((n) => {
        const m = n.getWorldMatrix();
        for (const p of n.getMesh()?.listPrimitives() || []) { const f = foot(p), w = [0, 1, 2].map((i) => m[i] * f[0] + m[4 + i] * f[1] + m[8 + i] * f[2] + m[12 + i]); if (!low || w[1] < low[1]) low = w; }
      });
      if (!low) continue;
      const x = low[0], y = -low[2];
      if (x < r.xw - 9 || x > r.x1 || y < r.south || y > r.north) continue;
      dz = x > r.xw - 0.15 && x < r.x0 && y > 0 && y < r.y1 + 1 ? r.h : raised(r, x, y);
    }
    if (dz) { const t = top.getTranslation(); top.setTranslation([t[0], t[1] + dz, t[2]]); }
  }
}

// 从全校模型里认出每栋楼由哪些物体组成
async function parts({ glb, out, objects, raise }) {
  const doc = await (await io()).read(glb);
  const scene = doc.getRoot().listScenes()[0];
  applyLift(scene, raise);
  const all = boxes(scene);
  const count = new Map();
  for (const o of all) count.set(o.name, (count.get(o.name) || 0) + 1);
  const list = PARTS.map(([id, name, own]) => {
    const mine = all.filter((o) => own.test(base(o.name)) && count.get(o.name) === 1);
    const box = mine.reduce((a, o) => a.map((v, i) => (i < 3 ? Math.min(v, o.box[i]) : Math.max(v, o.box[i]))), [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]);
    return { id, name, box, tris: mine.reduce((a, o) => a + o.tris, 0), nodes: mine.map((o) => o.name) };
  }).filter((p) => p.nodes.length);
  const size = (b) => (b[3] - b[0]) * (b[5] - b[2]);
  for (const o of all) {
    if (!FITTINGS.test(base(o.name)) || count.get(o.name) !== 1) continue;
    const c = [0, 1, 2].map((i) => (o.box[i] + o.box[i + 3]) / 2);
    const hit = list.filter((p) => c.every((v, i) => v >= p.box[i] - 0.8 && v <= p.box[i + 3] + 0.8)).sort((a, b) => size(a.box) - size(b.box))[0];
    if (hit) { hit.nodes.push(o.name); hit.tris += o.tris; }
  }
  // 单个能挪的小件(门窗、树、灯……),给 AI 接口查坐标用。写法要和网页 studio.js 里认东西的办法一致
  const where = new Map(list.flatMap((p) => p.nodes.map((n) => [n, p.id])));
  const uses = new Map();
  for (const top of scene.listChildren()) top.traverse((n) => { const m = n.getMesh(); if (m) uses.set(m, (uses.get(m) || 0) + 1); });
  const small = [];
  scene.listChildren().forEach((top, i) => {
    let proto = true;
    top.traverse((n) => { const m = n.getMesh(); if (m && uses.get(m) < 2) proto = false; });
    if (!proto || !all[i].tris) return;
    const b = all[i].box, r3 = (v) => Math.round(v * 1000) / 1000;
    const tag = all[i].name.replace(/\s/g, '_').replace(/[[\].:/]/g, '').replace(/\d{3,}$/, '');
    small.push({ object: tag, part: where.get(all[i].name) || '', center: [r3((b[0] + b[3]) / 2), r3(-(b[2] + b[5]) / 2), r3((b[1] + b[4]) / 2)], size: [r3(b[3] - b[0]), r3(b[5] - b[2]), r3(b[4] - b[1])] });
  });
  fs.writeFileSync(objects, JSON.stringify(small));
  for (const p of list) { p.box = p.box.map(r2); p.tris = Math.round(p.tris); }
  fs.writeFileSync(`${out}.tmp`, JSON.stringify(list));
  fs.renameSync(`${out}.tmp`, out);
  return { parts: list.length };
}

// 抠出一栋楼,存成 Blender 等软件都能直接打开的普通 GLB
async function extract({ glb, nodes, out, raise }) {
  const doc = await (await io()).read(glb);
  doc.setLogger({ debug() {}, info() {}, warn() {}, error() {} });
  const keep = new Set(nodes), root = doc.getRoot();
  applyLift(root.listScenes()[0], raise);
  for (const top of root.listScenes()[0].listChildren()) if (!keep.has(top.getName())) top.dispose();
  await S.plain(doc);
  fs.writeFileSync(`${out}.tmp`, await (await io()).writeBinary(doc));
  fs.renameSync(`${out}.tmp`, out);
  return { size: fs.statSync(out).size };
}

const OK_EXT = new Set(['KHR_materials_emissive_strength', 'KHR_materials_unlit', 'KHR_materials_specular', 'KHR_materials_ior', 'KHR_materials_clearcoat', 'KHR_materials_sheen',
  'KHR_materials_transmission', 'KHR_materials_volume', 'KHR_materials_iridescence', 'KHR_materials_anisotropy', 'KHR_texture_transform', 'KHR_mesh_quantization', 'EXT_meshopt_compression', 'KHR_meshopt_compression', 'EXT_texture_webp', 'KHR_lights_punctual']);
const LIMIT = { tris: 600e3, prims: 900, copies: 8000, nodes: 4000, images: 64, elements: 12e6, pixels: 8192 * 8192 };

// 先看一遍上传的 .glb 有没有毛病,没有就解开
async function vet(buf, LIMIT) {
  if (buf.length < 28 || buf.readUInt32LE(0) !== 0x46546c67) bad('这不是 GLB 文件。Blender 里选 文件 → 导出 → glTF 2.0,格式选 glTF 二进制(.glb)');
  if (buf.readUInt32LE(4) !== 2 || buf.readUInt32LE(8) !== buf.length) bad('文件不完整,可能没传完,重新导出再传一次');
  const jlen = buf.readUInt32LE(12);
  if (buf.readUInt32LE(16) !== 0x4e4f534a || jlen > 20e6 || 20 + jlen > buf.length) bad('文件结构不对');
  let j;
  try { j = JSON.parse(buf.toString('utf8', 20, 20 + jlen)); } catch { bad('文件结构不对'); }
  const arr = (k) => (Array.isArray(j[k]) ? j[k] : []);
  // 先看目录再解数据,免得几 KB 的文件解出几个 G
  if ([...arr('buffers'), ...arr('images')].some((x) => x?.uri !== undefined)) bad('贴图要打包在文件里:导出格式选“glTF 二进制(.glb)”,别选分开的那种');
  const ext = [...new Set([...(j.extensionsUsed || []), ...(j.extensionsRequired || [])])];
  if (ext.includes('KHR_draco_mesh_compression')) bad('导出时别勾“压缩(Draco)”,网站会自己压');
  const odd = (j.extensionsRequired || []).filter((e) => !OK_EXT.has(e));
  if (odd.length) bad(`用了网页不支持的功能:${odd.slice(0, 3).join('、').slice(0, 80)}`);
  const elements = arr('accessors').reduce((a, x) => a + (Number(x?.count) > 0 ? Number(x.count) : 0), 0);
  const inflated = arr('bufferViews').reduce((a, x) => a + (Number(x?.byteLength) || 0) + (Number(x?.extensions?.EXT_meshopt_compression?.count || x?.extensions?.KHR_meshopt_compression?.count || 0) * 256), 0);
  if (!Number.isFinite(elements) || elements > LIMIT.elements || inflated > 1.5e9) bad('模型太大了,减一减面再传');
  if (arr('nodes').length > LIMIT.nodes) bad(`零件太多(${arr('nodes').length} 个),合并一些再传,最多 ${LIMIT.nodes} 个`);
  if (arr('images').length > LIMIT.images) bad(`贴图太多(${arr('images').length} 张),最多 ${LIMIT.images} 张`);

  // 有的墙没贴图坐标却带着贴图,原版里就有,网页照样画得出
  const report = await validator.validateBytes(new Uint8Array(buf), { maxIssues: 50, ignoredIssues: ['MESH_PRIMITIVE_TOO_FEW_TEXCOORDS'], externalResourceFunction: () => Promise.reject(new Error('no')) });
  const hard = report.issues.messages.filter((m) => m.severity === 0 && !/^(ACCESSOR_(VECTOR3_NON_UNIT|MIN_MISMATCH|MAX_MISMATCH)|UNSUPPORTED_EXTENSION|IMAGE_)/.test(m.code));
  if (hard.length) bad(`文件有错,网页打不开:${hard[0].code}。在 Blender 里重新导出一次试试`);

  const store = await io();
  let doc;
  try { doc = await store.readBinary(new Uint8Array(buf)); } catch { bad('文件打不开,重新导出一次试试'); }
  doc.setLogger({ debug() {}, info() {}, warn() {}, error() {} });
  return { doc, store };
}

// 检查上传的楼,没问题就压成网页用的高、低两份
// part.free:位置随便放(新盖的楼、用指令大改的楼),只要还在校园附近;nav:顺便算一份碰撞网格,orig 是这栋楼原来的样子
async function check({ file, part, hi, lo, nav, orig }) {
  const { doc, store } = await vet(fs.readFileSync(file), LIMIT);
  const root = doc.getRoot(), notes = [];
  const scene = root.getDefaultScene() || root.listScenes()[0];
  if (!scene) bad('文件里是空的');
  for (const s of root.listScenes()) if (s !== scene) s.dispose();
  // 只要静态的模型:动画、骨骼、相机、灯都去掉
  if (root.listAnimations().length) notes.push('动画去掉了');
  for (const x of [...root.listAnimations(), ...root.listSkins(), ...root.listCameras()]) x.dispose();
  for (const e of root.listExtensionsUsed()) {
    if (/lights_punctual/.test(e.extensionName)) { notes.push('灯光去掉了,网页用的是校园里的太阳'); e.dispose(); }
    else if (/transmission|volume/.test(e.extensionName)) { notes.push('真实折射的玻璃手机跑不动,改成了普通材质'); e.dispose(); }
    else if (!OK_EXT.has(e.extensionName)) e.dispose();
  }
  await doc.transform(unpartition(), dedup(), prune({ keepExtras: false }), dequantize());
  for (const m of root.listMeshes()) for (const p of m.listPrimitives()) {
    if (p.getMode() !== 4) p.dispose();
    else for (const t of p.listTargets()) p.removeTarget(t);
  }
  let tris = 0, prims = 0, n = 0;
  const kinds = new Set(); // 同一个网格摆很多份(窗、栏杆),网页会合起来画,只算一次
  scene.traverse((node) => {
    node.setExtras({});
    // 这几类名字在网页里有特殊处理(地面阴影、省流隐藏),别让上传的东西误撞上
    node.setName(String(node.getName() || `${part.id}_${n}`).replace(/[^\w\u4e00-\u9fff .-]/g, '').replace(/^(ground|tuft)/i, 'part_$1').slice(0, 40)); n++;
    for (const p of node.getMesh()?.listPrimitives() || []) { prims++; kinds.add(p); tris += (p.getIndices() || p.getAttribute('POSITION'))?.getCount() / 3 || 0; }
  });
  if (!tris) bad('文件里没有模型。导出时看看是不是勾了“仅选中的物体”却没选东西');
  if (tris > LIMIT.tris) bad(`面数太多:${Math.round(tris / 1e4)} 万个三角面,手机会卡。这一栋最多 ${LIMIT.tris / 1e4} 万`);
  if (kinds.size > LIMIT.prims || prims > LIMIT.copies) bad(`零件太多:${kinds.size} 种、${prims} 块,网页会卡。把不重复的合并一下,重复的用“关联复制”(Alt+D)。最多 ${LIMIT.prims} 种、${LIMIT.copies} 块`);
  const b = getBounds(scene), box = [...b.min, ...b.max];
  if (!box.every(Number.isFinite)) bad('模型里有坏掉的顶点');
  const c = (k, i) => (k[i] + k[i + 3]) / 2, P = part.box || box;
  if (part.free && [[-320, 320], [-60, 220], [-400, 260]].some(([a, z], i) => box[i] < a || box[i + 3] > z)) bad(`离校园太远了:现在在东西 ${r2(box[0])}~${r2(box[3])}、南北 ${r2(-box[5])}~${r2(-box[2])}、高 ${r2(box[1])}~${r2(box[4])}。坐标要用校园地图的绝对坐标,单位米`);
  const out = !part.free && [0, 1, 2].some((i) => box[i] < P[i] - (i === 1 ? 6 : 15) || box[i + 3] > P[i + 3] + (i === 1 ? 20 : 15));
  if (out) {
    const w = Math.max(box[3] - box[0], box[5] - box[2]), W = Math.max(P[3] - P[0], P[5] - P[2]);
    bad(w > W * 20 || w < W / 20 ? '大小差太多,单位可能不是米' : `位置不对:中心应该在 (${r2(c(P, 0))}, ${r2(-c(P, 2))}) 附近,现在在 (${r2(c(box, 0))}, ${r2(-c(box, 2))})。改的时候别挪原点,直接在下载的那份上改`);
  }
  for (const t of root.listTextures()) {
    let meta;
    try { meta = await sharp(t.getImage(), { limitInputPixels: LIMIT.pixels }).metadata(); } catch { bad(`贴图“${String(t.getName()).slice(0, 30)}”读不出来,换成 JPG 或 PNG`); }
    if (!['jpeg', 'png', 'webp'].includes(meta.format)) bad('贴图只收 JPG、PNG、WebP');
    if (meta.width * meta.height > LIMIT.pixels) bad('有贴图超过 8192×8192');
  }
  const solid = nav ? await S.walls({ scene, orig, out: nav }, KIT) : false;
  // 贴图一律重新编码,原图里夹带的东西带不进来
  const make = async (size, to) => {
    const d = await store.readBinary(await store.writeBinary(doc));
    d.setLogger({ debug() {}, info() {}, warn() {}, error() {} });
    await d.transform(textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [size, size], limitInputPixels: true }), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
    fs.writeFileSync(to, await store.writeBinary(d));
    return fs.statSync(to).size;
  };
  const sizeLo = await make(1024, lo), sizeHi = await make(2048, hi);
  const big = P[4] - P[1];
  if (Math.abs((box[4] - box[1]) - big) > Math.max(1, big * 0.25)) notes.push(`高度从 ${r2(big)} 米变成了 ${r2(box[4] - box[1])} 米`);
  return { tris: Math.round(tris), prims: kinds.size, copies: prims, box: box.map(r2), textures: root.listTextures().length, sizeHi, sizeLo, solid, notes: [...new Set(notes)] };
}

const KIT = { io, bad };
// 按指令改完,接着走和上传一样的检查
async function sculpt(a) { const { miss } = await S.sculpt({ ...a, out: a.tmp }, KIT); return { ...(await check({ ...a, file: a.tmp })), miss }; }
const inspect = (a) => S.inspect(a, KIT), unpack = (a) => S.unpack(a, KIT), palette = (a) => S.palette(a, KIT);

// 平行世界里用的模型:随便什么形状都行,只管大小。原点不动,动画和骨架去掉
const FREE = { tris: 200e3, prims: 200, copies: 3000, nodes: 3000, images: 24, elements: 6e6, pixels: 8192 * 8192 };
async function model({ file, out }) {
  const { doc, store } = await vet(fs.readFileSync(file), FREE), root = doc.getRoot(), scene = root.getDefaultScene() || root.listScenes()[0];
  if (!scene) bad('文件里没有场景');
  for (const s of root.listScenes()) if (s !== scene) s.dispose();
  for (const a of root.listAnimations()) a.dispose();
  for (const n of root.listNodes()) { if (n.getCamera()) n.setCamera(null); if (n.getSkin()) n.setSkin(null); n.setExtras({}); }
  for (const ext of root.listExtensionsUsed()) if (ext.extensionName === 'KHR_lights_punctual') ext.dispose();
  await doc.transform(dedup(), prune());
  let tris = 0, copies = 0; const kinds = new Set();
  scene.traverse((n) => { for (const p of n.getMesh()?.listPrimitives() || []) { copies++; kinds.add(p); tris += (p.getIndices() || p.getAttribute('POSITION'))?.getCount() / 3 || 0; } });
  if (!tris) bad('文件里没有模型');
  if (tris > FREE.tris) bad(`面数太多:${Math.round(tris / 1e4)} 万,最多 ${FREE.tris / 1e4} 万`);
  if (kinds.size > FREE.prims || copies > FREE.copies) bad(`零件太多:${kinds.size} 种、${copies} 块,最多 ${FREE.prims} 种、${FREE.copies} 块。合并一下`);
  const b = getBounds(scene), box = [...b.min, ...b.max];
  if (!box.every(Number.isFinite)) bad('模型里有坏掉的顶点');
  for (const t of root.listTextures()) { let m; try { m = await sharp(t.getImage(), { limitInputPixels: FREE.pixels }).metadata(); } catch { bad('有贴图读不出来,换成 JPG 或 PNG'); } if (!['jpeg', 'png', 'webp'].includes(m.format)) bad('贴图只收 JPG、PNG、WebP'); }
  await doc.transform(textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [1024, 1024], limitInputPixels: true }), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  fs.writeFileSync(out, await store.writeBinary(doc));
  const notes = []; if (Math.abs(b.min[1]) > 0.05) notes.push(`模型底面不在原点(底在 ${r2(b.min[1])} 米),摆的时候 at 的高度要减掉它`); if (Math.max(b.max[0] - b.min[0], b.max[2] - b.min[2], b.max[1] - b.min[1]) > 200) notes.push('有 200 米那么大,单位是不是米?可以用 scale 缩小');
  return { tris: Math.round(tris), box: { x: [r2(b.min[0]), r2(b.max[0])], y: [r2(-b.max[2]), r2(-b.min[2])], h: [r2(b.min[1]), r2(b.max[1])] }, textures: root.listTextures().length, notes };
}
// 贴图:一律重新编码,最长边 2048
async function image({ file, out }) {
  let m; try { m = await sharp(file, { limitInputPixels: FREE.pixels }).metadata(); } catch { bad('这张图读不出来'); }
  if (!['jpeg', 'png', 'webp'].includes(m.format)) bad('只收 JPG、PNG、WebP');
  const r = await sharp(file, { limitInputPixels: FREE.pixels }).rotate().resize(2048, 2048, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 86 }).toFile(out);
  return { width: r.width, height: r.height };
}

// 网页资源瘦身:地面阴影换成 WebP,其余预先压好 brotli
async function asset({ file, out, kind }) {
  let buf = fs.readFileSync(file);
  if (kind === 'webp') buf = await sharp(buf).webp({ quality: 92, effort: 5 }).toBuffer();
  else buf = zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9, [zlib.constants.BROTLI_PARAM_LGWIN]: 24, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buf.length } });
  fs.writeFileSync(`${out}.tmp`, buf);
  fs.renameSync(`${out}.tmp`, out);
  return { size: buf.length };
}

const [, , cmd, arg] = process.argv;
try {
  const result = await { parts, extract, check, asset, model, image, flow, tiny, sculpt, inspect, unpack, palette }[cmd](JSON.parse(arg === '-' ? fs.readFileSync(0, 'utf8') : arg));
  console.log(JSON.stringify({ ok: true, ...result }));
} catch (e) {
  if (!(e instanceof Bad)) console.error(e);
  console.log(JSON.stringify({ ok: false, why: e instanceof Bad ? e.message : '处理的时候出错了' }));
  process.exitCode = e instanceof Bad ? 2 : 1;
}
