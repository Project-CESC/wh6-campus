// @title 晚自习大逃亡
// @about 从教学楼前溜到校门。三位巡楼老师打着手电,被照到就得回去。按 Shift 能跑,但跑起来他们听得见。
// @scope world
wh6.look({ time: 'night', fog: { color: '#0c1230', near: 14, far: 90 } });
const HOME = [-1, 57], EXIT = [-1, -4];
const routes = [[[-9, 48], [9, 48], [9, 38], [-9, 38]], [[4, 30], [-6, 30], [-6, 18], [4, 18]], [[-8, 8], [7, 8], [7, 2], [-8, 2]]];
const guards = routes.map((walk, i) => {
  const g = wh6.npc({ at: walk[0], walk, speed: 1.4, name: ['李老师', '王老师', '张老师'][i], look: { top: '#2b3a55', bottom: '#1a1d26' }, light: { color: '#ffe9b0', power: 10, range: 8 } });
  g.data = { walk, mad: 0 };
  return g;
});
const door = wh6.put({ shape: 'torus', at: [...EXIT, wh6.ground(...EXIT)], size: [3, 3, 3], color: '#5dffa6', glow: 3, tilt: [90, 0] });
let caught = 0, t0 = 0, over = false;
function reset(say) { wh6.me.go(HOME[0], HOME[1], Math.PI); t0 = wh6.time; if (say) wh6.hud.toast(say); }

wh6.on('start', async () => {
  await wh6.hud.ask('晚自习大逃亡', '溜到校门口的绿圈就算赢。别站在老师正前方,别在他们旁边跑。', ['开溜']);
  reset(); wh6.hud.point(EXIT, '校门');
});
wh6.on('tick', () => {
  if (over) return;
  let danger = 0;
  for (const g of guards) {
    const d = wh6.dist(g, wh6.me), face = Math.atan2(-(wh6.me.x - g.x), wh6.me.y - g.y) - g.rot * Math.PI / 180, front = Math.abs(Math.atan2(Math.sin(face), Math.cos(face))) < 0.6;
    const hear = wh6.me.speed > 3 && d < 9;
    danger = Math.max(danger, 1 - d / 14);
    if ((front && d < 7.5) || hear) { if (!g.data.mad) { g.say(hear ? '谁在跑?' : '站住!', 2); wh6.sound.fx('alarm'); } g.data.mad = 3; g.follow(wh6.me, 0.6, 3.1); }
    if (g.data.mad && d < 1.1) { g.data.mad = 0; g.stop(); g.set({ at: g.data.walk[0] }); caught++; wh6.camera.shake(0.8, 0.4); reset(`被${g.spec.name}逮回去了(第 ${caught} 次)`); }
  }
  wh6.hud.bar('d', danger, { label: '心跳', color: danger > 0.6 ? '#ff5a5a' : '#ffd36b', at: 'bottom' });
});
setInterval(() => { for (const g of guards) if (g.data.mad && --g.data.mad <= 0) { g.stop(); patrol(g); } }, 1000);
async function patrol(g) { for (let i = 0; g.alive && !g.data.mad; i = (i + 1) % g.data.walk.length) await g.walkTo(...g.data.walk[i], 1.4); }
wh6.zone({ at: EXIT, r: 2 }, { enter: async () => {
  if (over) return; over = true;
  const secs = Math.round(wh6.time - t0); wh6.board.add(secs + caught * 20, { order: 'low' }); wh6.sound.fx('win'); wh6.fx.burst([...EXIT, 2], { n: 200, color: ['#5dffa6', '#ffffff'] });
  await wh6.hud.ask('溜出去了', `${secs} 秒,被逮 ${caught} 次`, ['痛快']); wh6.end();
} });
