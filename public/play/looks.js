// 时间和天空的现成搭配。写 look 时可以只给一个 time,再改其中几项。网页和服务器出图共用。
export const TIMES = {
  day: null,
  dawn: { sky: { top: '#3f5f9e', mid: '#e8a9a0', low: '#ffd9a0' }, sun: { az: 2.2, el: 0.16, color: '#ffc58f', power: 2.2 }, ambient: 0.8, fog: { color: '#e9bfae', near: 60, far: 380 }, exposure: 1.05 },
  sunset: { sky: { top: '#3a2f78', mid: '#c4568a', low: '#ff9d5c' }, sun: { az: 3.5, el: 0.14, color: '#ff8a4a', power: 3.2 }, ambient: 0.75, fog: { color: '#c9748a', near: 50, far: 360 }, exposure: 1.1, lamps: true },
  night: { sky: { top: '#050818', mid: '#0d1636', low: '#26305c' }, sun: { az: 0.8, el: 0.9, color: '#8fa8ff', power: 0.5 }, ambient: 0.28, fog: { color: '#0e1430', near: 30, far: 260 }, exposure: 1.15, lamps: true, stars: 1 },
  overcast: { sky: { top: '#8f9baa', mid: '#b3bcc6', low: '#cfd4d8' }, sun: { az: 0.6, el: 1.0, color: '#dfe6ee', power: 0.7 }, ambient: 1.1, fog: { color: '#bcc4cc', near: 40, far: 300 }, exposure: 1 },
  neon: { sky: { top: '#12032b', mid: '#5a1080', low: '#ff2e88' }, sun: { az: 0.8, el: 0.5, color: '#c06bff', power: 0.7 }, ambient: 0.45, fog: { color: '#4a1070', near: 25, far: 220 }, exposure: 1.2, lamps: true, stars: 0.6 },
};

// 也可以直接写几点
export function hour(h) { h = ((h % 24) + 24) % 24; return h < 5 || h >= 19.5 ? 'night' : h < 7.5 ? 'dawn' : h >= 17 ? 'sunset' : 'day'; }
// 几层 look 叠起来:后面的盖前面的;换了 time 就把跟时间有关的几项清掉重来
export function blend(list) {
  const out = {};
  for (const look of list) for (const [k, v] of Object.entries(look || {})) {
    if (v === null) delete out[k];
    else if (k === 'time') { for (const x of ['sky', 'sun', 'ambient', 'fog', 'exposure', 'lamps', 'stars', 'cloud']) delete out[x]; out.time = v; }
    else out[k] = v && typeof v === 'object' && !Array.isArray(v) ? { ...out[k], ...v } : v;
  }
  return out;
}
// 算出最后用的天空。返回 null 就是原来的白天
export function skyOf(l) {
  const preset = TIMES[typeof l.time === 'number' ? hour(l.time) : l.time] || null;
  if (!preset && !l.sky && !l.sun) return null;
  const T = { ...(preset || { sky: { top: '#3d74b8', mid: '#9cc3e6', low: '#dbe8ef' }, sun: { az: 0.6, el: 0.84, color: '#fff2e0', power: 3.1 }, ambient: 1, exposure: 1.1, fog: { color: '#c4d4e2', near: 90, far: 420 } }) };
  for (const k of ['sky', 'sun', 'fog']) T[k] = { ...T[k], ...l[k] };
  return T;
}
