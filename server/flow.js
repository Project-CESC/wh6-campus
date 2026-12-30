// 把一整个校园模型拆成“先下的一小份”和“后面补的”,第一次进门就不用等全部下完。
//   frame  骨架:每样东西叫什么、在哪、什么材料,贴图先用指甲盖大的缩略图
//   a      进门前要有的形状:地面、楼、树,大件一样不少,走进去看到的就是完整的学校;树叶的贴图坐标也在里面
//   b      其余的形状(栏杆、小灌木……)
//   u      其余的贴图坐标
//   t      贴图原图,一个字节不改,最后画面和一次下完的一样
// 每一包都不大,单独压缩、单独缓存,断了只补没下完的那几包。网页那半在 public/flow.js。
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import sharp from 'sharp';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import { FLOW } from './flow-files.js';

const COMPS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }, BYTES = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const mul = (a, b) => { const o = Array(16).fill(0); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; };
function local(n) {
  if (n.matrix) return n.matrix;
  const [x, y, z, w] = n.rotation || [0, 0, 0, 1], [sx, sy, sz] = n.scale || [1, 1, 1], [tx, ty, tz] = n.translation || [0, 0, 0];
  return [(1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0, 2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0, 2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0, tx, ty, tz, 1];
}

// 打包、存盘:名字就是内容的指纹,一样的东西只存一份
function keep(dir, buf, br) {
  const z = br ? zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_LGWIN]: 22, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buf.length } }) : buf, n = `${crypto.createHash('sha256').update(z).digest('hex').slice(0, 20)}.${br ? 'br' : 'bin'}`, to = path.join(dir, n);
  if (!fs.existsSync(to) || fs.statSync(to).size !== z.length) { fs.writeFileSync(`${to}.tmp`, z); fs.renameSync(`${to}.tmp`, to); }
  return { n, raw: buf.length, size: z.length };
}
const record = (out, r) => { fs.writeFileSync(`${out}.tmp`, JSON.stringify(r)); fs.renameSync(`${out}.tmp`, out); };

export async function flow({ file, out, dir, spawn = [0, 8], big = 5, pack = 240e3 }) {
  await MeshoptDecoder.ready; await MeshoptEncoder.ready;
  fs.mkdirSync(dir, { recursive: true });
  const glb = fs.readFileSync(file), jl = glb.readUInt32LE(12), src = JSON.parse(glb.toString('utf8', 20, 20 + jl)), bin = glb.subarray(20 + jl + 8);
  const J = structuredClone(src), images = new Set((J.images || []).map((i) => i.bufferView));
  if (J.accessors.some((a) => a.sparse) || (J.images || []).some((i) => i.bufferView === undefined) || J.buffers.some((b) => b.uri)) throw new Error('这种写法的模型不拆');

  // 每块数据给谁用,摆在哪、看着多大
  const users = src.bufferViews.map(() => ({ use: '', meshes: new Set(), leaf: false })), area = src.meshes.map(() => 0), edge = src.meshes.map(() => 0);
  src.meshes.forEach((m, i) => m.primitives.forEach((p) => { for (const [k, a] of [['INDEX', p.indices], ...Object.entries(p.attributes)]) { if (a === undefined) continue; const u = users[src.accessors[a].bufferView]; if (!u.use || /^TEXCOORD/.test(u.use)) u.use = k; u.meshes.add(i); if (/^leaf_/.test(src.materials?.[p.material]?.name || '')) u.leaf = true; } }));
  const walk = (i, up) => {
    const n = src.nodes[i], M = mul(up, local(n));
    if (n.mesh !== undefined) {
      const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      for (const p of src.meshes[n.mesh].primitives) { const a = src.accessors[p.attributes.POSITION], k = a.normalized ? { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 }[a.componentType] : 1; for (let c = 0; c < 8; c++) { const v = [0, 1, 2].map((d) => (c >> d & 1 ? a.max[d] : a.min[d]) / k); for (let r = 0; r < 3; r++) { const w = M[r] * v[0] + M[4 + r] * v[1] + M[8 + r] * v[2] + M[12 + r]; lo[r] = Math.min(lo[r], w); hi[r] = Math.max(hi[r], w); } } }
      const size = [0, 1, 2].map((d) => hi[d] - lo[d]).sort((a, b) => b - a), gap = Math.hypot(Math.max(lo[0] - spawn[0], 0, spawn[0] - hi[0]), Math.max(lo[2] + spawn[1], 0, -spawn[1] - hi[2]));
      area[n.mesh] += size[0] * Math.max(size[1], 0.05) / Math.max(10, gap) ** 2; edge[n.mesh] = Math.max(edge[n.mesh], size[0]);
    }
    for (const c of n.children || []) walk(c, M);
  };
  for (const r of src.scenes[src.scene || 0].nodes) walk(r, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

  // 拆出顶点数据,重新压一遍
  const fills = [], round = 4096;
  src.bufferViews.forEach((v, i) => {
    if (images.has(i)) return;
    const u = users[i], e = v.extensions?.EXT_meshopt_compression; let raw;
    if (e) { raw = new Uint8Array(e.count * e.byteStride); MeshoptDecoder.decodeGltfBuffer(raw, e.count, e.byteStride, bin.subarray(e.byteOffset || 0, (e.byteOffset || 0) + e.byteLength), e.mode, e.filter); } else raw = new Uint8Array(bin.subarray(v.byteOffset || 0, (v.byteOffset || 0) + v.byteLength)); // 要一份自己的,下面会改
    const acc = src.accessors.filter((a) => a.bufferView === i), a = acc[0], stride = e?.byteStride || v.byteStride || (a ? COMPS[a.type] * BYTES[a.componentType] : 4); let data = raw, mode = 'RAW', count = raw.length / stride;
    if (u.use === 'TEXCOORD_0' && acc.every((x) => x.componentType === 5126) && stride === 8) { const f = new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4); for (let k = 0; k < f.length; k++) f[k] = Math.round(f[k] * round) / round; } // 精确到贴图的 1/4096,看不出来,压得小两成
    if (u.use === 'INDEX' && raw.length % stride === 0 && count % 3 === 0 && (stride === 2 || stride === 4)) { for (const [enc, m] of [['encodeIndexBuffer', 'TRIANGLES'], ['encodeIndexSequence', 'INDICES']]) { data = MeshoptEncoder[enc](raw, count, stride); mode = m; const back = new Uint8Array(raw.length); MeshoptDecoder.decodeGltfBuffer(back, count, stride, data, m); if (!Buffer.compare(back, raw)) break; } } // 第一种更小,但偶尔会把三角形换个起点;要一模一样 else if (u.use && u.use !== 'INDEX' && stride % 4 === 0 && stride <= 256 && Number.isInteger(count)) { data = MeshoptEncoder.encodeVertexBuffer(raw, count, stride); mode = 'ATTRIBUTES'; }
    if (mode !== 'RAW') { const back = new Uint8Array(raw.length); MeshoptDecoder.decodeGltfBuffer(back, count, stride, data, mode); if (Buffer.compare(back, raw)) throw new Error('压完对不上'); }
    const meshes = [...u.meshes], ground = meshes.some((m) => /^(ground|walls)/.test(src.meshes[m].name || '') || edge[m] > 90);
    fills.push({ i, use: u.use, leaf: u.leaf, data: Buffer.from(data), mode, count, stride, len: raw.length, score: meshes.reduce((s, m) => s + area[m], 0), ground });
    J.bufferViews[i] = { buffer: 0, byteLength: raw.length, ...((v.byteStride || e) && u.use !== 'INDEX' && { byteStride: stride }), ...(v.target && { target: v.target }), extras: { f: 1 } };
  });
  const gain = (f) => (f.ground ? 1e6 : 0) + f.score / f.data.length, shape = fills.filter((f) => !/^TEXCOORD/.test(f.use) && f.use !== 'INDEX' && f.use), uv = fills.filter((f) => /^TEXCOORD/.test(f.use));
  shape.sort((a, b) => gain(b) - gain(a)); uv.sort((a, b) => b.leaf - a.leaf || gain(b) - gain(a));
  // 同一个东西的位置和法线要一起到:按网格凑齐
  const byMesh = new Map(), order = []; for (const f of shape) { const k = [...users[f.i].meshes][0]; if (!byMesh.has(k)) { byMesh.set(k, []); order.push(k); } byMesh.get(k).push(f); }
  const a = fills.filter((f) => f.use === 'INDEX' || !f.use), b = []; let sum = 0, seen = 0; const total = area.reduce((x, y) => x + y, 0);
  for (const k of order) { const l = byMesh.get(k), n = l.reduce((s, f) => s + f.data.length, 0); if (l.some((f) => f.ground) || edge[k] >= big || area[k] / total > 0.002) { sum += n; seen += area[k]; a.push(...l); } else b.push(...l); }

  const packs = [];
  const save = (buf, br) => keep(dir, buf, br);
  const put = (kind, list) => { let cur = [], n = 0; const flush = () => { if (!cur.length) return; const views = cur.map((f) => { return [f.i, f.data.length, f.count, f.stride, f.mode]; }); packs.push({ kind, ...save(Buffer.concat(cur.map((f) => f.data)), true), views }); cur = []; n = 0; }; for (const f of list) { if (n && n + f.data.length > pack * 2.2) flush(); cur.push(f); n += f.data.length; } flush(); };
  put('a', [...a, ...uv.filter((f) => f.leaf)]); put('b', b); put('u', uv.filter((f) => !f.leaf));

  // 贴图:原图照搬,骨架里先放缩略图
  const thumbs = [], full = [];
  for (const [k, im] of (src.images || []).entries()) {
    const v = src.bufferViews[im.bufferView], data = bin.subarray(v.byteOffset || 0, (v.byteOffset || 0) + v.byteLength), tex = src.textures.map((t, i) => [t, i]).filter(([t]) => (t.extensions?.EXT_texture_webp?.source ?? t.source) === k).map(([, i]) => i);
    let score = 0, leaf = false; (src.materials || []).forEach((m, mi) => { const p = m.pbrMetallicRoughness || {}, main = tex.includes(p.baseColorTexture?.index) || tex.includes(m.emissiveTexture?.index), any = main || tex.includes(m.normalTexture?.index) || tex.includes(p.metallicRoughnessTexture?.index); if (!any) return; if (/^leaf_/.test(m.name || '')) leaf = true; src.meshes.forEach((q, qi) => { if (q.primitives.some((x) => x.material === mi)) score += area[qi] * (main ? 1 : 0.15); }); });
    const meta = await sharp(data).metadata(), alpha = meta.hasAlpha && !(await sharp(data).stats()).isOpaque, t = await sharp(data).resize(alpha ? 48 : 8, alpha ? 48 : 8, { fit: 'inside', withoutEnlargement: true }).webp({ quality: alpha ? 45 : 70, alphaQuality: 60, effort: 6 }).toBuffer();
    if (t.length < data.length) { thumbs.push(t); full.push({ i: k, data: Buffer.from(data), mime: im.mimeType || 'image/webp', score: (score + 1e-6) / Math.sqrt(data.length) * (leaf ? 3 : 1) }); } else thumbs.push(Buffer.from(data));
  }
  full.sort((x, y) => y.score - x.score);
  { let cur = [], n = 0; const flush = () => { if (!cur.length) return; const items = cur.map((x) => { return [x.i, x.data.length, x.mime]; }); packs.push({ kind: 't', ...save(Buffer.concat(cur.map((x) => x.data)), false), images: items }); cur = []; n = 0; }; for (const x of full) { if (n && n + x.data.length > pack) flush(); cur.push(x); n += x.data.length; } flush(); }

  // 骨架:位置留到 0.1 毫米,名字和结构不动
  const R = (d) => (x) => Math.round(x * d) / d;
  for (const n of J.nodes) { if (n.translation) n.translation = n.translation.map(R(1e4)); if (n.rotation) n.rotation = n.rotation.map(R(1e5)); if (n.scale) n.scale = n.scale.map((x) => Number(x.toPrecision(6))); }
  for (const x of J.accessors) if (!('min' in x && COMPS[x.type] === 3)) { delete x.min; delete x.max; }
  const parts = []; let at = 0; (J.images || []).forEach((im, k) => { const t = thumbs[k], pad = (4 - t.length % 4) % 4; J.bufferViews[im.bufferView] = { buffer: 0, byteOffset: at, byteLength: t.length }; im.mimeType = t.length < src.bufferViews[im.bufferView].byteLength ? 'image/webp' : im.mimeType; parts.push(t, Buffer.alloc(pad)); at += t.length + pad; });
  if (!at) { parts.push(Buffer.alloc(4)); at = 4; }
  J.buffers = [{ byteLength: at }];
  for (const k of ['extensionsUsed', 'extensionsRequired']) if (J[k]) { J[k] = J[k].filter((x) => !/meshopt_compression/.test(x)); if (!J[k].length) delete J[k]; }
  let js = Buffer.from(JSON.stringify(J)); js = Buffer.concat([js, Buffer.alloc((4 - js.length % 4) % 4, 32)]);
  const head = Buffer.alloc(20), mid = Buffer.alloc(8); head.write('glTF'); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + js.length + at, 8); head.writeUInt32LE(js.length, 12); head.write('JSON', 16); mid.writeUInt32LE(at); mid.write('BIN\0', 4);
  const whole = Buffer.concat([head, js, mid, ...parts]), frame = []; for (let i = 0; i < whole.length; i += 1.2e6) frame.push({ kind: 'frame', ...save(whole.subarray(i, i + 1.2e6), true) });
  const r = { v: FLOW, frame, packs, seen: Math.round(seen / (total || 1) * 1000) / 1000 };
  record(out, r);
  const n = (k) => packs.filter((p) => p.kind === k).reduce((s, p) => s + p.size, 0);
  return { frame: frame.reduce((s, p) => s + p.size, 0), a: n('a'), b: n('b'), u: n('u'), t: n('t'), seen: r.seen, packs: packs.length };
}

// 天空的小图:每 4×4 点取平均。RGBE 的 .hdr,读得懂压缩和不压缩两种
export function tinySky(buf, k = 4) {
  const top = buf.indexOf('\n\n') + 2, eol = buf.indexOf('\n', top), [, h, w] = /-Y (\d+) \+X (\d+)/.exec(buf.toString('latin1', top, eol)).map(Number); let p = eol + 1; const px = new Uint8Array(w * h * 4);
  if (w < 8 || w > 32767 || buf[p] !== 2 || buf[p + 1] !== 2 || buf[p + 2] & 128) px.set(buf.subarray(p, p + px.length)); else for (let y = 0; y < h; y++) { p += 4; for (let c = 0; c < 4; c++) for (let x = 0; x < w;) { let n = buf[p++]; if (n > 128) { n -= 128; const v = buf[p++]; while (n--) px[(y * w + x++) * 4 + c] = v; } else while (n--) px[(y * w + x++) * 4 + c] = buf[p++]; } }
  if (w < 64 || h < 32) return null;
  const W = w / k | 0, H = h / k | 0, o = Buffer.alloc(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const s = [0, 0, 0]; for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) { const q = ((y * k + j) * w + x * k + i) * 4, f = px[q + 3] ? 2 ** (px[q + 3] - 136) : 0; for (let c = 0; c < 3; c++) s[c] += px[q + c] * f; } const v = s.map((z) => z / k / k), m = Math.max(...v), t = (y * W + x) * 4; if (m > 1e-32) { const e = Math.ceil(Math.log2(m) + 1e-9), f = 256 / 2 ** e; for (let c = 0; c < 3; c++) o[t + c] = Math.min(255, v[c] * f); o[t + 3] = e + 128; } }
  if (o[0] === 2 && o[1] === 2 && o[2] < 128) o[1] = 3; // 免得被当成压缩过的
  return Buffer.concat([Buffer.from(`#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${H} +X ${W}\n`), o]);
}

// 进门先用的小天空、小地面阴影,大的等人走起来再下
export async function tiny({ sky, ao, out, dir }) {
  fs.mkdirSync(dir, { recursive: true });
  const s = tinySky(fs.readFileSync(sky)), r = { v: FLOW, ...(s && { sky: keep(dir, s, true) }) }, m = await sharp(ao).metadata();
  if (m.width >= 512) { const b = await sharp(ao).resize(m.width >> 3).webp({ quality: 80, effort: 6 }).toBuffer(); if (b.length < fs.statSync(ao).size / 2) r.ao = keep(dir, b, false); }
  record(out, r); return { sky: r.sky?.size, ao: r.ao?.size };
}
