// 材质:不换贴图,在原来的着色器里插几段——天光遮蔽和反弹、砖缝起伏、墙上的雨痕、地上的积水和倒影。
import * as THREE from 'three';

const kindOf = (s) => (/^g_terrazzo|lifein|marble|b3_gran_l|g_ent_mondo/.test(s) ? 'POLISH' : /^(g_|paving|asphalt|kerb|deck)/.test(s) && !/turf|lawn|field|step|edge/.test(s) ? 'WET' : /brick|roughcast|setts/.test(s) ? 'ROUGH' : /white|plaster|stone|gran|concrete/.test(s) ? 'WALL' : /leaf|grass|lawn/.test(s) ? 'LEAF' : 'PLAIN');

const HEAD = (sky) => `
uniform highp sampler3D cSky,cSkyOld,cSun;uniform vec3 cO,cOold,cSunC;uniform float cMix,cOn;uniform sampler2D cHist;uniform mat4 cPV;uniform float cHas;
float cN3(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);vec4 a=vec4(0.,57.,113.,170.)+dot(i,vec3(1.,57.,113.));vec4 l=fract(sin(mod(a,6283.185))*43758.5453),r=fract(sin(mod(a+1.,6283.185))*43758.5453);vec4 m=mix(l,r,f.x);vec2 n=mix(m.xz,m.yw,f.y);return mix(n.x,n.y,f.z);}
float cFbm(vec3 p){return cN3(p)*.53+cN3(p*2.13+7.1)*.29+cN3(p*4.37+3.7)*.18;}
vec4 cVol(vec3 w){vec3 s=vec3(${sky.size[0].toFixed(1)},${sky.size[1].toFixed(1)},${sky.size[0].toFixed(1)}),u=(w-cO)/s,o=(w-cOold)/s;vec3 e=abs(u-.5);float far=smoothstep(.42,.49,max(e.x,max(e.y,e.z)));vec4 v=texture(cSky,u.xzy);if(cMix<1.)v=mix(texture(cSkyOld,o.xzy),v,cMix);return mix(vec4(0.,.5,0.,1.),v,cOn*(1.-far));}
float cVis(vec4 v,vec3 n){return clamp((.25*v.a+.5*dot(n,v.xyz)+.03*v.a)/(.28+.25*n.y+.02),0.,1.);}
vec4 cMirror(vec3 w,vec3 r,float jit){float t=.12;for(int i=0;i<26;i++){float st=.1+t*.17;t+=st*(i==0?jit:1.);vec4 c=cPV*vec4(w+r*t,1.);if(c.w<.1)break;vec2 u=c.xy/c.w*.5+.5;if(any(lessThan(u,vec2(0.)))||any(greaterThan(u,vec2(1.))))break;float z=texture2D(cHist,u).a,d=c.w-z;if(d>0.&&d<st*2.2+.12){float a=t-st,b=t;for(int k=0;k<4;k++){float m=(a+b)*.5;vec4 q=cPV*vec4(w+r*m,1.);vec2 g=q.xy/q.w*.5+.5;if(q.w>texture2D(cHist,g).a){b=m;u=g;}else a=m;}vec2 f=smoothstep(vec2(0.),vec2(.12),u)*smoothstep(vec2(0.),vec2(.12),1.-u);return vec4(texture2D(cHist,u).rgb,f.x*f.y*smoothstep(26.,12.,t));}}return vec4(0.);}
vec3 cW,cWn;vec4 cV;float cWet=0.,cGloss=0.;
`;

export function createSkin({ scene, sky, hi }) {
  const done = new Map(), casts = [], shared = { ...sky.uniforms, cHist: { value: null }, cPV: { value: new THREE.Matrix4() }, cHas: { value: 0 } }; let t = 9;
  function dress(m) {
    if (done.has(m) || m.onBeforeCompile.film || !(m.isMeshStandardMaterial || m.isMeshLambertMaterial || m.isMeshPhongMaterial)) return; const name = m.name || '', kind = kindOf(name), old = { comp: Object.hasOwn(m, 'onBeforeCompile') ? m.onBeforeCompile : null, key: Object.hasOwn(m, 'customProgramCacheKey') ? m.customProgramCacheKey : null, set: {} }, keep = (k, v) => { old.set[k] = m[k]; m[k] = v; }; done.set(m, old);
    const std = m.isMeshStandardMaterial, comp0 = m.onBeforeCompile, key0 = m.customProgramCacheKey; const was = key0.call(m);
    if (/^(glass|sgglass)$|^b3_?glass/.test(name) && !m.transparent) { keep('transparent', true); keep('opacity', 0.42); keep('depthWrite', false); keep('metalness', 0.9); keep('roughness', 0.04); }
    if (hi && m.alphaTest > 0 && !m.transparent) keep('alphaToCoverage', true);
    m.onBeforeCompile = (s, r) => {
      comp0.call(m, s, r); Object.assign(s.uniforms, shared); let f = s.fragmentShader; if (!f.includes('vViewPosition')) return;
      f = f.replace('#include <clipping_planes_pars_fragment>', `#include <clipping_planes_pars_fragment>\n${HEAD(sky)}`);
      const wn = 'cW=cameraPosition-transpose(mat3(viewMatrix))*vViewPosition;';
      const rub = { WET: '{float a=cFbm(cW*vec3(.17,.0,.17)+3.),b=cN3(cW*vec3(1.1,0.,1.1));diffuseColor.rgb*=.80+.34*a+.08*(b-.5);}', ROUGH: '{float a=cFbm(cW*.33),b=cN3(cW*vec3(2.2,.22,2.2));diffuseColor.rgb*=(.80+.36*a)*mix(1.,.72+.4*b,.45);}', WALL: '{float a=cFbm(cW*.4),b=cFbm(cW*vec3(2.6,.18,2.6)+9.);diffuseColor.rgb*=mix(vec3(1.),vec3(.80,.78,.73),smoothstep(.45,.85,b)*.55+smoothstep(.5,.9,a)*.3);}', POLISH: '{diffuseColor.rgb*=.86+.24*cFbm(cW*.5);}', LEAF: '', PLAIN: '' }[kind];
      f = f.replace('#include <alphatest_fragment>', `#include <alphatest_fragment>\n${wn}\ncV=vec4(0.,.5,0.,1.);${rub}`);
      if (std) {
        // 贴图明暗当高低:砖缝凹下去,石子鼓起来
        const bump = kind === 'ROUGH' || kind === 'WET' || kind === 'WALL' ? `\n#if defined(USE_MAP)&&!defined(USE_NORMALMAP)\n{float hh=dot(diffuseColor.rgb,vec3(.33)),fd=smoothstep(22.,5.,length(vViewPosition))*${kind === 'WALL' ? '.012' : '.022'};vec3 sx=dFdx(-vViewPosition),sy=dFdy(-vViewPosition),r1=cross(sy,normal),r2=cross(normal,sx);float dt=dot(sx,r1);vec3 gr=sign(dt)*(clamp(dFdx(hh),-.25,.25)*r1+clamp(dFdy(hh),-.25,.25)*r2)*fd;normal=normalize(abs(dt)*normal-gr);}\n#endif\n` : '';
        const water = kind === 'WET' ? `if(cWn.y>.9){float open=smoothstep(.4,.7,cV.a);float q=cFbm(cW*vec3(.13,0.,.13)+11.)+.10*cN3(cW*vec3(1.7,0.,1.7));float damp=smoothstep(.50,.64,q)*open;cWet=smoothstep(.60,.635,q)*open;diffuseColor.rgb*=mix(1.,.62,damp)*mix(1.,.5,cWet);roughnessFactor=mix(roughnessFactor,mix(.55,.035,cWet),damp);normal=normalize(mix(normal,(viewMatrix*vec4(0.,1.,0.,0.)).xyz,cWet));cGloss=max(cWet,damp*.35);}` : kind === 'POLISH' ? 'if(cWn.y>.9){roughnessFactor=min(roughnessFactor,.13+.1*cN3(cW*.8));cGloss=.75;}' : '';
        f = f.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${bump}cWn=normalize(transpose(mat3(viewMatrix))*normal);cV=cVol(cW+cWn*1.05);${water}`);
        f = f.replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
{float v=cVis(cV,cWn);float amb=mix(.075,1.,v);vec3 sB=vec3(0.);{vec3 s=vec3(${sky.size[0].toFixed(1)},${sky.size[1].toFixed(1)},${sky.size[0].toFixed(1)});vec3 u=(cW+cWn*1.4-cO)/s;if(cOn>.5&&all(greaterThan(u,vec3(0.)))&&all(lessThan(u,vec3(1.))))sB=cSunC*texture(cSun,u.xzy).r*mix(vec3(.105,.092,.078),vec3(.05,.047,.044),cWn.y*.5+.5);}
#ifdef RE_IndirectDiffuse
irradiance=irradiance*amb+sB*(1.-v*.45);
#endif
#if defined(RE_IndirectSpecular)&&defined(USE_ENVMAP)
vec3 cR=reflect(-normalize(cameraPosition-cW),cWn);cR.y=max(cR.y,.02);float sv=mix(.05,1.,smoothstep(.02,.75,cVis(cV,normalize(cR))));radiance*=sv;
if(cGloss>.02&&cHas>.5){vec4 q=cMirror(cW,normalize(cR),fract(52.98*fract(dot(gl_FragCoord.xy,vec2(.0671,.00584)))));radiance=mix(radiance,q.rgb,q.a*cGloss);}radiance*=1.+cWet*2.4;
#endif
}`);
        f = f.replace('#include <opaque_fragment>', '#include <opaque_fragment>\nif(any(isnan(gl_FragColor))||any(isinf(gl_FragColor)))gl_FragColor=vec4(diffuseColor.rgb*.25,1.);');
      } else f = f.replace('#include <lights_fragment_maps>', '#include <lights_fragment_maps>\n{vec3 nn=normalize(transpose(mat3(viewMatrix))*normal);float v=cVis(cVol(cW+nn*.8),nn);\n#ifdef RE_IndirectDiffuse\nirradiance*=mix(.05,1.,v);\n#endif\n}');
      s.fragmentShader = f;
    };
    m.onBeforeCompile.film = true; m.customProgramCacheKey = () => `${was}|电影${kind}`; m.needsUpdate = true;
  }
  function sweep(root = scene) { root.traverse((o) => { const m = o.material; if (!m) return; for (const x of Array.isArray(m) ? m : [m]) dress(x); if (o.isMesh && o.castShadow && !Array.isArray(m) && /glass/.test(m.name || '')) { o.castShadow = false; casts.push(o); } }); }
  sweep();
  return { shared, dress: sweep, frame(dt) { if ((t += dt) > 0.7) { t = 0; sweep(); } }, history(tex) { shared.cHist.value = tex; shared.cHas.value = 0; }, last(m) { shared.cPV.value.copy(m); shared.cHas.value = 1; },
    close() { for (const [m, o] of done) { if (o.comp) m.onBeforeCompile = o.comp; else delete m.onBeforeCompile; if (o.key) m.customProgramCacheKey = o.key; else delete m.customProgramCacheKey; Object.assign(m, o.set); m.needsUpdate = true; } done.clear(); for (const o of casts) o.castShadow = true; } };
}
