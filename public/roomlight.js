// 室内光照。tools/bake-light.mjs 离线算好每间屋里的天光和灯光,这里把几栋楼拼进一张三维贴图,画的时候查三次表。
// 不加画面步骤、不用重算,屋外的像素只多做几次比大小。
import * as THREE from 'three';

const MOST = 4, U = { rlMap: { value: null }, rlN: { value: 0 }, rlA: { value: Array.from({ length: MOST }, () => new THREE.Vector4()) }, rlB: { value: Array.from({ length: MOST }, () => new THREE.Vector4(1, 1, 1, 1)) }, rlD: { value: new THREE.Vector3(1, 1, 1) }, rlIn: { value: 0 }, rlDay: { value: new THREE.Color() }, rlLamp: { value: new THREE.Color() } };
const DAY = new THREE.Color(1.0, 0.985, 0.95).multiplyScalar(4.2), LAMP = new THREE.Color(1.0, 0.965, 0.9).multiplyScalar(1.8);

const HEAD = `
uniform highp sampler3D rlMap;uniform int rlN;uniform vec4 rlA[${MOST}],rlB[${MOST}];uniform vec3 rlD,rlDay,rlLamp;uniform float rlIn;
vec4 rlAt(vec3 c,float top,float half_){return texture(rlMap,vec3(c.x,c.z,clamp(c.y,.5,half_-.5)+top)/rlD);}
int rlWhich(vec3 w){for(int i=0;i<${MOST};i++){if(i>=rlN)break;vec3 u=w-rlA[i].xyz;if(all(greaterThan(u,vec3(0.)))&&all(lessThan(u,rlB[i].xyz)))return i;}return -1;}
`;
const BODY = `
if(rlN>0){vec3 rW=cameraPosition-transpose(mat3(viewMatrix))*vViewPosition;int ri=rlWhich(rW);if(ri>=0){
vec3 rN=normalize(transpose(mat3(viewMatrix))*geometryNormal),st=vec3(${[0.4, 0.35, 0.4].map((v) => v.toFixed(2)).join(',')});float ny=rlB[ri].w,top=rlA[ri].w;vec3 c=(rW+rN*.38-rlA[ri].xyz)/st;
float k=1.-mix(smoothstep(.3,.55,rlAt(c,top+ny*2.,ny).a),smoothstep(.8,.95,rlAt(c,top+ny*2.,ny).a),rlIn);if(k>0.){vec4 d=rlAt(c,top,ny);float e=d.a*d.a*2.;vec4 l=rlAt(c,top+ny,ny);float f=l.a*l.a*2.;vec3 dv=d.rgb*2.-1.,lv=l.rgb*2.-1.;
vec3 room=3.1416*(rlDay*e*max(1.+2.*dot(dv,rN),.34)+rlLamp*f*max(1.+2.*dot(lv,rN),.34));
#ifdef RE_IndirectDiffuse
{float rL=max(dot(room,vec3(.33)),1e-3);room*=clamp(pow(rL/1.5,-.42),.6,3.4);}irradiance=mix(irradiance,room,k);
#endif
#if defined(RE_IndirectSpecular)&&defined(USE_ENVMAP)
vec3 rR=reflect(-normalize(cameraPosition-rW),rN);vec3 q=(rW+rN*.3+rR*.9-rlA[ri].xyz)/st;vec4 a=rlAt(q,top,ny),b=rlAt(q,top+ny,ny);
radiance=mix(radiance,rlDay*a.a*a.a*2.*max(1.+1.4*dot(a.rgb*2.-1.,rR),.1)+rlLamp*b.a*b.a*2.*max(1.+1.4*dot(b.rgb*2.-1.,rR),.1),k);
#endif
}}}
`;

const lit = new WeakSet();
/** 让一种材质认得室内光照 */
export function roomLit(m) {
  if (!m.isMeshStandardMaterial || lit.has(m)) return; lit.add(m); const was = m.onBeforeCompile, key = m.customProgramCacheKey();
  m.onBeforeCompile = (s, r) => { was.call(m, s, r); Object.assign(s.uniforms, U); s.fragmentShader = s.fragmentShader.replace('#include <clipping_planes_pars_fragment>', `#include <clipping_planes_pars_fragment>\n${HEAD}`).replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>\n${BODY}`); };
  m.customProgramCacheKey = () => `${key}|屋里`;
}

/** 树叶伸进屋里的部分不画:外面的树冠模型比真树大,会穿墙 */
export function leafOut(m) {
  if (lit.has(m)) return; lit.add(m); const was = m.onBeforeCompile, key = m.customProgramCacheKey();
  m.onBeforeCompile = (s, r) => { was.call(m, s, r); Object.assign(s.uniforms, U); s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\nvarying float rlCut;${HEAD}`).replace('#include <project_vertex>', `#include <project_vertex>
rlCut=0.;if(rlN>0){vec4 q=vec4(transformed,1.);
#ifdef USE_INSTANCING
q=instanceMatrix*q;
#endif
vec3 w=(modelMatrix*q).xyz;int i=rlWhich(w);if(i>=0&&rlAt((w-rlA[i].xyz)/vec3(.4,.35,.4),rlA[i].w+rlB[i].w*2.,rlB[i].w).a<.6)rlCut=1.;}`); s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float rlCut;').replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nif(rlCut>.001)discard;'); };
  m.customProgramCacheKey = () => `${key}|不进屋`;
}
/** 改过的楼里,一模一样的零件(窗框、栏杆柱)合成实例,几百次绘制变成几次 */
export function compact(root) {
  root.updateMatrixWorld(true); const groups = new Map(), p = new THREE.Vector3();
  root.traverse((o) => { if (!o.isMesh || o.isInstancedMesh || o.children.length || Array.isArray(o.material) || /^(near|soft)/.test(o.name) || /^(near|soft)/.test(o.parent?.name || '')) return; p.setFromMatrixPosition(o.matrixWorld); const k = `${o.geometry.uuid}|${o.material.uuid}|${Math.floor(p.x / 24)}|${Math.floor(p.z / 24)}`; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(o); });
  for (const l of groups.values()) { if (l.length < 3) continue; const f = l[0], m = new THREE.InstancedMesh(f.geometry, f.material, l.length); m.name = f.name; m.userData.nodes = []; l.forEach((o, i) => { m.setMatrixAt(i, o.matrixWorld); o.removeFromParent(); }); m.castShadow = f.castShadow; m.receiveShadow = f.receiveShadow; m.computeBoundingSphere(); root.add(m); }
}

export function createRooms({ scene }) {
  const on = new Map(), raw = new Map(), base = scene.environmentIntensity || 1; let data = []; const indoors = (x, y, z) => { for (const { e, a } of data) { const [nx, ny, nz] = e.dim, i = Math.floor((x - e.org[0]) / e.step[0]), j = Math.floor((y - e.org[1]) / e.step[1]), k = Math.floor((z - e.org[2]) / e.step[2]); if (i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz) continue; return a[(i + nx * (k + nz * (j + ny * 2))) * 4 + 3] < 128; } return false; };
  let index = null, tex = null, turn = 0, small = [], seek = 0, tick = 0; const boxes = new WeakMap();
  const list = () => (index ??= fetch('/light/index.json').then((r) => (r.ok ? r.json() : {})).catch(() => ({})));
  async function sync() {
    const me = ++turn, idx = await list(), use = [...on.keys()].map((sha) => [sha, idx[sha] || Object.values(idx).find((e) => e.lo === sha)]).filter(([, e]) => e).slice(0, MOST);
    const got = await Promise.all(use.map(async ([, e]) => { const k = Object.keys(idx).find((s) => idx[s] === e); if (!raw.has(k)) raw.set(k, fetch(`/light/${k}.bin`).then(async (r) => new Uint8Array(await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()))); return { e, a: await raw.get(k) }; })).catch((e) => { console.warn('室内光照没下来', e.message); return []; }); if (me !== turn) return;
    tex?.dispose(); tex = null; data = []; U.rlN.value = 0; if (!got.length) return;
    const W = Math.max(...got.map((g) => g.e.dim[0])), H = Math.max(...got.map((g) => g.e.dim[2])), D = got.reduce((s, g) => s + g.e.dim[1] * 3, 0), all = new Uint8Array(W * H * D * 4); let z = 0;
    got.forEach(({ e, a }, i) => { const [nx, ny, nz] = e.dim; for (let y = 0; y < ny * 3; y++) for (let r = 0; r < nz; r++) all.set(a.subarray((y * nz + r) * nx * 4, (y * nz + r + 1) * nx * 4), ((z + y) * H + r) * W * 4); U.rlA.value[i].set(...e.org, z); U.rlB.value[i].set(nx * e.step[0], ny * e.step[1], nz * e.step[2], ny); z += ny * 3; }); data = got;
    tex = new THREE.Data3DTexture(all, W, H, D); tex.format = THREE.RGBAFormat; tex.type = THREE.UnsignedByteType; tex.minFilter = tex.magFilter = THREE.LinearFilter; tex.unpackAlignment = 1; tex.needsUpdate = true; U.rlMap.value = tex; U.rlD.value.set(W, H, D); U.rlN.value = got.length;
  }
  const empty = new THREE.Data3DTexture(new Uint8Array(4), 1, 1, 1); empty.needsUpdate = true; U.rlMap.value = empty;
  return { U, DAY, LAMP,
    show(sha) { on.set(sha, (on.get(sha) || 0) + 1); sync(); }, hide(sha) { const n = (on.get(sha) || 1) - 1; if (n) on.set(sha, n); else on.delete(sha); sync(); },
    frame(me, dt = 0.016) {
      // 桌椅这类小件:四十米内、差不多同一层才画
      if ((seek -= dt) < 0) { seek = 2.5; small = []; scene.traverse((o) => { if (/^near(soft)?_/.test(o.name) && !/^near(soft)?_/.test(o.parent?.name || '')) small.push({ o, box: boxes.get(o) || boxes.set(o, new THREE.Box3().setFromObject(o)).get(o) }); }); }
      if (me && (tick -= dt) < 0) { tick = 0.25; const x = me.x, z = -me.y, y = (me.h || 0) + 1.6; for (const { o, box: q } of small) o.visible = Math.hypot(Math.max(q.min.x - x, 0, x - q.max.x), Math.max(q.min.z - z, 0, z - q.max.z)) < 40 && y > q.min.y - 2.4 && y < q.max.y + 3.5; }
      const inside = me && indoors(me.x, (me.h || 0) + 1.5, -me.y) ? 1 : 0; U.rlIn.value += (inside - U.rlIn.value) * Math.min(1, dt * 12);
      U.rlDay.value.copy(DAY).multiplyScalar(scene.environmentIntensity / base); U.rlLamp.value.copy(LAMP); } }; // 天黑了窗外没光,灯还亮着
}
