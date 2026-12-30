// 砸过的地方,走路按砸完的样子算:墙上的洞钻得过去,楼板的洞掉得下去,地上的坑踩得下去。
// 2 米一块、每块 10×10 格,和 nav.js 里改过的楼用的是同一个道理,只是在网页里现算。
const T = 2, N = 10, C = T / N;
const clip = (l, q, v, s) => { const o = []; for (let i = 0; i < l.length; i++) { const p = l[i], r = l[(i + 1) % l.length], a = s * (p[q] - v), c = s * (r[q] - v); if (a >= 0) o.push(p); if ((a >= 0) !== (c >= 0)) { const f = a / (a - c); o.push([p[0] + (r[0] - p[0]) * f, p[1] + (r[1] - p[1]) * f, p[2] + (r[2] - p[2]) * f]); } } return o; };

export function createTiles({ soup, nav }) {
  const made = new Map();
  function build(I, J) {
    const x0 = I * T, y0 = J * T, spans = Array.from({ length: N * N }, () => []), floor = new Float32Array(N * N).fill(-1e9);
    soup.query([x0, -6, -y0 - T, x0 + T, 45, -y0], (t) => {
      if (t.kind === 'skin') return; const P = t.v.map((p) => [(p[0] - x0) / C, (-p[2] - y0) / C, p[1]]);
      if (t.kind === 'ground') { // 地面只要高度
        const [a, b, c] = P, d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]); if (Math.abs(d) < 1e-9) return; const lo = [0, 1].map((q) => Math.max(0, Math.floor(Math.min(a[q], b[q], c[q])))), hi = [0, 1].map((q) => Math.min(N - 1, Math.floor(Math.max(a[q], b[q], c[q]))));
        for (let j = lo[1]; j <= hi[1]; j++) for (let i = lo[0]; i <= hi[0]; i++) { const x = i + 0.5, y = j + 0.5, u = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (y - c[1])) / d, v = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (y - c[1])) / d; if (u < -1e-4 || v < -1e-4 || u + v > 1.0001) continue; const z = u * a[2] + v * b[2] + (1 - u - v) * c[2], k = j * N + i; if (z > floor[k]) floor[k] = z; } return;
      }
      if (t.kind === 'metal' && t.thin) return;
      const j0 = Math.max(0, Math.floor(Math.min(P[0][1], P[1][1], P[2][1]) + 1e-6)), j1 = Math.min(N - 1, Math.floor(Math.max(P[0][1], P[1][1], P[2][1]) - 1e-6));
      for (let j = j0; j <= Math.min(N - 1, Math.max(j0, j1)); j++) { const r = clip(clip(P, 1, j, 1), 1, j + 1, -1); if (!r.length) continue; let a = Infinity, b = -Infinity; for (const p of r) { a = Math.min(a, p[0]); b = Math.max(b, p[0]); } const i0 = Math.max(0, Math.floor(a + 1e-6)), i1 = Math.min(N - 1, Math.max(Math.floor(a + 1e-6), Math.floor(b - 1e-6)));
        for (let i = i0; i <= i1; i++) { const q = clip(clip(r, 0, i, 1), 0, i + 1, -1); if (!q.length) continue; let l = Infinity, h = -Infinity; for (const p of q) { l = Math.min(l, p[2]); h = Math.max(h, p[2]); } spans[j * N + i].push([l, h]); } }
    });
    for (let k = 0; k < spans.length; k++) { const l = spans[k].sort((a, b) => a[0] - b[0]), m = []; for (const s of l) { const e = m.at(-1); if (e && s[0] - e[1] < 0.3) e[1] = Math.max(e[1], s[1]); else m.push([...s]); } spans[k] = m; }
    const cell = (x, y) => { const i = Math.floor((x - x0) / C), j = Math.floor((y - y0) / C); return i < 0 || j < 0 || i >= N || j >= N ? -1 : j * N + i; };
    return {
      has: (x, y) => cell(x, y) >= 0,
      floor(x, y) { const k = cell(x, y); return k >= 0 && floor[k] > -1e8 ? floor[k] : null; },
      top(x, y, limit) { const k = cell(x, y); let best = null; if (k >= 0) for (const s of spans[k]) if (s[1] <= limit && (best === null || s[1] > best)) best = s[1]; return best; },
      hit(x, y, feet, r, tall) { const u = (x - x0) / C, v = (y - y0) / C, q = r / C, lo = feet + 0.5, hi = feet + tall; for (let j = Math.max(0, Math.floor(v - q)); j <= Math.min(N - 1, Math.floor(v + q)); j++) for (let i = Math.max(0, Math.floor(u - q)); i <= Math.min(N - 1, Math.floor(u + q)); i++) { const l = spans[j * N + i]; if (!l.length) continue; const dx = u - Math.max(i, Math.min(i + 1, u)), dy = v - Math.max(j, Math.min(j + 1, v)); if (dx * dx + dy * dy >= q * q) continue; for (const s of l) if (s[1] > lo && s[0] < hi) return true; } return false; },
    };
  }
  /** 这一片刚砸过,重算 */
  function update(x0, y0, x1, y1) { for (let I = Math.floor(x0 / T); I <= Math.floor(x1 / T); I++) for (let J = Math.floor(y0 / T); J <= Math.floor(y1 / T); J++) { const k = `砸:${I},${J}`; made.set(k, true); nav.setGrid(k, build(I, J)); } }
  return { update, clear() { for (const k of made.keys()) nav.setGrid(k, null); made.clear(); }, get size() { return made.size; } };
}
