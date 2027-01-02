// 小人:玩家、同学,还有玩法里的人物,都是它。
import * as THREE from 'three';
import { roomLit } from './roomlight.js';

const blobTex = (() => {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 2, 32, 32, 31);
  grad.addColorStop(0, 'rgba(0,0,0,.55)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
})();

export function label(text) {
  const c = document.createElement('canvas');
  const g = c.getContext('2d');
  const font = '600 40px system-ui, "Microsoft YaHei", sans-serif';
  g.font = font;
  c.width = Math.ceil(g.measureText(text).width) + 36;
  c.height = 60;
  g.fillStyle = 'rgba(0,0,0,.55)';
  g.beginPath();
  g.roundRect(0, 0, c.width, 60, 16);
  g.fill();
  g.font = font;
  g.fillStyle = '#fff';
  g.textBaseline = 'middle';
  g.fillText(text, 18, 32);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthWrite: false }));
  s.scale.set((c.width / 60) * 0.22, 0.22, 1);
  return s;
}

// ---------------------------------------------------------------- 身体
// 模型是 VRoid 官方放出的 CC0 人物,换上了六中校服(tools/bake-people.mjs);动作来自 Quaternius 的公开动作库(CC0,tools/bake-moves.mjs)。
// 每人画两次(身体一次、眉眼一次)。形状和贴图大家共用,骨架各人一副。脸朝 -z,左手在 -x。
const { PI, sin, min, max } = Math, TAU = PI * 2, HOME = new URL('./people/', import.meta.url);
const mix = (a, b, t) => a + (b - a) * t, ease = (a, b, t) => { t = min(1, max(0, (t - a) / (b - a))); return t * t * (3 - 2 * t); };
const OUT = ['hips', 'spine', 'chest', 'neck', 'head', 'armL', 'armR', 'foreL', 'foreR', 'legL', 'legR', 'shinL', 'shinR', 'footL', 'footR', 'handL', 'handR'], HEAD = 4, ROW = OUT.length * 3 + 3;
const PARENT = [-1, 0, 1, 2, 3, 2, 2, 5, 6, 0, 0, 9, 10, 11, 12, 7, 8], AIM = { armL: 'foreL', armR: 'foreR', foreL: 'handL', foreR: 'handR', legL: 'shinL', legR: 'shinR', shinL: 'footL', shinR: 'footR' };
const CAST = { 短发: 'a', 碎发: 'b', 长发: 'c', 齐耳: 'd', 双马尾: 'e' }, AREA = { top: [0, 0, 960, 960], bottom: [1600, 0, 448, 640], skin: [0, 960, 576, 576], face: [960, 0, 640, 640], hair: [576, 960, 576, 576], scalp: [1472, 1240, 256, 256] };

/** 自己选的形象,联机时只传两个字母:发型 a-e,细线颜色 y 黄 b 蓝 */
export const STYLES = Object.entries(CAST).map(([name, id]) => ({ id, name })), LINES = [{ id: 'y', name: '黄线' }, { id: 'b', name: '蓝线' }];
export const lookOf = (code) => { const m = /^([a-e])([yb])$/.exec(code || ''); return m ? { style: STYLES.find((s) => s.id === m[1]).name, line: m[2] === 'b' ? '蓝' : '黄' } : {}; };
export const firstLook = (name) => { const h = hash(name); return 'abcde'[h % 5] + 'yb'[(h >>> 8) % 2]; }; // 没选过的,按名字定一个
export const setup = { small: false }; // 省流画质:贴图缩一半

const once = (fn) => { const had = new Map(); return (k) => { if (!had.has(k)) { const p = fn(k); had.set(k, p); p.catch(() => setTimeout(() => had.delete(k), 5000)); } return had.get(k); }; };
const get = async (f) => { const r = await fetch(new URL(f, HOME)); if (!r.ok) throw new Error(`${f} ${r.status}`); return r; };
const moves = once(async () => { const M = await (await get('moves.json')).json(); for (const m of [...Object.values(M.m), ...Object.values(M.f)]) { m.stride = m.pace * m.dur; m.data = new Int16Array(Uint8Array.from(atob(m.data), (c) => c.charCodeAt(0)).buffer); } return M; });
const bodyOf = once(async (id) => {
  const buf = await (await get(`${id}.bin`)).arrayBuffer(), hl = new DataView(buf).getUint32(0, true), h = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, hl))), n = h.n; let o = 4 + hl; const cut = (T, c) => { const a = new T(buf, o, c); o += Math.ceil(a.byteLength / 4) * 4; return a; };
  const P = cut(Int16Array, n * 3), N = cut(Int8Array, n * 4), T = cut(Uint16Array, n * 2), S = cut(Uint8Array, n * 4), W = cut(Uint8Array, n * 4), g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(Float32Array.from(P, (v) => v / 16000), 3)); g.setAttribute('normal', new THREE.BufferAttribute(N, 4, true)); g.setAttribute('uv', new THREE.BufferAttribute(T, 2, true)); g.setAttribute('skinIndex', new THREE.BufferAttribute(S, 4)); g.setAttribute('skinWeight', new THREE.BufferAttribute(W, 4, true)); g.setIndex(new THREE.BufferAttribute(cut(Uint16Array, h.cut[1]), 1));
  // 法线的第四个数存着“被自己挡住多少光”,转成顶点颜色:下巴底下、腋下、裤裆自然暗下去,暗处偏暖
  const col = new Uint8Array(n * 3); for (let i = 0; i < n; i++) { const a = Math.max(0, N[i * 4 + 3]) / 127, k = 0.3 + 0.7 * a; col[i * 3] = 255 * Math.pow(k, 0.85); col[i * 3 + 1] = 255 * k; col[i * 3 + 2] = 255 * Math.pow(k, 1.06); } g.setAttribute('color', new THREE.BufferAttribute(col, 3, true));
  // 眨眼:只有眼皮那几百个点会动
  const li = cut(Uint16Array, h.lid), ld = cut(Int16Array, h.lid * 3), lid = new Float32Array(n * 3); li.forEach((v, i) => { for (let d = 0; d < 3; d++) lid[v * 3 + d] = ld[i * 3 + d] / 1e5; }); g.morphTargetsRelative = true; g.morphAttributes.position = [new THREE.BufferAttribute(lid, 3)];
  g.addGroup(0, h.cut[0], 0); g.addGroup(h.cut[0], h.cut[1] - h.cut[0], 1); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 1.4); g.boundingBox = new THREE.Box3(new THREE.Vector3(-0.8, 0, -0.9), new THREE.Vector3(0.8, 1.9, 0.9));
  // 模型是平举双手的,动作里的“零”是垂手站直,差的那一转记在骨头的起始朝向里
  const J = Object.fromEntries(Object.entries(h.joints).map(([k, v]) => [k, new THREE.Vector3(...v)])), down = new THREE.Vector3(0, -1, 0), ahead = new THREE.Vector3(0, 0, -1), Q = OUT.map((k) => { const q = new THREE.Quaternion(), to = AIM[k]; if (to) q.setFromUnitVectors(down, J[to].clone().sub(J[k]).normalize()); else if (/foot/.test(k)) { const d = J[`toe${k.at(-1)}`].clone().sub(J[k]); d.y = 0; q.setFromUnitVectors(ahead, d.normalize()); } return q; }); OUT.forEach((k, i) => { if (/hand/.test(k)) Q[i].copy(Q[PARENT[i]]); });
  const at = OUT.map((k, i) => { const p = PARENT[i]; return p < 0 ? J[k] : J[k].clone().sub(J[OUT[p]]).applyQuaternion(Q[p].clone().invert()); }), inverse = OUT.map((k, i) => new THREE.Matrix4().compose(J[k], Q[i], new THREE.Vector3(1, 1, 1)).invert());
  for (const k of ['hairL', 'hairR']) { at.push(h.hair ? J[k].clone().sub(J[h.hair]) : new THREE.Vector3()); inverse.push(new THREE.Matrix4().makeTranslation(-J[k].x, -J[k].y, -J[k].z)); }
  // 手指:每只手 5 根 × 3 节,朝向跟着手掌。弯的轴 = 手指朝向 × 下
  const fingers = []; for (const L of 'LR') for (const f of ['Thumb', 'Index', 'Middle', 'Ring', 'Little']) { const hand = OUT.indexOf(`hand${L}`), q = Q[hand].clone().invert(), o = [1, 2, 3].map((k) => J[`${f}${k}${L}`]), d = o[2].clone().sub(o[0]); o.forEach((p, k) => { at.push(p.clone().sub(k ? o[k - 1] : J[OUT[hand]]).applyQuaternion(q)); inverse.push(new THREE.Matrix4().compose(p, Q[hand], new THREE.Vector3(1, 1, 1)).invert()); }); fingers.push({ bend: new THREE.Vector3(d.z, 0, -d.x).normalize().applyQuaternion(q), side: new THREE.Vector3(0, L === 'L' ? 1 : -1, 0).applyQuaternion(q) }); }
  return { g, at, inverse, fingers, hair: h.hair, sex: 'ab'.includes(id) ? 'm' : 'f', leg: J.legL.y / 0.865, top: J.head.y };
});
const picture = once(async (f) => createImageBitmap(await (await get(f)).blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none', ...(setup.small && { resizeWidth: 1024, resizeHeight: 768 }) }));
const bumps = once(async (id) => { const t = new THREE.Texture(await createImageBitmap(await (await get(`${id}-h.webp`)).blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none', ...(setup.small && { resizeWidth: 512, resizeHeight: 384 }) })); t.flipY = false; t.anisotropy = 4; t.needsUpdate = true; return t; });
// 各处的粗糙程度:皮肤微微反光,棉布不反光,头发有光泽
let rough = null; const roughness = () => { if (rough) return rough; const w = 128, h = 96, d = new Uint8Array(w * h * 4).fill(255), put = ([x, y, a, b], v) => { for (let j = y >> 4; j < (y + b) >> 4; j++) for (let i = x >> 4; i < (x + a) >> 4; i++) d[(j * w + i) * 4 + 1] = v * 255; }; put(AREA.top, 0.93); put(AREA.bottom, 0.82); put(AREA.skin, 0.58); put(AREA.face, 0.56); put(AREA.hair, 0.46); put(AREA.scalp, 0.55); put([1152, 960, 320, 320], 0.5); rough = new THREE.DataTexture(d, w, h); rough.needsUpdate = true; return rough; };
function pair(image, bump) {
  const t = new THREE.Texture(image); t.flipY = false; t.premultiplyAlpha = false; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; t.needsUpdate = true;
  const solid = new THREE.MeshStandardMaterial({ map: t, normalMap: bump, normalScale: new THREE.Vector2(0.8, -0.8), roughnessMap: roughness(), roughness: 1, vertexColors: true, alphaTest: 0.4, side: THREE.DoubleSide }), thin = new THREE.MeshStandardMaterial({ map: t, roughness: 0.6, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }); roomLit(solid); roomLit(thin); return [solid, thin];
}
const uniform = once(async (k) => pair(await picture(`${k}.webp`), await bumps(k[0])));
const dyed = once(async (k) => { // 玩法里的人物可以自己定衣服、裤子、头发、皮肤的颜色:拿没印花的底图上色
  const [id, top, bottom, hair, skin] = k.split('|'), im = await picture(`${id}-n.webp`), c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const g = c.getContext('2d'); g.drawImage(im, 0, 0); g.globalCompositeOperation = 'multiply';
  const fill = (a, col) => { g.fillStyle = col; g.fillRect(...AREA[a].map((v) => v * im.width / 2048)); }; fill('top', top || '#ffffff'); fill('bottom', bottom || '#2b3560'); fill('hair', hair || '#453430'); fill('scalp', hair || '#453430'); if (skin) { const s = new THREE.Color(skin).convertLinearToSRGB(), q = (v, b) => Math.round(min(1, v / b) * 255), rgb = `rgb(${q(s.r, 0.96)},${q(s.g, 0.85)},${q(s.b, 0.75)})`; fill('skin', rgb); fill('face', rgb); }
  g.globalCompositeOperation = 'destination-in'; g.drawImage(im, 0, 0); return pair(c, await bumps(id));
});

/** 把一个动作在某一刻的姿势按权重加进去 */
function play(m, when, k, out, hip) {
  const f = (((when % 1) + 1) % 1) * m.n, i = Math.floor(f) % m.n, j = (i + 1) % m.n, e = f - Math.floor(f), D = m.data, a = i * ROW, b = j * ROW; for (let d = 0; d < 3; d++) hip[d] += k * mix(D[a + d], D[b + d], e) / 2e4;
  for (let n = 0; n < OUT.length; n++) { const p = a + 3 + n * 3, q = b + 3 + n * 3, x = D[p] / 32000, y = D[p + 1] / 32000, z = D[p + 2] / 32000, w = Math.sqrt(max(0, 1 - x * x - y * y - z * z)); let X = D[q] / 32000, Y = D[q + 1] / 32000, Z = D[q + 2] / 32000, W = Math.sqrt(max(0, 1 - X * X - Y * Y - Z * Z)); if (x * X + y * Y + z * Z + w * W < 0) { X = -X; Y = -Y; Z = -Z; W = -W; }
    const r0 = mix(x, X, e), r1 = mix(y, Y, e), r2 = mix(z, Z, e), r3 = mix(w, W, e), o = n * 4, s = out[o] * r0 + out[o + 1] * r1 + out[o + 2] * r2 + out[o + 3] * r3 < 0 ? -k : k; out[o] += r0 * s; out[o + 1] += r1 * s; out[o + 2] += r2 * s; out[o + 3] += r3 * s; }
}
// 每节手指握满时弯多少(弧度);各个动作里左手、右手握多少、跟着说话开合多大
const FIST = [1.15, 1.35, 0.75], THUMB = [0.35, 0.5, 0.6], SPREAD = [0, -1, -0.15, 0.5, 1], HOLD = { none: [0.08, 0.08, 0], sit: [-0.1, -0.08, 0.02], talk: [0.12, 0.1, 0.16], phone: [0.1, 0.5, 0.02], dance: [0.2, 0.2, 0.2], jump: [-0.05, -0.05, 0], yes: [0.1, 0.1, 0.03] };
const PLANT = { talk: 1, phone: 1, yes: 1 }, SIDE = new THREE.Vector3(1, 0, 0); // 这几个动作是站着做的,脚也钉在地上
const FLAT = new THREE.PlaneGeometry(1, 1).rotateX(-PI / 2);
const hash = (s) => { let h = 2166136261; for (const c of String(s)) h = Math.imul(h ^ c.codePointAt(0), 16777619); h ^= h >>> 15; h = Math.imul(h, 2246822519); return (h ^ (h >>> 13)) >>> 0; }, css = (c) => (c ? `#${new THREE.Color(c).getHexString()}` : '');

const wrap = (a) => Math.atan2(sin(a), Math.cos(a)), clip = (v, m) => max(-m, min(m, v));
/** 一条腿两节,让脚踝落到指定的地方:大腿、小腿该怎么转,膝盖朝前弯。都在人物自己的坐标里算 */
const K = { a: new THREE.Vector3(), d: new THREE.Vector3(), n: new THREE.Vector3(), k: new THREE.Vector3(), x: new THREE.Vector3(), y: new THREE.Vector3(), z: new THREE.Vector3(), m: new THREE.Matrix4(), q: new THREE.Quaternion(), g: new THREE.Quaternion(), h: new THREE.Quaternion() };
function aimed(out, from, to, fwd) { K.y.subVectors(from, to).normalize(); K.z.copy(fwd).negate(); K.z.addScaledVector(K.y, -K.z.dot(K.y)).normalize(); K.x.crossVectors(K.y, K.z); return out.setFromRotationMatrix(K.m.makeBasis(K.x, K.y, K.z)); }

// look:{ top 上衣, bottom 裤子, hair, skin, hat, scale, style 发型(短发 碎发 长发 齐耳 双马尾), line 校服的线(黄 蓝) }。不给就是六中校服,长相按名字定,同一个名字每次都一样
export function person(id, name, look = {}) {
  const root = new THREE.Group(), body = new THREE.Group(), frame = new THREE.Group(); root.add(body); body.add(frame); frame.rotation.order = 'YXZ'; /* frame 只管转身和倾斜 */ const h = hash(name || id);
  body.scale.setScalar(0.98 + ((h >>> 12) % 100) / 2500); if (look.scale) root.scale.setScalar(Math.min(12, Math.max(0.15, Number(look.scale) || 1)));
  // 脚下的影子:一大片淡的,加上两只脚各一小块深的,脚抬起来就淡掉
  const shade = [[0.95, 0.95, 0.5], [0.2, 0.42, 0.95], [0.2, 0.42, 0.95]].map(([w, l, k]) => { const o = new THREE.Mesh(FLAT, new THREE.MeshBasicMaterial({ map: blobTex, transparent: true, depthWrite: false, opacity: k })); o.scale.set(w, 1, l); o.position.y = 0.035; root.add(o); return o; }), spot = new THREE.Vector3();
  const tag = label(name || ' '); tag.position.y = 2.02; tag.visible = !!name; root.add(tag);

  let bones = null, rig = null, mesh = null, MOVES = null, gone = false, turnNo = 0; const extra = [], bare = () => { mesh?.removeFromParent(); mesh?.skeleton.dispose(); for (const o of extra.splice(0)) { o.geometry.dispose(); o.material.dispose(); } };
  function put(look) { const no = ++turnNo, first = firstLook(name || id), who = CAST[look.style] || first[0], line = look.line ? (look.line === '蓝' ? 'b' : 'y') : first[1], own = look.top || look.bottom || look.hair || look.skin;
  Promise.all([bodyOf(who), own ? dyed([who, css(look.top), css(look.bottom), css(look.hair), css(look.skin)].join('|')) : uniform(`${who}-${line}`), moves()]).then(([b, mats, m]) => {
    if (gone || no !== turnNo) return; bare(); rig = b; // 新的到齐了才换下旧的,中间不会空一下
    MOVES = m[b.sex]; mesh = new THREE.SkinnedMesh(b.g, mats); mesh.receiveShadow = true; bones = b.at.map((p, i) => { const q = new THREE.Bone(); q.name = OUT[i] || ''; q.position.copy(p); return q; }); for (let i = 19; i < bones.length; i++) bones[(i - 19) % 3 ? i - 1 : i < 34 ? 15 : 16].add(bones[i]); PARENT.forEach((p, i) => { if (p >= 0) bones[p].add(bones[i]); }); for (const i of [17, 18]) bones[b.hair === 'head' ? HEAD : 2].add(bones[i]);
    mesh.add(bones[0]); mesh.bind(new THREE.Skeleton(bones, b.inverse), new THREE.Matrix4()); mesh.boundingSphere = b.g.boundingSphere; mesh.name = '人'; frame.add(mesh); tag.position.y = (b.top + 0.44) * body.scale.y;
    if (look.hat) { const hm = new THREE.MeshStandardMaterial({ color: new THREE.Color(look.hat), roughness: 0.75 }); for (const [r, t, y, z] of [[0.135, 0.1, 0.235, 0.01], [0.2, 0.012, 0.19, -0.02]]) { const o = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.94, r, t, 28), hm); o.position.set(0, y, z); bones[HEAD].add(o); extra.push(o); } }
    api.walk(v, 0.001);
  }).catch((e) => console.warn('人物没下来', e)); }

  // 待机、走、慢跑、冲刺按速度混着放;步子的快慢跟着真实速度,脚不打滑
  let phase = (h % 97) / 97, t = (h % 1000) / 37, v = 0, doing = null, mixin = 0, last = null; const quiet = 'idle', out = new Float32Array(OUT.length * 4), hip = [0, 0, 0], turn = new THREE.Quaternion(), UP = new THREE.Vector3(0, 1, 0);
  // 转身:root 的朝向是“看哪儿”,feet 是胯和脚真正朝哪儿。站着时头先转、胸跟上,差得多了两只脚才轮流挪过去;走动时胯朝着走的方向
  const gait = { feet: null, chest: 0, head: 0, rate: 0, lean: 0, tip: 0, back: false, dir: 1, turning: false, calm: 0, look: 0, x: 0, z: 0, vx: 0, vz: 0, was: 0, step: [null, null] }; const sole = [0, 1].map(() => ({ x: 0, z: 0, yaw: 0, on: false })), ankle = [new THREE.Vector3(), new THREE.Vector3()], hipAt = [new THREE.Vector3(), new THREE.Vector3()], footQ = [new THREE.Quaternion(), new THREE.Quaternion()], fwd = new THREE.Vector3();
  function steer(speed, dt) {
    const s = gait, look = root.rotation.y, p = root.position; if (s.feet === null || Math.hypot(p.x - s.x, p.z - s.z) > 1.5) { s.feet = look; s.look = look; s.chest = s.head = s.rate = s.vx = s.vz = 0; sole[0].on = sole[1].on = false; s.x = p.x; s.z = p.z; }
    dt = max(dt, 0.004); const k = 1 - Math.exp(-dt * 14); s.vx += ((p.x - s.x) / dt - s.vx) * k; s.vz += ((p.z - s.z) / dt - s.vz) * k; s.x = p.x; s.z = p.z; const real = Math.hypot(s.vx, s.vz), spin = wrap(look - s.look) / dt; s.look = look;
    const go = ease(0.15, 0.7, v), old = s.feet; let want = s.feet, pull = 0;
    if (go > 0) { let rel = real > 0.35 * v && real > 0.15 ? wrap(Math.atan2(-s.vx, -s.vz) - look) : 0; if (Math.abs(rel) > (s.back ? 1.65 : 1.95)) { s.back = true; rel = wrap(rel + PI); } else s.back = false; want = look + rel * 0.88; pull = 9 * go * (0.35 + 0.65 * Math.abs(s.dir)); s.turning = false; }
    else { const off = wrap(look - s.feet); s.back = false; s.calm = Math.abs(spin) < 0.4 ? s.calm + dt : 0; if (!s.turning && (Math.abs(off) > 0.8 || (Math.abs(off) > 0.22 && s.calm > 0.45)) || doing && mixin > 0.3 && PLANT[doing] === undefined) s.turning = true; else if (Math.abs(off) < 0.03) s.turning = false; if (s.turning) { want = look; pull = 6.5; } }
    s.dir += clip((s.back ? -1 : 1) - s.dir, dt * 6.5); if (go <= 0) s.dir = s.back ? -1 : 1;
    const top = go > 0 ? 9 : 5.2, rate = clip(wrap(want - s.feet) * pull, top); s.rate += (rate - s.rate) * (1 - Math.exp(-dt * 16)); if (!pull) s.rate *= Math.exp(-dt * 14); s.feet = s.feet + s.rate * dt;
    let off = wrap(look - s.feet); if (Math.abs(off) > 2.1) { s.feet += off - clip(off, 2.1); off = clip(off, 2.1); } // 转得太猛,腰拧不过来了,脚直接跟上
    s.chest += (clip(off * 0.5, 0.62) - s.chest) * (1 - Math.exp(-dt * 9)); s.head += (clip(off - s.chest + (Math.abs(api.gaze) < 2.2 ? clip(api.gaze, 0.95) : 0), 1.05) - s.head) * (1 - Math.exp(-dt * 22));
    const w = wrap(s.feet - old) / dt, acc = (v - s.was) / dt; s.was = v; s.lean += (clip(v * w * 0.035, 0.2) * go - s.lean) * (1 - Math.exp(-dt * 7)); s.tip += (clip(acc * 0.012, 0.07) * (s.back ? -1 : 1) + (s.dir < 0 ? 0.05 * go * -s.dir : 0) - s.tip) * (1 - Math.exp(-dt * 7));
    frame.rotation.set(-s.tip, wrap(s.feet - look), s.lean);
  }
  /** 站着时两只脚钉在地上;胯转过去以后,一只一只抬起来挪到新位置 */
  function plant(g, dt) {
    const s = gait, size = root.scale.x * body.scale.x, p = root.position; if (g < 0.02) { sole[0].on = sole[1].on = false; s.step[0] = s.step[1] = null; return; }
    const hips = bones[0], spot = (f, yaw) => { const c = Math.cos(yaw), n = sin(yaw), a = ankle[f]; return [p.x + size * (a.x * c + a.z * n), p.z + size * (a.z * c - a.x * n)]; };
    for (const f of [0, 1]) { const leg = bones[9 + f], shin = bones[11 + f], foot = bones[13 + f]; K.g.copy(hips.quaternion); hipAt[f].copy(leg.position).applyQuaternion(K.g).add(hips.position); K.g.multiply(leg.quaternion); ankle[f].copy(shin.position).applyQuaternion(K.g).add(hipAt[f]); K.g.multiply(shin.quaternion); ankle[f].add(K.a.copy(foot.position).applyQuaternion(K.g)); footQ[f].copy(K.g).multiply(foot.quaternion); }
    const aim = s.feet + (s.turning ? clip(wrap(root.rotation.y - s.feet), 1.15) : 0), bad = [0, 1].map((f) => { const o = sole[f], [x, z] = spot(f, s.feet); if (!o.on || Math.hypot(o.x - x, o.z - z) > 0.45 * size) { o.on = true; o.x = x; o.z = z; o.yaw = s.feet; s.step[f] = null; } const [X, Z] = spot(f, aim); return Math.abs(wrap(aim - o.yaw)) / 0.5 + Math.hypot(o.x - X, o.z - Z) / (0.11 * size); });
    if (!s.step[0] && !s.step[1]) { const lead = wrap(aim - s.feet) > 0 ? 0 : 1, f = bad[lead] > bad[1 - lead] * 0.75 ? lead : 1 - lead; if (bad[f] > (s.turning ? 0.75 : 0.5)) s.step[f] = { t: 0, x: sole[f].x, z: sole[f].z, yaw: sole[f].yaw, far: min(1, bad[f] / 2) }; } // 往左转先迈左脚,往右转先迈右脚
    for (const f of [0, 1]) { const o = sole[f], q = s.step[f]; let up = 0, heel = 0;
      if (q) { q.t += dt / (0.24 + 0.1 * (1 - min(1, Math.abs(s.rate) / 4))); const e = ease(0, 1, q.t), [X, Z] = spot(f, aim); o.x = mix(q.x, X, e); o.z = mix(q.z, Z, e); o.yaw = q.yaw + wrap(aim - q.yaw) * e; up = sin(min(1, q.t) * PI) * (0.035 + 0.05 * q.far); heel = sin(min(1, q.t) * PI) * (1 - q.t) * 0.5; if (q.t >= 1) s.step[f] = null; }
      const c = Math.cos(s.feet), n = sin(s.feet), dx = (o.x - p.x) / size, dz = (o.z - p.z) / size, yaw = clip(wrap(o.yaw - s.feet), 1.2), t = K.a.set(mix(ankle[f].x, dx * c - dz * n, g), ankle[f].y + up * g, mix(ankle[f].z, dx * n + dz * c, g)), H = hipAt[f], leg = bones[9 + f], shin = bones[11 + f], foot = bones[13 + f], A = -shin.position.y, B = -foot.position.y, d = K.d.subVectors(t, H), L = min(d.length(), (A + B) * 0.9985); d.normalize(); fwd.set(-sin(yaw * 0.7 * g), 0, -Math.cos(yaw * 0.7 * g));
      const cos = clip((A * A + L * L - B * B) / (2 * A * L), 1), side = K.n.copy(fwd).addScaledVector(d, -fwd.dot(d)).normalize(); t.copy(H).addScaledVector(d, L); K.k.copy(H).addScaledVector(d, A * cos).addScaledVector(side, A * Math.sqrt(1 - cos * cos));
      aimed(K.g, H, K.k, fwd); aimed(K.h, K.k, t, fwd); K.q.copy(hips.quaternion).invert(); leg.quaternion.copy(K.q).multiply(K.g); shin.quaternion.copy(K.g).invert().multiply(K.h); foot.quaternion.setFromAxisAngle(UP, yaw * g).multiply(footQ[f]); if (heel) foot.quaternion.multiply(turn.setFromAxisAngle(SIDE, -heel * g)); foot.quaternion.premultiply(K.h.invert()); }
  }
  let dip = 0, blink = 1 + (h % 40) / 10, yaw = null; const sway = [0, 0, 0, 0]; // 头发往后、往旁边摆的角度和快慢
  const grip = new Float32Array(10), fidget = [0, 0, 0, 3 + (h % 50) / 10]; // 每根手指握了多少;小动作:哪只手、进行到哪、力度、下次什么时候
  const api = {
    root, body, tag, gaze: 0, // gaze:站着时头往哪边看,从身子正前方算起
    /** 换个形象,人不动 */
    dress(next) { put(next); },
    /** 做个动作:sit 坐、dance 跳舞、talk 说话、phone 打电话、yes 点头、jump 腾空;不给就停 */
    act(name) { doing = name || null; if (doing) last = doing; },
    walk(speed, dt) {
      dt = min(dt, 0.1); t += dt; v += (speed - v) * (1 - Math.exp(-dt * 10)); mixin += ((doing && speed < 0.3 ? 1 : 0) - mixin) * (1 - Math.exp(-dt * 8)); steer(speed, dt); if (!bones || !root.visible) return;
      const G = [MOVES.walk, MOVES.jog, MOVES.sprint], w = [0, 0, 0, 0]; if (v < G[0].pace * 0.75) { const k = ease(0.03, 1, v / (G[0].pace * 0.75)); w[0] = 1 - k; w[1] = k; } else { let i = 0; while (i < 1 && v > G[i + 1].pace) i++; const k = ease(0.12, 0.88, (v - G[i].pace) / (G[i + 1].pace - G[i].pace)); w[i + 1] = 1 - k; w[i + 2] = k; }
      const still = w[0], turnk = 1 - Math.abs(gait.dir), less = max(turnk * 0.8, gait.dir < 0 ? -gait.dir * 0.22 : 0); if (less > 0) { for (let i = 1; i < 4; i++) w[i] *= 1 - less; w[0] += less * (1 - w[0]); }
      const stride = (w[1] * G[0].stride * 0.88 + w[2] * G[1].stride + w[3] * G[2].stride * 0.86) * rig.leg; if (stride > 0.01) phase = (phase + gait.dir * dt * min(v / (stride / (1 - w[0]) * (gait.dir < 0 ? 0.8 : 1)), 2.6) + 1) % 1; // 倒着走就倒着放
      out.fill(0); hip.fill(0); const act = MOVES[last] ? mixin : 0, mine = 1 - act; if (w[0] > 0.001) play(MOVES[quiet], t / MOVES[quiet].dur, w[0] * mine, out, hip); G.forEach((g, i) => { if (w[i + 1] > 0.001) play(g, phase, w[i + 1] * mine, out, hip); }); if (act > 0.001) play(MOVES[last], t / MOVES[last].dur, act, out, hip);
      OUT.forEach((_, i) => bones[i].quaternion.set(out[i * 4], out[i * 4 + 1], out[i * 4 + 2], out[i * 4 + 3]).normalize()); const o = rig.at[0]; bones[0].position.set(o.x + hip[0] * rig.leg, o.y + hip[1] * rig.leg, o.z + hip[2] * rig.leg);
      for (const [b, a] of [[1, gait.chest * 0.45], [2, gait.chest * 0.55], [3, gait.head * 0.4], [HEAD, gait.head * 0.6]]) bones[b].quaternion.premultiply(turn.setFromAxisAngle(UP, a));
      const firm = still * (PLANT[last] === undefined ? mine : 1), busy = (gait.step[0] || gait.step[1] ? 1 : 0); dip += (busy - dip) * (1 - Math.exp(-dt * 10)); bones[0].position.y -= firm * (0.006 + 0.014 * dip); plant(firm, dt);
      const idle = w[0] * mine; if (idle > 0.01) bones[HEAD].quaternion.multiply(turn.setFromAxisAngle(UP, idle * sin(t * 0.31) * sin(t * 0.77) * 0.22));
      if ((blink -= dt) < -0.16) blink = 2 + Math.random() * 3.6; const lids = blink < 0 ? sin(min(1, -blink / 0.16) * PI) : 0; mesh.morphTargetInfluences[0] = lids;
      if (rig.hair) { // 头发有惯性:跑起来往后飘,转身往反方向甩。只许往身体外面摆
        const spin = yaw === null ? 0 : wrap(gait.feet + gait.chest - yaw) / max(dt, 0.004); yaw = gait.feet + gait.chest; const go = 1 - w[0], far = rig.hair === 'head' ? 1.5 : 1, want = [-(0.045 * min(v, 6) + 0.05 * go * (1 + sin(phase * TAU * 2))) * far, max(-0.5, min(0.5, spin * 0.06)) + go * 0.05 * sin(phase * TAU)];
        for (let k = 0; k < 2; k++) for (let n = 0; n < 3; n++) { const d = dt / 3; sway[k + 2] += ((want[k] - sway[k]) * 70 - sway[k + 2] * 9) * d; sway[k] += sway[k + 2] * d; }
        const back = min(0, sway[0]) - idle * 0.01 * (1 + sin(t * 1.3)); bones[17].rotation.set(back, 0, min(0.02, sway[1])); bones[18].rotation.set(back, 0, max(-0.02, sway[1]));
      }
      // 手指:站着微微张合,偶尔挨个动一下;走路半松,跑起来握松拳;说话时跟着开合。每根快慢错开,不会像一块板
      if ((fidget[3] -= dt) < 0) { fidget[3] = 4 + Math.random() * 6; fidget[0] = Math.random() < 0.5 ? 0 : 1; fidget[1] = 0.001; fidget[2] = 0.15 + Math.random() * 0.25; } if (fidget[1] > 0) { fidget[1] += dt; if (fidget[1] > 1.6) fidget[1] = 0; }
      for (let i = 0; i < 10; i++) { const s = i < 5 ? 0 : 1, f = i % 5, n = sin(t * (0.7 + f * 0.11) + i * 1.9) * 0.5 + sin(t * (1.6 - f * 0.13) + i * 4.1) * 0.5, step = sin(phase * TAU + s * PI), A = HOLD[last] || HOLD.none, late = (fidget[1] - (4 - f) * 0.13) / 0.9;
        let to = idle * (0.05 + s * 0.04 + 0.045 * n + (fidget[1] && fidget[0] === s && late > 0 && late < 1 ? sin(late * PI) ** 2 * fidget[2] : 0)) + w[1] * mine * (0.17 + 0.05 * step) + w[2] * mine * 0.68 + w[3] * mine * 0.78; if (act > 0) to += act * (A[s] + A[2] * (sin(t * 2.3 + s * 1.7 - f * 0.22) * 0.6 + n * 0.4)); to *= 0.8 + f * 0.08;
        const g = (grip[i] += (to - grip[i]) * (1 - Math.exp(-dt * (11 - f)))), F = rig.fingers[i], b = 19 + i * 3, K = f ? FIST : THUMB, apart = f ? SPREAD[f] * (0.05 - g * 0.12) : g * 0.45; bones[b].quaternion.setFromAxisAngle(F.side, apart).multiply(turn.setFromAxisAngle(F.bend, g * K[0])); bones[b + 1].quaternion.setFromAxisAngle(F.bend, g * K[1]); bones[b + 2].quaternion.setFromAxisAngle(F.bend, g * K[2]); }
      for (const i of [1, 2]) { bones[12 + i].updateWorldMatrix(true, false); spot.setFromMatrixPosition(bones[12 + i].matrixWorld); root.worldToLocal(spot); shade[i].position.x = spot.x; shade[i].position.z = spot.z - 0.05; shade[i].material.opacity = 0.95 * max(0, 1 - max(0, spot.y - 0.1) * 5); }
    },
    remove() {
      gone = true; root.removeFromParent(); tag.material.map.dispose(); tag.material.dispose(); bare(); for (const o of shade) o.material.dispose();
    },
  };
  put(look); return api;
}
