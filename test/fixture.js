// 测试用的小校园:几栋方块楼、一排窗、几盏灯。
import fs from 'node:fs';
import path from 'node:path';
import { Document, NodeIO } from '@gltf-transform/core';
import { EXTTextureWebP } from '@gltf-transform/extensions';
import sharp from 'sharp';

export async function tinyCampus(dir, { pot, webp: useWebp } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const doc = new Document(), buf = doc.createBuffer(), scene = doc.createScene();
  const px = await sharp(Buffer.from(Array.from({ length: 64 * 64 * 3 }, (_, i) => (i * 7919) % 251)), { raw: { width: 64, height: 64, channels: 3 } }).png().toBuffer();
  const webp = await sharp(px).webp().toBuffer(); if (useWebp) doc.createExtension(EXTTextureWebP).setRequired(true); // 真校园的贴图是 WebP,这里也留一张
  const mat = (n) => doc.createMaterial(n).setBaseColorTexture(doc.createTexture(n).setImage(useWebp && n === 'paving' ? webp : px).setMimeType(useWebp && n === 'paving' ? 'image/webp' : 'image/png'));
  const cube = (name, m) => {
    const p = [], n = [], t = [], ix = [];
    for (const [a, b, c, s] of [[0, 1, 2, 1], [0, 1, 2, -1], [1, 2, 0, 1], [1, 2, 0, -1], [2, 0, 1, 1], [2, 0, 1, -1]]) {
      const k = p.length / 3;
      for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const q = [0, 0, 0], w = [0, 0, 0]; q[a] = u * s / 2; q[b] = v / 2; q[c] = s / 2; w[c] = s; p.push(...q); n.push(...w); t.push((u + 1) / 2, (v + 1) / 2); }
      ix.push(k, k + 1, k + 2, k, k + 2, k + 3);
    }
    const acc = (type, arr) => doc.createAccessor().setType(type).setArray(arr).setBuffer(buf);
    return doc.createMesh(name).addPrimitive(doc.createPrimitive().setAttribute('POSITION', acc('VEC3', new Float32Array(p))).setAttribute('NORMAL', acc('VEC3', new Float32Array(n))).setAttribute('TEXCOORD_0', acc('VEC2', new Float32Array(t))).setIndices(acc('SCALAR', new Uint16Array(ix))).setMaterial(m));
  };
  const put = (name, mesh, t, s = [1, 1, 1]) => scene.addChild(doc.createNode(name).setMesh(mesh).setTranslation(t).setScale(s));
  const brick = mat('brick');
  put('ground', cube('ground', mat('paving')), [0, -0.5, -60], [300, 1, 240]);
  put('guoji', cube('guoji', brick), [-50, 16, -70], [27, 32, 48]);
  put('shiyan', cube('shiyan', brick), [45, 11, -78], [22, 22, 33]);
  const win = cube('win_w', mat('glass')), lamp = cube('lamp', mat('iron'));
  for (let i = 0; i < 12; i++) put(i ? `win_w.${String(i).padStart(3, '0')}` : 'win_w', win, [-60 + i * 2, 10, -45.9], [1.2, 1.5, 0.2]);
  for (let i = 0; i < 5; i++) put(i ? `lamp.${String(i).padStart(3, '0')}` : 'lamp', lamp, [i * 6 - 12, 2, -30], [0.2, 4, 0.2]);
  if (pot) put('pot', cube('pot', mat('clay')), [90, 0.2, -190], [0.3, 0.4, 0.3]); // 又小又远,排在后面下的
  await new NodeIO().registerExtensions([EXTTextureWebP]).write(path.join(dir, 'campus_hi.glb'), doc);
  fs.copyFileSync(path.join(dir, 'campus_hi.glb'), path.join(dir, 'campus_lo.glb'));
  const hdr = Buffer.concat([Buffer.from('#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 2 +X 4\n'), Buffer.alloc(32, 128)]);
  for (const f of ['sky.hdr', 'sky_lo.hdr']) fs.writeFileSync(path.join(dir, f), hdr);
  fs.writeFileSync(path.join(dir, 'ground_ao.jpg'), await sharp({ create: { width: 128, height: 128, channels: 3, background: '#fff' } }).jpeg().toBuffer());
  fs.writeFileSync(path.join(dir, 'sky.json'), '{"sunAzimuth":-1.2,"sunElevation":0.8}');
  fs.writeFileSync(path.join(dir, 'world.json'), JSON.stringify({ profile: [], bounds: [-160, -18.5, 118, 208], spawn: [0, 8], aoRect: [-165, -26, 130, 230], boxes: [[-63.5, 46, -36.5, 94]], circles: [], segments: [], ramps: [], places: [['校门', -1, -8, 0]], ground: [], upper: { floors: [], segments: [] } }));
  return dir;
}
