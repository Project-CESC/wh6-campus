// 碎块的物理(Rapier)和画法。同一种材质的碎块合在一次绘制里,几百块也不卡。
import * as THREE from 'three';

// 塌楼的大块在半空里互相不碰(不然几百块卡成一团掉不下来),碰到地面或者废墟以后才跟大家一样
const FALL = (0x0002 << 16) | 0xfffd, ALL = 0xffffffff;
// 碎块的碰撞外形只取 26 个方向上最远的点,够像了,算得快
const WAYS = []; for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) if (x || y || z) WAYS.push([x, y, z]);
const TILE = 4, MAX = 420; let STEP = 1 / 60;

export function createBodies(R, { scene, soup, budget = MAX, onBatch }) {
  const world = new R.World({ x: 0, y: -13, z: 0 }); world.timestep = STEP; world.integrationParameters.numSolverIterations = 3;
  const batches = new Map(), live = new Set(), tiles = new Map(), dirty = new Set(), props = new Set(); let acc = 0, count = 0, extra = 0;
  const group = new THREE.Group(); group.name = 'rubble'; scene.add(group);
  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), V = new THREE.Vector3(), ONE = new THREE.Vector3(1, 1, 1);

  // ---- 画
  function batch(m) {
    let b = batches.get(m); if (b) return b; const mat = m.aoMap ? Object.assign(m.clone(), { aoMap: null, onBeforeCompile: m.onBeforeCompile, customProgramCacheKey: m.customProgramCacheKey }) : m;
    const mesh = new THREE.BatchedMesh(96, 4000, 0, mat); mesh.frustumCulled = false; mesh.sortObjects = false; mesh.castShadow = mesh.receiveShadow = true; group.add(mesh); onBatch?.(mesh); b = { mesh, cap: 4000, used: 0 }; batches.set(m, b); return b;
  }
  function draw(m, pos, nor, uv) {
    const b = batch(m), n = pos.length / 3, g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    if (b.mesh.unusedVertexCount < n) { b.mesh.optimize(); if (b.mesh.unusedVertexCount < n) { b.cap = Math.ceil(b.cap * 1.7 + n); b.mesh.setGeometrySize(b.cap, 0); } }
    if (b.mesh.instanceCount >= b.mesh.maxInstanceCount - 2) b.mesh.setInstanceCount(b.mesh.maxInstanceCount * 2);
    const gid = b.mesh.addGeometry(g), id = b.mesh.addInstance(gid); return { b, gid, id };
  }

  /** 放一个看不见的小三角,让显卡提前认识这种画法 */
  const prime = (m) => { const d = draw(m, new Float32Array(9), new Float32Array(9), new Float32Array(6)); d.b.mesh.setVisibleAt(d.id, false); };

  // ---- 不动的东西:碎块飞到哪,就把哪一块的墙和地面交给物理
  const tk = (i, j, k) => `${i},${j},${k}`;
  function solid(i, j, k) {
    const key = tk(i, j, k); if (tiles.has(key) && !dirty.has(key)) return false; const old = tiles.get(key); if (old) world.removeCollider(old, true); dirty.delete(key);
    const b = [i * TILE, j * TILE, k * TILE, (i + 1) * TILE, (j + 1) * TILE, (k + 1) * TILE], pts = [], ix = [];
    soup.query(b, (t) => { if (t.kind === 'skin' || t.rubble) return; const big = t.box[3] - t.box[0] > 6 || t.box[4] - t.box[1] > 6 || t.box[5] - t.box[2] > 6; if (!big) { const c = [0, 1, 2].map((q) => (t.v[0][q] + t.v[1][q] + t.v[2][q]) / 3); for (let q = 0; q < 3; q++) if (c[q] < b[q] || c[q] >= b[q + 3]) { if (Math.abs(c[q] - (b[q] + b[q + 3]) / 2) > TILE) return; } } const n = pts.length / 3; for (const p of t.v) pts.push(p[0], p[1], p[2]); ix.push(n, n + 1, n + 2); });
    if (!ix.length) { tiles.set(key, null); return true; }
    try { tiles.set(key, world.createCollider(R.ColliderDesc.trimesh(new Float32Array(pts), new Uint32Array(ix)).setFriction(0.85).setRestitution(0.08))); } catch (e) { console.warn('这一块墙没交给物理', e); tiles.set(key, null); } return true;
  }
  function around(p, v) { let n = 0; for (let q = 0; q < 2; q++) { const x = p.x + v.x * 0.22 * q, y = p.y + v.y * 0.22 * q, z = p.z + v.z * 0.22 * q; for (const [a, b, c] of [[0, 0, 0], [0, -1.2, 0], [0.9, 0, 0], [-0.9, 0, 0], [0, 0, 0.9], [0, 0, -0.9]]) if (solid(Math.floor((x + a) / TILE), Math.floor((y + b) / TILE), Math.floor((z + c) / TILE))) n++; } return n; }
  function changed(b) { for (let i = Math.floor((b[0] - 0.1) / TILE); i <= Math.floor((b[3] + 0.1) / TILE); i++) for (let j = Math.floor((b[1] - 0.1) / TILE); j <= Math.floor((b[4] + 0.1) / TILE); j++) for (let k = Math.floor((b[2] - 0.1) / TILE); k <= Math.floor((b[5] + 0.1) / TILE); k++) if (tiles.has(tk(i, j, k))) dirty.add(tk(i, j, k)); }

  // 落定的大块:画面并进场景,碰撞就留着它自己那个盒子,省得一遍遍重算三角网。以后被砸到了再拿掉
  function leave(o) { const c = o.block && o.body.collider(0), p = o.body.translation(); live.delete(o); for (const x of o.parts) x.b.mesh.deleteGeometry(x.gid); if (c && o.block) props.add({ body: o.body, p, r: o.ext / 2 }); else world.removeRigidBody(o.body); }
  function unprop(P, r) { for (const q of props) if (Math.hypot(q.p.x - P[0], q.p.y - P[1], q.p.z - P[2]) < Math.min(q.r, 1.6) + r) { props.delete(q); world.removeRigidBody(q.body); } }

  /** 放一块:tris 是世界坐标。voxels 有的话是大块,用一堆小盒子当外形 */
  function spawn({ tris, voxels, size, vel = [0, 0, 0], spin = [0, 0, 0], metal, gen = 0, fixed, ghost = 0, block, tree, hinge }) { // fixed:先不动,等着塌;ghost:头一会儿谁也不碰,好从洞里崩出来
    let lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; for (const t of tris) for (const p of t.v) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[k]); hi[k] = Math.max(hi[k], p[k]); }
    const c = lo.map((v, k) => (v + hi[k]) / 2), ext = Math.hypot(...hi.map((v, k) => v - lo[k])); if (ext < 0.05) return null;
    const body = world.createRigidBody((fixed ? R.RigidBodyDesc.fixed() : R.RigidBodyDesc.dynamic()).setTranslation(...c).setLinvel(...vel).setAngvel({ x: spin[0], y: spin[1], z: spin[2] }).setLinearDamping(0.05).setAngularDamping(0.25).setSoftCcdPrediction(ext < 0.5 && !block ? 0.12 : 0)), heavy = metal ? 5 : 2.2;
    if (hinge) { /* 绕着树桩倒,自己算,不靠碰撞 */ } else if (block) { const e = hi.map((v, k) => v - lo[k]), s = e.map((v) => Math.max(0.08, v < 0.7 ? v / 2 * 0.9 : v / 2 * 0.62)); world.createCollider(R.ColliderDesc.cuboid(...s).setDensity(heavy).setFriction(0.85).setRestitution(0.02).setCollisionGroups(FALL), body); }
    else if (voxels) {
      const s = voxels.length > 700 ? 2 : 1, set = new Map(); for (const q of voxels) { const a = q.map((v) => Math.floor(v / s)), k = `${a[0]},${a[2]}`; if (!set.has(k)) set.set(k, new Set()); set.get(k).add(a[1]); } const e = size * s;
      for (const [k, ys] of set) { const [x, z] = k.split(',').map(Number), l = [...ys].sort((a, b) => a - b); let a = l[0], p = a; for (let i = 1; i <= l.length; i++) { if (l[i] === p + 1) { p = l[i]; continue; } const h = (p - a + 1) * e; world.createCollider(R.ColliderDesc.cuboid(e * 0.42, h / 2 * 0.96, e * 0.42).setTranslation((x + 0.5) * e - c[0], a * e + h / 2 - c[1], (z + 0.5) * e - c[2]).setDensity(heavy * 0.7).setFriction(0.8).setRestitution(0.03), body); a = p = l[i]; } }
    } else {
      const far = new Set(); for (const [x, y, z] of WAYS) { let b = -1e9, at = null; for (const t of tris) for (const p of t.v) { const q = p[0] * x + p[1] * y + p[2] * z; if (q > b) { b = q; at = p; } } far.add(at); } const pts = new Float32Array([...far].flatMap((p) => [0, 1, 2].map((k) => (p[k] - c[k]) * 0.96))); const give = (d) => world.createCollider(d.setDensity(heavy).setFriction(0.8).setRestitution(metal ? 0.25 : 0.1).setCollisionGroups(ghost ? 0 : 0xffffffff), body);
      try { give(R.ColliderDesc.convexHull(pts)); } catch { give(R.ColliderDesc.cuboid(...hi.map((v, k) => Math.max(0.012, (v - lo[k]) / 2 * 0.9)))); } // 太薄的一片算不出凸包,用盒子代替
    }
    const by = new Map(); for (const t of tris) { if (!by.has(t.m)) by.set(t.m, []); by.get(t.m).push(t); } const parts = [];
    for (const [m, l] of by) { const pos = new Float32Array(l.length * 9), nor = new Float32Array(l.length * 9), uv = new Float32Array(l.length * 6); l.forEach((t, i) => t.v.forEach((p, k) => { for (let q = 0; q < 3; q++) { pos[i * 9 + k * 3 + q] = p[q] - c[q]; nor[i * 9 + k * 3 + q] = p[3 + q]; } uv[i * 6 + k * 2] = p[6]; uv[i * 6 + k * 2 + 1] = p[7]; })); parts.push(draw(m, pos, nor, uv)); }
    if (hinge) { const l = Math.hypot(hinge.dir[0], hinge.dir[2]) || 1, top = voxels.map((q) => q.map((v) => (v + 0.5) * size)).filter((p) => p[1] > hinge.at[1] + 1), step = Math.max(1, top.length / 60); hinge = { at: hinge.at, axis: V.set(hinge.dir[2] / l, 0, -hinge.dir[0] / l).clone(), a: 0.03, w: 0.12, tall: Math.max(2, hi[1] - hinge.at[1]), pts: Array.from({ length: Math.floor(top.length / step) }, (_, i) => top[Math.floor(i * step)]), t: 0 }; }
    const o = { hinge, body, parts, tris, c, ext, gen, metal, born: count++, v: { x: vel[0], y: vel[1], z: vel[2] }, big: !!voxels, voxels, size, still: 0, ghost, fixed: !!fixed, block: !!block, tree: !!tree, new: true, kind: tris[0].m.name }; live.add(o); place(o); if (live.size > budget + extra) trim(); return o;
  }
  function place(o) { const p = o.body.translation(), q = o.body.rotation(); M.compose(V.set(p.x, p.y, p.z), Q.set(q.x, q.y, q.z, q.w), ONE); for (const x of o.parts) x.b.mesh.setMatrixAt(x.id, M); }
  function drop(o) { if (!live.delete(o)) return; world.removeRigidBody(o.body); for (const x of o.parts) x.b.mesh.deleteGeometry(x.gid); }
  const release = (o, vel, spin) => { o.fixed = false; o.body.setBodyType(R.RigidBodyType.Dynamic, true); o.body.setLinvel({ x: vel[0], y: vel[1], z: vel[2] }, true); o.body.setAngvel({ x: spin[0], y: spin[1], z: spin[2] }, true); o.v = { x: vel[0], y: vel[1], z: vel[2] }; };
  let eye = [0, 0, 0]; // 太多了就收掉:先收远的、小的、早就不动的
  function trim() { const l = [...live].filter((o) => (o.fixed ? o.asleep && o.ext < 0.75 : o.body.isSleeping()) || o.body.translation().y < -8).map((o) => { const p = o.body.translation(); return [Math.hypot(p.x - eye[0], p.y - eye[1], p.z - eye[2]) / (0.2 + o.ext) + (count - o.born) * 0.02, o]; }).sort((a, b) => b[0] - a[0]); for (const [, o] of l.slice(0, Math.max(12, live.size - budget))) drop(o); if (live.size > budget * 1.35 + extra) for (const o of [...live].filter((o) => !o.fixed && !o.block).sort((a, b) => a.ext - b.ext).slice(0, 40)) drop(o); }
  // 现在的样子(世界坐标),再摔碎的时候用
  function now(o) { const p = o.body.translation(), q = o.body.rotation(); Q.set(q.x, q.y, q.z, q.w); const f = (v) => { V.set(v[0] - o.c[0], v[1] - o.c[1], v[2] - o.c[2]).applyQuaternion(Q); const a = [V.x + p.x, V.y + p.y, V.z + p.z]; V.set(v[3], v[4], v[5]).applyQuaternion(Q); return [...a, V.x, V.y, V.z, v[6], v[7]]; }; return o.tris.map((t) => ({ v: t.v.map(f), m: t.m, kind: t.kind })); }

  // ---- 人:走过去能把碎块踢开
  const man = world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(0, -50, 0)); world.createCollider(R.ColliderDesc.capsule(0.5, 0.3).setFriction(0.2), man);
  function blast(P, dir, r, f) { for (const o of live) { if (o.fixed) continue; const p = o.body.translation(), d = [p.x - P[0], p.y - P[1], p.z - P[2]], l = Math.hypot(...d); if (l > r + o.ext / 2) continue; const k = f * (1 - Math.min(1, l / (r + o.ext / 2))) * o.body.mass(), n = l || 1; o.body.applyImpulse({ x: (dir[0] * 0.8 + d[0] / n * 0.5) * k, y: (dir[1] * 0.5 + 0.5) * k, z: (dir[2] * 0.8 + d[2] / n * 0.5) * k }, true); o.body.applyTorqueImpulse({ x: (Math.random() - 0.5) * k * 0.12, y: (Math.random() - 0.5) * k * 0.12, z: (Math.random() - 0.5) * k * 0.12 }, true); } }
  /** 从眼睛看过去最近的碎块 */
  function pick(eyeAt, d, max) { const h = world.castRay(new R.Ray({ x: eyeAt[0], y: eyeAt[1], z: eyeAt[2] }, { x: d[0], y: d[1], z: d[2] }), max, true, undefined, undefined, undefined, man); const b = h?.collider.parent(); if (!b) return null; for (const o of live) if (o.body.handle === b.handle) return { o, d: h.timeOfImpact ?? h.toi }; return null; }

  // 树绕着树桩倒:越歪越快,枝干碰到地、碰到楼就停,弹一下
  const QH = new THREE.Quaternion();
  function topple(o, dt) {
    const h = o.hinge, was = h.a; h.t += dt; if (h.rest === undefined) { h.w += 1.5 * 9.8 / h.tall * Math.sin(h.a) * dt; h.a += h.w * dt; const turn = (p, a) => { QH.setFromAxisAngle(h.axis, a); return V.set(p[0] - h.at[0], p[1] - h.at[1], p[2] - h.at[2]).applyQuaternion(QH).toArray().map((v, k) => v + h.at[k]); };
      let hit = h.a > 1.75; if (!hit && h.a > 0.12) for (const p of h.pts) { const a = turn(p, was), b = turn(p, h.a), box = [0, 1, 2].map((k) => Math.min(a[k], b[k])).concat([0, 1, 2].map((k) => Math.max(a[k], b[k]))); if (Math.hypot(b[0] - h.at[0], b[2] - h.at[2]) < 1.2) continue; soup.query(box, (t) => { if (t.kind === 'ground' || t.kind === 'stone') hit = true; }); if (hit) { h.p = b; break; } } if (hit) { h.rest = h.a; h.hitAt = h.t; h.w0 = Math.min(3, h.w); const p = h.p || h.at; knocks.push({ o, dv: 2.5 + h.w * h.tall * 0.5, p: { x: p[0], y: p[1], z: p[2] } }); } }
    else { const s = h.t - h.hitAt; h.a = h.rest - 0.03 * h.w0 * Math.exp(-s * 4) * Math.abs(Math.sin(s * 9)); if (s > 1.3) { h.a = h.rest; o.asleep = 9; o.hinge = null; } }
    QH.setFromAxisAngle(h.axis, h.a); V.set(o.c[0] - h.at[0], o.c[1] - h.at[1], o.c[2] - h.at[2]).applyQuaternion(QH); o.body.setTranslation({ x: V.x + h.at[0], y: V.y + h.at[1], z: V.z + h.at[2] }, false); o.body.setRotation(QH, false); place(o);
  }
  const knocks = []; let moved = 0;
  function frame(dt, me) {
    knocks.length = 0; eye = [me.x, me.h, -me.y]; man.setNextKinematicTranslation({ x: me.x, y: me.h + 0.85, z: -me.y }); let moving = 0;
    STEP = live.size > 160 && moved > 60 ? 1 / 36 : 1 / 60; world.timestep = STEP;
    acc = Math.min(acc + dt, STEP * (moved > 60 ? 1.6 : 3.5));
    while (acc >= STEP) {
      acc -= STEP; let made = 0;
      for (const o of live) { if (o.fixed || o.body.isSleeping()) continue; if (o.ghost > 0 && (o.ghost -= STEP) <= 0) o.body.collider(0)?.setCollisionGroups(0xffffffff); const p = o.body.translation(); if (made < 6 || o.new) made += around(p, o.v); o.new = false; } for (const k of [...dirty]) { const [a, b, c] = k.split(',').map(Number); solid(a, b, c); }
      world.step();
      for (const o of [...live]) { if (o.fixed || o.body.isSleeping()) continue; const v = o.body.linvel(), dv = Math.hypot(v.x - o.v.x, v.y - o.v.y + 13 * STEP, v.z - o.v.z); if (dv > 1.3) knocks.push({ o, dv, p: o.body.translation() }); o.v = v;
        if (o.block) { if (dv > 1.6 && !o.down) { o.down = 1e-6; o.body.collider(0).setCollisionGroups(ALL); o.body.setLinearDamping(0.5); o.body.setAngularDamping(1.6); } if (o.down) { const s = Math.hypot(v.x, v.y, v.z); o.down += STEP; o.still = s < 0.9 ? o.still + STEP : 0; if (o.still > 0.35 || (o.down > 4 && s < 2.2) || o.down > 9) { place(o); o.fixed = true; o.asleep = 9; o.body.setBodyType(R.RigidBodyType.Fixed, false); } } } if (o.body.translation().y < -12) drop(o); }
    }
    for (const o of [...live]) if (o.hinge) { topple(o, dt); moving++; } else if (!o.fixed && !o.body.isSleeping()) { place(o); moving++; }
    moved = moving; return { moving, knocks };
  }
  return { batch, prime, spawn, drop, leave, unprop, release, room(n) { extra = n; }, frame, changed, blast, pick, now, live, group, world, clear() { for (const o of [...live]) drop(o); for (const q of props) world.removeRigidBody(q.body); props.clear(); for (const c of tiles.values()) if (c) world.removeCollider(c, false); tiles.clear(); dirty.clear(); }, close() { this.clear(); group.removeFromParent(); for (const b of batches.values()) b.mesh.dispose(); world.free(); } };
}
