// 天光:人周围一百来米切成 1.5 米的小格,每格记着天空从哪些方向照得进来,再记太阳照亮的地方往四周反弹多少。
// 做法是从天上几十个方向各拍一张深度图,一帧拍一张,拍完一轮换上去。楼塌了、墙破了,重拍一轮就对了。
import * as THREE from 'three';

const NX = 72, NY = 32, STEP = 1.5, LOW = -3.5;

export function createSkylight({ renderer, scene, lights, me, hi, draw, pass, U, SHADOW }) {
  const DIRS = hi ? 40 : 24, SIZE = hi ? 768 : 512, vol = () => { const t = new THREE.WebGL3DRenderTarget(NX, NX, NY, { type: THREE.HalfFloatType, depthBuffer: false, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter }); t.texture.wrapS = t.texture.wrapT = t.texture.wrapR = THREE.ClampToEdgeWrapping; return t; };
  const A = [vol(), vol()], S = [vol(), vol()], shot = new THREE.WebGLRenderTarget(SIZE, SIZE, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthTexture: new THREE.DepthTexture(SIZE, SIZE, THREE.UnsignedIntType) });
  const cam = new THREE.OrthographicCamera(-80, 80, 80, -80, 1, 320), flat = new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide });
  // 均匀铺在半球上的方向
  const dirs = Array.from({ length: DIRS }, (_, i) => { const y = 0.04 + 0.96 * (i + 0.5) / DIRS, a = i * 2.39996, r = Math.sqrt(1 - y * y); return new THREE.Vector3(r * Math.cos(a), y, r * Math.sin(a)); }), order = dirs.map((_, i) => (i * 17) % DIRS);
  const own = { uO: { value: new THREE.Vector3() }, uLayer: { value: 0 } }, AT = `varying vec2 vUv;uniform vec3 uO;uniform float uLayer;vec3 probe(){return uO+vec3(vUv.x*${(NX * STEP).toFixed(1)},(uLayer+.5)*${STEP.toFixed(2)},vUv.y*${(NX * STEP).toFixed(1)});}`;
  const addM = pass(`${AT}uniform sampler2D tShot;uniform mat4 uM;uniform vec3 uDir;void main(){vec4 c=uM*vec4(probe(),1.);vec3 p=c.xyz*.5+.5;float v=step(p.z-.0012,texture2D(tShot,p.xy).x);gl_FragColor=vec4(uDir,1.)*v/${DIRS}.;}`, { ...own, tShot: { value: shot.depthTexture }, uM: { value: new THREE.Matrix4() }, uDir: { value: new THREE.Vector3() } }, { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor, transparent: true });
  const sunM = pass(`${SHADOW}${AT}void main(){vec3 p=probe();float s=0.;for(int i=0;i<8;i++){vec3 o=vec3(float(i&1),float((i>>1)&1),float((i>>2)&1))-.5;s+=sunAt(p+o*.8);}gl_FragColor=vec4(s/8.);}`, { ...own, tSun: U.tSun, uSunM: U.uSunM });
  const spreadM = pass(`varying vec2 vUv;uniform highp sampler3D tVol,tSkyV;uniform float uLayer;void main(){vec3 e=1./vec3(${NX}.,${NX}.,${NY}.),u=vec3(vUv,(uLayer+.5)*e.z);float s=0.,w=0.;for(int z=-1;z<=1;z++)for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){vec3 o=vec3(float(x),float(y),float(z));float q=exp(-dot(o,o)*.42);s+=texture(tVol,u+o*e*1.7).r*q;w+=q;}gl_FragColor=vec4(s/w);}`, { tVol: { value: null }, tSkyV: { value: null }, uLayer: own.uLayer });
  const uniforms = { cSky: { value: A[0].texture }, cSkyOld: { value: A[1].texture }, cSun: { value: S[0].texture }, cO: { value: new THREE.Vector3() }, cOold: { value: new THREE.Vector3() }, cMix: { value: 1 }, cOn: { value: 0 }, cSunC: { value: new THREE.Color() } };
  let front = 0, n = -1, need = true, wait = 0, odd = false, cx = 1e9, cz = 1e9; const base = new THREE.Vector3(), hidden = [], pv = new THREE.Matrix4();
  const slices = (mat, t) => { for (let i = 0; i < NY; i++) { own.uLayer.value = i; draw(mat, null, t, i); } };
  function wipe(t) { const c = renderer.getClearColor(new THREE.Color()), a = renderer.getClearAlpha(); renderer.setClearColor(0, 0); for (let i = 0; i < NY; i++) { renderer.setRenderTarget(t, i); renderer.clear(true, false, false); } renderer.setClearColor(c, a); }

  const skip = (o, leaves) => { const m = o.material; if (!m || Array.isArray(m)) return !!m; if (o.isSprite || o.isPoints || o.isLine) return true; const s = m.name || ''; return m.transparent || m.isShaderMaterial || /glass|^sky|water/.test(s) || (leaves && /leaf|flower|azalea|grass/.test(s)); };
  function shoot(i) {
    const d = dirs[order[i]], c = base.clone().add(new THREE.Vector3(NX * STEP / 2, 10, NX * STEP / 2)); cam.position.copy(c).addScaledVector(d, 160); cam.up.set(0, Math.abs(d.y) > 0.95 ? 0 : 1, Math.abs(d.y) > 0.95 ? 1 : 0); cam.lookAt(c); cam.updateMatrixWorld();
    hidden.length = 0; scene.traverseVisible((o) => { if ((o.isMesh || o.isSprite || o.isPoints || o.isLine) && (skip(o, i % 2) || o.userData.person || (o.geometry.boundingSphere?.radius < 0.45 && !o.isInstancedMesh && !o.isBatchedMesh))) hidden.push(o); }); const lay = hidden.map((o) => o.layers.mask); hidden.forEach((o) => { o.layers.mask = 0; });
    const bg = scene.background, om = scene.overrideMaterial, sm = renderer.shadowMap.needsUpdate, au = renderer.autoClear; scene.background = null; scene.overrideMaterial = flat; renderer.shadowMap.needsUpdate = false; renderer.autoClear = true; renderer.setRenderTarget(shot); renderer.render(scene, cam); scene.background = bg; scene.overrideMaterial = om; renderer.shadowMap.needsUpdate = sm; renderer.autoClear = au; hidden.forEach((o, k) => { o.layers.mask = lay[k]; });
    pv.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); addM.uniforms.uM.value.copy(pv); addM.uniforms.uDir.value.copy(d); own.uO.value.copy(base); const back = A[1 - front]; if (!i) wipe(back); const a2 = renderer.autoClear; renderer.autoClear = false; slices(addM, back); renderer.autoClear = a2;
  }
  function finish() {
    const back = 1 - front; if (U.tSun.value) { const au = renderer.autoClear; renderer.autoClear = false; slices(sunM, S[0]); spreadM.uniforms.tVol.value = S[0].texture; slices(spreadM, S[1]); spreadM.uniforms.tVol.value = S[1].texture; slices(spreadM, S[0]); renderer.autoClear = au; }
    uniforms.cSkyOld.value = A[front].texture; uniforms.cOold.value.copy(uniforms.cO.value); front = back; uniforms.cSky.value = A[front].texture; uniforms.cO.value.copy(base); uniforms.cMix.value = uniforms.cOn.value ? 0 : 1; uniforms.cOn.value = 1;
  }
  return { uniforms, size: [NX * STEP, NY * STEP], stale() { need = true; wait = 0.7; },
    frame(dt) {
      uniforms.cSunC.value.copy(lights.sun.color).multiplyScalar(lights.sun.intensity * (lights.sun.visible ? 1 : 0)); uniforms.cMix.value = Math.min(1, uniforms.cMix.value + dt * 2.2); wait -= dt;
      if (n < 0) { if (Math.hypot(me.x - cx, -me.y - cz) > 16) need = true; if (!need || wait > 0 || uniforms.cMix.value < 1) return; need = false; cx = me.x; cz = -me.y; base.set(Math.round(cx / 6) * 6 - NX * STEP / 2, LOW, Math.round(cz / 6) * 6 - NX * STEP / 2); n = 0; }
      if (uniforms.cOn.value && (odd = !odd)) return; const per = uniforms.cOn.value ? 1 : 4; for (let i = 0; i < per && n < DIRS; i++) shoot(n++); if (n >= DIRS) { finish(); n = -1; }
    },
    close() { for (const t of [...A, ...S, shot]) t.dispose(); shot.depthTexture.dispose(); for (const m of [addM, sunM, spreadM, flat]) m.dispose(); } };
}
