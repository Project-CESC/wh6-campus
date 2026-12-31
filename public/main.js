import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { catalog, createStudio } from './studio.js';
import { lift } from './lift.js';
import { createNav, EYE } from './nav.js';
import { person } from './people.js';
import { createPlay } from './play/play.js';
import { createGates } from './play/gates.js';
import { createMerge } from './merge.js';
import { openFlow, swapImage } from './flow.js';
import { heard, guess } from './moves.js';

// 进了校园以后的一切。登录和菜单在 boot.js,这个文件等到真的要进去才下载。

const $ = (s) => document.querySelector(s);
const params = new URLSearchParams(location.search);
const touch = matchMedia('(pointer: coarse)').matches;
const quality = params.get('q') || localStorage.getItem('q') || (touch ? 'lo' : 'hi');
const hi = quality === 'hi';

// ---------------------------------------------------------------- 渲染器
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
let pixelRatio = Math.min(devicePixelRatio, hi ? 2 : 1.5);
renderer.setPixelRatio(pixelRatio);
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.shadowMap.autoUpdate = false; // 场景静止,阴影只算一次
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 1.12;
document.body.prepend(renderer.domElement);
const maxAniso = Math.min(hi ? 16 : 4, renderer.capabilities.getMaxAnisotropy());

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xc4d4e2, 90, 420);
const camera = new THREE.PerspectiveCamera(68, innerWidth / innerHeight, 0.1, 1200);
camera.rotation.order = 'YXZ';

function resize() {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.fov = camera.aspect < 1 ? 82 : 68; // 竖屏放宽视野
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

// ---------------------------------------------------------------- 资源
const progress = {};
let onProgress = () => {};
const track = (key) => (e) => { if (e.total) progress[key] = Math.min(1, e.loaded / e.total); onProgress(((progress.model || 0) * 0.8 + (progress.sky || 0) * 0.12 + (progress.ao || 0) * 0.08) * 0.92, progress.model < 0.98 ? '正在搬教学楼' : '种香樟树'); };
async function api(url, body) { // 登录状态在 cookie 里,网页代码碰不到
  const res = await fetch(url, {
    method: body ? 'POST' : 'GET', credentials: 'same-origin',
    headers: { ...(body && !(body instanceof Blob) && { 'Content-Type': 'application/json' }), ...(body instanceof Blob && { 'Content-Type': 'model/gltf-binary' }) },
    body: body && (body instanceof Blob ? body : JSON.stringify(body)),
  });
  if (!res.ok) {
    const e = Object.assign(new Error((await res.json().catch(() => ({}))).error || `服务器返回 ${res.status}`), { status: res.status });
    if (res.status === 401 && body && visitor() && url !== '/api/login') needCode(e.message); // 访客碰到要码的事,当场填
    throw e;
  }
  return res;
}
const visitor = () => account?.role === 'visitor';
const json = async (u) => (await api(u)).json();
const asBlobUrl = async (u, accept) => {
  const res = await fetch(u, { headers: { Accept: accept } });
  if (!res.ok) throw new Error(`服务器返回 ${res.status}`);
  return URL.createObjectURL(await res.blob());
};
const windTime = { value: 0 };
let world;
let templates;
let flow = null; // 边走边补的那部分,见 flow.js
let studio = null;
let followShadow = () => {};
let preview = null, lights = null, elements = [], account = null, play = null, gates = null, merge = null, here = 'main', partOf = new Map(), loadPart = null;

async function loadWorld() {
  const gltfLoader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const opened = await openFlow(hi ? 'hi' : 'lo', (k, t) => onProgress(k * 0.88, `${k < 0.6 ? '正在搬教学楼' : '种香樟树'} ${t}`));
  const { assets: A, replaced, nodes } = opened.info; flow = opened.flow;
  partOf = new Map(Object.entries(nodes || {}).flatMap(([id, l]) => l.map((n) => [n, id])));
  const swaps = new Map(replaced.map((r) => [r.part, r]));
  if (want.preview) { // 预览某一份还没换上的模型
    const p = await json(`/api/models/${encodeURIComponent(want.preview)}/preview`);
    swaps.set(p.part, p);
    preview = p;
  }
  if (params.get('original')) swaps.delete(params.get('original'));
  const loads = [...swaps.values()].map((s) => gltfLoader.loadAsync(s.url[hi ? 'hi' : 'lo']).then((g) => ({ ...s, scene: g.scene })).catch((e) => { console.error(e); return null; }));
  const [w, sky, hdr, gltf, ao, ...news] = await Promise.all(flow ? [
    flow.files.world, flow.files.sun, hdrOf(flow.files.sky),
    new GLTFLoader().register(flow.plugin).parseAsync(flow.frame, ''),
    flow.picture(flow.files.ao).then((im) => { const t = new THREE.Texture(im); t.needsUpdate = true; return t; }), ...loads,
  ] : [
    json(A.world.url),
    json(A.sun.url),
    new HDRLoader().loadAsync((hi ? A.sky : A.skyLo).url, track('sky')),
    gltfLoader.loadAsync((hi ? A.hi : A.lo).url, track('model')),
    asBlobUrl(A.ao.url, 'image/webp,image/jpeg').then(async (u) => { const t = await new THREE.TextureLoader().loadAsync(u, track('ao')); URL.revokeObjectURL(u); progress.ao = 1; return t; }),
    ...loads,
  ]);
  await flow?.attach(gltf);
  world = w;
  world.places.forEach(([name], i) => $('#places').add(new Option(name, i)));

  hdr.mapping = THREE.EquirectangularReflectionMapping;
  scene.background = hdr;
  const pmrem = new THREE.PMREMGenerator(renderer);
  let light = pmrem.fromEquirectangular(flow ? enlarge(hdr) : hdr); // 小天空先放大到原来的尺寸,换大的时候显卡不用重新编译
  scene.environment = light.texture;
  scene.environmentIntensity = 1.35;
  scene.backgroundIntensity = 1.25;

  // 太阳方向与天空图里的太阳一致
  const { sunAzimuth: az, sunElevation: el } = sky;
  const dir = new THREE.Vector3(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az));
  const sun = new THREE.DirectionalLight(0xfff2e0, 3.1);
  const hemi = new THREE.HemisphereLight(0xcfe0ff, 0xb8a892, 0.55); // 地面反光补到阴面
  scene.add(hemi);
  sun.castShadow = true;
  const size = Math.min(hi ? 4096 : 2048, renderer.capabilities.maxTextureSize);
  sun.shadow.mapSize.set(size, size);
  Object.assign(sun.shadow.camera, { left: -55, right: 55, top: 55, bottom: -55, near: 30, far: 230 });
  sun.shadow.bias = -0.0003;
  sun.shadow.normalBias = 0.05;
  scene.add(sun, sun.target);
  // 阴影只覆盖玩家周围,走出 14 米才重算一次
  let sx = 1e9, sy = 1e9;
  followShadow = (x, y) => {
    if (Math.hypot(x - sx, y - sy) < 14) return;
    sx = x; sy = y;
    sun.target.position.set(x, 4, -y);
    sun.position.copy(sun.target.position).addScaledVector(dir, 130);
    sun.target.updateMatrixWorld();
    renderer.shadowMap.needsUpdate = true;
  };
  followShadow(me.x, me.y);
  lights = { hi, dir, sun, hemi, pmrem, aim(d) { dir.copy(d); sx = 1e9; followShadow(me.x, me.y); }, dirty() { renderer.shadowMap.needsUpdate = true; } };

  nav = createNav(world);
  ao.flipY = false;
  ao.channel = 1;
  if (world.raise?.live && !lift(gltf.scene, world.raise)) world.raise = null;
  swapParts(gltf, news.filter(Boolean)); // 传回来的楼已经是抬好的高度,所以在 lift 之后换
  prepare(gltf.scene, ao);
  templates = catalog(gltf.scene);
  survey(gltf);
  instance(gltf.scene);
  scene.add(gltf.scene);
  onProgress(0.94, '开路灯');
  await renderer.compileAsync(scene, camera);
  const cache = new Map(); // 平行世界里传的模型,按内容认,相同的只下一次
  flow?.start({
    shape: (kind) => { if (kind === 'b') lights.dirty(); },
    sky: (b) => { const t = hdrOf(b), l = pmrem.fromEquirectangular(t); play.stage.daylight(t, l.texture); hdr.dispose(); light.dispose?.(); light = l; },
    ao: (im) => swapImage(ao.source, [ao], im),
  });
  loadPart = (url) => { if (!cache.has(url)) cache.set(url, gltfLoader.loadAsync(url).then((g) => { prepare(g.scene, null); return g.scene; })); return cache.get(url); };
}

function hdrOf(bytes) { const t = new HDRLoader().createDataTexture(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)); t.mapping = THREE.EquirectangularReflectionMapping; t.flipY = true; t.needsUpdate = true; return t; }
function enlarge(t, k = 4) {
  const { data, width: w, height: h } = t.image; if (w >= 1024) return t;
  const out = new data.constructor(w * h * k * k * 4); for (let y = 0; y < h * k; y++) for (let x = 0; x < w * k; x++) { const a = (y * w * k + x) * 4, b = ((y / k | 0) * w + (x / k | 0)) * 4; out[a] = data[b]; out[a + 1] = data[b + 1]; out[a + 2] = data[b + 2]; out[a + 3] = data[b + 3]; }
  const n = new THREE.DataTexture(out, w * k, h * k, t.format, t.type); n.mapping = t.mapping; n.colorSpace = t.colorSpace; n.minFilter = n.magFilter = THREE.LinearFilter; n.flipY = t.flipY; n.needsUpdate = true; return n;
}

// 全校每样东西的清单(在哪、多大、什么材料、属于哪栋楼),平行世界靠它去改原有的场景。合批之前做
function survey(gltf) {
  const names = gltf.parser.json.nodes, box = new THREE.Box3();
  gltf.scene.updateMatrixWorld(true);
  elements = gltf.scene.children.map((top) => {
    const i = gltf.parser.associations.get(top)?.nodes, raw = i === undefined ? top.name : names[i].name;
    box.makeEmpty(); const el = { tag: top.name.replace(/\d{3,}$/, ''), raw, part: top.userData.part || partOf.get(raw) || '', materials: [], parts: [] };
    top.traverse((o) => { if (!o.isMesh) return; o.geometry.boundingBox || o.geometry.computeBoundingBox(); box.union(o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld)); o.userData.el = el; if (!el.materials.includes(o.material.name)) el.materials.push(o.material.name); el.parts.push({ mesh: o, index: -1 }); });
    if (box.isEmpty()) return null;
    return Object.assign(el, { x: (box.min.x + box.max.x) / 2, y: -(box.min.z + box.max.z) / 2, h: box.min.y, tall: box.max.y - box.min.y });
  }).filter(Boolean);
}

// 换上同学精修过的楼:先拿掉原来那几个物体,再把新的放进来
function swapParts(gltf, news) {
  if (!news.length) return;
  const names = gltf.parser.json.nodes;
  const byName = new Map();
  for (const o of gltf.scene.children) {
    const i = gltf.parser.associations.get(o)?.nodes;
    if (i !== undefined) byName.set(names[i].name, o);
  }
  for (const n of news) {
    for (const name of n.nodes) byName.get(name)?.removeFromParent();
    for (const c of n.scene.children) c.userData.part = n.part;
    gltf.scene.add(...[...n.scene.children]);
  }
}

const materials = new Map(); // 名字 -> 材料,平行世界换全校的砖、树叶靠它
const CLEAR = new Set(['glass', 'atrium', 'lifesky', 'stairglass']); // 透明玻璃不投影子,玻璃棚里才晒得到太阳
function prepare(root, ao) {
  const done = new Set();
  const aoClones = new Map();
  root.traverse((o) => {
    if (!o.isMesh) return;
    let m = o.material;
    const leaf = m.name.startsWith('leaf_');
    o.castShadow = !CLEAR.has(m.name) && !(leaf && !hi && m.name === 'leaf_hedge');
    o.receiveShadow = true;
    for (const k of ['map', 'normalMap', 'roughnessMap']) if (m[k]) m[k].anisotropy = maxAniso;
    if (ao && (/^ground/.test(o.name) || /^ground/.test(o.parent?.name || ''))) {
      groundUV(o); flow?.after(o.geometry, () => groundUV(o));
      if (!aoClones.has(m)) {
        const c = m.clone();
        c.aoMap = ao;
        c.aoMapIntensity = 1.0;
        aoClones.set(m, c);
      }
      o.material = m = aoClones.get(m);
    }
    if (leaf && !o.geometry.userData.leafNormals) { const g = o.geometry; softLeafNormals(g); flow?.after(g, () => softLeafNormals(g)); }
    if (done.has(m)) return;
    done.add(m);
    if (ao && m.name && !materials.has(m.name)) materials.set(m.name, m);
    if (leaf || m.name === 'badge' || m.name === 'airforce') {
      m.transparent = false;
      m.depthWrite = true;
      m.alphaTest = 0.42;
      m.side = THREE.DoubleSide;
      if (leaf) {
        m.emissive.set(0x202814); // 模拟叶片透光
        m.emissiveMap = m.map;
        m.emissiveIntensity = 1.6;
        addWind(m);
      }
    }
    // 模型里不少面缺底或朝向反了,单面渲染会看穿;不透明材质一律双面(阴影仍按原来的背面投)
    if (!m.transparent && m.side === THREE.FrontSide && m.name !== 'atrium') { m.side = THREE.DoubleSide; m.shadowSide = THREE.BackSide; }
    if (m.name === 'glass') m.envMapIntensity = 2.2;
    if (m.name !== 'glass' && CLEAR.has(m.name)) { m.envMapIntensity = 2.0; m.depthWrite = false; }
    if (m.name === 'led') { m.emissive.set(0xffffff); m.emissiveMap = m.map; m.emissiveIntensity = 0.35; }
  });
}

// 地面按世界坐标取遮蔽贴图
function groundUV(o) {
  o.updateWorldMatrix(true, false);
  const [x0, y0, x1, y1] = world.aoRect;
  const p = o.geometry.attributes.position;
  const uv = new Float32Array(p.count * 2);
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld);
    uv[i * 2] = (v.x - x0) / (x1 - x0);
    uv[i * 2 + 1] = 1 - (-v.z - y0) / (y1 - y0);
  }
  o.geometry.setAttribute('uv1', new THREE.BufferAttribute(uv, 2));
}

// 相同几何+材质的网格合并成 InstancedMesh(按 24 米分区,保留视锥裁剪)
function instance(root) {
  root.updateMatrixWorld(true);
  const groups = new Map();
  const pos = new THREE.Vector3();
  root.traverse((o) => {
    if (!o.isMesh) return;
    pos.setFromMatrixPosition(o.matrixWorld);
    const key = `${o.geometry.uuid}|${o.material.uuid}|${Math.floor(pos.x / 24)}|${Math.floor(pos.z / 24)}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(o);
  });
  for (const list of groups.values()) {
    const first = list[0];
    // 省流画质不画草丛
    if (!hi && /^tuft/.test(first.name || first.parent?.name || '')) { for (const o of list) o.removeFromParent(); continue; }
    if (list.length < 2) continue;
    const im = new THREE.InstancedMesh(first.geometry, first.material, list.length);
    list.forEach((o, i) => { im.setMatrixAt(i, o.matrixWorld); const p = o.userData.el?.parts.find((x) => x.mesh === o); if (p) Object.assign(p, { mesh: im, index: i }); o.removeFromParent(); });
    im.userData = { tag: first.userData.tag, proto: first.userData.proto, nodes: list.map((o) => o.userData.node) };
    im.castShadow = first.castShadow;
    im.receiveShadow = true;
    im.computeBoundingSphere();
    scene.add(im);
  }
}

// 叶片法线改成从树冠中心向外,受光更柔和
function softLeafNormals(geo) {
  geo.userData.leafNormals = true;
  geo.boundingBox || geo.computeBoundingBox();
  const c = geo.boundingBox.getCenter(new THREE.Vector3());
  const p = geo.attributes.position;
  const n = new Float32Array(p.count * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).sub(c).normalize();
    v.y += 0.7;
    v.normalize().toArray(n, i * 3);
  }
  geo.setAttribute('normal', new THREE.BufferAttribute(n, 3));
}

function addWind(m) {
  m.onBeforeCompile = (s) => {
    s.uniforms.windTime = windTime;
    s.vertexShader = 'uniform float windTime;\n' + s.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      #ifdef USE_INSTANCING
        vec3 wp = (modelMatrix * instanceMatrix * vec4(position, 1.0)).xyz;
      #else
        vec3 wp = (modelMatrix * vec4(position, 1.0)).xyz;
      #endif
      transformed.x += sin(windTime * 1.6 + wp.x * 0.7 + wp.y * 1.3) * 0.035 * clamp(wp.y * 0.2, 0.0, 1.0);
      transformed.z += cos(windTime * 1.3 + wp.z * 0.6 + wp.y) * 0.028 * clamp(wp.y * 0.2, 0.0, 1.0);`);
    // 双面叶片两面用同一法线,避免背面发黑
    s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>',
      '#include <normal_fragment_begin>\n normal = normalize(vNormal); nonPerturbedNormal = normal;');
  };
}

const avatar = (id, name) => { const a = person(id, name); a.root.userData.person = true; scene.add(a.root); return a; };

// ---------------------------------------------------------------- 移动与碰撞(平面坐标 x,y: y 向校内)
const me = { x: 0, y: 8.5, yaw: 0, pitch: 0.06, speed: 0, third: false, av: null };
const keys = new Set();
let nav = null; // 走路和碰撞在 nav.js

const typing = () => ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)
  && !['checkbox', 'color'].includes(document.activeElement.type);
addEventListener('keydown', (e) => {
  if (typing()) { if (e.key === 'Escape') { closeChat(); codeBox?.remove(); } return; }
  if (!joined) return;
  if (play.asking) { if (play.key(e, true)) return; if (e.code !== 'Escape') return; }
  if (e.code === 'Enter') { openChat(); e.preventDefault(); return; }
  if (e.code === 'KeyV') me.third = !me.third;
  if (e.code === 'KeyN') { if (here === 'main') openStudio(); else play.toggle(); return; }
  if (studio?.key(e)) return;
  if (e.code === 'KeyE' && !e.repeat && gates.use()) return;
  if (fresh && /^(Key[WASD]|Arrow\w+|Space)$/.test(e.code)) hold();
  if (smash?.key(e)) return;
  if (e.code === 'Space') { e.preventDefault(); if (!e.repeat) jump(); }
  play.key(e, true);
  keys.add(e.code);
});
addEventListener('keyup', (e) => { if (keys.delete(e.code) && joined) play.key(e, false); });
function jump() { if (me.canJump && !(me.air > 0) && !me.frozen) me.vz = me.canJump; }
addEventListener('blur', () => keys.clear());

const canvas = renderer.domElement;
let lookId = null, moveId = null, last = null, origin = null;
// 鼠标锁进画面,视角才跟着转。浏览器只准在按键或点击的当下锁,所以刚进来时先试一次,不成就等第一次按方向键或点画面。
// 自己按 Esc 放出来的不会被方向键抢回去,点一下画面再锁
let fresh = false;
const hold = () => { if (!touch && joined && document.pointerLockElement !== canvas && !studio?.active && !play?.asking) canvas.requestPointerLock?.()?.catch?.(() => {}); };
const arrived = () => { if (touch) return; fresh = true; hold(); };
document.addEventListener('pointerlockchange', () => { if (document.pointerLockElement === canvas) fresh = false; });
const stick = { x: 0, y: 0 };
const pressed = new Map(); // 按下的位置和时间,用来区分点一下和拖动
function look(dx, dy, k) {
  me.yaw -= dx * k;
  me.pitch = Math.max(-1.2, Math.min(1.35, me.pitch - dy * k));
}
canvas.addEventListener('pointerdown', (e) => {
  if (!joined) return;
  if (document.pointerLockElement !== canvas) try { canvas.setPointerCapture(e.pointerId); } catch {} // 鼠标锁进画面以后不许再捕获,会报错,后面的点击就全没了
  document.activeElement?.blur();
  pressed.set(e.pointerId, [e.clientX, e.clientY, performance.now()]);
  if (e.pointerType === 'mouse' && e.button === 0) hold();
  if (studio?.down(e) || (!studio?.active && smash?.down(e))) { pressed.delete(e.pointerId); return; }
  if (e.pointerType === 'touch' && e.clientX < innerWidth * 0.45 && moveId === null) {
    moveId = e.pointerId;
    origin = [e.clientX, e.clientY];
    Object.assign($('#stick').style, { display: 'block', left: `${e.clientX}px`, top: `${e.clientY}px` });
  } else if (lookId === null) {
    lookId = e.pointerId;
    last = [e.clientX, e.clientY];
  }
});
canvas.addEventListener('pointermove', (e) => {
  if (studio?.move(e)) return;
  if (document.pointerLockElement === canvas) return;
  if (e.pointerId === moveId) {
    let dx = e.clientX - origin[0], dy = e.clientY - origin[1];
    const d = Math.hypot(dx, dy), max = 55;
    if (d > max) { dx *= max / d; dy *= max / d; }
    stick.x = dx / max;
    stick.y = -dy / max;
    $('#stick b').style.transform = `translate(${dx}px, ${dy}px)`;
  } else if (e.pointerId === lookId) {
    look(e.clientX - last[0], e.clientY - last[1], 0.0052);
    last = [e.clientX, e.clientY];
  }
});
addEventListener('mousemove', (e) => { if (document.pointerLockElement === canvas) look(e.movementX, e.movementY, 0.0022); });
function release(e) {
  if (studio?.up(e) || smash?.up(e)) return;
  const p = pressed.get(e.pointerId);
  pressed.delete(e.pointerId);
  if (p && e.type === 'pointerup' && performance.now() - p[2] < 600 && Math.hypot(e.clientX - p[0], e.clientY - p[1]) < 7) { if (studio?.active) studio.tap(e.clientX, e.clientY); else if (joined) { const locked = document.pointerLockElement === canvas; play.click(locked ? innerWidth / 2 : e.clientX, locked ? innerHeight / 2 : e.clientY); } }
  if (e.pointerId === moveId) {
    moveId = null;
    stick.x = stick.y = 0;
    $('#stick').style.display = 'none';
    $('#stick b').style.transform = '';
  }
  if (e.pointerId === lookId) lookId = null;
}
canvas.addEventListener('pointerup', release);
canvas.addEventListener('pointercancel', release);

// ---------------------------------------------------------------- 联机与聊天
let ws = null, myId = 0, joined = false, arrive = null;
const wsSend = (o) => { if (ws?.readyState === 1) ws.send(JSON.stringify(o)); };
const others = new Map();

function say(text) {
  const div = document.createElement('div');
  div.textContent = text;
  $('#log').append(div);
  while ($('#log').children.length > 6) $('#log').firstChild.remove();
  setTimeout(() => div.remove(), 15000);
}
function openChat() {
  if (visitor()) return needCode('聊天要邀请码', openChat);
  document.exitPointerLock?.();
  keys.clear();
  $('#chat').style.display = 'block';
  $('#chat input').focus();
}
function closeChat() {
  $('#chat input').blur();
  $('#chat').style.display = 'none';
}
$('#chat').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = $('#chat input').value.trim();
  if (text && ws?.readyState === 1) ws.send(JSON.stringify({ t: 'chat', text }));
  $('#chat input').value = '';
  closeChat();
});

// ---------------------------------------------------------------- 访客:逛和玩不用码,碰到要码的事当场填,填完接着做
let codeBox = null;
function needCode(why, then) {
  document.exitPointerLock?.(); keys.clear(); codeBox?.remove();
  const mk = (tag, p, ...kids) => { const n = Object.assign(document.createElement(tag), p); n.append(...kids); return n; };
  const admit = !!account.admit; if (admit) why = '起个名字,就能一起聊天、一起改'; // 站长开着“全部放行”,不用码
  const input = mk('input', { maxLength: admit ? 12 : 40, placeholder: admit ? '比如 三班小王' : '站长发给你的码', autocomplete: 'off', spellcheck: false }), err = mk('p', { className: 'err' }), ok = mk('button', { textContent: '好了' });
  input.setAttribute('aria-label', admit ? '名字' : '邀请码'); err.setAttribute('role', 'alert');
  const box = codeBox = mk('form', { id: 'needcode', className: 'hud' }, mk('b', { textContent: why }), input, err, mk('div', {}, ok, mk('button', { type: 'button', textContent: '先不填,接着逛', onclick: () => box.remove() })));
  box.onsubmit = async (e) => {
    e.preventDefault(); if (ok.disabled) return; if (!input.value.trim()) { err.textContent = admit ? '先起个名字。' : '先填码。'; return; }
    ok.disabled = true; err.textContent = '';
    try { const { me: who } = await (await (admit ? api('/api/join', { name: input.value.trim() }) : api('/api/login', { code: input.value.trim() }))).json(); if (admit) try { localStorage.setItem('name', input.value.trim()); } catch {} await become(who); box.remove(); then?.(); } catch (x) { if (admit && x.status === 403) { account.admit = false; needCode(x.message, then); return; } err.textContent = x.message; input.select(); }
    ok.disabled = false;
  };
  $('#hud').append(box); input.focus();
}
// 从访客变成有码的同学:人不动,只换身份重新联机
async function become(who) {
  Object.assign(account, who); say(`${account.name},进来了`);
  if (account.role === 'owner') ownerTools();
  if (ws) { ws.onclose = null; ws.close(); } clearOthers(); clearTimeout(retry);
  try { await connect(); } catch (e) { if (e.denied) say(e.message); else again(2); }
  studio?.reload();
}
function openStudio() {
  if (!joined) return;
  if (visitor()) return needCode('批注和改场景要邀请码', openStudio);
  if (!studio) return say(flow?.failed ? '有几块没下到,刷新一下再改' : '校园的细节还在补,等几秒再点');
  studio.toggle();
}
function ownerTools() { if (merge) return; merge = createMerge({ api, say, me, button: $('#btnMerge'), go: goWorld, here: () => here, reload: () => play.reload() }); $('#btnMerge').hidden = false; }

const shown = (name, guest) => (guest && !visitor() ? `${name}(访客)` : name); // 有码的人看得出谁是访客
function rename(id, name) { const o = others.get(id); if (!o || o.name === name) return; o.av.remove(); Object.assign(o, { name, av: avatar(id, name) }); }
function put(id, name, [, x, y, a, v], guest) {
  if (id === myId || others.has(id)) return;
  name = shown(name, guest);
  others.set(id, { av: avatar(id, name), name, x, y, a, tx: x, ty: y, ta: a, v, vx: 0, vy: 0, at: 0 });
}
function clearOthers() {
  for (const o of others.values()) o.av.remove();
  others.clear();
}

function connect() {
  return new Promise((resolve, reject) => {
    const sock = ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    let why = '连不上服务器', inside = false;
    sock.binaryType = 'arraybuffer';
    sock.onopen = () => sock.send(JSON.stringify({ t: 'join', ...(visitor() && { v: 1, name: account.want ?? '', back: account.key }), world: here, x: +me.x.toFixed(2), y: +me.y.toFixed(2) }));
    sock.onmessage = (e) => {
      if (typeof e.data !== 'string') { // 谁走到哪了,每人 8 字节,写法见 server.js
        const d = new DataView(e.data);
        for (let i = 0; i + 8 <= d.byteLength; i += 8) {
          const o = others.get(d.getUint16(i, true));
          if (o) heard(o, d.getUint16(i + 2, true) / 100 - 200, d.getUint16(i + 4, true) / 100 - 50, (d.getUint8(i + 6) / 256) * Math.PI * 2, d.getUint8(i + 7) / 20, performance.now());
        }
        return;
      }
      const m = JSON.parse(e.data); if (smash?.message(m)) return;
      if (m.t === 'welcome') {
        inside = true;
        lastSent = '';
        myId = m.id;
        clearOthers();
        for (const p of m.players) put(p.id, p.name, p.p, p.v);
        if (visitor()) { const want = (account.want || '').trim(); if (want && account.name !== m.me.name && m.me.name !== want) say(/^访客\d+$/.test(m.me.name) ? `这个名字用不了,先叫你“${m.me.name}”` : `你叫“${m.me.name}”`); account.name = m.me.name; account.key = m.key; account.admit = m.admit; }
        studio?.message(m); merge?.message(m); play?.online();
        resolve(m);
      } else if (m.t === 'denied') why = m.why;
      else if (m.t === 'room-in') { lastSent = ''; clearOthers(); for (const p of m.players) put(p.id, p.name, p.p, p.v); arrive?.(m); }
      else if (m.t === 'in') { put(m.id, m.name, m.p, m.v); if (others.size < 12 && others.has(m.id)) say(`${others.get(m.id).name} 来了`); } // 人多了就不一个个报
      else if (m.t === 'name') rename(m.id, m.name);
      else if (m.t === 'out') { const o = others.get(m.id); if (o) { if (others.size < 12) say(`${o.name} 离开了`); o.av.remove(); others.delete(m.id); } }
      else if (m.t === 'chat') say(`${m.name}:${m.text}`);
      else if (m.t === 'world-gone') { say(m.text); arrive = null; if (here !== 'main') goWorld('main'); }
      else if (m.t === 'say') say(m.text);
      else if (m.t === 'admit') { if (visitor()) account.admit = m.on; }
      else if (m.t === 'granted') api('/api/me').then((r) => r.json()).then(({ me: who }) => { if (!visitor()) return; codeBox?.remove(); return become(who).then(() => say('站长给你开了权限,可以批注和改场景了')); }).catch((e) => console.warn('授权没接上,刷新一下', e.message)); // 站长在成员页点了授权
      else if (play?.message(m)) { /* 玩法和平行世界的 */ }
      else { if (m.text) say(m.text); studio?.message(m); merge?.message(m); }
    };
    sock.onclose = (e) => {
      if (!inside) return reject(Object.assign(new Error(why), { denied: e.code === 4001, no: e.code === 4002 || e.code === 4003, full: e.code === 4010 }));
      clearOthers();
      if (e.code === 4004) { say('你的码换过了或者停用了,刷新后重新输入'); return; }
      if (e.code === 4003) here = 'main';
      again(1);
    };
  });
}
// 断线自己重连,越等越久
let retry = 0;
function again(n) {
  if (n === 1) say('和服务器断开了,正在重连');
  clearTimeout(retry); retry = setTimeout(() => connect().then(() => { say('连上了'); studio?.reload(); }).catch((e) => (e.denied ? say(e.message) : again(e.full ? 40 : n + 1))), Math.min(n >= 40 ? 60000 : 20000, 1500 * n) + Math.random() * 1500);
}

// ---------------------------------------------------------------- 主循环
const clock = new THREE.Timer();
let lastSent = '', sendAcc = 0, frames = 0, fpsAcc = 0, fps = 60;

function frame(time) {
  clock.update(time);
  const dt = Math.min(0.05, clock.getDelta());
  windTime.value += dt;

  let fx = stick.x, fy = stick.y;
  if (keys.has('KeyW') || keys.has('ArrowUp')) fy += 1;
  if (keys.has('KeyS') || keys.has('ArrowDown')) fy -= 1;
  if (keys.has('KeyD') || keys.has('ArrowRight')) fx += 1;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) fx -= 1;
  const len = Math.hypot(fx, fy);
  const run = keys.has('ShiftLeft') || keys.has('ShiftRight') || Math.hypot(stick.x, stick.y) > 0.95;
  const target = len > 0.08 && !me.frozen ? Math.min(1, len) * (run ? 4.6 : 1.9) * (me.boost || 1) : 0;
  me.speed += (target - me.speed) * Math.min(1, dt * 10);
  let step = [0, 0];
  if (len > 0.08 && world) {
    const s = Math.sin(me.yaw), c = Math.cos(me.yaw);
    // yaw=0 面向校内(+y);向右为 +x
    const dx = ((fx / len) * c - (fy / len) * s) * me.speed * dt, dy = ((fy / len) * c + (fx / len) * s) * me.speed * dt;
    if (me.up > 0.5) { me.x += dx; me.y += dy; } // 升起视角时可以穿过去
    else step = [dx, dy];
  }

  const bob = me.third ? 0 : Math.sin(windTime.value * 9) * 0.018 * Math.min(1, me.speed / 2);
  me.z ??= nav.ground(me.x, me.y);
  if (me.slide) { step[0] += me.slide[0] * dt; step[1] += me.slide[1] * dt; const k = Math.exp(-(me.air > 0 ? 0.6 : 3) * dt); me.slide = Math.hypot(me.slide[0] * k, me.slide[1] * k) < 0.2 ? null : [me.slide[0] * k, me.slide[1] * k]; }
  nav.walk(me, step[0], step[1], dt, 14 * (me.gravity || 1));
  const h = me.z + me.air + (me.ride ? me.ride.h : 0);
  me.h = me.air > 0 || me.on ? h : (me.h ?? h) + (h - (me.h ?? h)) * Math.min(1, dt * 14);
  followShadow(me.x, me.y);
  camera.position.set(me.x, me.h + EYE + bob + (me.up || 0), -me.y);
  camera.rotation.set(me.pitch, me.yaw, 0);
  if (me.av) {
    me.av.root.visible = me.third;
    me.av.root.position.set(me.x, me.h, -me.y);
    me.av.root.rotation.y = me.yaw;
    me.av.walk(me.speed, dt);
    if (me.third) {
      const back = new THREE.Vector3(0, 0, 3.2).applyEuler(camera.rotation);
      camera.position.add(back);
      camera.position.y = Math.max(me.h + 0.4, camera.position.y + 0.25);
    }
  }

  for (const o of others.values()) {
    const k = Math.min(1, dt * 12), g = guess(o, performance.now());
    o.x += (g.x - o.x) * k;
    o.y += (g.y - o.y) * k;
    o.a += Math.atan2(Math.sin(o.ta - o.a), Math.cos(o.ta - o.a)) * k;
    o.z = nav.surface(o.x, o.y, o.z ?? nav.ground(o.x, o.y)).z; // 对方在哪一层按走过来的高度接着算
    o.av.root.position.set(o.x, o.z, -o.y);
    o.av.root.rotation.y = o.a;
    o.av.walk(g.v, dt);
  }

  sendAcc += dt;
  if (sendAcc > 0.048 && ws?.readyState === 1 && joined) {
    sendAcc = 0;
    const a = Math.atan2(Math.sin(me.yaw), Math.cos(me.yaw));
    const s = JSON.stringify({ t: 'state', x: +me.x.toFixed(2), y: +me.y.toFixed(2), a: +a.toFixed(2), v: +me.speed.toFixed(1) });
    if (s !== lastSent) ws.send(lastSent = s); // 站着不动就不发
  }

  flow?.step();
  gates.frame(dt);
  play.frame(dt);
  const fov = play.stage.fov ?? (camera.aspect < 1 ? 82 : 68); if (Math.abs(fov - camera.fov) > 0.05) { camera.fov += (fov - camera.fov) * Math.min(1, dt * 8); camera.updateProjectionMatrix(); }
  smash?.frame(dt); if (pack && !flow?.left && !studio?.active) pack.frame();
  if (cinema) cinema.render(dt); else renderer.render(scene, camera);

  frames++;
  fpsAcc += dt;
  if (fpsAcc >= 2) {
    fps = frames / fpsAcc;
    frames = fpsAcc = 0;
    // 帧率不够时逐步降分辨率
    if (fps < 28 && pixelRatio > 0.75 && !document.hidden && !cinema) { // 电影画面自己会按显卡的余力调
      pixelRatio = Math.max(0.75, pixelRatio - 0.25);
      renderer.setPixelRatio(pixelRatio);
    }
    $('#info').textContent = `在线 ${others.size + 1} 人${others.size ? `:${[...others.values()].slice(0, 8).map((o) => o.name).join('、')}${others.size > 8 ? '……' : ''}` : ''} · ${Math.round(fps)} 帧`
      + (touch ? '' : ` · WASD 走 Shift 跑 V 换视角${visitor() ? '' : ' 回车聊天'}`)
      + (flow?.left ? ` · 细节还在补 ${Math.floor(flow.part * 100)}%` : '');
  }
}

$('#btnView').onclick = () => { me.third = !me.third; };
$('#btnChat').onclick = openChat;
$('#btnStudio').onclick = openStudio;
$('#btnPlay').onclick = () => play.toggle();
$('#btnMerge').onclick = () => merge.toggle();
$('#btnHome').onclick = () => { if (here === 'main') location.assign(location.pathname); else goWorld('main'); };
$('#places').onchange = (e) => {
  const p = world.places[e.target.value];
  e.target.value = '';
  e.target.blur();
  if (!p) return;
  [, me.x, me.y, me.yaw] = p;
  me.pitch = 0.05;
  me.h = me.z = nav.ground(me.x, me.y);
};
$('#btnQ').textContent = hi ? '画质:高' : '画质:省';
$('#btnQ').onclick = () => {
  localStorage.setItem('q', hi ? 'lo' : 'hi');
  const u = new URL(location.href);
  u.searchParams.delete('q');
  location.href = u.href;
};

canvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  say('显卡内存不够,正在切到省流画质');
  localStorage.setItem('q', 'lo');
  setTimeout(() => location.reload(), 1500);
});

// 换一个世界:模型不用重新下,只把两边不一样的东西换掉
let back = null, going = null;
async function goWorld(id, { at, title } = {}) {
  if (going) return; going = id;
  const veil = $('#veil'); veil.textContent = title || (id === 'main' ? '主世界' : ''); veil.hidden = false; await new Promise((r) => setTimeout(r, 260));
  try {
    const data = await json(`/api/worlds/${encodeURIComponent(id)}/play`); // 先拿到再走,拿不到就留在原地
    if (here === 'main' && id !== 'main') back = [me.x, me.y, me.yaw];
    const to = at || (id === 'main' ? back : null); studio?.active && studio.toggle();
    look2({}); await play.leave();
    here = id;
    if (to) { [me.x, me.y] = to; if (to[2] !== undefined) me.yaw = to[2]; me.z = nav.ground(me.x, me.y); me.h = me.z; me.air = 0; me.vz = 0; me.slide = null; }
    const settled = new Promise((r) => { arrive = r; setTimeout(r, ws?.readyState === 1 ? 4000 : 0); }); wsSend({ t: 'go', world: id, x: +me.x.toFixed(2), y: +me.y.toFixed(2) }); await settled; arrive = null;
    await play.open(id, data); gates.set(data.gates || []); mood(data); arrived();
  } catch (e) { say(e.message); }
  going = null; veil.hidden = true;
}
function mood(data) { // 右上角和标题跟着世界变
  const main = here === 'main';
  $('#btnHome').textContent = main ? '菜单' : '回主世界'; $('#btnStudio').hidden = !main; $('#where').hidden = main; $('#where').textContent = main ? '' : `${data.name} · ${data.author}${data.gate ? '' : ' 的平行世界'}`;
}

let want = {};
export async function enter({ account: who, world: id = 'main', at, preview: pid, progress: tell }) {
  account = who; want = { preview: pid }; onProgress = tell; here = id;
  const first = await json(`/api/worlds/${encodeURIComponent(id)}/play`).catch((e) => { if (id === 'main') throw e; say(e.message); here = 'main'; return json('/api/worlds/main/play'); });
  try { if (!loadPart) await loadWorld(); } catch (e) { throw new Error(e.status ? e.message : `场景没下完:${e.message}`); }
  if (at) { [me.x, me.y] = at; }
  me.h = me.z = nav.ground(me.x, me.y);
  play ||= createPlay({ scene, camera, renderer, canvas, me, nav, windTime, lights, materials, elements, templates, world, api, account, say, others, wsSend, loadModel: loadPart,
    loadTexture: (u) => new THREE.TextureLoader().load(u, () => lights.dirty()), places: world.places.map(([name, x, y, yaw]) => ({ name, x, y, yaw })), button: $('#btnPlay'), myId: () => myId, wear, onLook: (l) => look2(l), onGates: (l) => gates?.set(l) });
  gates ||= createGates({ stage: play.stage, nav, me, play, account, button: $('#gate'), go: (g) => goWorld(`e:${g.key}`, { title: g.name }), say });
  if (account.role === 'owner') ownerTools();
  tell(0.97, '找位置站好');
  // 联机连不上不耽误逛,后台接着连。只有明说不让进的才拦
  const hello = await connect().catch((e) => { if (e.denied || e.no) throw e; say(e.full ? '联机的访客满了,你先自己逛,有空位会自动连上' : '联机还没连上,先逛着'); again(e.full ? 40 : 2); return null; });
  joined = true;
  me.av = avatar(myId, account.name);
  me.av.tag.visible = false;
  await play.open(here, first); gates.set(first.gates || []); mood(first);
  play.online(); smash?.online();
  for (const q of ['#info', '#tools']) $(q).hidden = false;
  document.activeElement?.blur();
  const desk = () => { studio = createStudio({ renderer, scene, camera, me, say, api, account, templates, preview, banner: $('#banner'), button: $('#btnStudio') }); if (hello) studio.message(hello); };
  if (flow) flow.shape.then(desk); else desk(); // 改场景要照着完整的形状来,所以等形状都到齐
  if (hello) merge?.message(hello);
  renderer.setAnimationLoop(frame); arrived();
  window.__campus = { me, renderer, scene, get studio() { return studio; }, get flow() { return flow; }, nav, play, gates, merge, goWorld, get smash() { return smash; }, get cinema() { return cinema; }, get pack() { return pack; }, get here() { return here; } };
}
// 世界的 look 里写了 smash(能拆楼)、cinema(电影画面)才加载的两样大东西
let smash = null, cinema = null, pack = null, wanted = '';
async function look2(l) {
  const key = `${here}|${!!l.smash}|${!!l.cinema}`; if (!l.smash) { smash?.close(); smash = null; } if (!l.cinema) { cinema?.close(); cinema = null; } pack?.close(); pack = null; wanted = key; if (!l.smash && !l.cinema) return;
  try {
    if (flow) await flow.shape; for (let i = 0; i < 400 && play.stage.busy.size; i++) await new Promise((r) => setTimeout(r, 50)); // 形状都到齐了才好动
    const stale = () => wanted !== key;
    if (l.cinema && !cinema) { const { createCinema } = await import('/cinema/cinema.js'); if (stale()) return; const c = await createCinema({ renderer, scene, camera, lights, world, me, hi, windTime, materials, look: () => play.stage.merged() }); if (stale() || cinema) return c.close(); cinema = c; const g = renderer.getContext(), e = g.getExtension('WEBGL_debug_renderer_info'), n = e ? g.getParameter(e.UNMASKED_RENDERER_WEBGL) : ''; if (/Intel|UHD|Iris|Radeon\(TM\) Graphics/i.test(n) && !/Arc/i.test(n)) say('现在用的是集成显卡,这个世界会卡。有独显的话:Windows 设置→系统→屏幕→显示卡,把浏览器设成“高性能”再重开'); }
    if (l.smash && !smash) { say('正在给你递大锤……'); const { createSmash } = await import('/smash/smash.js'); if (stale()) return; const s = await createSmash({ scene, camera, renderer, me, nav, lights, world, wsSend, room: here, touch, say, onChange: (...a) => cinema?.changed(...a), onTouch: (o) => pack?.touch(o), onFree: () => pack?.free(), warm: cinema?.warm }); if (stale() || smash) return s.close(); smash = s; cinema?.adopt(s); say(touch ? '锤子到手。按住“砸”试试' : '锤子到手。点一下画面,左键开砸'); }
    const { createPack } = await import('/cinema/pack.js'); if (!stale() && !pack) { pack = createPack({ scene }); for (const s of smash?.soup.sources || []) if (s.gone || s.mesh.geometry !== s.geo) pack.touch(s.mesh); }
  } catch (e) { console.error(e); say(`没加载起来:${e.message}`); }
}
// 玩法给自己戴的东西,挂在自己的小人身上(第三人称才看得见)
let worn = null;
function wear(stage, spec, key) {
  if (worn) { worn.stage.drop(worn.key); worn = null; }
  if (!stage || !spec) return;
  const at = Array.isArray(spec.at) ? spec.at : [0, 0, 2], o = stage.put(key, { ...spec, solid: false }, at, spec.rot || 0); me.av?.root.add(o.root); worn = { stage, key };
}
