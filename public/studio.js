// 批注和手动改场景。站长的改动直接生效;别人的先存成自己的草稿,提交后等站长审(见 collab.js)。
// 坐标:文件里一律用地图坐标 [x, y 向校内, h 高];three 里是 (x, h, -y)。
import * as THREE from 'three';
import { createCollab } from './collab.js';

const $ = (s) => document.querySelector(s);
const el = (tag, props = {}, ...kids) => {
  const n = document.createElement(tag);
  Object.assign(n, props);
  n.append(...kids.filter((k) => k !== null && k !== undefined && k !== false));
  return n;
};
const btn = (textContent, onclick, className = '') => el('button', { type: 'button', textContent, onclick, className });
const round = (v) => Math.round(v * 1000) / 1000;
const toMap = (v) => [round(v.x), round(-v.z), round(v.y)];
const toSize = (v) => [round(v.x), round(v.z), round(v.y)];
const toThree = ([x, y, h]) => new THREE.Vector3(x, h, -y);
const UP = new THREE.Vector3(0, 1, 0);

const NAMES = {
  tree_camphor_a: '香樟', tree_camphor_b: '香樟(二)', tree_meta_a: '水杉', tree_meta_b: '水杉(二)', tree_ginkgo: '银杏', tree_plane_a: '梧桐', tree_plane_b: '梧桐(二)',
  tree_young: '小乔木', tree_wrapped: '缠绳小树', hedge0: '灌木球', hedge1: '灌木球', hedge2: '灌木球', tuft0: '草丛', tuft1: '草丛', loro: '红花檵木',
  lamp: '路灯', ent_brace: '树撑', ent_gl: '草坪灯', win_w: '窗', relief: '浮雕', street: '校门外的街', city: '周边居民楼', surround: '周边楼', westcorner: '西区', terrace: '二层平台', gate: '校门', bld1_red: '教学楼', bld1_grey: '行政楼', jetbase: '战机底座', membrane: '张拉膜', fieldstand: '看台', b885: '885 楼', potplant: '盆栽', cchair: '椅子', ctable: '桌子', umb_red: '红伞', planter: '花箱', scooter: '电动车', balc_iron: '铁艺阳台', balcony: '阳台',
  baluster: '栏杆柱', lw: '大窗', t1s: '小窗', ac: '空调外机',
  box: '方块', cylinder: '圆柱', sign: '文字牌', pond: '景观池', pondground: '池边地面', lifehall: '生活馆', skylight: '采光顶', sidegate: '北侧门', guoji: '国际楼', shiyan: '实验楼', kongfei: '空飞楼',
  pink: '空飞班宿舍', jet: '战机和张拉膜', stand: '看台', groundfield: '操场地面', fieldsteel: '操场设施', dehua: '德华楼', ground: '地面', groundgrate: '排水沟', walls: '围墙', text: '文字',
};
const kin = (tag) => String(tag).replace(/[\d_]+$/, ''); // 同一种东西的尾号不一样(灌木 0、灌木 1),按去掉尾号的名字比
const nameOf = (tag) => NAMES[tag] || tag;
const SHAPES = [['box', '方块(墙、台子)', [1, 1, 1]], ['cylinder', '圆柱', [0.4, 0.4, 3]], ['sign', '文字牌', [2, 0.08, 0.6]]];
const PALETTE = ['tree_camphor_a', 'tree_meta_a', 'tree_ginkgo', 'tree_plane_a', 'tree_young', 'tree_wrapped', 'hedge0', 'tuft0', 'loro', 'lamp', 'potplant',
  'cchair', 'ctable', 'umb_red', 'planter', 'scooter', 'balc_iron', 'balcony', 'baluster', 'lw', 't1s', 'ac'];

// 合批之前调用:给每个网格记下它属于哪个物体、是不是可复用的小件,并留一份小件模板
export function catalog(root) {
  root.updateMatrixWorld(true);
  const uses = new Map();
  root.traverse((o) => o.isMesh && uses.set(o.geometry, (uses.get(o.geometry) || 0) + 1));
  const templates = new Map();
  for (const top of root.children) {
    const tag = top.name.replace(/\d{3,}$/, '');
    const meshes = [];
    top.traverse((o) => {
      if (!o.isMesh) return;
      meshes.push(o);
      Object.assign(o.userData, { tag, node: top.id, proto: uses.get(o.geometry) > 1 });
    });
    if (!meshes.length || templates.has(tag) || !meshes.every((m) => m.userData.proto)) continue;
    // 去掉这个实例自己的朝向,原点放到底面中心
    const unturn = new THREE.Matrix4().makeRotationFromQuaternion(top.getWorldQuaternion(new THREE.Quaternion()).invert());
    const parts = meshes.map((m) => ({ geometry: m.geometry, material: m.material, matrix: unturn.clone().multiply(m.matrixWorld) }));
    const box = new THREE.Box3();
    for (const p of parts) {
      p.geometry.boundingBox || p.geometry.computeBoundingBox(); // 边走边下的时候顶点可能还没到,尺寸文件里写着
      box.union(p.geometry.boundingBox.clone().applyMatrix4(p.matrix));
    }
    const c = box.getCenter(new THREE.Vector3());
    const to0 = new THREE.Matrix4().makeTranslation(-c.x, -box.min.y, -c.z);
    for (const p of parts) p.matrix.premultiply(to0);
    templates.set(tag, parts);
  }
  return templates;
}

export function createStudio({ renderer, scene, camera, me, say, api, account, templates, preview, banner, button }) {
  const panel = $('#studio');
  const cid = Math.random().toString(36).slice(2); // 这个窗口的记号,自己刚存的改动广播回来时不用再理

  let open = false, tab = 'note', canEdit = false, loaded = false;
  let multi = false, placing = null, signText = '', step = 0.25, sel = null, draft = null, picking = false, showDone = false, drag = null;
  const notes = new Map();   // id -> 记录
  const edits = [];          // { rec, elements, meshes, missing, cam, chain, timer, needAfter }
  const history = [];        // { rt, prev }
  let queue = [], trash = [], trial = null; // 等审的改动、撤掉的改动、正在预览的那条

  // ------------------------------------------------------------ 场景里的东西
  const nodeMap = new Map();   // 物体节点 -> [{mesh, index}]
  const partMeshes = [];
  scene.traverse((o) => {
    if (!o.isMesh || !o.userData.tag) return;
    if (!o.userData.proto) { partMeshes.push(o); return; }
    const add = (node, index) => {
      if (!nodeMap.has(node)) nodeMap.set(node, []);
      nodeMap.get(node).push({ mesh: o, index });
    };
    if (o.isInstancedMesh) o.userData.nodes.forEach(add);
    else add(o.userData.node, -1);
  });

  const originals = new Map(); // "meshid:index" -> 原矩阵
  function original({ mesh, index }) {
    const key = `${mesh.id}:${index}`;
    if (!originals.has(key)) {
      const m = new THREE.Matrix4();
      if (index < 0) m.copy(mesh.matrixWorld);
      else { mesh.getMatrixAt(index, m); m.premultiply(mesh.matrixWorld); }
      originals.set(key, m);
    }
    return originals.get(key);
  }

  const objects = new Map();
  function objectElement(node) {
    if (!objects.has(node)) {
      const parts = nodeMap.get(node);
      const box = new THREE.Box3();
      for (const p of parts) {
        if (!p.mesh.geometry.boundingBox) p.mesh.geometry.computeBoundingBox();
        box.union(p.mesh.geometry.boundingBox.clone().applyMatrix4(original(p)));
      }
      objects.set(node, { id: `o${node}`, kind: 'object', tag: parts[0].mesh.userData.tag, material: parts[0].mesh.material.name, parts, box });
    }
    return objects.get(node);
  }

  // 合并网格按"连在一起的面"分块,这样能单独选中一根柱子、一段墙
  const compCache = new Map();
  function components(mesh) {
    if (compCache.has(mesh)) return compCache.get(mesh);
    const g = mesh.geometry, pos = g.attributes.position, v = new THREE.Vector3();
    if (!g.index) g.setIndex([...Array(pos.count).keys()]);
    else g.setIndex(g.index.clone()); // 可能和别的几何共用,改之前先拿一份自己的
    const tri = Uint32Array.from(g.index.array);
    const weld = new Int32Array(pos.count), keys = new Map(), world = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld).toArray(world, i * 3);
      const key = `${Math.round(v.x * 400)},${Math.round(v.y * 400)},${Math.round(v.z * 400)}`;
      if (!keys.has(key)) keys.set(key, keys.size);
      weld[i] = keys.get(key);
    }
    const parent = Int32Array.from({ length: keys.size }, (_, i) => i);
    const find = (i) => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
    for (let t = 0; t < tri.length; t += 3) {
      const a = find(weld[tri[t]]);
      parent[find(weld[tri[t + 1]])] = a;
      parent[find(weld[tri[t + 2]])] = a;
    }
    const ofTri = new Int32Array(tri.length / 3), ids = new Map(), list = [];
    for (let t = 0; t < ofTri.length; t++) {
      const root = find(weld[tri[t * 3]]);
      if (!ids.has(root)) { ids.set(root, list.length); list.push({ tris: [], box: new THREE.Box3() }); }
      const c = list[(ofTri[t] = ids.get(root))];
      c.tris.push(t);
      for (let k = 0; k < 3; k++) c.box.expandByPoint(v.fromArray(world, tri[t * 3 + k] * 3));
    }
    const data = { tri, ofTri, list, elements: [] };
    compCache.set(mesh, data);
    return data;
  }
  function partElement(mesh, ci) {
    const data = components(mesh);
    data.elements[ci] ||= { id: `p${mesh.id}:${ci}`, kind: 'part', tag: mesh.userData.tag, material: mesh.material.name, mesh, ci, box: data.list[ci].box };
    return data.elements[ci];
  }

  const describe = (e) => ({
    type: e.kind, object: e.tag, material: e.material,
    center: toMap(e.box.getCenter(new THREE.Vector3())), size: toSize(e.box.getSize(new THREE.Vector3())),
  });

  // 记录里的描述 -> 现在场景里的东西(模型重建过就可能对不上)
  function resolve(d) {
    const c = toThree(d.center), s = new THREE.Vector3(d.size[0], d.size[2], d.size[1]);
    const a = new THREE.Vector3(), b = new THREE.Vector3();
    let best = null, score = 0.4;
    const test = (box, make) => {
      const k = box.getCenter(a).distanceTo(c) + box.getSize(b).distanceTo(s) * 0.5;
      if (k < score) { score = k; best = make; }
    };
    if (d.type === 'object') {
      for (const [node, parts] of nodeMap) {
        if (kin(parts[0].mesh.userData.tag) !== kin(d.object)) continue;
        const e = objectElement(node);
        test(e.box, () => e);
      }
    } else {
      for (const mesh of partMeshes) {
        if (mesh.userData.tag !== d.object || mesh.material.name !== d.material) continue;
        components(mesh).list.forEach((comp, ci) => test(comp.box, () => partElement(mesh, ci)));
      }
    }
    return best?.();
  }

  function setHidden(element, hidden) {
    if (element.kind === 'object') {
      for (const p of element.parts) {
        const m = original(p);
        if (p.index < 0) p.mesh.visible = !hidden;
        else {
          const t = m.clone();
          if (hidden) t.setPosition(0, -9999, 0);
          p.mesh.setMatrixAt(p.index, t);
          p.mesh.instanceMatrix.needsUpdate = true;
        }
      }
    } else {
      const data = components(element.mesh), index = element.mesh.geometry.index;
      for (const t of data.list[element.ci].tris) {
        for (let k = 0; k < 3; k++) index.array[t * 3 + k] = data.tri[t * 3 + (hidden ? 0 : k)];
      }
      index.needsUpdate = true;
    }
  }

  // 复制出一份独立的网格(世界坐标),改它不影响别的
  function cloneElement(element) {
    const make = (geometry, material, matrix, like) => {
      const m = new THREE.Mesh(geometry, material);
      m.userData.base = matrix.clone();
      m.castShadow = like.castShadow;
      m.receiveShadow = true;
      return m;
    };
    if (element.kind === 'object') return element.parts.map((p) => make(p.mesh.geometry, p.mesh.material, original(p), p.mesh));
    if (!element.geometry) {
      const data = components(element.mesh), src = element.mesh.geometry;
      const remap = new Map(), index = [];
      for (const t of data.list[element.ci].tris) {
        for (let k = 0; k < 3; k++) {
          const i = data.tri[t * 3 + k];
          if (!remap.has(i)) remap.set(i, remap.size);
          index.push(remap.get(i));
        }
      }
      const g = new THREE.BufferGeometry();
      for (const [name, attr] of Object.entries(src.attributes)) {
        const n = attr.itemSize, out = new Float32Array(remap.size * n);
        const get = ['getX', 'getY', 'getZ', 'getW'];
        for (const [from, to] of remap) for (let k = 0; k < n; k++) out[to * n + k] = attr[get[k]](from);
        g.setAttribute(name, new THREE.BufferAttribute(out, n));
      }
      g.setIndex(index);
      g.applyMatrix4(element.mesh.matrixWorld);
      element.geometry = g;
    }
    return [make(element.geometry, element.mesh.material, new THREE.Matrix4(), element.mesh)];
  }

  function newItem(item, label) {
    if (templates.has(item)) {
      return templates.get(item).map((p) => {
        const m = new THREE.Mesh(p.geometry, p.material);
        m.userData.base = p.matrix.clone();
        m.castShadow = m.receiveShadow = true;
        return m;
      });
    }
    let geometry, material = new THREE.MeshStandardMaterial({ color: 0xcfc8bc, roughness: 0.85 });
    if (item === 'cylinder') geometry = new THREE.CylinderGeometry(0.5, 0.5, 1, 20);
    else geometry = new THREE.BoxGeometry(1, 1, 1);
    geometry.translate(0, 0.5, 0);
    if (item === 'sign') {
      const c = document.createElement('canvas');
      c.width = 512;
      c.height = 154;
      const g = c.getContext('2d');
      g.fillStyle = '#f4f1ea';
      g.fillRect(0, 0, 512, 154);
      g.fillStyle = '#8a1f1f';
      g.font = `600 ${Math.min(100, 470 / Math.max(1, (label || '文字').length))}px "Microsoft YaHei", sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(label || '文字', 256, 80);
      const map = new THREE.CanvasTexture(c);
      map.colorSpace = THREE.SRGBColorSpace;
      material = new THREE.MeshStandardMaterial({ map, roughness: 0.8 });
    }
    const m = new THREE.Mesh(geometry, material);
    m.userData.base = new THREE.Matrix4();
    m.castShadow = m.receiveShadow = true;
    return [m];
  }

  function apply(rt) {
    for (const m of rt.meshes) scene.remove(m);
    rt.meshes = [];
    const r = rt.rec, live = r.status === 'open';
    for (const e of rt.elements) setHidden(e, live && r.kind === 'move');
    renderer.shadowMap.needsUpdate = true;
    if (!live) return;
    const meshes = r.kind === 'add' ? newItem(r.item, r.label) : rt.elements.flatMap(cloneElement);
    const q = new THREE.Quaternion().setFromAxisAngle(UP, THREE.MathUtils.degToRad(r.rot));
    const pivot = toThree(r.pivot);
    const M = new THREE.Matrix4().compose(pivot.clone().add(toThree(r.move)), q, new THREE.Vector3(r.scale[0], r.scale[2], r.scale[1]));
    if (r.kind !== 'add') M.multiply(new THREE.Matrix4().makeTranslation(-pivot.x, -pivot.y, -pivot.z));
    for (const m of meshes) {
      m.matrixAutoUpdate = false;
      m.matrix.multiplyMatrices(M, m.userData.base);
      m.matrixWorldNeedsUpdate = true;
      m.visible = !r.hidden;
      m.userData.rt = rt;
      if (r.color) {
        m.material = m.material.clone();
        if (m.material.map && !(m.material.alphaTest > 0)) m.material.map = null;
        m.material.color.set(r.color);
      }
      scene.add(m);
      m.updateMatrixWorld(true);
    }
    rt.meshes = meshes;
  }

  // ------------------------------------------------------------ 点选
  const ray = new THREE.Raycaster(); ray.layers.enable(5);
  const ndc = new THREE.Vector2();
  function aim(x, y) {
    const r = renderer.domElement.getBoundingClientRect();
    ndc.set(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
    camera.updateMatrixWorld();
    ray.setFromCamera(ndc, camera);
  }
  function pick(x, y) {
    aim(x, y);
    const list = [];
    scene.traverse((o) => { if (o.isMesh && o.visible && (o.userData.tag || o.userData.rt)) list.push(o); });
    const hits = ray.intersectObjects(list, false);
    if (!hits.length) return null;
    // 树叶缝里常能点到后面的墙:只有后面的东西紧挨着时才穿过叶子
    const soft = (h) => h.object.material.name.startsWith('leaf_') || h.object.material.name === 'atrium';
    const solid = hits.find((h) => !soft(h));
    return solid && solid.distance - hits[0].distance < 1.5 ? solid : hits[0];
  }
  function elementOf(hit) {
    const o = hit.object;
    if (o.userData.proto) return objectElement(o.isInstancedMesh ? o.userData.nodes[hit.instanceId] : o.userData.node);
    return partElement(o, components(o).ofTri[hit.faceIndex]);
  }

  // ------------------------------------------------------------ 画面和图片
  const helpers = new THREE.Group();
  const markers = new THREE.Group();
  scene.add(helpers, markers);
  const pose = () => [camera.position.clone(), camera.quaternion.clone()];
  const viewNow = () => ({ x: round(me.x), y: round(me.y), yaw: round(me.yaw), pitch: round(me.pitch), up: round(me.up || 0), third: me.third });
  function goto(v) {
    if (!v) return;
    Object.assign(me, { x: v.x, y: v.y, yaw: v.yaw, pitch: v.pitch, up: v.up || 0, third: v.third, h: undefined });
  }
  function shot(cam) {
    const saved = pose();
    if (cam) { camera.position.copy(cam[0]); camera.quaternion.copy(cam[1]); }
    helpers.visible = false;
    renderer.render(scene, camera);
    const src = renderer.domElement, c = document.createElement('canvas');
    const k = Math.min(1, 1400 / src.width);
    c.width = Math.round(src.width * k);
    c.height = Math.round(src.height * k);
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    camera.position.copy(saved[0]);
    camera.quaternion.copy(saved[1]);
    helpers.visible = true;
    return c.toDataURL('image/jpeg', 0.82);
  }
  async function shrink(file) {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 2048 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k);
    c.height = Math.round(bmp.height * k);
    const g = c.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(bmp, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.86);
  }
  const urls = new Map();
  function thumb(name) {
    const img = el('img', { alt: '附图' });
    const full = (src) => { img.src = src; img.onclick = () => { $('#zoom img').src = src; $('#zoom').hidden = false; }; };
    if (name.startsWith('data:')) full(name);
    else {
      if (!urls.has(name)) urls.set(name, api(`/api/img/${name}`).then((r) => r.blob()).then((b) => URL.createObjectURL(b)));
      urls.get(name).then(full).catch(() => { img.alt = '图读不出来'; });
    }
    return img;
  }
  $('#zoom').onclick = () => { $('#zoom').hidden = true; };

  // 文字 + 附图的输入块;images 里可以混着已存的文件名和新图
  function composer(target, placeholder, onchange) {
    const strip = el('div', { className: 'thumbs' });
    const draw = () => strip.replaceChildren(...target.images.map((name, i) =>
      el('span', {}, thumb(name), btn('×', () => { target.images.splice(i, 1); draw(); onchange?.(); }, 'x'))));
    const addFiles = async (files) => {
      for (const f of files) {
        if (!f.type.startsWith('image/') || target.images.length >= 8) continue;
        try { target.images.push(await shrink(f)); } catch { say('这张图打不开'); }
      }
      draw();
      onchange?.();
    };
    const text = el('textarea', { placeholder, rows: 3, value: target.text || '' });
    text.oninput = () => { target.text = text.value; };
    text.onchange = () => onchange?.();
    text.onpaste = (e) => { const files = [...e.clipboardData.files]; if (files.length) { e.preventDefault(); addFiles(files); } };
    const file = el('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true });
    file.onchange = () => { addFiles([...file.files]); file.value = ''; };
    const box = el('div', { className: 'composer' }, text, strip, btn('加图片', () => file.click(), 'plain'), file);
    box.ondragover = (e) => e.preventDefault();
    box.ondrop = (e) => { e.preventDefault(); addFiles([...e.dataTransfer.files]); };
    draw();
    return box;
  }

  // ------------------------------------------------------------ 批注
  function markerTexture(id) {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    g.fillStyle = '#e0452f';
    g.strokeStyle = '#fff';
    g.lineWidth = 5;
    g.beginPath();
    g.arc(32, 32, 28, 0, 7);
    g.fill();
    g.stroke();
    g.fillStyle = '#fff';
    g.font = '700 30px system-ui';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(id, 32, 34);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }
  function marker(id, point) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: markerTexture(id), depthTest: false, sizeAttenuation: false }));
    s.scale.setScalar(0.045);
    s.position.copy(toThree(point));
    s.renderOrder = 10;
    s.userData.id = id;
    return s;
  }
  function drawMarkers() {
    for (const s of markers.children) { s.material.map.dispose(); s.material.dispose(); }
    markers.clear();
    if (!open || tab !== 'note') return;
    for (const n of notes.values()) if (n.point && (showDone || n.status === 'open')) markers.add(marker(n.id, n.point));
    if (draft?.point) markers.add(marker('+', draft.point));
  }
  function startDraft(hit) {
    markers.clear();
    const point = hit ? toMap(hit.point) : null;
    draft = {
      point, text: '', images: [], view: viewNow(),
      target: hit ? { object: hit.object.userData.tag || hit.object.userData.rt?.rec.item || '', material: hit.object.material.name } : null,
    };
    picking = false;
    drawMarkers();
    draft.shot = shot();
    render();
  }
  async function saveDraft(button) {
    if (!draft.text.trim() && !draft.images.length) { say('写点文字或者加张图'); return; }
    button.disabled = true;
    try {
      const saved = await (await api('/api/records', { ...draft, type: 'note', cid })).json();
      notes.set(saved.id, saved);
      draft = null;
      say(`批注 #${saved.id} 存好了`);
      drawMarkers();
      render();
    } catch (e) {
      say(`没存上:${e.message}`);
      button.disabled = false;
    }
  }
  async function setStatus(rec, status) {
    try {
      await api('/api/records', { id: rec.id, status, cid });
      rec.status = status;
      if (status === 'deleted') notes.delete(rec.id);
      drawMarkers();
      render();
    } catch (e) { say(`没改成:${e.message}`); }
  }
  // 删除要点两下
  const danger = (label, action) => {
    const b = btn(label, () => {
      if (b.dataset.sure) return action();
      b.dataset.sure = '1';
      b.textContent = '再点一次确认';
      setTimeout(() => { delete b.dataset.sure; b.textContent = label; }, 2500);
    }, 'plain');
    return b;
  };

  function noteTab() {
    if (draft) {
      const save = btn('保存', () => saveDraft(save));
      return [
        el('p', { className: 'hint', textContent: draft.target ? `指着:${nameOf(draft.target.object)}(当前画面会一起存)` : '记的是当前画面' }),
        composer(draft, '哪里不对、应该是什么样。图片可以直接粘贴或拖进来'),
        el('div', { className: 'row' }, save, btn('取消', () => { draft = null; drawMarkers(); render(); }, 'plain')),
      ];
    }
    const items = [...notes.values()].filter((n) => showDone || n.status === 'open').sort((a, b) => b.id - a.id).map((n) =>
      el('article', { id: `note${n.id}`, className: n.status },
        el('header', { textContent: `#${n.id} ${n.author} · ${n.time.slice(5)}${n.target ? ` · ${nameOf(n.target.object)}` : ''}` }),
        n.text && el('p', { textContent: n.text }),
        n.images?.length ? el('div', { className: 'thumbs' }, ...n.images.map(thumb)) : null,
        el('div', { className: 'row' },
          btn('去看', () => goto(n.view), 'plain'),
          (account.role === 'owner' || n.authorId === account.id) && btn(n.status === 'open' ? '改好了' : '重新打开', () => setStatus(n, n.status === 'open' ? 'done' : 'open'), 'plain'),
          (account.role === 'owner' || n.authorId === account.id) && danger('删除', () => setStatus(n, 'deleted')))));
    const done = el('input', { type: 'checkbox', checked: showDone });
    done.onchange = () => { showDone = done.checked; drawMarkers(); render(); };
    return [
      el('div', { className: 'row' },
        btn(picking ? '取消点选' : '点选地点', () => { picking = !picking; render(); }),
        btn('记当前画面', () => startDraft(null), 'plain')),
      picking && el('p', { className: 'hint', textContent: '在画面里点一下要改的地方(拖动仍然是转视角)' }),
      el('label', { className: 'hint' }, done, ' 显示已改好的'),
      ...(items.length ? items : [el('p', { className: 'hint', textContent: '还没有批注' })]),
    ];
  }

  // ------------------------------------------------------------ 手动修改
  function selectionBox() {
    const box = new THREE.Box3();
    if (sel?.rt?.meshes.length) for (const m of sel.rt.meshes) box.expandByObject(m);
    else for (const e of sel?.elements || []) box.union(e.box);
    return box;
  }
  function highlight() {
    for (const h of helpers.children) h.dispose();
    helpers.clear();
    if (!sel || !open || tab !== 'edit') return;
    const add = (box, color) => {
      const h = new THREE.Box3Helper(box.clone().expandByScalar(0.02), color);
      h.material.depthTest = false;
      h.renderOrder = 9;
      helpers.add(h);
    };
    const box = selectionBox();
    if (!box.isEmpty()) add(box, 0xffd23c);
    if (!sel.rt && sel.elements.length > 1) for (const e of sel.elements.slice(0, 60)) add(e.box, 0x66ccff);
  }

  function push(rt) {
    clearTimeout(rt.timer);
    rt.timer = setTimeout(() => flush(rt), 500);
  }
  const typing = () => panel.contains(document.activeElement) && ['TEXTAREA', 'INPUT', 'SELECT'].includes(document.activeElement.tagName);
  function flush(rt) {
    clearTimeout(rt.timer);
    rt.chain = rt.chain.then(async () => {
      const r = rt.rec, { before, after, images } = r;
      if (rt.gone || (r.status === 'deleted' && !r.id && !r.pid)) return; // 还没存过就撤了
      try {
        const { id, pid, rev, pstatus, reply, warn, author, authorId, time, versions, ...state } = r;
        const out = await (await api('/api/edits', { ...state, rec: id, pid, cid })).json();
        const saved = out.rec || out.proposal.state;
        if (out.rec) Object.assign(r, { id: out.rec.id, rev: out.rec.rev, versions: out.rec.versions, author: out.rec.author, time: out.rec.time });
        else Object.assign(r, { pid: out.proposal.id, pstatus: 'draft', reply: '' });
        // 服务器已经把新图存成文件,换成文件名,下次不再重传
        if (r.before === before) r.before = saved.before;
        if (r.after === after) r.after = saved.after;
        if (images && r.images === images && saved.images) images.splice(0, images.length, ...saved.images);
        if (tab === 'edit' && !typing()) render();
      } catch (e) { say(`改动没存上:${e.message}`); }
    });
    return rt.chain;
  }

  function newRecord(fields) {
    return { type: 'edit', status: 'open', kind: 'move', targets: [], move: [0, 0, 0], rot: 0, scale: [1, 1, 1], hidden: false, color: '', text: '', images: [], view: viewNow(), ...fields };
  }
  function addEdit(rec, elements) {
    const rt = { rec, elements, meshes: [], chain: Promise.resolve(), cam: pose(), needAfter: true };
    rec.before = shot(rt.cam);
    edits.push(rt);
    history.push({ rt, prev: null });
    apply(rt);
    push(rt);
    return rt;
  }
  const snapshot = (r) => structuredClone({ move: r.move, rot: r.rot, scale: r.scale, hidden: r.hidden, color: r.color, status: r.status });

  // 所有改动都走这里:没有记录就先建一条
  function change(fn) {
    if (!sel) return;
    if (!sel.rt) {
      const box = selectionBox(), c = box.getCenter(new THREE.Vector3());
      sel.rt = addEdit(newRecord({ targets: sel.elements.map(describe), pivot: toMap(new THREE.Vector3(c.x, box.min.y, c.z)) }), sel.elements);
    } else {
      history.push({ rt: sel.rt, prev: snapshot(sel.rt.rec) });
    }
    sel.rt.needAfter = true;
    fn(sel.rt.rec);
    apply(sel.rt);
    push(sel.rt);
    highlight();
    render();
  }
  // 结束对一样东西的修改:用改前的同一个机位再拍一张
  function finish() {
    const rt = sel?.rt;
    sel = null;
    highlight();
    if (rt?.needAfter) {
      rt.needAfter = false;
      rt.rec.after = shot(rt.cam || pose());
      flush(rt);
    }
  }
  function undo() {
    const h = history.pop();
    if (!h) { say('没有可撤销的了'); return; }
    if (h.prev) Object.assign(h.rt.rec, h.prev);
    else h.rt.rec.status = 'deleted';
    apply(h.rt);
    push(h.rt);
    if (sel?.rt === h.rt && h.rt.rec.status !== 'open') sel = null;
    highlight();
    render();
  }

  // 按镜头朝向平移:前后左右是站着看的方向
  function nudge(right, forward, up = 0) {
    const s = Math.sin(me.yaw), c = Math.cos(me.yaw);
    change((r) => { r.move = [round(r.move[0] + (right * c - forward * s) * step), round(r.move[1] + (forward * c + right * s) * step), round(r.move[2] + up * step)]; });
  }
  const rotate = (deg) => change((r) => { r.rot = round((r.rot + deg) % 360); });
  const stretch = (axis, k) => change((r) => { r.scale = r.scale.map((v, i) => (axis < 0 || axis === i ? round(Math.max(0.05, v * k)) : v)); });

  function duplicate() {
    if (!sel) return;
    const src = sel.rt?.rec, s = Math.sin(me.yaw), c = Math.cos(me.yaw);
    const width = selectionBox().getSize(new THREE.Vector3());
    const d = Math.max(0.6, Math.min(width.x, width.z) + 0.2);
    let rec, elements = sel.elements;
    if (src) {
      rec = newRecord({ kind: src.kind === 'move' ? 'copy' : src.kind, targets: src.targets, item: src.item, label: src.label, pivot: src.pivot,
        move: [...src.move], rot: src.rot, scale: [...src.scale], color: src.color });
    } else {
      const box = selectionBox(), mid = box.getCenter(new THREE.Vector3());
      rec = newRecord({ kind: 'copy', targets: elements.map(describe), pivot: toMap(new THREE.Vector3(mid.x, box.min.y, mid.z)) });
    }
    rec.move = [round(rec.move[0] - c * d), round(rec.move[1] - s * d), rec.move[2]]; // 往左放,右边是面板
    finish();
    sel = { elements, rt: addEdit(rec, elements) };
    highlight();
    render();
  }
  function remove() {
    if (!sel) return;
    change((r) => { if (r.kind === 'move') r.hidden = true; else r.status = 'deleted'; });
    finish();
    render();
  }

  // 把挨着的部分一起选上 / 选中整个物体
  function grow(whole) {
    if (!sel || sel.rt) return;
    const tag = sel.elements[0].tag;
    const have = new Set(sel.elements.map((e) => e.id));
    const near = sel.elements.map((e) => e.box.clone().expandByScalar(0.03));
    const test = (e) => {
      if (!have.has(e.id) && (whole || near.some((b) => b.intersectsBox(e.box)))) { have.add(e.id); sel.elements.push(e); }
    };
    for (const mesh of partMeshes) {
      if (mesh.userData.tag !== tag) continue;
      components(mesh).list.forEach((_, ci) => test(partElement(mesh, ci)));
    }
    if (sel.elements.length > 400) { sel.elements.length = 400; say('太多了,只选了前 400 块'); }
    highlight();
    render();
  }

  function place(hit) {
    const item = placing;
    placing = null;
    const shape = SHAPES.find((s) => s[0] === item);
    const n = hit.face ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld) : UP;
    const onWall = Math.abs(n.y) < 0.4;
    const rot = THREE.MathUtils.radToDeg(onWall ? Math.atan2(n.x, n.z) : me.yaw);
    const label = item === 'sign' ? signText.trim().slice(0, 20) : '';
    finish();
    const rec = newRecord({ kind: 'add', item, label, pivot: toMap(hit.point), rot: round(rot), scale: shape ? [...shape[2]] : [1, 1, 1] });
    sel = { elements: [], rt: addEdit(rec, []) };
    highlight();
    render();
  }

  function editTab() {
    if (!canEdit) return [el('p', { className: 'hint', textContent: '你的码只能逛和批注。想动手改,跟站长说一声。' })];
    const palette = el('select', {},
      el('option', { value: '', textContent: '摆一个新东西…' }),
      ...SHAPES.map(([value, textContent]) => el('option', { value, textContent })),
      ...PALETTE.filter((k) => templates.has(k)).map((value) => el('option', { value, textContent: nameOf(value) })));
    palette.value = placing || '';
    palette.onchange = () => { finish(); placing = palette.value || null; palette.blur(); render(); };
    const sign = el('input', { type: 'text', className: 'sign', maxLength: 20, placeholder: '牌子上写什么', value: signText });
    sign.oninput = () => { signText = sign.value; };
    const check = el('input', { type: 'checkbox', checked: multi });
    check.onchange = () => { multi = check.checked; };
    const out = [
      el('div', { className: 'row' }, palette, el('label', { className: 'hint' }, check, ' 多选')),
      placing === 'sign' && sign,
      el('div', { className: 'row' },
        btn('视角升高', () => { me.up = Math.min(40, (me.up || 0) + 2); }, 'plain'),
        btn('视角降低', () => { me.up = Math.max(0, (me.up || 0) - 2); }, 'plain'),
        btn('撤销', undo, 'plain')),
      el('p', { className: 'hint', textContent: placing ? '在画面里点一下放在哪儿' : sel ? '拖它可以直接挪;方向键平移,[ ] 旋转,Delete 删掉' : '点场景里的东西来选中。Q / E 升降视角' }),
    ];
    if (sel) {
      const r = sel.rt?.rec, first = sel.elements[0];
      const size = selectionBox().getSize(new THREE.Vector3());
      const title = r?.kind === 'add' ? nameOf(r.item) : `${nameOf(first.tag)}${sel.elements.length > 1 ? ` 等 ${sel.elements.length} 块` : ''}`;
      const steps = el('select', {}, ...[[0.05, '细 5厘米'], [0.25, '中 25厘米'], [1, '大 1米']].map(([value, textContent]) => el('option', { value, textContent })));
      steps.value = step;
      steps.onchange = () => { step = Number(steps.value); steps.blur(); };
      const color = el('input', { type: 'color', value: r?.color || '#b0563f', title: '换颜色' });
      color.onchange = () => change((x) => { x.color = color.value; });
      const pair = (label, minus, plus) => el('div', { className: 'pair' }, el('span', { textContent: label }), btn('−', minus, 'plain'), btn('+', plus, 'plain'));
      const note = r ? composer(r, '(可选)为什么这么改、实际是什么样', () => push(sel.rt)) : null;
      out.push(el('section', {},
        el('header', { textContent: `${title} · ${size.x.toFixed(2)} × ${size.z.toFixed(2)} × 高 ${size.y.toFixed(2)} 米` }),
        !sel.rt && first.kind === 'part' && el('div', { className: 'row' }, btn('带上挨着的', () => grow(false), 'plain'), btn('整个物体', () => grow(true), 'plain')),
        el('div', { className: 'row' }, el('span', { textContent: '步子' }), steps, color),
        el('div', { className: 'pad' },
          btn('↑ 远', () => nudge(0, 1), 'plain'), btn('↓ 近', () => nudge(0, -1), 'plain'), btn('← 左', () => nudge(-1, 0), 'plain'), btn('→ 右', () => nudge(1, 0), 'plain'),
          btn('抬高', () => nudge(0, 0, 1), 'plain'), btn('降低', () => nudge(0, 0, -1), 'plain'), btn('⟲ 15°', () => rotate(15), 'plain'), btn('⟳ 15°', () => rotate(-15), 'plain')),
        pair('整体大小', () => stretch(-1, 1 / 1.08), () => stretch(-1, 1.08)),
        pair('横向', () => stretch(0, 1 / 1.08), () => stretch(0, 1.08)),
        pair('纵深', () => stretch(1, 1 / 1.08), () => stretch(1, 1.08)),
        pair('高矮', () => stretch(2, 1 / 1.08), () => stretch(2, 1.08)),
        note,
        el('div', { className: 'row' }, btn('复制', duplicate, 'plain'), btn('删掉', remove, 'plain'), btn('完成', () => { finish(); render(); }))));
    }
    // 自己还没审完的排前面,后面是已经生效的
    const drafts = edits.filter((rt) => rt.rec.pstatus === 'draft').length;
    if (drafts) {
      const go = btn(`提交 ${drafts} 处改动给站长审`, async () => {
        go.disabled = true;
        finish();
        await Promise.all(edits.map((rt) => rt.chain));
        try {
          const { mine } = await (await api('/api/proposals/send', {})).json();
          for (const p of mine) { const rt = edits.find((x) => x.rec.pid === p.id); if (rt) rt.rec.pstatus = p.status; }
          say('交上去了,站长通过后大家就能看到');
        } catch (e) { say(e.message); }
        render();
      }, 'send');
      out.push(go, el('p', { className: 'hint', textContent: '草稿只有你自己看得见。提交前可以接着改。' }));
    }
    const shown = edits.filter((rt) => rt.rec.status !== 'deleted' || rt.rec.pid).sort((a, b) => !!b.rec.pid - !!a.rec.pid || (b.rec.id || 1e9) - (a.rec.id || 1e9));
    const MARK = { draft: ['草稿', ''], pending: ['等站长审', 'go'], rejected: ['被退回', 'no'] };
    const list = shown.slice(0, 80).map((rt) => {
      const r = rt.rec, mark = MARK[r.pstatus];
      const what = r.kind === 'add' ? nameOf(r.item) : nameOf(r.targets[0]?.object);
      const act = r.status === 'deleted' ? '撤掉' : r.hidden ? '删掉' : { move: '修改', copy: '复制', add: '新增' }[r.kind];
      const log = collab.keep(`r${r.id || `p${r.pid}`}`);
      return el('article', { className: r.status },
        el('header', {}, `${r.id ? `#${r.id} ` : ''}${act} · ${what}${r.author && !mark ? ` · ${r.author}` : ''}${r.status === 'done' ? ' · 已并入模型' : ''}${rt.missing ? ' · 模型变了,对不上' : ''} `,
          mark && el('span', { className: `tag ${mark[1]}`, textContent: mark[0] })),
        r.reply && el('p', { className: 'warn', textContent: `站长说:${r.reply}` }),
        r.text && el('p', { textContent: r.text }),
        el('div', { className: 'row' },
          btn('去看', () => goto(r.view), 'plain'),
          r.status === 'open' && !rt.missing && btn('继续改', () => { finish(); sel = { elements: rt.elements, rt }; goto(r.view); highlight(); render(); }, 'plain'),
          r.pid ? danger('不要了', () => discard(rt))
            : danger('撤掉', () => { if (sel?.rt === rt) sel = null; history.push({ rt, prev: snapshot(r) }); r.status = 'deleted'; apply(rt); push(rt); highlight(); render(); }),
          r.id && r.versions > 0 && btn(`版本 ${r.versions}`, () => collab.versions(r, log), 'plain')), log);
    });
    out.push(el('h3', { textContent: `改过的(${shown.length})` }), ...list);
    return out;
  }

  // 丢掉自己的草稿;原来有生效版本的,变回那一版
  async function discard(rt) {
    clearTimeout(rt.timer);
    rt.gone = true;
    await rt.chain;
    try { if (rt.rec.pid) await api(`/api/proposals/${rt.rec.pid}`, { act: 'discard' }); } catch (e) { rt.gone = false; say(e.message); return; }
    if (sel?.rt === rt) sel = null;
    takeOff(rt);
    if (rt.live) add(rt.live);
    highlight();
    render();
  }

  // ------------------------------------------------------------ 面板
  function render() {
    if (!open) return;
    const scroll = panel.scrollTop;
    const tabs = el('nav', {}, ...[['note', '批注'], ['edit', '动手改'], ...collab.tabs()].map(([id, name]) => btn(name, () => switchTab(id), tab === id ? 'on' : 'plain')),
      btn('关闭', close, 'plain'));
    panel.replaceChildren(tabs, ...(tab === 'note' ? noteTab() : tab === 'edit' ? editTab() : collab.render(tab)).flat().filter(Boolean));
    panel.scrollTop = scroll;
  }
  function switchTab(t) {
    finish();
    tryOut(null);
    tab = t;
    collab.enter(t);
    draft = null;
    picking = false;
    placing = null;
    drawMarkers();
    render();
  }

  // 一条记录放进场景 / 从场景拿掉
  function add(rec, live = null) {
    const elements = rec.kind === 'add' ? [] : (rec.targets || []).map(resolve).filter(Boolean);
    const rt = { rec, live, elements, meshes: [], chain: Promise.resolve(), missing: rec.kind !== 'add' && elements.length < (rec.targets?.length || 0) };
    edits.push(rt);
    if (!rt.missing) apply(rt);
    return rt;
  }
  function takeOff(rt) {
    const status = rt.rec.status;
    rt.rec.status = 'deleted';
    if (!rt.missing) apply(rt);
    rt.rec.status = status;
    const i = edits.indexOf(rt);
    if (i >= 0) edits.splice(i, 1);
    for (let k = history.length - 1; k >= 0; k--) if (history[k].rt === rt) history.splice(k, 1);
  }
  const fromProposal = (p) => ({ ...structuredClone(p.state), id: p.rec || undefined, pid: p.id, pstatus: p.status, reply: p.reply });

  // 别人(或自己别的窗口)让一条改动生效、换版本、撤掉了
  function onLive(rec) {
    if (rec.type === 'note') {
      if (rec.status === 'deleted') notes.delete(rec.id); else notes.set(rec.id, rec);
      drawMarkers();
      if (!typing()) render();
      return;
    }
    const rt = edits.find((x) => x.rec.id === rec.id);
    if (rt?.rec.pid) { rt.live = rec.status === 'deleted' ? null : rec; return; } // 手上有自己的草稿,先不动
    if (rt && sel?.rt === rt) { sel = null; highlight(); say(`#${rec.id} 刚被别人改了`); }
    if (rt) takeOff(rt);
    if (rec.status !== 'deleted') add(rec);
    if (!typing()) render();
  }

  // 审核时先在场景里看看改完的样子
  function tryOut(p) {
    if (trial) {
      trial.rt.rec.status = 'deleted';
      if (!trial.rt.missing) apply(trial.rt);
      if (trial.base && !trial.base.missing) apply(trial.base);
      trial = null;
    }
    if (!p) return null;
    const base = edits.find((rt) => rt.rec.id && rt.rec.id === p.rec);
    if (base) { for (const m of base.meshes) scene.remove(m); base.meshes = []; for (const e of base.elements) setHidden(e, false); }
    const rec = fromProposal(p);
    const elements = rec.kind === 'add' ? [] : rec.targets.map(resolve).filter(Boolean);
    const rt = { rec, elements, meshes: [], missing: rec.kind !== 'add' && elements.length < rec.targets.length };
    if (!rt.missing) apply(rt);
    trial = { id: p.id, rt, base };
    renderer.shadowMap.needsUpdate = true;
    goto(p.state.view);
    return rt;
  }

  async function load() {
    const data = await (await api('/api/records')).json();
    canEdit = data.canEdit;
    queue = data.queue;
    trash = data.trash;
    notes.clear();
    const mine = new Map(data.mine.filter((p) => p.rec).map((p) => [p.rec, p]));
    for (const rec of data.records) {
      if (rec.type === 'note') { notes.set(rec.id, rec); continue; }
      const old = edits.find((rt) => rt.rec.id === rec.id);
      if (old) { // 断线重连:版本没变就不用重放
        if (old.rec.pid) { old.live = rec; continue; }
        if (old.rec.rev === rec.rev) continue;
        if (sel?.rt === old) sel = null;
        takeOff(old);
      }
      const p = mine.get(rec.id);
      add(p ? fromProposal(p) : rec, p ? rec : null);
    }
    for (const rt of [...edits]) if (rt.rec.id && !rt.rec.pid && !data.records.some((r) => r.id === rt.rec.id)) takeOff(rt);
    for (const p of data.mine) if (!edits.some((rt) => rt.rec.pid === p.id)) add(fromProposal(p));
    loaded = true;
    collab.message({ t: 'loaded' });
    drawMarkers();
    if (!typing()) render();
  }

  // 联机通道来的消息
  function message(m) {
    if (m.t === 'rec') { if (m.cid !== cid) onLive(m.rec); } else if (m.t === 'mine') {
      const rt = edits.find((x) => x.rec.pid === m.proposal.id);
      if (!rt) return;
      if (m.proposal.status === 'approved') { if (sel?.rt === rt) sel = null; takeOff(rt); if (m.rec.status !== 'deleted') add(m.rec); highlight(); } else Object.assign(rt.rec, { pstatus: m.proposal.status, reply: m.proposal.reply });
      if (!typing()) render();
    } else {
      if (m.t === 'queue' && m.models === undefined) load().catch(() => {});
      collab.message(m);
    }
  }

  const collab = createCollab({
    api, account, say, el, btn, danger, thumb, nameOf, banner, button, preview,
    render, goto, me, tryOut, reload: () => load(),
    get queue() { return queue; }, get trash() { return trash; }, get trial() { return trial; }, get tab() { return open ? tab : ''; },
  });

  function toggle() {
    if (open) return close();
    open = true;
    panel.hidden = false;
    document.exitPointerLock?.();
    render();
    load().catch((e) => say(`读不到记录:${e.message}`));
  }
  function close() {
    finish();
    tryOut(null);
    open = false;
    draft = null;
    picking = false;
    placing = null;
    me.up = 0;
    panel.hidden = true;
    drawMarkers();
  }

  load().catch(() => {}); // 进场就把改过的东西应用上

  return {
    get active() { return open; },
    toggle, message, reload: () => load().catch(() => {}),
    get state() { return { edits, notes, queue, tab, sel, canEdit, resolve, switchTab }; }, // 自动检查用
    // 点一下(没拖动)
    tap(x, y) {
      if (!open || !loaded) return;
      if (tab === 'note') {
        aim(x, y);
        const m = ray.intersectObjects(markers.children, false)[0];
        if (m) { document.getElementById(`note${m.object.userData.id}`)?.scrollIntoView({ block: 'center' }); return; }
        if (!picking) return;
        const hit = pick(x, y);
        if (hit) startDraft(hit);
        else say('点在天上了');
        return;
      }
      if (tab !== 'edit' || !canEdit) return;
      const hit = pick(x, y);
      if (!hit) { finish(); render(); return; }
      if (placing) { place(hit); return; }
      const rt = hit.object.userData.rt;
      if (rt) { finish(); sel = { elements: rt.elements, rt }; }
      else {
        const element = elementOf(hit);
        if (multi && sel && !sel.rt) {
          const i = sel.elements.findIndex((e) => e.id === element.id);
          if (i < 0) sel.elements.push(element);
          else if (sel.elements.length > 1) sel.elements.splice(i, 1);
        } else {
          finish();
          sel = { elements: [element], rt: null };
        }
      }
      highlight();
      render();
    },
    // 按在选中的东西上 = 拖着挪;返回 true 表示这次按下归这里
    down(e) {
      if (!open || tab !== 'edit' || !sel || placing) return false;
      aim(e.clientX, e.clientY);
      const box = selectionBox(), at = new THREE.Vector3();
      if (box.isEmpty() || !ray.ray.intersectBox(box, at)) return false;
      const hit = pick(e.clientX, e.clientY);
      if (!hit) return false;
      const mine = hit.object.userData.rt ? hit.object.userData.rt === sel.rt : !sel.rt && sel.elements.some((x) => x.id === elementOf(hit).id);
      if (!mine) return false;
      drag = { id: e.pointerId, plane: new THREE.Plane(UP, -hit.point.y), start: hit.point.clone(), x: e.clientX, y: e.clientY, move: null };
      return true;
    },
    move(e) {
      if (!drag || e.pointerId !== drag.id) return false;
      if (!drag.move && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6) return true;
      aim(e.clientX, e.clientY);
      const p = ray.ray.intersectPlane(drag.plane, new THREE.Vector3());
      if (!p || p.distanceTo(drag.start) > 60) return true;
      if (!drag.move) { change(() => {}); drag.move = [...sel.rt.rec.move]; }
      sel.rt.rec.move = [round(drag.move[0] + p.x - drag.start.x), round(drag.move[1] - (p.z - drag.start.z)), drag.move[2]];
      apply(sel.rt);
      highlight();
      return true;
    },
    up(e) {
      if (!drag || e.pointerId !== drag.id) return false;
      if (drag.move) { push(sel.rt); render(); }
      drag = null;
      return true;
    },
    // 返回 true 表示按键已经用掉,不再拿去走路
    key(e) {
      if (!open) return false;
      if (e.code === 'KeyQ' || e.code === 'KeyE') { me.up = Math.max(0, Math.min(40, (me.up || 0) + (e.code === 'KeyE' ? 0.6 : -0.6))); return true; }
      if (tab !== 'edit' || !canEdit) return false;
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') { e.preventDefault(); undo(); return true; }
      if (e.code === 'Escape') { finish(); placing = null; render(); return true; }
      if (!sel) return false;
      const act = {
        ArrowUp: () => nudge(0, 1), ArrowDown: () => nudge(0, -1), ArrowLeft: () => nudge(-1, 0), ArrowRight: () => nudge(1, 0),
        PageUp: () => nudge(0, 0, 1), PageDown: () => nudge(0, 0, -1), BracketLeft: () => rotate(15), BracketRight: () => rotate(-15),
        Delete: remove,
      }[e.code];
      if (!act) return false;
      e.preventDefault();
      act();
      render();
      return true;
    },
  };
}
