// 沙箱本体:QuickJS 编成的 WebAssembly。别人写的玩法脚本只在这里面跑,碰不到网页、登录、网络和别的脚本。
// 网页里它在单独的线程(worker.js),服务器试跑时在单独的进程(server/playtest.js)。时间和内存都有上限。
import { SDK } from './sdk.js';

export const CAP = { memory: 48 * 1024 * 1024, stack: 512 * 1024, start: 1500, tick: 80, strikes: 4 };

export function createVM(Q, { nav, objects = () => [], clock = () => performance.now(), cap = CAP }) {
  const rt = Q.newRuntime();
  rt.setMemoryLimit(cap.memory); rt.setMaxStackSize(cap.stack);
  let deadline = 0, out = [], bytes = 0, strikes = 0;
  rt.setInterruptHandler(() => clock() > deadline);
  const vm = rt.newContext();
  const give = (name, fn) => { const f = vm.newFunction(name, fn); vm.setProp(vm.global, name, f); f.dispose(); };
  const n = (h) => { const v = vm.getNumber(h); return Number.isFinite(v) ? v : 0; };
  give('__op', (h) => { if (out.length > 3000 || bytes > 2e6) return; const s = vm.getString(h); bytes += s.length; out.push(s); });
  give('__ground', (x, y) => vm.newNumber(Math.round(nav.ground(n(x), n(y)) * 1000) / 1000));
  give('__walkable', (x, y) => (nav.walkable(n(x), n(y)) ? vm.true : vm.false));
  give('__find', (tag, x, y, r) => {
    const t = vm.getString(tag), px = n(x), py = n(y), pr = Math.min(400, n(r));
    const hit = objects().filter((o) => (!t || o.object === t || o.object.startsWith(t)) && Math.hypot(o.center[0] - px, o.center[1] - py) <= pr).sort((a, b) => Math.hypot(a.center[0] - px, a.center[1] - py) - Math.hypot(b.center[0] - px, b.center[1] - py)).slice(0, 100);
    return vm.newString(JSON.stringify(hit.map((o) => ({ object: o.object, part: o.part, x: o.center[0], y: o.center[1], h: o.center[2] - o.size[2] / 2, size: o.size }))));
  });

  class Dead extends Error {}
  function explain(h) {
    const e = vm.dump(h); h.dispose();
    const text = e && typeof e === 'object' ? `${e.name || 'Error'}: ${e.message || ''}${e.stack ? `\n${e.stack}` : ''}` : String(e);
    return /interrupted/.test(text) ? '跑太久了,被掐断。看看有没有死循环,或者一帧里算得太多' : /out of memory/.test(text) ? `内存超过 ${cap.memory / 1048576} MB,被掐断` : text.trim();
  }
  // 跑一段,再把里面攒着的 Promise 跑完
  function exec(code, file, ms) {
    const t0 = clock(); deadline = t0 + ms;
    let r;
    try { r = vm.evalCode(code, file); } catch (e) { throw new Dead(String(e?.message || e)); }
    let bad = null;
    if (r.error) bad = explain(r.error); else r.value.dispose();
    if (!bad) { const j = rt.executePendingJobs(5000); if (j.error) bad = explain(j.error); else j.dispose?.(); }
    return { bad, ms: clock() - t0 };
  }
  const take = () => { const l = out; out = []; bytes = 0; return l; };
  return {
    // 语法和起步。出错就带着原因返回
    start(code, init, file = 'mod.js') {
      let r = exec(SDK, 'sdk.js', 2000);
      if (r.bad) return { ops: take(), error: r.bad };
      exec(`delete globalThis.__run_; __start(${JSON.stringify(JSON.stringify(init))})`, 'host', 500);
      r = exec(`"use strict";{\n${code}\n}`.replace('{\n', '{'), file, cap.start);
      if (r.bad) return { ops: take(), error: r.bad };
      r = exec('__run()', 'host', cap.start);
      return { ops: take(), error: r.bad, ms: r.ms };
    },
    tick(state) {
      const r = exec(`__tick(${JSON.stringify(JSON.stringify(state))})`, 'host', cap.tick);
      if (r.bad) strikes++; else if (strikes && r.ms < cap.tick / 2) strikes = Math.max(0, strikes - 0.02);
      return { ops: take(), error: r.bad, ms: r.ms, dead: strikes >= cap.strikes };
    },
    dispose() { try { vm.dispose(); rt.dispose(); } catch {} },
  };
}
