// @title 云端滑道
// @about 从 3 号楼楼顶到操场的一条发光滑道,骑上滑板冲下去。演示:搭会动的平台、骑东西、低重力、第三人称。
// @scope world
wh6.look({ time: 'neon', weather: { kind: 'fireflies', amount: 1 } });
const path = [[-1, 60, 26], [-8, 70, 23], [-14, 84, 18], [-16, 98, 12], [-12, 112, 6], [-10, 122, 1.2]];
wh6.put({ shape: 'path', points: path, at: [0, 0, 0], radius: 0.18, color: '#4ff0ff', glow: 4 });
wh6.put({ shape: 'path', points: path.map(([x, y, h]) => [x + 1.4, y, h]), at: [0, 0, 0], radius: 0.18, color: '#ff4fd8', glow: 4 });
const board = wh6.put({ shape: 'box', at: [path[0][0] + 0.7, path[0][1], path[0][2]], size: [0.5, 1.1, 0.08], color: '#ffd36b', glow: 1, solid: true });
const pad = wh6.put({ shape: 'cylinder', at: [-1, 52, wh6.ground(-1, 52)], size: [2.4, 2.4, 0.1], color: '#4ff0ff', glow: 2 });
wh6.hud.point(pad, '出发点'); let riding = false;
pad.on('touch', async () => {
  if (riding) return; riding = true; wh6.hud.point(null);
  wh6.me.freeze(true).view('third'); wh6.sound.fx('jump');
  wh6.on('tick', follow);
  board.set({ at: path[0] });
  for (let i = 1; i < path.length; i++) { const a = path[i - 1], b = path[i]; board.turn(Math.atan2(-(b[0] - a[0]), b[1] - a[1]) * 180 / Math.PI - board.rot, 0.3); await board.go(b, wh6.dist(a, b) / 11, { ease: 'linear' }); wh6.fx.burst(b, { n: 24, color: ['#4ff0ff', '#ff4fd8'] }); }
  riding = false; wh6.me.freeze(false).view('first'); wh6.hud.banner('到站', '踩一下蓝圈再来一次'); wh6.hud.point(pad, '出发点');
});
function follow() { if (riding) wh6.me.go([board.x, board.y, board.h + 0.1], board.rot * Math.PI / 180); }
