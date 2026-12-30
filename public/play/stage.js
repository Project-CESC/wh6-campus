// 把平行世界里的东西和玩法的指令画到场景里:形状、材质、人物、天空、天气、特效、灯光。
// 坐标和别处一样是地图坐标 [x, y, h],three 里是 (x, h, -y)。
import * as THREE from 'three';
import { person, label } from '../people.js';
import { sizeOf } from './core.js';
import { shapeOf, scaleOf, spreadOf } from './shapes.js';
import { blend, skyOf } from './looks.js';

const RAD = Math.PI / 180, V = (p) => new THREE.Vector3(p[0], p[2] ?? 0, -p[1]);
const num = (v, lo, hi, d) => { v = Number(v); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d; };
const color = (c, d = '#ffffff') => { const x = new THREE.Color(); try { x.set(/^#[0-9a-f]{3,6}$/i.test(c) ? c : d); } catch { x.set(d); } return x; };

const SKY_V = 'varying vec3 d;void main(){d=position;vec4 p=projectionMatrix*mat4(mat3(modelViewMatrix))*vec4(position,1.);gl_Position=p.xyww;}';
const SKY_F = `varying vec3 d;uniform vec3 top,mid,low,sunc,sund;uniform float stars,t,cloud;
float h3(vec3 p){return fract(sin(dot(p,vec3(12.9,78.2,37.7)))*43758.5);}
float n2(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);float a=h3(vec3(i,1.)),b=h3(vec3(i+vec2(1,0),1.)),c=h3(vec3(i+vec2(0,1),1.)),e=h3(vec3(i+vec2(1,1),1.));return mix(mix(a,b,f.x),mix(c,e,f.x),f.y);}
void main(){vec3 v=normalize(d);float y=max(v.y,0.);vec3 c=mix(low,mid,smoothstep(0.,.22,y));c=mix(c,top,smoothstep(.12,.75,y));
float s=max(dot(v,sund),0.);c+=sunc*(pow(s,9.)*.28+pow(s,160.)*.7+pow(s,2600.)*4.);
if(cloud>0.){vec2 q=v.xz/(y+.12)*1.1+t*.004;float n=n2(q*1.3)*.5+n2(q*2.9)*.3+n2(q*6.1)*.2;float k=smoothstep(.52,.78,n)*cloud*smoothstep(.02,.2,y);c=mix(c,mix(mid,sunc,.35+.4*pow(s,2.))*1.05,k*.75);}
if(stars>0.){vec3 g=floor(v*190.);float r=h3(g);if(r>.9976)c+=vec3(.9,.95,1.)*stars*(.5+.5*sin(t*2.+r*900.))*smoothstep(.05,.3,y);}
gl_FragColor=vec4(c,1.);
#include <colorspace_fragment>
}`;

export function createStage({ scene, camera, renderer, me, nav, windTime, lights, materials, elements, fileUrl, loadModel, loadTexture, templates }) {
  const group = new THREE.Group(); group.name = 'worlds'; scene.add(group);
  const hi = lights.hi;

  // ------------------------------------------------------------ 材质和形状
  const mats = new Map(), texs = new Map(), busy = new Set(); // busy:还在下的模型
  function texture(file, repeat) {
    const url = fileUrl(file); if (!url) return null;
    const key = `${url}|${repeat}`;
    if (!texs.has(key)) { const t = loadTexture(url); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; const r = Array.isArray(repeat) ? repeat : [repeat || 1, repeat || 1]; t.repeat.set(num(r[0], 0.01, 500, 1), num(r[1], 0.01, 500, 1)); t.anisotropy = hi ? 8 : 2; texs.set(key, t); }
    return texs.get(key);
  }
  function material(s, own) {
    const key = JSON.stringify([s.color, s.glow, s.opacity, s.metal, s.rough, s.texture, s.repeat, s.flat, s.unlit, s.file]);
    if (!own && mats.has(key)) return mats.get(key);
    const map = s.texture ? texture(s.texture, s.repeat) : null, glow = num(s.glow, 0, 20, 0), op = num(s.opacity, 0, 1, 1), base = color(s.color, map ? '#ffffff' : '#d8d2c8');
    const m = s.unlit ? new THREE.MeshBasicMaterial({ color: base, map }) : new THREE.MeshStandardMaterial({ color: base, map, metalness: num(s.metal, 0, 1, 0), roughness: num(s.rough, 0, 1, 0.8), flatShading: !!s.flat });
    if (glow && m.emissive) { m.emissive.copy(base); m.emissiveMap = map; m.emissiveIntensity = glow; }
    if (op < 1) { m.transparent = true; m.opacity = op; m.depthWrite = op > 0.6; }
    m.side = THREE.DoubleSide; m.shadowSide = THREE.BackSide;
    if (!own) mats.set(key, m);
    return m;
  }
  const geometry = (s) => shapeOf(s, hi);
  function board(text, s) { // 文字牌
    const c = document.createElement('canvas'), x = c.getContext('2d'), lines = String(text).slice(0, 200).split('\n').slice(0, 8), px = 96;
    const font = `${s.bold === false ? 500 : 700} ${px}px "Microsoft YaHei", "PingFang SC", sans-serif`; x.font = font;
    c.width = Math.min(2048, Math.ceil(Math.max(...lines.map((l) => x.measureText(l).width), 40)) + px); c.height = Math.min(1024, Math.ceil(lines.length * px * 1.25 + px * 0.5));
    if (s.back !== 'none') { x.fillStyle = `#${color(s.back || s.color, '#1c4a37').getHexString()}`; x.fillRect(0, 0, c.width, c.height); }
    x.font = font; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillStyle = `#${color(s.ink, '#ffffff').getHexString()}`;
    lines.forEach((l, i) => x.fillText(l, c.width / 2, px * 0.25 + px * 1.25 * (i + 0.5)));
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; t.userData = { ratio: c.width / c.height };
    return t;
  }

  function build(s, at, rot) {
    const root = new THREE.Group(), o = { root, spec: s, spin: num(s.spin, -50, 50, 0), bob: num(s.bob, 0, 20, 0), free: [] };
    root.position.copy(V(at)); root.rotation.y = rot * RAD;
    const size = sizeOf(s), body = new THREE.Group(); o.body = body; root.add(body);
    if (Array.isArray(s.tilt)) body.rotation.set(num(s.tilt[0], -360, 360, 0) * RAD, 0, num(s.tilt[1], -360, 360, 0) * RAD);
    const shade = (m) => { m.castShadow = s.shadow !== false && !(num(s.opacity, 0, 1, 1) < 0.7); m.receiveShadow = true; return m; };
    if (s.kind === 'npc') { o.person = person(0, String(s.name || '').slice(0, 12), { ...s.look, scale: s.scale }); body.add(o.person.root); }
    else if (s.model) { // 上传的 .glb
      const url = fileUrl(s.model); if (url) busy.add(o), loadModel(url).then((g) => { if (o.gone) return; const c = g.clone(true); const k = Array.isArray(s.scale) ? s.scale : [s.scale ?? 1, s.scale ?? 1, s.scale ?? 1]; c.scale.set(num(k[0], 0.001, 500, 1), num(k[2], 0.001, 500, 1), num(k[1], 0.001, 500, 1)); c.traverse((m) => { if (m.isMesh) { shade(m); if (s.color || s.glow) { m.material = m.material.clone(); if (s.color) m.material.color.copy(color(s.color)); if (s.glow && m.material.emissive) { m.material.emissive.copy(color(s.color)); m.material.emissiveIntensity = s.glow; } } } }); body.add(c); lights.dirty(); }).catch(() => {}).finally(() => busy.delete(o));
    } else if (s.item && templates.get(s.item)) { // 校园里现成的小件
      const k = Array.isArray(s.scale) ? s.scale : [s.scale ?? 1, s.scale ?? 1, s.scale ?? 1], n = new THREE.Group(); n.scale.set(num(k[0], 0.01, 100, 1), num(k[2], 0.01, 100, 1), num(k[1], 0.01, 100, 1));
      for (const p of templates.get(s.item)) { const m = shade(new THREE.Mesh(p.geometry, s.color ? tint(p.material, s.color) : p.material)); m.matrix.copy(p.matrix); m.matrixAutoUpdate = false; n.add(m); }
      body.add(n);
    } else if (s.shape === 'sign' || (s.text && !s.shape)) {
      const t = board(s.text || ' ', s), w = Array.isArray(s.size) ? size[0] : num(s.size, 0.05, 100, 0.6) * t.userData.ratio, h = Array.isArray(s.size) ? size[2] : num(s.size, 0.05, 100, 0.6);
      const m = new THREE.MeshStandardMaterial({ map: t, roughness: 0.7, transparent: s.back === 'none', side: THREE.DoubleSide, alphaTest: s.back === 'none' ? 0.05 : 0 }); if (s.glow) { m.emissive.set('#ffffff'); m.emissiveMap = t; m.emissiveIntensity = num(s.glow, 0, 20, 1); }
      const p = new THREE.Mesh(new THREE.PlaneGeometry(w, h), m); p.position.y = h / 2; p.castShadow = s.back !== 'none'; body.add(p); o.free.push(() => { t.dispose(); m.dispose(); p.geometry.dispose(); });
      if (s.face === 'me') o.bill = true;
    } else {
      const g = geometry(s), rep = s.array && typeof s.array === 'object' ? s.array : null, m = material(s), sc = scaleOf(s, g);
      if (rep) { // 一行、一片、一圈:写一次就能摆很多
        const M = spreadOf(rep, sc);
        const im = shade(new THREE.InstancedMesh(g, m, M.length)); M.forEach((x, i) => im.setMatrixAt(i, x)); im.computeBoundingSphere(); body.add(im); o.free.push(() => im.dispose());
      } else { const mesh = shade(new THREE.Mesh(g, m)); mesh.scale.copy(sc); body.add(mesh); o.mesh = mesh; }
    }
    if (s.light) { const l = typeof s.light === 'object' ? s.light : {}; o.light = { color: color(l.color || s.color, '#ffd9a0'), power: num(l.power, 0, 200, 12), range: num(l.range, 1, 60, 12), at: root.position, lift: num(l.up, -5, 20, (size[2] || 1) * 0.6) }; }
    if (s.label) { const t = label(String(s.label).slice(0, 20)); t.position.y = (s.kind === 'npc' ? 2.02 : size[2]) + 0.35; root.add(t); }
    return o;
  }
  const tints = new Map();
  const tint = (m, c) => { const key = `${m.uuid}|${c}`; if (!tints.has(key)) { const x = m.clone(); x.onBeforeCompile = m.onBeforeCompile; x.color.copy(color(c)); tints.set(key, x); } return tints.get(key); };

  // ------------------------------------------------------------ 动原来的场景:去掉、挪开、换色、换贴图
  const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
  function matchOf(m) {
    const r = num(m.r, 0.1, 500, 3), at = Array.isArray(m.near) ? m.near : null;
    return elements.filter((e) => (!m.object || e.tag === m.object || e.raw === m.object || e.tag.replace(/[\d_]+$/, '') === m.object) && (!m.part || e.part === m.part) && (!m.material || e.materials.includes(m.material)) && (!at || Math.hypot(e.x - at[0], e.y - at[1]) <= r)).slice(0, 4000);
  }
  function base(match, set, undo) {
    if (match.material && !match.object && !match.part && !match.near) { // 全校同一种材料
      const m = materials.get(match.material); if (!m) return 0;
      const was = { color: m.color.clone(), map: m.map, em: m.emissive?.clone(), ei: m.emissiveIntensity, emap: m.emissiveMap, o: m.opacity, t: m.transparent, r: m.roughness, me: m.metalness };
      if (set.color) m.color.copy(color(set.color)); if (set.texture) { const t = texture(set.texture, set.repeat); if (t) m.map = t; }
      if (set.glow !== undefined && m.emissive) { m.emissive.copy(color(set.color, '#ffffff')); m.emissiveMap = m.map; m.emissiveIntensity = num(set.glow, 0, 20, 1); }
      if (set.opacity !== undefined) { m.opacity = num(set.opacity, 0, 1, 1); m.transparent = m.opacity < 1; } if (set.rough !== undefined) m.roughness = num(set.rough, 0, 1, 0.8); if (set.metal !== undefined) m.metalness = num(set.metal, 0, 1, 0);
      m.needsUpdate = true; undo.push(() => { m.color.copy(was.color); m.map = was.map; if (was.em) m.emissive.copy(was.em); m.emissiveIntensity = was.ei; m.emissiveMap = was.emap; m.opacity = was.o; m.transparent = was.t; m.roughness = was.r; m.metalness = was.me; m.needsUpdate = true; });
      return 1;
    }
    const hit = matchOf(match), move = Array.isArray(set.move) ? new THREE.Vector3(num(set.move[0], -300, 300, 0), num(set.move[2], -50, 200, 0), -num(set.move[1], -300, 300, 0)) : null;
    const k = set.scale === undefined ? null : num(set.scale, 0.01, 50, 1), turn = set.rot === undefined ? null : num(set.rot, -3600, 3600, 0) * RAD;
    for (const e of hit) for (const p of e.parts) {
      const im = p.index >= 0, was = new THREE.Matrix4(); if (im) p.mesh.getMatrixAt(p.index, was); else was.copy(p.mesh.matrixWorld);
      if (set.hide || move || k || turn) {
        const next = set.hide ? ZERO : new THREE.Matrix4().makeTranslation(e.x, e.h, -e.y).premultiply(new THREE.Matrix4().makeTranslation(move || new THREE.Vector3())).multiply(new THREE.Matrix4().makeRotationY(turn || 0)).multiply(new THREE.Matrix4().makeScale(k || 1, k || 1, k || 1)).multiply(new THREE.Matrix4().makeTranslation(-e.x, -e.h, e.y)).multiply(was);
        if (im) { p.mesh.setMatrixAt(p.index, next); p.mesh.instanceMatrix.needsUpdate = true; if (!set.hide) p.mesh.frustumCulled = false; undo.push(() => { p.mesh.setMatrixAt(p.index, was); p.mesh.instanceMatrix.needsUpdate = true; }); } else if (set.hide) { p.mesh.visible = false; undo.push(() => { p.mesh.visible = true; }); } else {
          const keep = p.mesh.matrix.clone(), auto = p.mesh.matrixAutoUpdate; p.mesh.matrixAutoUpdate = false; p.mesh.matrix.copy(p.mesh.parent.matrixWorld).invert().multiply(next); p.mesh.matrixWorldNeedsUpdate = true; undo.push(() => { p.mesh.matrix.copy(keep); p.mesh.matrixAutoUpdate = auto; p.mesh.matrixWorldNeedsUpdate = true; }); }
      }
      if (set.color || set.texture || set.glow !== undefined) {
        if (match.material && p.mesh.material.name !== match.material) continue;
        if (im && !set.texture && set.glow === undefined) { if (!p.mesh.instanceColor) { for (let i = 0; i < p.mesh.count; i++) p.mesh.setColorAt(i, new THREE.Color(1, 1, 1)); p.mesh.material.needsUpdate = true; } const old = new THREE.Color(); p.mesh.getColorAt(p.index, old); p.mesh.setColorAt(p.index, color(set.color)); p.mesh.instanceColor.needsUpdate = true; undo.push(() => { p.mesh.setColorAt(p.index, old); p.mesh.instanceColor.needsUpdate = true; }); } else { const old = p.mesh.material, m = tint(old, set.color || '#ffffff').clone(); m.onBeforeCompile = old.onBeforeCompile; if (set.texture) m.map = texture(set.texture, set.repeat) || m.map; if (set.glow !== undefined && m.emissive) { m.emissive.copy(color(set.color, '#ffffff')); m.emissiveIntensity = num(set.glow, 0, 20, 1); } p.mesh.material = m; undo.push(() => { p.mesh.material = old; m.dispose(); }); }
      }
    }
    if (hit.length) lights.dirty();
    return hit.length;
  }

  // ------------------------------------------------------------ 天空、雾、调色
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), new THREE.ShaderMaterial({ vertexShader: SKY_V, fragmentShader: SKY_F, side: THREE.BackSide, depthWrite: false, depthTest: true, fog: false, uniforms: { top: { value: new THREE.Color() }, mid: { value: new THREE.Color() }, low: { value: new THREE.Color() }, sunc: { value: new THREE.Color() }, sund: { value: new THREE.Vector3(0, 1, 0) }, stars: { value: 0 }, cloud: { value: 0.6 }, t: { value: 0 } } }));
  dome.frustumCulled = false; dome.renderOrder = -10; dome.visible = false; scene.add(dome);
  const day = { bg: scene.background, env: scene.environment, ei: scene.environmentIntensity, fog: scene.fog.clone(), exp: renderer.toneMappingExposure, dir: lights.dir.clone(), sc: lights.sun.color.clone(), si: lights.sun.intensity, hi: lights.hemi.intensity };
  const looks = []; // 从下到上:每个世界一层,最后是玩法临时改的
  let envs = null, applied = '';
  const merged = () => blend(looks.map((l) => l.look));
  function relook() {
    const l = merged(), key = JSON.stringify(l); if (key === applied) return; applied = key;
    const T = skyOf(l);
    dome.visible = !!T;
    if (T) {
      const u = dome.material.uniforms; for (const k of ['top', 'mid', 'low']) u[k].value.copy(color(T.sky[k], '#88aacc'));
      const az = num(T.sun.az, -20, 20, 0.6), el = num(T.sun.el, -0.3, 1.57, 0.8), dir = new THREE.Vector3(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az));
      u.sund.value.copy(dir); u.sunc.value.copy(color(T.sun.color)); u.stars.value = num(l.stars ?? T.stars, 0, 3, 0); u.cloud.value = num(l.cloud, 0, 1, T.stars ? 0.25 : 0.6);
      scene.background = null; lights.aim(dir.clone().setY(Math.max(0.12, dir.y)).normalize()); lights.sun.color.copy(color(T.sun.color)); lights.sun.intensity = num(T.sun.power, 0, 12, 3);
      const amb = num(l.ambient ?? T.ambient, 0, 4, 1); lights.hemi.intensity = 0.55 * amb;
      const mini = new THREE.Scene(), d = new THREE.Mesh(dome.geometry, dome.material); d.scale.setScalar(50); d.frustumCulled = false; mini.add(d); envs?.dispose?.(); envs = lights.pmrem.fromScene(mini, 0, 0.1, 100); scene.environment = envs.texture; scene.environmentIntensity = 1.1 * amb;
    } else { scene.background = day.bg; scene.environment = day.env; scene.environmentIntensity = day.ei * num(l.ambient, 0, 4, 1); lights.aim(day.dir.clone()); lights.sun.color.copy(day.sc); lights.sun.intensity = day.si; lights.hemi.intensity = day.hi; }
    const f = l.fog ? { ...(T?.fog || {}), ...l.fog } : T?.fog; scene.fog.color.copy(f ? color(f.color, '#c4d4e2') : day.fog.color); scene.fog.near = f ? num(f.near, 0, 500, 60) : day.fog.near; scene.fog.far = f ? num(f.far, 5, 1200, 380) : day.fog.far;
    renderer.toneMappingExposure = num(l.exposure ?? T?.exposure, 0.1, 5, day.exp);
    const g = l.grade || {}, css = [['saturate', g.saturate, 0, 4], ['contrast', g.contrast, 0.2, 3], ['brightness', g.brightness, 0.2, 3], ['sepia', g.sepia, 0, 1], ['grayscale', g.gray, 0, 1]].filter(([, v]) => v !== undefined).map(([k, v, a, b]) => `${k}(${num(v, a, b, 1)})`); if (g.hue) css.push(`hue-rotate(${num(g.hue, -360, 360, 0)}deg)`); if (g.blur) css.push(`blur(${num(g.blur, 0, 12, 0)}px)`);
    renderer.domElement.style.filter = css.join(' ');
    lamps(l.lamps ?? T?.lamps ?? false); weather(l.weather || null); windTime.power = num(l.wind, 0, 10, 1);
  }

  // 晚上开灯:灯罩发亮,离人最近的几盏真的照出光来
  const lampMats = ['lampglass', 'led', 'ledred', 'field_ledscreen'], lampWas = new Map(); let lampOn = false;
  const pool = [], lampSpots = elements.filter((e) => /^(lamp|ent_lamp|ent_gl)/.test(e.tag)).map((e) => ({ color: new THREE.Color('#ffc987'), power: /gl/.test(e.tag) ? 3 : 16, range: 15, at: new THREE.Vector3(e.x, e.h + e.tall * 0.9, -e.y), lift: 0 }));
  function lamps(on) { if (on === lampOn) return; lampOn = on; for (const n of lampMats) { const m = materials.get(n); if (!m?.emissive) continue; if (on) { lampWas.set(m, [m.emissive.clone(), m.emissiveIntensity]); m.emissive.set(n === 'lampglass' ? '#ffb765' : '#ffffff'); m.emissiveIntensity = n === 'lampglass' ? 3 : 0.9; } else { const w = lampWas.get(m); if (w) { m.emissive.copy(w[0]); m.emissiveIntensity = w[1]; } } } }
  let lastPool = 0;
  function poolLights(t) {
    const own = [...objects.values()].filter((o) => o.light).map((o) => o.light); if (!own.length && !lampOn && !pool.length) return;
    if (t - lastPool < 0.4 && pool.length) return; lastPool = t;
    while (pool.length < (hi ? 6 : 3)) { const p = new THREE.PointLight('#fff', 0, 12, 1.6); scene.add(p); pool.push(p); }
    const eye = camera.position, all = [...own, ...(lampOn ? lampSpots : [])].map((l) => [l.at.distanceToSquared(eye) / (l.power + 2), l]).sort((a, b) => a[0] - b[0]);
    pool.forEach((p, i) => { const l = all[i]?.[1]; if (!l) { p.intensity = 0; return; } p.position.copy(l.at); p.position.y += l.lift; p.color.copy(l.color); p.intensity = l.power * 2.2; p.distance = l.range; });
  }

  // ------------------------------------------------------------ 天气:一团跟着人走的粒子,全在显卡上动
  const KINDS = { rain: [5200, '#b8c8d8', 0.03, [0.6, 13], 0.55], snow: [4200, '#ffffff', 0.085, [0.7, 1.25], 0.9], petals: [900, '#ffb9cf', 0.13, [1.2, 0.8], 0.95], leaves: [700, '#d9a13c', 0.16, [1.6, 1.1], 1], fireflies: [260, '#eaff7a', 0.07, [0.5, 0], 1], ash: [1500, '#8d8a88', 0.06, [0.6, 0.5], 0.7], bubbles: [260, '#cfefff', 0.2, [0.4, -0.6], 0.5], confetti: [1400, '#ff5a7a', 0.1, [1, 1.6], 1] };
  let sky = null, skyKey = '';
  function weather(w) {
    const key = JSON.stringify(w); if (key === skyKey) return; skyKey = key;
    if (sky) { sky.removeFromParent(); sky.geometry.dispose(); sky.material.dispose(); sky = null; }
    const K = w && KINDS[w.kind]; if (!K) return;
    const n = Math.round(K[0] * num(w.amount, 0.05, 3, 1) * (hi ? 1 : 0.5)), p = new Float32Array(n * 3), r = new Float32Array(n * 2); for (let i = 0; i < n; i++) { p.set([Math.random() * 40, Math.random() * 22, Math.random() * 40], i * 3); r.set([Math.random(), Math.random()], i * 2); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('r', new THREE.BufferAttribute(r, 2));
    const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: w.kind === 'fireflies' ? THREE.AdditiveBlending : THREE.NormalBlending, uniforms: { t: windTime, c: { value: color(w.color, K[1]) }, s: { value: K[2] * num(w.size, 0.2, 5, 1) }, v: { value: new THREE.Vector2(...K[3]) }, a: { value: K[4] }, k: { value: Object.keys(KINDS).indexOf(w.kind) }, h: { value: innerHeight * renderer.getPixelRatio?.() || 800 } },
      vertexShader: 'attribute vec2 r;uniform float t,s,k,h;uniform vec2 v;varying vec2 q;varying float f;void main(){q=r;vec3 b=vec3(40.,22.,40.);vec3 o=vec3(cameraPosition.x-20.,cameraPosition.y-9.,cameraPosition.z-20.);vec3 p=position;p.y-=t*v.y*(.7+r.x*.6);p.x+=sin(t*(.6+r.y)+r.x*40.)*v.x+t*.4*v.x;p.z+=cos(t*(.5+r.x)+r.y*40.)*v.x;p=mod(p-o,b)+o;vec4 e=viewMatrix*vec4(p,1.);gl_Position=projectionMatrix*e;f=k==4.?.35+.65*sin(t*2.4+r.x*50.):1.;gl_PointSize=min(90.,s*(k==0.?9.:1.)*h/-e.z);}',
      fragmentShader: 'uniform vec3 c;uniform float a,k,t;varying vec2 q;varying float f;void main(){vec2 p=gl_PointCoord-.5;float o;vec3 x=c;if(k==0.){o=smoothstep(.035,.0,abs(p.x))*smoothstep(.5,.1,abs(p.y));}else if(k==2.||k==3.||k==7.){float g=q.x*6.28+t*(1.+q.y*2.);p=mat2(cos(g),-sin(g),sin(g),cos(g))*p;p.x*=1.6+sin(t*3.*q.y+q.x*9.);o=step(length(p*vec2(1.,k==7.?1.3:1.9)),.42);if(k==7.)x=.55+.45*cos(q.y*6.28+vec3(0.,2.1,4.2));else x*=.8+q.y*.35;}else if(k==6.){float l=length(p);o=smoothstep(.5,.46,l)*(smoothstep(.3,.5,l)*.8+.1);}else o=smoothstep(.5,.15,length(p));if(o*a*f<.02)discard;gl_FragColor=vec4(x,o*a*f);\n#include <colorspace_fragment>\n}' });
    sky = new THREE.Points(g, m); sky.frustumCulled = false; scene.add(sky);
  }

  // 一蓬火花、烟花、灰尘
  const bursts = [];
  function burst(o) {
    if (bursts.length > 24) return;
    const n = Math.round(num(o.n, 1, 600, 40)), sp = num(o.speed, 0, 40, 4), pos = new Float32Array(n * 3), vel = [], c = V(o.at), cols = (Array.isArray(o.color) ? o.color : [o.color || '#ffd36b']).slice(0, 8).map((x) => color(x)), col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { c.toArray(pos, i * 3); const u = Math.random() * 2 - 1, a = Math.random() * 6.283, s = sp * (0.4 + Math.random() * 0.6), w = Math.sqrt(1 - u * u); vel.push(w * Math.cos(a) * s, (o.up === false ? u : Math.abs(u)) * s, w * Math.sin(a) * s); cols[i % cols.length].toArray(col, i * 3); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const p = new THREE.Points(g, new THREE.PointsMaterial({ size: num(o.size, 0.01, 3, 0.12), vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })); p.frustumCulled = false; scene.add(p);
    bursts.push({ p, vel, t: 0, life: num(o.life, 0.1, 6, 1), g: num(o.gravity, -20, 40, 6) });
  }

  // ------------------------------------------------------------ 对外
  const objects = new Map(), talk = new Map();
  function drop(key) { const o = objects.get(key); if (!o) return; o.gone = true; o.root.removeFromParent(); o.person?.remove(); for (const f of o.free) f(); objects.delete(key); talk.delete(key); lights.dirty(); }
  function put(key, spec, at, rot = 0) { drop(key); const o = build(spec, at, rot); o.root.userData.thing = key; objects.set(key, o); group.add(o.root); if (!spec.spin && !spec.bob) lights.dirty(); return o; }
  let shake = null, shot = null, fov = null;
  return {
    daylight(bg, env) { if (scene.background === day.bg) scene.background = bg; if (scene.environment === day.env) scene.environment = env; day.bg = bg; day.env = env; }, // 大天空图晚一步到
    group, objects, busy, put, drop, base, burst, looks, relook, merged, matchOf,
    // 玩法每秒算 20 次,画面 60 帧:中间的补平
    pose(key, at, rot, now) { const o = objects.get(key); if (!o) return; const p = V(at); if (now || p.distanceToSquared(o.root.position) > 9) { o.root.position.copy(p); o.root.rotation.y = rot * RAD; o.to = null; } else o.to = { p, r: rot * RAD }; },
    gait(key, v) { const o = objects.get(key); if (o) o.v = v; },
    set(key, spec) { const o = objects.get(key); if (!o) return; const only = Object.keys(spec).every((k) => ['at', 'rot', 'solid'].includes(k)); if (!only) { const at = [o.root.position.x, -o.root.position.z, o.root.position.y], rot = o.root.rotation.y / RAD, v = o.v; put(key, o.spec, at, rot).v = v; } },
    say(key, text, secs) { const o = objects.get(key); if (!o) return; talk.get(key)?.s.removeFromParent(); const s = label(text); s.scale.multiplyScalar(1.15); s.position.y = (o.person ? 2.02 * num(o.spec.scale, 0.15, 12, 1) : sizeOf(o.spec)[2]) + 0.45; o.root.add(s); talk.set(key, { s, left: secs }); },
    pick(ray) { const hit = ray.intersectObjects(group.children, true).find((h) => h.object.visible && !h.object.isSprite); let o = hit?.object; while (o && !o.userData.thing) o = o.parent; return hit ? { thing: o?.userData.thing, point: hit.point, distance: hit.distance } : null; },
    camera(o) { if (o.act === 'shake') shake = { p: num(o.power, 0, 3, 0.3), left: num(o.secs, 0.05, 10, 0.4), all: num(o.secs, 0.05, 10, 0.4) }; else if (o.act === 'fov') fov = o.v === null ? null : num(o.v, 15, 130, 68); else if (o.act === 'to') shot = { at: V(o.at), look: V(o.look), secs: num(o.secs, 0.01, 60, 1), k: 0, from: null }; else if (o.act === 'back' && shot) { shot.back = num(o.secs, 0.01, 10, 0.6); } },
    get fov() { return fov; }, get shooting() { return !!shot; },
    clear() { shot = null; fov = null; shake = null; },
    frame(dt) {
      const t = windTime.value; dome.material.uniforms.t.value = t;
      for (const [key, o] of objects) {
        if (o.to) { const k = Math.min(1, dt * 16), d = Math.atan2(Math.sin(o.to.r - o.root.rotation.y), Math.cos(o.to.r - o.root.rotation.y)); o.root.position.lerp(o.to.p, k); o.root.rotation.y += d * k; if (o.root.position.distanceToSquared(o.to.p) < 1e-6 && Math.abs(d) < 1e-3) o.to = null; }
        if (o.spin) o.body.rotation.y += o.spin * dt; if (o.bob) o.body.position.y = Math.sin(t * 2 + o.root.position.x) * o.bob; if (o.person) o.person.walk(o.v || 0, dt); if (o.bill) o.root.rotation.y = Math.atan2(camera.position.x - o.root.position.x, camera.position.z - o.root.position.z);
        const s = talk.get(key); if (s && (s.left -= dt) <= 0) { s.s.removeFromParent(); s.s.material.map.dispose(); talk.delete(key); }
      }
      for (let i = bursts.length - 1; i >= 0; i--) { const b = bursts[i]; b.t += dt; const a = b.p.geometry.attributes.position; for (let k = 0; k < b.vel.length; k += 3) { b.vel[k + 1] -= b.g * dt; a.array[k] += b.vel[k] * dt; a.array[k + 1] += b.vel[k + 1] * dt; a.array[k + 2] += b.vel[k + 2] * dt; } a.needsUpdate = true; b.p.material.opacity = Math.max(0, 1 - b.t / b.life); if (b.t >= b.life) { b.p.removeFromParent(); b.p.geometry.dispose(); b.p.material.dispose(); bursts.splice(i, 1); } }
      poolLights(t);
      if (shot) { // 过场镜头
        shot.from ??= { p: camera.position.clone(), q: camera.quaternion.clone() };
        if (shot.back) { shot.k -= dt / shot.back; if (shot.k <= 0) shot = null; } else shot.k = Math.min(1, shot.k + dt / shot.secs);
        if (shot) { const k = shot.k * shot.k * (3 - 2 * shot.k), home = { p: camera.position.clone(), q: camera.quaternion.clone() }, m = new THREE.Matrix4().lookAt(shot.at, shot.look, new THREE.Vector3(0, 1, 0)), q = new THREE.Quaternion().setFromRotationMatrix(m); camera.position.lerpVectors(home.p, shot.at, k); camera.quaternion.slerpQuaternions(home.q, q, k); }
      }
      if (shake) { shake.left -= dt; const a = shake.p * Math.max(0, shake.left / shake.all) * 0.15; camera.position.add(new THREE.Vector3((Math.random() - 0.5) * a, (Math.random() - 0.5) * a, (Math.random() - 0.5) * a)); if (shake.left <= 0) shake = null; }
    },
  };
}
