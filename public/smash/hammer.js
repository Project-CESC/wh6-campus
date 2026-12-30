// 手里的大锤:样子和挥动。坐标是镜头里的(x 右, y 上, -z 前)。
import * as THREE from 'three';

function steel() { // 用旧了的锻钢:细划痕、磕碰、边上磨亮
  const n = 256, c = document.createElement('canvas'); c.width = c.height = n; const x = c.getContext('2d'); if (!x) return {}; x.fillStyle = '#8a8a8a'; x.fillRect(0, 0, n, n);
  for (let i = 0; i < 900; i++) { const a = Math.random() * 6.28, l = 4 + Math.random() ** 3 * 70, px = Math.random() * n, py = Math.random() * n; x.strokeStyle = `rgba(${Math.random() < 0.5 ? '255,255,255' : '20,20,20'},${0.05 + Math.random() * 0.22})`; x.lineWidth = 0.4 + Math.random(); x.beginPath(); x.moveTo(px, py); x.lineTo(px + Math.cos(a) * l, py + Math.sin(a) * l); x.stroke(); }
  for (let i = 0; i < 70; i++) { const r = 2 + Math.random() * 9, px = Math.random() * n, py = Math.random() * n, g = x.createRadialGradient(px, py, 0, px, py, r); g.addColorStop?.(0, 'rgba(25,20,16,0.55)'); g.addColorStop?.(1, 'rgba(25,20,16,0)'); x.fillStyle = g; x.fillRect(px - r, py - r, r * 2, r * 2); }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; return { roughnessMap: t, bumpMap: t, bumpScale: 0.6 };
}
function grain() { const w = 128, h = 512, c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); if (!x) return null; x.fillStyle = '#9a6a3c'; x.fillRect(0, 0, w, h); for (let i = 0; i < 260; i++) { const px = Math.random() * w; x.strokeStyle = `rgba(${Math.random() < 0.6 ? '62,34,14' : '214,164,104'},${0.06 + Math.random() * 0.2})`; x.lineWidth = 0.5 + Math.random() * 1.6; x.beginPath(); x.moveTo(px, 0); x.bezierCurveTo(px + (Math.random() - 0.5) * 16, h / 3, px + (Math.random() - 0.5) * 16, h * 2 / 3, px + (Math.random() - 0.5) * 8, h); x.stroke(); } x.fillStyle = 'rgba(30,18,8,0.35)'; for (let i = 0; i < 30; i++) x.fillRect(Math.random() * w, h * (0.55 + Math.random() * 0.45), 2 + Math.random() * 12, 1 + Math.random() * 22); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; }

// [x, y, z, 前后倒, 左右转, 歪]
const POSE = { idle: [0.30, -0.46, -0.62, 0.16, 0.42, -0.30], walk: [0.31, -0.48, -0.60, 0.22, 0.40, -0.34], ready: [0.24, -0.20, -0.42, 0.72, 0.22, -0.34], high: [0.15, 0.02, -0.34, 1.22, 0.10, -0.24], hit: [0.10, -0.36, -0.66, -1.18, -0.10, 0.10], low: [0.10, -0.55, -0.62, -1.42, -0.12, 0.12] };
const lerp = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k), soft = (k) => k * k * (3 - 2 * k);

export function createHammer({ scene, camera }) {
  const root = new THREE.Group(), body = new THREE.Group(); root.name = 'hammer'; root.add(body); scene.add(root);
  const s = steel(), dark = new THREE.MeshStandardMaterial({ name: 'core_hammer', color: 0x6d6a66, metalness: 0.85, roughness: 0.72, ...s }), face = new THREE.MeshStandardMaterial({ name: 'core_hammer2', color: 0xb4b6ba, metalness: 1, roughness: 0.42, ...s }), wood = new THREE.MeshStandardMaterial({ name: 'core_handle', map: grain(), roughness: 0.55 }), rub = new THREE.MeshStandardMaterial({ name: 'core_grip', color: 0x15161a, roughness: 0.85 });
  // 锤头:八角锻钢,两头收一圈磨亮的倒角
  const prof = [[0, -0.098], [0.036, -0.098], [0.046, -0.088], [0.046, -0.052], [0.039, -0.038], [0.039, 0.038], [0.046, 0.052], [0.046, 0.088], [0.036, 0.098], [0, 0.098]], v = prof.map(([r, y]) => new THREE.Vector2(r, y));
  const cut = (a, b) => { const g = new THREE.LatheGeometry(v.slice(a, b), 8, Math.PI / 8).toNonIndexed(); g.computeVertexNormals(); return g; }; const head = new THREE.Group(); for (const [a, b, m] of [[0, 3, face], [2, 8, dark], [7, 10, face]]) head.add(new THREE.Mesh(cut(a, b), m)); head.rotation.x = Math.PI / 2; head.position.y = 0.43; body.add(head);
  const shaft = new THREE.LatheGeometry([[0.0165, -0.47], [0.0205, -0.455], [0.0175, -0.38], [0.0150, -0.15], [0.0145, 0.2], [0.0165, 0.37], [0.0165, 0.475], [0.0, 0.478]].map(([r, y]) => new THREE.Vector2(r, y)), 14); shaft.scale(0.86, 1, 1.2); body.add(new THREE.Mesh(shaft, wood));
  const wrap = new THREE.LatheGeometry(Array.from({ length: 44 }, (_, i) => new THREE.Vector2(0.0195 + (i % 2) * 0.0014, -0.44 + i * 0.0062)), 14); wrap.scale(0.88, 1, 1.18); body.add(new THREE.Mesh(wrap, rub)); const wedge = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.006, 0.026), face); wedge.position.y = 0.479; body.add(wedge);
  body.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = true; } });

  let act = 'idle', t = 0, charge = 0, from = POSE.idle, now = POSE.idle, struck = null, sway = [0, 0], lastYaw = 0, lastPitch = 0, bob = 0;
  return {
    root, head,
    get busy() { return act === 'swing' || act === 'back' && t < 0.12; }, get act() { return act; },
    raise() { if (act === 'swing') return false; act = 'raise'; t = 0; charge = 0; from = now; return true; },
    get charge() { return charge; },
    /** 砸下去;到底的那一刻叫 done */
    swing(done) { act = 'swing'; t = 0; from = now; struck = done; },
    frame(dt, me, still) {
      if (still) dt = 0; t += dt; let p = now; const idle = lerp(POSE.idle, POSE.walk, Math.min(1, me.speed / 3));
      if (act === 'raise') { charge = Math.min(1, t / 0.85); const k = soft(Math.min(1, t / 0.16)); p = lerp(from, lerp(POSE.ready, POSE.high, soft(charge)), k); if (charge > 0.92) p = p.map((v, i) => v + Math.sin(t * 47 + i * 2.1) * 0.0022); }
      else if (act === 'swing') { const T = 0.105, k = Math.min(1, t / T); p = lerp(from, me.pitch < -0.75 ? POSE.low : POSE.hit, k * k); if (k >= 1) { act = 'back'; t = 0; from = p; charge = 0; const f = struck; struck = null; f?.(); } }
      else if (act === 'back') { const k = Math.min(1, t / 0.34); p = lerp(from, idle, soft(Math.max(0, (k - 0.12) / 0.88))); if (k < 0.3) p[3] += Math.sin(k / 0.3 * 3.14) * 0.16; if (k >= 1) act = 'idle'; } else p = lerp(now, idle, Math.min(1, dt * 9));
      now = p; bob += dt * (2 + me.speed * 2.4); const dy = Math.atan2(Math.sin(me.yaw - lastYaw), Math.cos(me.yaw - lastYaw)), dp = me.pitch - lastPitch; lastYaw = me.yaw; lastPitch = me.pitch; sway = [sway[0] * 0.86 + dy * 0.16, sway[1] * 0.86 + dp * 0.16]; const w = Math.min(1, me.speed / 3);
      root.position.copy(camera.position); root.quaternion.copy(camera.quaternion); root.visible = !me.third;
      body.position.set(p[0] + sway[0] * 0.5 + Math.sin(bob * 0.5) * 0.012 * w, p[1] - sway[1] * 0.5 + Math.abs(Math.cos(bob * 0.5)) * 0.014 * w + Math.sin(bob * 0.35) * 0.003, p[2]); body.rotation.set(p[3], p[4], p[5], 'YXZ');
    },
    close() { root.removeFromParent(); },
  };
}
