// 玩法脚本的线程。这个文件由服务器单独给一条安全策略(connect-src 'none'):就算沙箱被钻了,这里也连不上网。
import { newQuickJSWASMModuleFromVariant, newVariant } from '/vendor/qjs/core.mjs';
import base from '/vendor/qjs/variant.mjs';
import { createVM } from './vm.js';
import { createNav, openGrid } from '../nav.js';

let vm = null, nav = null, objects = [];
onmessage = async ({ data: m }) => {
  try {
    if (m.t === 'start') {
      const Q = await newQuickJSWASMModuleFromVariant(newVariant(base, { wasmModule: await WebAssembly.compile(m.wasm) }));
      nav = createNav(m.world); for (const g of m.grids || []) nav.setGrid(g.key, openGrid(g.raw, g)); objects = m.objects || [];
      vm = createVM(Q, { nav, objects: () => objects });
      const r = vm.start(m.code, m.init, m.file);
      postMessage({ t: 'ops', first: true, ...r });
    } else if (m.t === 'tick' && vm) {
      nav.extra.clear(); for (const e of m.extra || []) nav.extra.set(e.id, e);
      postMessage({ t: 'ops', ...vm.tick(m.state) });
    }
  } catch (e) { postMessage({ t: 'ops', ops: [], error: String(e?.message || e), dead: true }); }
};
