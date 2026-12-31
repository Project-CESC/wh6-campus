// 断面的材质:混凝土里的石子、砖芯、泥土、石头茬、生锈的钢筋、裂纹。全是现算的,不用下载图片。
import * as THREE from 'three';

const S = 512, mod = (a, n) => ((a % n) + n) % n, H = (x, y, s) => { let n = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(s, 1442695041); n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
// 四边接得上的平滑噪声
function noise(x, y, f, s) { const i = Math.floor(x * f), j = Math.floor(y * f); let a = x * f - i, b = y * f - j; a = a * a * (3 - 2 * a); b = b * b * (3 - 2 * b); const h = (p, q) => H(mod(p, f), mod(q, f), s), m = h(i, j) + (h(i + 1, j) - h(i, j)) * a, n = h(i, j + 1) + (h(i + 1, j + 1) - h(i, j + 1)) * a; return m + (n - m) * b; }
const fbm = (x, y, f, s, o = 5) => { let v = 0, a = 0.5; for (let k = 0; k < o; k++) { v += a * noise(x, y, f << k, s + k); a *= 0.5; } return v / (1 - 2 ** -o); };
// 石子:最近的那颗离多远、是哪颗
function cell(x, y, f, s) { const i = Math.floor(x * f), j = Math.floor(y * f); let d1 = 9, d2 = 9, id = 0; for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const p = mod(i + a, f), q = mod(j + b, f), dx = i + a + H(p, q, s) - x * f, dy = j + b + H(p, q, s + 9) - y * f, d = Math.hypot(dx, dy); if (d < d1) { d2 = d1; d1 = d; id = H(p, q, s + 17); } else if (d < d2) d2 = d; } return [d1, d2, id]; }

function bake(fn, { strength = 2.4 } = {}) { // fn(u, v) → [高低, r, g, b, 粗糙]
  const h = new Float32Array(S * S), c = new Uint8ClampedArray(S * S * 4), r = new Uint8ClampedArray(S * S * 4), n = new Uint8ClampedArray(S * S * 4);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const k = y * S + x, q = fn(x / S, y / S); h[k] = q[0]; c.set([q[1] * 255, q[2] * 255, q[3] * 255, 255], k * 4); r.set([255, (q[4] ?? 0.95) * 255, 0, 255], k * 4); }
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const k = y * S + x, dx = (h[y * S + mod(x + 1, S)] - h[y * S + mod(x - 1, S)]) * strength * 8, dy = (h[mod(y + 1, S) * S + x] - h[mod(y - 1, S) * S + x]) * strength * 8, l = 1 / Math.hypot(dx, dy, 1); n.set([(-dx * l * 0.5 + 0.5) * 255, (-dy * l * 0.5 + 0.5) * 255, (l * 0.5 + 0.5) * 255, 255], k * 4); }
  const t = (d, srgb) => { const m = new THREE.DataTexture(d, S, S); m.wrapS = m.wrapT = THREE.RepeatWrapping; m.magFilter = THREE.LinearFilter; m.minFilter = THREE.LinearMipmapLinearFilter; m.generateMipmaps = true; m.anisotropy = 8; if (srgb) m.colorSpace = THREE.SRGBColorSpace; m.needsUpdate = true; return m; }; return { map: t(c, true), normalMap: t(n), roughnessMap: t(r) };
}
const mix = (a, b, k) => a + (b - a) * k, st = (a, b, x) => { x = Math.min(1, Math.max(0, (x - a) / (b - a))); return x * x * (3 - 2 * x); }, col = (a, b, k) => a.map((v, i) => mix(v, b[i], k));

const RECIPE = {
  concrete(u, v) { const n = fbm(u, v, 6, 3), g = fbm(u, v, 48, 11, 3), wu = u + (fbm(u, v, 16, 21, 2) - 0.5) * 0.034, wv = v + (fbm(u, v, 16, 25, 2) - 0.5) * 0.034, [d, e, id] = cell(wu, wv, 19, 5), [d2, , i2] = cell(wu, wv, 47, 8), rock = st(0.42, 0.3, d) * (id > 0.52 ? 0.75 : 0), small = st(0.36, 0.26, d2) * (i2 > 0.55 ? 1 : 0) * (1 - rock); let c = col([0.60, 0.585, 0.55], [0.74, 0.725, 0.69], n * 0.8 + g * 0.35); c = col(c, id > 0.85 ? [0.50, 0.475, 0.45] : id > 0.68 ? [0.68, 0.63, 0.56] : [0.58, 0.575, 0.565], rock * 0.8); c = col(c, [0.47, 0.45, 0.42], small * 0.7); const pit = st(0.62, 0.8, fbm(u, v, 20, 31, 3)); return [n * 0.35 + g * 0.18 + rock * (0.16 + 0.12 * (1 - d * 2)) + small * 0.07 - pit * 0.16 - st(0.06, 0, e - d) * 0.03, ...c.map((x) => x * (1 - pit * 0.3)), 0.96 - rock * 0.18]; },
  brick(u, v) { const n = fbm(u, v, 7, 41), g = fbm(u, v, 52, 47, 3), [d, , id] = cell(u, v, 30, 51), grit = st(0.3, 0.18, d) * (id > 0.6 ? 1 : 0); let c = col([0.50, 0.19, 0.115], [0.70, 0.335, 0.215], n * 0.9 + g * 0.3); c = col(c, id > 0.8 ? [0.80, 0.66, 0.54] : [0.27, 0.11, 0.085], grit * 0.75); return [n * 0.45 + g * 0.24 + grit * 0.05, ...c, 0.97]; },
  soil(u, v) { const n = fbm(u, v, 5, 61), g = fbm(u, v, 40, 67, 4), wu = u + (fbm(u, v, 12, 73, 3) - 0.5) * 0.06, wv = v + (fbm(u, v, 12, 77, 3) - 0.5) * 0.06, [d, , id] = cell(wu, wv, 21, 71), stone = st(0.36, 0.2, d) * (id > 0.7 ? 0.7 : 0); let c = col([0.17, 0.115, 0.075], [0.37, 0.265, 0.18], n * 0.75 + g * 0.4); c = col(c, id > 0.9 ? [0.44, 0.39, 0.33] : [0.33, 0.27, 0.21], stone * 0.85); return [n * 0.6 + g * 0.35 + stone * 0.22, ...c, 0.98 - stone * 0.15]; },
  stone(u, v) { const n = fbm(u, v, 5, 81), g = fbm(u, v, 64, 83, 3), [, , id] = cell(u, v, 46, 87); let c = col([0.47, 0.47, 0.48], [0.68, 0.675, 0.665], n * 0.6 + g * 0.5); c = col(c, id > 0.82 ? [0.20, 0.20, 0.21] : id < 0.2 ? [0.88, 0.87, 0.85] : c, 0.6); return [Math.abs(n - 0.5) * 1.1 + g * 0.16, ...c, 0.82]; },
  wood(u, v) { const n = fbm(u, v, 4, 91), g = noise(u, v, 128, 93) * 0.5 + noise(u, v * 0.25, 64, 95) * 0.5, c = col([0.52, 0.34, 0.19], [0.80, 0.62, 0.41], g * 0.7 + n * 0.4); return [g * 0.5 + n * 0.3, ...c, 0.9]; },
  rust(u, v) { const n = fbm(u, v, 8, 101), g = fbm(u, v, 48, 103, 3), c = col([0.20, 0.085, 0.045], [0.52, 0.25, 0.11], n * 0.8 + g * 0.4); return [Math.sin(v * 6.2832 * 14 + Math.sin(u * 6.2832) * 2) * 0.12 + g * 0.2, ...c, 0.85]; },
};

// 裂纹:从中间往外走的折线,越走越细,走着走着分叉
function crack(seed) {
  const n = 512, c = document.createElement('canvas'); c.width = c.height = n; const x = c.getContext('2d'); let s = seed; const rnd = () => H(s++, seed, 7); if (!x) return null; x.clearRect(0, 0, n, n); x.lineCap = 'round'; x.lineJoin = 'round';
  const run = (px, py, a, w, len) => { let left = len; while (left > 0 && w > 0.35) { const l = 5 + rnd() * 15, qx = px + Math.cos(a) * l, qy = py + Math.sin(a) * l; x.strokeStyle = `rgba(18,15,13,${Math.min(1, 0.45 + w * 0.2)})`; x.lineWidth = w; x.beginPath(); x.moveTo(px, py); x.lineTo(qx, qy); x.stroke(); x.strokeStyle = 'rgba(255,250,240,0.16)'; x.lineWidth = w * 0.6; x.beginPath(); x.moveTo(px + w * 0.7, py + w * 0.7); x.lineTo(qx + w * 0.7, qy + w * 0.7); x.stroke(); px = qx; py = qy; a += (rnd() - 0.5) * 0.95; left -= l; w *= 0.955; if (rnd() < 0.2) run(px, py, a + (rnd() < 0.5 ? -1 : 1) * (0.5 + rnd() * 0.7), w * 0.62, left * 0.55); } };
  const k = 9 + Math.floor(rnd() * 4); for (let i = 0; i < k; i++) { const a = (i + rnd() * 0.7) / k * 6.2832, r = 78 + rnd() * 26; run(n / 2 + Math.cos(a) * r, n / 2 + Math.sin(a) * r, a, 0.9 + rnd() * 1.5, 50 + rnd() * rnd() * 170); }
  for (let i = 0; i < 500; i++) { const a = rnd() * 6.2832, r = 90 + rnd() * rnd() * 100, q = 0.4 + rnd() * 1.6; x.fillStyle = rnd() < 0.5 ? 'rgba(30,26,22,0.32)' : 'rgba(225,215,200,0.3)'; x.fillRect(n / 2 + Math.cos(a) * r, n / 2 + Math.sin(a) * r, q, q); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}

export async function createMats() {
  const made = {}, rest = () => new Promise((r) => setTimeout(r)); for (const k of Object.keys(RECIPE)) { made[k] = bake(RECIPE[k], { strength: k === 'rust' ? 1.2 : 2.6 }); await rest(); }
  const M = (name, t, o = {}, rep = 1.25) => { const maps = {}; for (const [k, v] of Object.entries(t)) { maps[k] = v; v.repeat.set(rep, rep); } const m = new THREE.MeshStandardMaterial({ ...maps, roughness: 1, metalness: 0, side: THREE.DoubleSide, shadowSide: THREE.BackSide, ...o }); m.name = `core_${name}`; return m; };
  const mats = { concrete: M('concrete', made.concrete), brick: M('brick', made.brick, {}, 1.5), soil: M('soil', made.soil, {}, 0.9), stone: M('stone', made.stone, {}, 1.4), wood: M('wood', made.wood, {}, 1.5), rebar: M('rebar', made.rust, { metalness: 0.45 }, 1), metal: new THREE.MeshStandardMaterial({ name: 'core_metal', color: 0x9a9da2, metalness: 0.95, roughness: 0.38, side: THREE.DoubleSide }) };
  mats.crack = [11, 57, 203, 911].map((s) => Object.assign(new THREE.MeshStandardMaterial({ map: crack(s), transparent: true, depthWrite: false, forceSinglePass: true, roughness: 1, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, side: THREE.DoubleSide }), { name: 'core_crack' }));
  return mats;
}
