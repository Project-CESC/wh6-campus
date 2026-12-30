// 灰、碎渣、火花、玻璃碴。
import * as THREE from 'three';

function puff() { // 一团灰的样子:边缘是翻卷的絮
  const n = 128, d = new Uint8Array(n * n * 4), h = (x, y, s) => { let q = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(s, 1442695041); q = Math.imul(q ^ (q >>> 13), 1274126177); return ((q ^ (q >>> 16)) >>> 0) / 4294967296; }, ns = (x, y, s) => { const i = Math.floor(x), j = Math.floor(y); let a = x - i, b = y - j; a = a * a * (3 - 2 * a); b = b * b * (3 - 2 * b); const m = h(i, j, s) + (h(i + 1, j, s) - h(i, j, s)) * a, k = h(i, j + 1, s) + (h(i + 1, j + 1, s) - h(i, j + 1, s)) * a; return m + (k - m) * b; };
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const u = x / n * 2 - 1, v = y / n * 2 - 1; let f = 0, a = 0.5; for (let o = 0; o < 5; o++) { f += a * ns(u * 2.4 * 2 ** o + 9, v * 2.4 * 2 ** o + 9, o + 3); a *= 0.5; } const r = Math.hypot(u, v) + (f - 0.5) * 0.75, q = Math.max(0, 1 - r); d.set([f * 255, q * 255, Math.min(1, q * 2.2) * 255, 255], (y * n + x) * 4); }
  const t = new THREE.DataTexture(d, n, n); t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true; return t;
}

export function createFx({ scene, camera, lights, nav, hi, mats }) {
  const group = new THREE.Group(); group.name = 'smashfx'; scene.add(group);
  // ---------------------------------------------------- 灰
  const N = hi ? 1100 : 320, quad = new THREE.InstancedBufferGeometry(); quad.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3)); quad.setIndex([0, 1, 2, 0, 2, 3]);
  const A = new THREE.InstancedBufferAttribute(new Float32Array(N * 4), 4), B = new THREE.InstancedBufferAttribute(new Float32Array(N * 4), 4), C = new THREE.InstancedBufferAttribute(new Float32Array(N * 3), 3); for (const [k, a] of [['a', A], ['b', B], ['c', C]]) { a.setUsage(THREE.DynamicDrawUsage); quad.setAttribute(k, a); } quad.instanceCount = 0;
  const uniforms = { map: { value: puff() }, sun: { value: new THREE.Vector3() }, sunc: { value: new THREE.Color() }, amb: { value: new THREE.Color(0.5, 0.55, 0.62) }, depth: { value: null }, size: { value: new THREE.Vector2(1, 1) }, near: { value: 0.1 }, far: { value: 1200 } };
  const dustMat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms, defines: {}, vertexShader: `attribute vec4 a,b;attribute vec3 c;varying vec2 q;varying float o,e,z;varying vec3 col;varying vec3 nx;void main(){vec4 m=viewMatrix*vec4(a.xyz,1.);float s=sin(b.x),k=cos(b.x);vec2 p=vec2(position.x*k-position.y*s,position.x*s+position.y*k)*a.w;q=position.xy*.5+.5;o=b.y;e=b.z;col=c;nx=vec3(position.xy,.6);m.xy+=p;z=-m.z;gl_Position=projectionMatrix*m;}`,
    fragmentShader: `uniform sampler2D map;uniform vec3 sun,sunc,amb;uniform float near,far;uniform vec2 size;
#ifdef SOFT
uniform sampler2D depth;
#endif
varying vec2 q;varying float o,e,z;varying vec3 col,nx;void main(){vec4 t=texture2D(map,q);float f=smoothstep(e*.62,e*.62+.34,t.g+(t.r-.5)*.5*e)*t.b*o;
#ifdef SOFT
float d=texture2D(depth,gl_FragCoord.xy/size).x;float w=near*far/(far-d*(far-near));f*=clamp((w-z)*1.6,0.,1.);
#endif
f*=smoothstep(.15,.9,z);if(f<.004)discard;vec3 l=normalize(nx+vec3((t.r-.5)*1.2));float g=clamp(dot(l,sun)*.5+.55,0.,1.);gl_FragColor=vec4(col*(amb+sunc*g*g)*(.72+.45*t.r),f);
#include <tonemapping_fragment>
#include <colorspace_fragment>
}` });
  const dust = new THREE.Mesh(quad, dustMat); dust.frustumCulled = false; dust.renderOrder = 20; group.add(dust); const P = []; // {x,y,z, vx,vy,vz, s0,s1, t,life, r,w, o, c}
  const TONE = { core_brick: [0.72, 0.50, 0.40], brick: [0.74, 0.55, 0.46], core_soil: [0.50, 0.41, 0.31], ground: [0.62, 0.55, 0.46], glass: [0.8, 0.84, 0.86], wood: [0.66, 0.54, 0.40] }, tone = (k) => TONE[k] || [0.80, 0.78, 0.74];
  function smoke(at, dir, { n = 10, kind = '', size = 0.5, speed = 2, life = 2.6, thick = 0.5, spread = 0.7, drag = 2.6 } = {}) { const c = tone(kind); for (let i = 0; i < n; i++) { if (P.length >= N) P.shift(); const u = Math.random() * 2 - 1, a = Math.random() * 6.28, w = Math.sqrt(1 - u * u), k = speed * (0.25 + Math.random()), g = 0.92 + Math.random() * 0.14; P.push({ x: at[0] + u * size * 0.4, y: at[1] + w * Math.sin(a) * size * 0.4, z: at[2] + w * Math.cos(a) * size * 0.4, vx: (dir[0] + u * spread) * k, vy: (dir[1] + w * Math.sin(a) * spread) * k + 0.15, vz: (dir[2] + w * Math.cos(a) * spread) * k, s0: size * (0.25 + Math.random() * 0.35), s1: size * (1.3 + Math.random() * 1.5), g: drag, t: 0, life: life * (0.6 + Math.random() * 0.8), r: Math.random() * 6.28, w: (Math.random() - 0.5) * 0.7, o: thick * (0.6 + Math.random() * 0.5), c: [c[0] * g, c[1] * g, c[2] * g] }); } }

  // ---------------------------------------------------- 碎渣和玻璃碴:一颗颗按抛物线飞,落地弹两下就停在那
  const lump = new THREE.IcosahedronGeometry(1, 0), pa = lump.attributes.position; for (let i = 0; i < pa.count; i++) { const k = 0.72 + 0.5 * Math.abs(Math.sin(pa.getX(i) * 12.9 + pa.getY(i) * 78.2 + pa.getZ(i) * 37.7)); pa.setXYZ(i, pa.getX(i) * k, pa.getY(i) * k * 0.8, pa.getZ(i) * k); } lump.computeVertexNormals();
  const chip = new THREE.BufferGeometry(); chip.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, 0, -0.4, 0.6, 0, -0.1, -0.1, 0, 0.6]), 3)); chip.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(6), 2)); chip.computeVertexNormals();
  function grains(geo, mat, max) {
    const im = new THREE.InstancedMesh(geo, mat, max); im.count = 0; im.frustumCulled = false; im.castShadow = false; im.receiveShadow = true; im.setColorAt(0, new THREE.Color(1, 1, 1)); group.add(im); const L = [], M = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(), V = new THREE.Vector3(), Z = new THREE.Vector3(), K = new THREE.Color(); let head = 0;
    const put = (g, i) => { M.compose(V.set(g.x, g.y, g.z), Q.setFromEuler(E.set(g.a, g.b, g.c)), Z.setScalar(g.s)); im.setMatrixAt(i, M); };
    return { im, add(at, v, s, c) { const i = L.length < max ? L.length : head++ % max, g = { x: at[0], y: at[1], z: at[2], vx: v[0], vy: v[1], vz: v[2], s, a: Math.random() * 6, b: Math.random() * 6, c: Math.random() * 6, w: 6 + Math.random() * 16, on: true, n: 0 }; L[i] = g; im.count = L.length; im.setColorAt(i, K.setRGB(...c)); im.instanceColor.needsUpdate = true; put(g, i); im.instanceMatrix.needsUpdate = true; },
      frame(dt) { let any = false; for (let i = 0; i < L.length; i++) { const g = L[i]; if (!g.on) continue; any = true; g.vy -= 12 * dt; g.x += g.vx * dt; g.y += g.vy * dt; g.z += g.vz * dt; g.a += g.w * dt; g.c += g.w * 0.7 * dt; if (g.vy < 0) { const f = nav.surface(g.x, -g.z, g.y - 0.25).z + g.s * 0.4; if (g.y < f) { g.y = f; if (g.n++ > 2 || g.vy > -0.7) { g.on = false; g.a = geo === chip ? 0 : g.a; g.c = geo === chip ? 0 : g.c; } else { g.vy *= -0.32; g.vx *= 0.55; g.vz *= 0.55; g.w *= 0.5; } } } put(g, i); } if (any) im.instanceMatrix.needsUpdate = true; }, clear() { L.length = 0; head = 0; im.count = 0; } };
  }
  const gritMat = new THREE.MeshStandardMaterial({ name: 'core_grit', roughness: 0.95 }), glassMat = new THREE.MeshStandardMaterial({ name: 'core_shard', color: 0xcfe4e0, metalness: 0.2, roughness: 0.05, transparent: true, opacity: 0.55, side: THREE.DoubleSide, envMapIntensity: 2 });
  const grit = grains(lump, gritMat, hi ? 1500 : 500), shard = grains(chip, glassMat, hi ? 900 : 300);
  const ball = (r) => { const u = Math.random() * 2 - 1, a = Math.random() * 6.283, w = Math.sqrt(1 - u * u), k = r * (0.3 + Math.random()); return [w * Math.cos(a) * k, u * k, w * Math.sin(a) * k]; };
  function gravel(at, dir, n, kind, speed) { const c = tone(kind); for (let i = 0; i < n; i++) { const b = ball(speed * 0.55), k = speed * (0.3 + Math.random() * 0.9), g = 0.55 + Math.random() * 0.55, e = ball(0.16); grit.add([at[0] + e[0], at[1] + e[1], at[2] + e[2]], [dir[0] * k + b[0], dir[1] * k + b[1] + 1.2, dir[2] * k + b[2]], 0.006 + Math.random() ** 3 * 0.034, c.map((v) => v * g)); } }
  function glass(points, dir, speed) { const skip = Math.max(1, points.length / 420); for (let i = 0; i < points.length; i += skip) { const b = ball(speed * 0.4), k = speed * Math.random(); shard.add(points[Math.floor(i)], [dir[0] * k + b[0], dir[1] * k + b[1], dir[2] * k + b[2]], 0.02 + Math.random() ** 2 * 0.075, [1, 1, 1]); } }

  // ---------------------------------------------------- 火花
  const SN = 260, sp = new Float32Array(SN * 6), sc = new Float32Array(SN * 6), sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(sp, 3).setUsage(THREE.DynamicDrawUsage)); sg.setAttribute('color', new THREE.BufferAttribute(sc, 3).setUsage(THREE.DynamicDrawUsage)); const sparksMesh = new THREE.LineSegments(sg, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: true })); sparksMesh.frustumCulled = false; group.add(sparksMesh); const F = [];
  const flash = new THREE.PointLight(0xffb060, 0, 6, 2); group.add(flash);
  function sparks(at, dir, n, speed) { for (let i = 0; i < n; i++) { if (F.length >= SN) F.shift(); const b = ball(speed * 0.6), k = speed * (0.3 + Math.random()); F.push({ x: at[0], y: at[1], z: at[2], vx: dir[0] * k + b[0], vy: dir[1] * k + b[1] + 1.5, vz: dir[2] * k + b[2], t: 0, life: 0.25 + Math.random() * 0.6 }); } flash.position.set(at[0] + dir[0] * 0.3, at[1] + dir[1] * 0.3, at[2] + dir[2] * 0.3); flash.intensity = 16; }

  function frame(dt) {
    uniforms.sun.value.copy(lights.dir).transformDirection(camera.matrixWorldInverse); uniforms.sunc.value.copy(lights.sun.color).multiplyScalar(lights.sun.intensity * 0.2);
    let n = 0; for (let i = P.length - 1; i >= 0; i--) { const p = P[i]; p.t += dt; if (p.t >= p.life) { P.splice(i, 1); continue; } const d = Math.exp(-p.g * dt); p.vx *= d; p.vy = p.vy * d + 0.02 * dt; p.vz *= d; p.x += (p.vx + 0.12) * dt; p.y += p.vy * dt; p.z += p.vz * dt; p.r += p.w * dt * d; }
    const e = camera.position; P.sort((a, b) => (b.x - e.x) ** 2 + (b.y - e.y) ** 2 + (b.z - e.z) ** 2 - (a.x - e.x) ** 2 - (a.y - e.y) ** 2 - (a.z - e.z) ** 2);
    for (const p of P) { const k = p.t / p.life, q = 1 - Math.exp(-k * 4.5); A.setXYZW(n, p.x, p.y, p.z, p.s0 + (p.s1 - p.s0) * q); B.setXYZW(n, p.r, p.o * Math.min(1, p.t * 14) * (1 - k) ** 1.4, 0.25 + k * 0.75, 0); C.setXYZ(n, ...p.c); n++; } quad.instanceCount = n; dust.visible = n > 0; A.needsUpdate = B.needsUpdate = C.needsUpdate = true;
    grit.frame(dt); shard.frame(dt);
    sp.fill(0); for (let i = F.length - 1; i >= 0; i--) { const f = F[i]; f.t += dt; if (f.t > f.life) { F.splice(i, 1); continue; } f.vy -= 10 * dt; f.x += f.vx * dt; f.y += f.vy * dt; f.z += f.vz * dt; const fl = f.vy < 0 && f.y < nav.surface(f.x, -f.z, f.y).z; if (fl) { f.vy *= -0.4; f.vx *= 0.6; f.vz *= 0.6; } } F.forEach((f, i) => { const k = 1 - f.t / f.life, l = 0.018; sp.set([f.x, f.y, f.z, f.x - f.vx * l, f.y - f.vy * l, f.z - f.vz * l], i * 6); sc.set([9 * k, 4.6 * k * k, 1.3 * k ** 3, 1.5 * k, 0.4 * k, 0], i * 6); }); sg.setDrawRange(0, F.length * 2); sparksMesh.visible = F.length > 0; if (F.length) { sg.attributes.position.needsUpdate = true; sg.attributes.color.needsUpdate = true; } flash.intensity *= Math.exp(-dt * 22);
  }
  void mats; return { group, smoke, gravel, glass, sparks, frame, soft(tex, w, h, cam) { uniforms.depth.value = tex; if (cam) { uniforms.near.value = cam.near; uniforms.far.value = cam.far; } uniforms.size.value.set(w, h); if (!!tex !== 'SOFT' in dustMat.defines) { if (tex) dustMat.defines.SOFT = 1; else delete dustMat.defines.SOFT; dustMat.needsUpdate = true; } }, dust, clear() { P.length = F.length = 0; grit.clear(); shard.clear(); }, close() { group.removeFromParent(); } };
}
