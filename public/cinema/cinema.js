// 电影画面。世界的 look 里写 cinema: true 才加载,离开时原样放回。
// 一帧:场景画进高动态缓冲 → 半分辨率算环境遮蔽、接触阴影、体积光 → 合成 → 灰尘 → 泛光、自动曝光 → 调色出图。
// 天空照得到哪、照不到哪(sky.js)是现算的,墙上砸个洞,光就从洞里进来。
import * as THREE from 'three';
import { createSkylight } from './sky.js';
import { createSkin } from './skin.js';

const VERT = 'varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}';
const VIEW = `uniform mat4 uInvP;uniform sampler2D tDepth;
float raw(vec2 u){return texture2D(tDepth,u).x;}
vec3 vpos(vec2 u,float d){vec4 p=uInvP*vec4(vec3(u,d)*2.-1.,1.);return p.xyz/p.w;}
vec3 vpos(vec2 u){return vpos(u,raw(u));}
float tile(vec2 f){vec2 p=mod(floor(f),4.);float x=p.x,y=p.y;return fract((mod(x*2.+y*3.+floor(y*.5)*1.,4.)*4.+mod(x+y*2.+floor(x*.5),4.)+.5)/16.);}`;
const SHADOW = `uniform highp sampler2DShadow tSun;uniform mat4 uSunM;
float sunAt(vec3 w){vec4 c=uSunM*vec4(w,1.);vec3 p=c.xyz/c.w;if(any(lessThan(p,vec3(.002)))||any(greaterThan(p,vec3(.998))))return 1.;return texture(tSun,vec3(p.xy,p.z-.0006));}`;

export async function createCinema({ renderer, scene, camera, lights, me, hi, look }) {
  const cam2 = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
  const quad = new THREE.Mesh(geo); quad.frustumCulled = false; const stage = new THREE.Scene(); stage.add(quad);
  const pass = (frag, uniforms, extra = {}) => new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false, toneMapped: false, ...extra });
  const draw = (mat, to, vol, layer) => { quad.material = mat; renderer.setRenderTarget(vol || to, layer || 0); renderer.render(stage, cam2); };
  const target = (w, h, o = {}) => new THREE.WebGLRenderTarget(Math.max(1, w | 0), Math.max(1, h | 0), { type: THREE.HalfFloatType, depthBuffer: false, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter, ...o });

  const U = { tDepth: { value: null }, uInvP: { value: camera.projectionMatrixInverse }, uP: { value: camera.projectionMatrix }, uCam: { value: camera.matrixWorld }, tSun: { value: null }, uSunM: { value: lights.sun.shadow.matrix }, uSunV: { value: new THREE.Vector3() }, uSunW: { value: lights.dir }, uSunC: { value: new THREE.Color() }, uSize: { value: new THREE.Vector2() }, uTime: { value: 0 } };
  const sky = createSkylight({ renderer, scene, lights, me, hi, draw, pass, U, SHADOW });
  const skin = createSkin({ scene, sky, hi });

  // ---- 环境遮蔽(r)和接触阴影(g)
  const aoM = pass(`${VIEW}varying vec2 vUv;uniform mat4 uP;uniform vec3 uSunV;uniform vec2 uSize;
void main(){float d=raw(vUv);if(d>=1.){gl_FragColor=vec4(1.,0.,0.,1.);return;}vec3 p=vpos(vUv,d);vec2 e=1./uSize;
vec3 r=vpos(vUv+vec2(e.x,0.)),l=vpos(vUv-vec2(e.x,0.)),t=vpos(vUv+vec2(0.,e.y)),b=vpos(vUv-vec2(0.,e.y));
vec3 dx=abs(r.z-p.z)<abs(l.z-p.z)?r-p:p-l,dy=abs(t.z-p.z)<abs(b.z-p.z)?t-p:p-b;vec3 n=normalize(cross(dx,dy)),v=normalize(-p);p+=n*(.004-p.z*.0012);
float j=tile(gl_FragCoord.xy),R=1.5,px=clamp(R*uP[1][1]*.5/-p.z,.004,.22),vis=0.;
for(int i=0;i<3;i++){float a=(float(i)+j)*1.0472;vec2 w=vec2(cos(a),sin(a));vec3 dir=vec3(w,0.),o=dir-dot(dir,v)*v,ax=normalize(cross(dir,v));vec3 pn=n-ax*dot(n,ax);float pl=length(pn),sg=sign(dot(o,pn)),cn=clamp(dot(pn,v)/max(pl,1e-4),0.,1.),g=sg*acos(cn);
for(int s=0;s<2;s++){float sd=float(s)*2.-1.,lo=cos(sd*1.5708+g),h=lo;for(int k=0;k<5;k++){float q=(float(k)+fract(j*7.3+.25))/5.;q=q*q+.012;vec2 u=vUv+w*sd*q*px*vec2(uSize.y/uSize.x,1.);vec3 f=vpos(u)-p;float m=length(f);h=max(h,mix(lo,dot(f/max(m,1e-4),v),clamp(1.6-1.6*m/R,0.,1.)));}
float c=sd*acos(clamp(h,-1.,1.));vis+=pl*(cn+2.*c*sin(g)-cos(2.*c-g))*.25;}}
vis=clamp(vis/3.,0.,1.);float sh=0.;if(dot(n,uSunV)>.02&&-p.z<45.){float L=.35+.012*-p.z;for(int k=0;k<10;k++){vec3 q=p+uSunV*L*(float(k)+j+.15)/10.;vec4 c=uP*vec4(q,1.);vec2 u=c.xy/c.w*.5+.5;if(any(lessThan(u,vec2(0.)))||any(greaterThan(u,vec2(1.))))break;float z=vpos(u).z-q.z;if(z>.012-p.z*.0012&&z<.3){sh=1.-float(k)/14.;break;}}}
gl_FragColor=vec4(vis,sh,0.,1.);}`, { ...U });
  // ---- 体积光:沿着视线一步步走,看太阳照不照得到。r 太阳光柱,g 天光雾
  const volM = pass(`${VIEW}${SHADOW}varying vec2 vUv;uniform mat4 uCam;uniform vec3 uSunW;uniform float uTime,cOn;uniform highp sampler3D cSky;uniform vec3 cO,cS;
void main(){float d=raw(vUv);vec3 p=vpos(vUv,min(d,.99999)),o=uCam[3].xyz,dir=(uCam*vec4(p,0.)).xyz;float len=length(dir);dir/=len;float L=min(len,95.),j=tile(gl_FragCoord.xy),sum=0.,T=1.;const int N=${hi ? 26 : 14};float prev=0.;
for(int i=0;i<N;i++){float q=(float(i)+j)/float(N),t=L*q*q,ds=t-prev;prev=t;vec3 w=o+dir*t;vec3 su=(w-cO)/cS;float in1=cOn>.5&&all(greaterThan(su,vec3(0.)))&&all(lessThan(su,vec3(1.)))?1.-smoothstep(.12,.5,texture(cSky,su.xzy).a):0.;float den=mix(.0004+.0007*exp(-max(w.y,0.)*.16),.0065,in1)*(.85+.3*sin(w.x*.21+uTime*.13)*sin(w.z*.17-uTime*.09));sum+=T*sunAt(w)*den*ds;T*=exp(-den*ds);}
float c=dot(dir,uSunW),g=.55,ph=min((1.-g*g)/pow(1.+g*g-2.*g*c,1.5),3.)*.5+.4;gl_FragColor=vec4(sum*ph,(1.-T)*.25+(1.-exp(-max(0.,min(len,900.)-60.)*.0009))*.3,0.,1.);}`, { ...U, cSky: sky.uniforms.cSky, cO: sky.uniforms.cO, cOn: sky.uniforms.cOn, cS: { value: new THREE.Vector3(sky.size[0], sky.size[1], sky.size[0]) } });
  const blurM = pass(`${VIEW}varying vec2 vUv;uniform sampler2D tMap;uniform vec2 uStep;void main(){float z=vpos(vUv).z;vec4 s=vec4(0.);float w=0.;for(int y=0;y<4;y++)for(int x=0;x<4;x++){vec2 u=vUv+(vec2(float(x),float(y))-1.5)*uStep;float q=exp(-abs(vpos(u).z-z)*18./max(1.,-z*.12));s+=texture2D(tMap,u)*q;w+=q;}gl_FragColor=s/max(w,1e-4);}`, { ...U, tMap: { value: null }, uStep: { value: new THREE.Vector2() } });

  const mixM = pass(`${VIEW}${SHADOW}varying vec2 vUv;uniform sampler2D tColor,tAo,tVol;uniform mat4 uCam;uniform vec3 uSunC,uFog;
void main(){vec3 c=texture2D(tColor,vUv).rgb;float d=raw(vUv);if(any(isnan(c))||any(isinf(c)))c=vec3(0.);c=min(c,vec3(60.));vec4 a=texture2D(tAo,vUv),v=texture2D(tVol,vUv);
if(d<1.){vec3 w=(uCam*vec4(vpos(vUv,d),1.)).xyz;float lit=sunAt(w);float ao=mix(a.r,mix(a.r,1.,.55),lit);vec3 al=clamp(c*.8,0.,.8);vec3 mb=max(vec3(ao),((ao*(2.0404*al-.3324)+(-4.7951*al+.6417))*ao+(2.7552*al+.6903))*ao);c*=mix(mb,vec3(ao),.35);c*=1.-a.g*lit*.55;c=mix(c,uFog,v.g*.55);}else c=mix(c,uFog,v.g*.12);
c+=uSunC*v.r*.6;gl_FragColor=vec4(c,1.);}`, { ...U, tColor: { value: null }, tAo: { value: null }, tVol: { value: null }, uFog: { value: new THREE.Color(0.62, 0.72, 0.86) } });
  // 上一帧的颜色和深度,给水面和水磨石照影子用
  const histM = pass(`${VIEW}varying vec2 vUv;uniform sampler2D tColor;void main(){float d=raw(vUv);gl_FragColor=vec4(min(texture2D(tColor,vUv).rgb,vec3(20.)),d>=1.?4000.:-vpos(vUv,d).z);}`, { ...U, tColor: { value: null } });

  const downM = pass(`varying vec2 vUv;uniform sampler2D tMap;uniform vec2 uE;uniform float uFirst;vec3 g(vec2 o){vec3 c=texture2D(tMap,vUv+o*uE).rgb;if(uFirst>.5)c/=1.+max(c.r,max(c.g,c.b))*.12;return c;}void main(){vec3 a=g(vec2(-1,-1))+g(vec2(1,-1))+g(vec2(-1,1))+g(vec2(1,1)),b=g(vec2(-2,0))+g(vec2(2,0))+g(vec2(0,-2))+g(vec2(0,2)),e=g(vec2(-2,-2))+g(vec2(2,-2))+g(vec2(-2,2))+g(vec2(2,2));gl_FragColor=vec4(a*.125+b*.0625+e*.03125+g(vec2(0))*.125,1.);}`, { tMap: { value: null }, uE: { value: new THREE.Vector2() }, uFirst: { value: 0 } });
  const upM = pass(`varying vec2 vUv;uniform sampler2D tMap;uniform vec2 uE;uniform float uK;vec3 g(float x,float y){return texture2D(tMap,vUv+vec2(x,y)*uE).rgb;}void main(){gl_FragColor=vec4((g(-1.,-1.)+g(1.,-1.)+g(-1.,1.)+g(1.,1.)+2.*(g(-1.,0.)+g(1.,0.)+g(0.,-1.)+g(0.,1.))+4.*g(0.,0.))/16.*uK,1.);}`, { tMap: { value: null }, uE: { value: new THREE.Vector2() }, uK: { value: 1 } }, { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendEquation: THREE.AddEquation, transparent: true });
  const expM = pass(`varying vec2 vUv;uniform sampler2D tMap,tOld;uniform float uDt,uKey;void main(){float s=0.,w=0.;for(int y=0;y<7;y++)for(int x=0;x<11;x++){vec2 u=(vec2(float(x),float(y))+.5)/vec2(11.,7.);float q=1.4-length(u-.5);s+=log2(max(dot(texture2D(tMap,u).rgb,vec3(.2126,.7152,.0722)),.004))*q;w+=q;}float L=exp2(s/w),e=clamp(uKey/pow(L,.78),.42,3.6),o=texture2D(tOld,vec2(.5)).r;if(!(o>.01))o=e;gl_FragColor=vec4(mix(o,e,1.-exp(-uDt*(e<o?2.6:1.3))),0.,0.,1.);}`, { tMap: { value: null }, tOld: { value: null }, uDt: { value: 0 }, uKey: { value: 0.4 } });
  const outM = pass(`varying vec2 vUv;uniform sampler2D tColor,tBloom,tExp;uniform vec2 uE;uniform float uTime,uEv;
vec3 agx(vec3 v){v=mat3(.842479062253094,.0423282422610123,.0423756549057051,.0784335999999992,.878468636469772,.0784336,.0792237451477643,.0791661274605434,.879142973793104)*v;v=clamp(log2(max(v,1e-10)),-12.47393,4.026069);v=(v+12.47393)/16.5;vec3 a=v*v,b=a*a;return 15.5*b*a-40.14*b*v+31.96*b-6.868*a*v+.4298*a+.1191*v-.00232;}
vec3 agxo(vec3 v){v=mat3(1.19687900512017,-.0528968517574562,-.0529716355144438,-.0980208811401368,1.15190312990417,-.0980434501171241,-.0990297440797205,-.0989611768448433,1.15107367264116)*v;return pow(max(v,0.),vec3(2.2));}
float h(vec2 p){return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715))));}
void main(){vec3 c=texture2D(tColor,vUv).rgb,n=texture2D(tColor,vUv+vec2(0.,uE.y)).rgb,s=texture2D(tColor,vUv-vec2(0.,uE.y)).rgb,e=texture2D(tColor,vUv+vec2(uE.x,0.)).rgb,w=texture2D(tColor,vUv-vec2(uE.x,0.)).rgb;vec3 lo=min(c,min(min(n,s),min(e,w))),hi=max(c,max(max(n,s),max(e,w)));c=clamp(c+(c*4.-n-s-e-w)*.13,lo*.9,hi*1.06);
c=mix(c,texture2D(tBloom,vUv).rgb,.055);vec2 q=vUv-.5;c*=texture2D(tExp,vec2(.5)).r*uEv*(1.-dot(q,q)*.62)*vec3(1.05,1.,.945);
c=agx(c);float l=dot(c,vec3(.2126,.7152,.0722));c=pow(max(c,0.),vec3(1.36));l=dot(c,vec3(.2126,.7152,.0722));c=l+(c-l)*1.3;c=mix(c,c*vec3(.95,1.,1.07),(1.-smoothstep(.0,.45,l))*.7);c=mix(c,c*vec3(1.035,1.,.95),smoothstep(.45,.95,l));
c=agxo(c);c=mix(c*12.92,1.055*pow(max(c,vec3(.0031308)),vec3(1./2.4))-.055,step(.0031308,c));float g=h(gl_FragCoord.xy+fract(uTime*7.13)*61.)-.5;c+=g*(.022*(1.-l)+.004);gl_FragColor=vec4(c,1.);}`, { tColor: { value: null }, tBloom: { value: null }, tExp: { value: null }, uE: { value: new THREE.Vector2() }, uTime: U.uTime, uEv: { value: 1 } });

  let W = 0, H = 0, T = null; const exps = [target(1, 1, { magFilter: THREE.NearestFilter, minFilter: THREE.NearestFilter }), target(1, 1, { magFilter: THREE.NearestFilter, minFilter: THREE.NearestFilter })], size = new THREE.Vector2(); let ei = 0;
  const dump = () => { if (T) for (const t of [T.main, T.mix, T.ao, T.ao2, T.vol, T.vol2, T.hist, ...T.mips]) { t.depthTexture?.dispose(); t.dispose(); } T = null; };
  // 内部分辨率按显卡的余力走:量每一帧显卡真花了多久,吃紧就降一档,宽裕再升。最后一步放大到屏幕、补锐度
  const gl = renderer.getContext(), clock = gl.getExtension('EXT_disjoint_timer_query_webgl2'), asks = [], STEPS = [1, 0.88, 0.77, 0.67, 0.58]; let step = 0, gpu = 0, seen = 0, bad = 0, good = 0, since = 0, slow = 0; const burnt = STEPS.map(() => 0);
  function tune(dt) {
    since += dt; slow += (dt * 1000 - slow) * 0.06; while (asks.length && gl.getQueryParameter(asks[0], gl.QUERY_RESULT_AVAILABLE)) { const q = asks.shift(); if (!gl.getParameter(clock.GPU_DISJOINT_EXT)) { const ms = gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6; gpu += (ms - gpu) * (seen++ < 5 ? 0.5 : 0.08); } gl.deleteQuery(q); }
    if (since < 1.2 || document.hidden) return; const ms = clock ? gpu : slow; if (slow > 19 && ms > 15) { bad += dt; good = 0; } else if (slow < 17.8 && ms < 15.5) { good += dt; bad = 0; } else bad = good = 0; // 轻载时显卡会自己降频,光看它慢不算,真掉帧了才降
    if (bad > 0.6 && step < STEPS.length - 1) { burnt[step] = performance.now(); step += ms > 24 && step < STEPS.length - 2 ? 2 : 1; } else if (good > 3 && step > 0 && performance.now() - burnt[step - 1] > 45000) step--; else return; bad = good = since = seen = 0;
  }
  function resize() {
    renderer.getDrawingBufferSize(size); const f = STEPS[step] * Math.min(1, Math.sqrt(3.2e6 / (size.x * size.y))); size.set(Math.round(size.x * f), Math.round(size.y * f)); if (size.x === W && size.y === H) return; W = size.x; H = size.y; dump(); const depth = new THREE.DepthTexture(W, H, THREE.UnsignedIntType), k = hi ? 0.5 : 0.4, w = W * k, h = H * k, mips = []; depth.minFilter = depth.magFilter = THREE.NearestFilter; for (let i = 1; i <= 6; i++) mips.push(target(W / 2 ** i, H / 2 ** i));
    T = { main: target(W, H, { depthBuffer: true, depthTexture: depth, samples: hi ? 4 : 0 }), mix: target(W, H), ao: target(w, h), ao2: target(w, h), vol: target(w, h), vol2: target(w, h), hist: target(w, h), mips }; U.tDepth.value = depth; U.uSize.value.set(T.ao.width, T.ao.height); blurM.uniforms.uStep.value.set(1 / T.ao.width, 1 / T.ao.height); outM.uniforms.uE.value.set(1 / W, 1 / H); skin.history(T.hist.texture);
  }

  let smash = null; const pv = new THREE.Matrix4();
  function render(dt) {
    tune(dt); resize(); const ask = clock && asks.length < 6 ? gl.createQuery() : null; if (ask) gl.beginQuery(clock.TIME_ELAPSED_EXT, ask); U.uTime.value += dt; const old = { tm: renderer.toneMapping, auto: renderer.autoClear }, S = lights.sun, dust = smash?.fx?.dust;
    skin.frame(dt); sky.frame(dt); U.uSunC.value.copy(S.color).multiplyScalar(S.intensity * (S.visible ? 1 : 0)); U.uSunV.value.copy(lights.dir).transformDirection(camera.matrixWorldInverse);
    renderer.toneMapping = THREE.NoToneMapping; const show = dust?.visible; if (dust) dust.visible = false;
    renderer.setRenderTarget(T.main); renderer.render(scene, camera); if (dust) dust.visible = show;
    renderer.autoClear = false; U.tSun.value = S.shadow.map?.depthTexture || null;
    if (U.tSun.value) {
      draw(aoM, T.ao); blurM.uniforms.tMap.value = T.ao.texture; draw(blurM, T.ao2); draw(volM, T.vol); blurM.uniforms.tMap.value = T.vol.texture; draw(blurM, T.vol2);
      Object.assign(mixM.uniforms.tColor, { value: T.main.texture }); mixM.uniforms.tAo.value = T.ao2.texture; mixM.uniforms.tVol.value = T.vol2.texture; draw(mixM, T.mix);
    }
    const src = U.tSun.value ? T.mix : T.main; histM.uniforms.tColor.value = src.texture; draw(histM, T.hist); skin.last(pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    if (show && src === T.mix) { smash.fx.soft(U.tDepth.value, W, H, camera); const home = dust.parent; stage.remove(quad); stage.add(dust); renderer.setRenderTarget(src); renderer.render(stage, camera); home.add(dust); stage.add(quad); }
    downM.uniforms.uFirst.value = 1; let from = src; for (const m of T.mips) { downM.uniforms.tMap.value = from.texture; downM.uniforms.uE.value.set(1 / from.width, 1 / from.height); draw(downM, m); downM.uniforms.uFirst.value = 0; from = m; }
    expM.uniforms.tMap.value = T.mips[4].texture; expM.uniforms.tOld.value = exps[ei].texture; expM.uniforms.uDt.value = Math.min(dt, 0.1); ei = 1 - ei; draw(expM, exps[ei]);
    for (let i = T.mips.length - 1; i > 0; i--) { upM.uniforms.tMap.value = T.mips[i].texture; upM.uniforms.uE.value.set(1 / T.mips[i].width, 1 / T.mips[i].height); upM.uniforms.uK.value = 0.62; draw(upM, T.mips[i - 1]); }
    outM.uniforms.tColor.value = src.texture; outM.uniforms.tBloom.value = T.mips[0].texture; outM.uniforms.tExp.value = exps[ei].texture; outM.uniforms.uEv.value = look()?.exposure || 1; draw(outM, null); if (ask) { gl.endQuery(clock.TIME_ELAPSED_EXT); asks.push(ask); }
    renderer.toneMapping = old.tm; renderer.autoClear = old.auto;
  }
  return { render, sky, skin, changed() { sky.stale(); },
    /** 提前编好这些东西在电影画面里要用的着色器,用到的时候才不卡 */
    async warm(group) { resize(); skin.dress(group); const tm = renderer.toneMapping, rt = renderer.getRenderTarget(); renderer.toneMapping = THREE.NoToneMapping; renderer.setRenderTarget(T.main); const p = renderer.compileAsync(group, camera, scene); renderer.toneMapping = tm; renderer.setRenderTarget(rt); await p; }, adopt(s) { smash = s; resize(); s.fx.soft(U.tDepth.value, W, H, camera); this.warm(s.fx.group).catch(() => {}); }, get targets() { return T; }, get info() { return { size: [W, H], step: STEPS[step], gpu: +gpu.toFixed(1), clock: !!clock }; },
    close() { skin.close(); sky.close(); dump(); for (const e of exps) e.dispose(); for (const m of [aoM, volM, blurM, mixM, histM, downM, upM, expM, outM]) m.dispose(); geo.dispose(); smash?.fx?.soft(null, 1, 1); W = 0; } };
}
