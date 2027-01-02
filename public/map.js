// 地图:把校园从正上方拍一张,小地图和大地图都用它。拍一次就够,不花帧数。
import * as THREE from 'three';

const el = (tag, p = {}, ...kids) => { const n = Object.assign(document.createElement(tag), p); n.append(...kids.filter(Boolean)); return n; };
const PX = 4; // 一米几个点

export function createMap({ renderer, scene, sun, bounds, places, me, others, mini, area, big, go, onArea }) {
  const [x0, y0, x1, y1] = bounds, W = Math.round((x1 - x0) * PX), H = Math.round((y1 - y0) * PX), base = el('canvas', { width: W, height: H }), g = mini.getContext('2d');
  let gates = [], wait = 0, acc = 0, name = '', since = 0, open = false, drawn = false;

  /** 拍照:太亮太暗都自动拉平,颜色往傍晚的紫和暖白靠一点,看着像画出来的图 */
  function shoot() {
    const cam = new THREE.OrthographicCamera(x0, x1, y1, y0, 1, 140), rt = new THREE.WebGLRenderTarget(W, H, { samples: 4 }), hid = [], keep = sun?.shadow?.intensity;
    cam.position.set(0, 70, 0); cam.up.set(0, 0, -1); cam.lookAt(0, 0, 0); cam.updateMatrixWorld(); cam.updateProjectionMatrix();
    for (const o of scene.children) if (o.userData.person && o.visible) { o.visible = false; hid.push(o); }
    const bg = scene.background; try {
      scene.background = null; if (keep !== undefined) sun.shadow.intensity = 0; renderer.setRenderTarget(rt); renderer.clear(); renderer.render(scene, cam);
      const b = new Uint8Array(W * H * 4); renderer.readRenderTargetPixels(rt, 0, 0, W, H, b);
      const bins = new Uint32Array(256); let n = 0; for (let i = 0; i < b.length; i += 64) if (b[i + 3]) { bins[b[i + 1]]++; n++; } if (!n) return;
      let top = 255, sum = 0; while (top > 1 && (sum += bins[top]) < n * 0.03) top--; const lut = Uint8Array.from({ length: 256 }, (_, v) => 255 * Math.min(1, (v / top)) ** 0.5);
      const im = base.getContext('2d').createImageData(W, H), d = im.data; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const s = ((H - 1 - y) * W + x) * 4, o = (y * W + x) * 4, r = lut[b[s]], v = lut[b[s + 1]], u = lut[b[s + 2]], m = (r * 0.3 + v * 0.59 + u * 0.11), t = 0.72; d[o] = (m + (r - m) * t) * 0.93 + 12; d[o + 1] = (m + (v - m) * t) * 0.9 + 6; d[o + 2] = (m + (u - m) * t) * 0.88 + 18; d[o + 3] = b[s + 3] ? 255 : 0; }
      base.getContext('2d').putImageData(im, 0, 0); drawn = true; if (shot) { shot.width = W; shot.height = H; shot.getContext('2d').drawImage(base, 0, 0); }
    } catch (e) { console.info('地图没拍成', e.message); } finally { renderer.setRenderTarget(null); scene.background = bg; if (keep !== undefined) sun.shadow.intensity = keep; for (const o of hid) o.visible = true; rt.dispose(); }
  }

  // ---------------------------------------------------------------- 左上角的小地图:跟着镜头转,正前方永远朝上
  function paint() {
    const R = mini.width / 2, k = mini.width / 74, yaw = me.yaw, c = Math.cos(yaw), s = Math.sin(yaw); g.save(); g.clearRect(0, 0, mini.width, mini.height); g.beginPath(); g.arc(R, R, R, 0, 7); g.clip(); g.fillStyle = '#4a3a52'; g.fillRect(0, 0, mini.width, mini.height);
    g.translate(R, R); g.rotate(yaw); g.scale(k, k); if (drawn) g.drawImage(base, x0 - me.x, me.y - y1, x1 - x0, y1 - y0); g.restore();
    const at = (x, y) => { const dx = x - me.x, dy = y - me.y; return [R + (dx * c + dy * s) * k, R - (dy * c - dx * s) * k]; }, edge = (p, r) => { const a = p[0] - R, b = p[1] - R, l = Math.hypot(a, b); return l > r ? [R + a / l * r, R + b / l * r, true] : [...p, false]; }, dot = (p, r, col) => { g.beginPath(); g.arc(p[0], p[1], r, 0, 7); g.fillStyle = col; g.fill(); g.lineWidth = R * 0.025; g.strokeStyle = '#1b0e22cc'; g.stroke(); };
    const u = R / 84; for (const q of gates) dot(edge(at(...q.at), R - 9 * u), 5 * u, '#ffc774'); for (const o of others.values()) { const p = edge(at(o.x, o.y), R - 8 * u); dot(p, (p[2] ? 3.4 : 4.6) * u, '#7fe0c3'); }
    const v = g.createRadialGradient(R, R, 0, R, R, R * 0.62); v.addColorStop?.(0, '#fff2e199'); v.addColorStop?.(1, '#fff2e100'); g.beginPath(); g.moveTo(R, R); g.arc(R, R, R * 0.62, -Math.PI / 2 - 0.55, -Math.PI / 2 + 0.55); g.closePath(); g.fillStyle = v; g.fill(); // 镜头看着的那一片
    g.save(); g.translate(R, R); g.rotate(yaw - (me.face ?? yaw)); g.beginPath(); g.moveTo(0, -9 * u); g.lineTo(6.5 * u, 7 * u); g.lineTo(0, 3.6 * u); g.lineTo(-6.5 * u, 7 * u); g.closePath(); g.fillStyle = '#ff7255'; g.strokeStyle = '#fff'; g.lineWidth = 1.8 * u; g.lineJoin = 'round'; g.stroke(); g.fill(); g.restore();
    const N = [R + Math.sin(yaw) * (R - 11 * u), R - Math.cos(yaw) * (R - 11 * u)]; g.font = `700 ${12 * u}px system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineWidth = 3 * u; g.strokeStyle = '#1b0e22'; g.strokeText?.('北', ...N); g.fillStyle = '#fff2e1'; g.fillText('北', ...N);
  }

  // ---------------------------------------------------------------- 大地图:按住拖,滚轮放大,点地名过去
  let shot = null, sheet = null, pins = [], dots = new Map(), mine = null, zoom = 1, ox = 0, oy = 0; const pct = (x, y) => [`${((x - x0) / (x1 - x0)) * 100}%`, `${((y1 - y) / (y1 - y0)) * 100}%`], put = (n, x, y) => { [n.style.left, n.style.top] = pct(x, y); return n; };
  function layout() { const b = sheet.parentNode, fit = Math.min(b.clientWidth / W, b.clientHeight / H) || 0.5, w = W * fit * zoom, h = H * fit * zoom, mx = Math.max(0, (w - b.clientWidth) / 2), my = Math.max(0, (h - b.clientHeight) / 2); ox = Math.max(-mx, Math.min(mx, ox)); oy = Math.max(-my, Math.min(my, oy)); Object.assign(sheet.style, { width: `${w}px`, height: `${h}px`, transform: `translate(-50%, -50%) translate(${ox}px, ${oy}px)` }); }
  function build() {
    shot = el('canvas', { width: W, height: H }); shot.getContext('2d').drawImage(base, 0, 0); mine = el('i', { className: 'me' }); sheet = el('div', { className: 'sheet' }, shot, mine);
    pins = places.map(([label, x, y, yaw]) => { const b = put(el('button', { type: 'button', className: 'pin', textContent: label }), x, y); b.onclick = () => { if (dragged) return; toggle(false); go(x, y, yaw); }; sheet.append(b); return b; });
    const box = el('div', { className: 'view' }, sheet), held = new Map(); let dragged = false, far = 0;
    box.addEventListener('pointerdown', (e) => { held.set(e.pointerId, [e.clientX, e.clientY]); dragged = false; far = 0; });
    box.addEventListener('pointermove', (e) => { const p = held.get(e.pointerId); if (!p) return; const dx = e.clientX - p[0], dy = e.clientY - p[1]; if (held.size === 2) { const q = [...held].find(([i]) => i !== e.pointerId)[1], was = Math.hypot(p[0] - q[0], p[1] - q[1]), now = Math.hypot(e.clientX - q[0], e.clientY - q[1]); zoom = Math.max(1, Math.min(5, zoom * now / Math.max(20, was))); dragged = true; } else { ox += dx; oy += dy; far += Math.hypot(dx, dy); if (far > 8) dragged = true; } p[0] = e.clientX; p[1] = e.clientY; layout(); });
    const up = (e) => held.delete(e.pointerId); for (const n of ['pointerup', 'pointercancel', 'pointerleave']) box.addEventListener(n, up);
    box.addEventListener('wheel', (e) => { e.preventDefault(); const was = zoom; zoom = Math.max(1, Math.min(5, zoom * Math.exp(-e.deltaY * 0.0015))); const r = box.getBoundingClientRect(), k = zoom / was, px = e.clientX - r.left - r.width / 2, py = e.clientY - r.top - r.height / 2; ox = px - (px - ox) * k; oy = py - (py - oy) * k; layout(); }, { passive: false });
    big.replaceChildren(el('header', {}, el('b', { textContent: '校园地图' }), el('span', { textContent: matchMedia('(pointer: coarse)').matches ? '点地名过去,两指放大' : '点地名过去,滚轮放大,按住拖动' }), el('button', { type: 'button', className: 'x', ariaLabel: '关上地图', onclick: () => toggle(false) })), box); marks();
  }
  function marks() { if (!sheet) return; sheet.querySelectorAll('.gate').forEach((n) => n.remove()); for (const q of gates) { const b = put(el('button', { type: 'button', className: 'pin gate', textContent: q.name, onclick: () => { toggle(false); go(q.at[0], q.at[1] - 2.5, 0); } }), ...q.at); sheet.append(b); } }
  function live() { if (!open) return; put(mine, me.x, me.y); mine.style.rotate = `${-(me.face ?? me.yaw)}rad`; for (const [id, o] of others) { let d = dots.get(id); if (!d) { d = el('i', { className: 'who' }, el('span')); dots.set(id, d); sheet.append(d); } d.firstChild.textContent = o.name; put(d, o.x, o.y); } for (const [id, d] of dots) if (!others.has(id)) { d.remove(); dots.delete(id); } }
  function toggle(v = !open) { if (v === open) return; open = v; big.hidden = !v; if (v) { if (!sheet) build(); zoom = innerWidth < innerHeight ? 1.6 : 1; ox = oy = 0; layout(); const k = sheet.clientWidth / (x1 - x0); ox = -(me.x - (x0 + x1) / 2) * k; oy = (me.y - (y0 + y1) / 2) * k; layout(); live(); } else big.dispatchEvent(new Event('shut')); }
  addEventListener('resize', () => open && layout());

  return {
    toggle, get open() { return open; }, set gates(l) { gates = (l || []).filter((q) => q.at); marks(); }, shoot: (secs = 0) => { wait = secs || 0.001; },
    frame(dt) {
      if (wait && (wait -= dt) <= 0) { wait = 0; shoot(); }
      if ((acc += dt) < 0.05) return; acc = 0; if (!mini.hidden) paint(); live();
      // 走到哪儿了:离得最近的地标
      let best = 26, near = ''; for (const [label, x, y] of places) { const d = Math.hypot(x - me.x, y - me.y) - (label === name ? 5 : 0); if (d < best) { best = d; near = label; } } near ||= '校园里'; since += 0.05; if (near !== name && since > 0.6) { name = near; since = 0; area.textContent = near; onArea?.(near); }
    },
  };
}
