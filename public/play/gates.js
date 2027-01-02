// 主世界里的玩法入口:拱门、光圈、牌子、小摊。走近了会提示,按 E 或点一下进去。
const LOOK = {
  arch: (n, c) => [{ shape: 'torus', size: [2.6, 0.3, 3], tube: 0.09, color: c, glow: 2.2 }, { shape: 'wall', size: [1.9, 1, 2.3], at: [0, 0, 0.3], color: c, glow: 0.8, opacity: 0.22 }, { text: n, size: 0.34, at: [0, 0, 3.05], back: '#23142e', ink: '#fff2e1', glow: 0.9, face: 'me' }],
  ring: (n, c) => [{ shape: 'cylinder', size: [2.2, 2.2, 0.06], color: c, glow: 2.4 }, { shape: 'cylinder', size: [2, 2, 2.4], color: c, glow: 0.7, opacity: 0.14 }, { text: n, size: 0.3, at: [0, 0, 2.3], back: 'none', ink: '#fff2e1', glow: 1.4, face: 'me' }],
  sign: (n, c) => [{ shape: 'box', size: [0.08, 0.08, 1.5], at: [-0.7, 0, 0], color: '#5a4632' }, { shape: 'box', size: [0.08, 0.08, 1.5], at: [0.7, 0, 0], color: '#5a4632' }, { text: n, size: 0.42, at: [0, 0.06, 1.0], back: '#5a4632', ink: '#ffe9c4', glow: 0.4 }, { shape: 'sphere', size: 0.16, at: [0.86, 0, 1.5], color: c, glow: 4 }],
  booth: (n, c) => [{ shape: 'box', size: [2.2, 0.9, 0.95], color: '#8a5a3c' }, { shape: 'box', size: [2.6, 1.5, 0.1], at: [0, 0, 2.2], color: c }, { shape: 'box', size: [0.08, 0.08, 2.2], at: [-1.15, 0.6, 0], color: '#6b4a34' }, { shape: 'box', size: [0.08, 0.08, 2.2], at: [1.15, 0.6, 0], color: '#6b4a34' }, { text: n, size: 0.32, at: [0, 0.78, 1.82], back: '#23142e', ink: '#ffe9c4', glow: 0.9 }],
};
const COLORS = ['#ff7255', '#ffb347', '#4fd8ff', '#c58bff', '#6dffb0', '#ff6fa8'];

export function createGates({ stage, nav, me, play, button, go, say }) {
  let list = [], keys = [], near = null, busy = false, away = null;
  const put = (key, spec, at, rot) => { keys.push(key); stage.put(key, spec, at, rot); };
  function set(next) {
    for (const k of keys) stage.drop(k); keys = []; list = next.map((g) => ({ ...g, h: g.at[2] ?? nav.ground(g.at[0], g.at[1]) }));
    for (const g of list) { const a = (g.rot || 0) * Math.PI / 180, c = COLORS[Number(g.key.slice(1)) % COLORS.length]; LOOK[g.style in LOOK ? g.style : 'arch'](g.name, c).forEach((s, i) => { const p = s.at || [0, 0, 0]; put(`gate:${g.key}:${i}`, s, [g.at[0] + p[0] * Math.cos(a) - p[1] * Math.sin(a), g.at[1] + p[0] * Math.sin(a) + p[1] * Math.cos(a), g.h + p[2]], (g.rot || 0) + 180); }); }
    near = null; button.hidden = true;
  }
  async function use() {
    if (!near || busy || button.hidden) return false; const g = near; busy = true; button.hidden = true;
    try { if (g.mode === 'here') { await play.playSpot(g); say(`“${g.name}”开始了,走远就结束`); } else { document.exitPointerLock?.(); await go(g); } } catch (e) { say(e.message); }
    busy = false; away = g.key; return true;
  }
  button.onclick = use;
  let acc = 0;
  return {
    set, use, get near() { return near; }, get list() { return list; },
    frame(dt) {
      if ((acc += dt) < 0.15) return; acc = 0;
      const hit = list.filter((g) => Math.abs(me.z - g.h) < 2.5).map((g) => [Math.hypot(me.x - g.at[0], me.y - g.at[1]), g]).sort((a, b) => a[0] - b[0])[0], g = hit && hit[0] < 2.6 ? hit[1] : null;
      if (!g) away = null;
      if (g !== near) { near = g; if (g) button.replaceChildren(Object.assign(document.createElement('b'), { textContent: g.name }), Object.assign(document.createElement('span'), { textContent: `${g.about ? `${g.about} ` : ''}${g.author} 做的` }), Object.assign(document.createElement('i'), { textContent: `${matchMedia('(pointer: coarse)').matches ? '点这里' : '按 E'} ${g.mode === 'here' ? '在这儿玩' : '进去'}` })); }
      button.hidden = !g || !!play.spot || busy || away === g.key;
    },
  };
}
