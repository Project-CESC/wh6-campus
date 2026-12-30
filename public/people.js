// 小人:玩家、同学,还有玩法里的人物,都是它。
import * as THREE from 'three';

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

// look:{ top 上衣, bottom 裤子, hair, skin, hat, scale }。不给就按编号配一件不同颜色的外套
export function person(id, name, look = {}) {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const std = (color, roughness = 0.75) => new THREE.MeshStandardMaterial({ color, roughness });
  const jacket = std(look.top ? new THREE.Color(look.top) : new THREE.Color().setHSL(((id * 0.381) % 1), 0.45, 0.34));
  const white = std(0xe9e9e4), trousers = std(look.bottom || 0x1d2740), skin = std(look.skin || 0xd9a883, 0.6), hair = std(look.hair || 0x17120f, 0.55), shoe = std(0xdedede, 0.5);
  const part = (geo, mat, parent, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); parent.add(m); return m; };
  const cap = (r, l) => new THREE.CapsuleGeometry(r, l, 6, 14);

  part(cap(0.17, 0.34), jacket, body, 0, 1.17, 0).scale.set(1, 1, 0.68);
  part(cap(0.155, 0.02), trousers, body, 0, 0.9, 0).scale.set(1, 0.8, 0.7);
  part(new THREE.BoxGeometry(0.035, 0.4, 0.02), white, body, 0, 1.2, -0.117);
  part(new THREE.CylinderGeometry(0.05, 0.055, 0.1, 12), skin, body, 0, 1.51, 0);
  part(new THREE.SphereGeometry(0.115, 24, 18), skin, body, 0, 1.64, 0).scale.set(0.93, 1.08, 0.96);
  part(new THREE.SphereGeometry(0.125, 24, 14, 0, Math.PI * 2, 0, Math.PI * 0.55), hair, body, 0, 1.665, 0.012).rotation.x = 0.35;
  for (const x of [-0.038, 0.038]) part(new THREE.SphereGeometry(0.012, 8, 6), hair, body, x, 1.65, -0.106);

  if (look.hat) { part(new THREE.CylinderGeometry(0.13, 0.13, 0.09, 20), std(look.hat), body, 0, 1.775, 0.01); part(new THREE.CylinderGeometry(0.2, 0.2, 0.015, 24), std(look.hat), body, 0, 1.735, -0.02); }
  if (look.scale) root.scale.setScalar(Math.min(12, Math.max(0.15, Number(look.scale) || 1)));

  const limbs = [];
  for (const s of [-1, 1]) {
    const leg = new THREE.Group();
    leg.position.set(s * 0.085, 0.88, 0);
    part(cap(0.072, 0.66), trousers, leg, 0, -0.4, 0);
    part(new THREE.BoxGeometry(0.12, 0.08, 0.24), shoe, leg, 0, -0.84, -0.045);
    const arm = new THREE.Group();
    arm.position.set(s * 0.225, 1.39, 0);
    part(cap(0.052, 0.46), jacket, arm, s * 0.01, -0.27, 0);
    part(new THREE.SphereGeometry(0.045, 12, 8), skin, arm, s * 0.012, -0.58, 0);
    body.add(leg, arm);
    limbs.push({ leg, arm, s });
  }
  const blob = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.9), new THREE.MeshBasicMaterial({ map: blobTex, transparent: true, depthWrite: false }));
  blob.rotation.x = -Math.PI / 2;
  blob.position.y = 0.05;
  root.add(blob);
  const tag = label(name || ' ');
  tag.position.y = 2.02;
  tag.visible = !!name;
  root.add(tag);
  let phase = 0;
  return {
    root, body, tag,
    walk(speed, dt) {
      phase += dt * speed * 3.4;
      const k = Math.min(1, speed / 2);
      for (const { leg, arm, s } of limbs) {
        leg.rotation.x = Math.sin(phase) * 0.55 * k * s;
        arm.rotation.x = -Math.sin(phase) * 0.45 * k * s;
        arm.rotation.z = s * 0.07;
      }
      body.position.y = Math.abs(Math.cos(phase)) * 0.035 * k;
    },
    remove() {
      root.removeFromParent();
      tag.material.map.dispose();
      root.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); if (o !== blob) o.material.dispose(); } });
    },
  };
}
