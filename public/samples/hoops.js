// @title 三分大赛
// @about 站在篮筐前,60 秒里能投进几个。按 F 或点一下投篮,准星瞄高一点。
// @spot -40 100 18
// 这个例子演示:在一个地点原地玩、球的物理、瞄准、榜单
const C = [-40, 100], H = wh6.ground(...C), RIM = [C[0], C[1] + 7, H + 3.05];
wh6.put({ shape: 'torus', at: [RIM[0], RIM[1], RIM[2]], size: [0.9, 0.9, 0.06], color: '#ff6a2b', glow: 1.5, tilt: [90, 0] });
wh6.put({ shape: 'box', at: [RIM[0], RIM[1] + 0.6, RIM[2] - 0.1], size: [1.8, 0.05, 1.1], color: '#ffffff', opacity: 0.5, solid: true });
wh6.put({ shape: 'cylinder', at: [RIM[0], RIM[1] + 0.8, H], size: [0.18, 0.18, 3.9], color: '#3a4450', solid: true });
let score = 0, on = true; const balls = [];
wh6.hud.text('s', '0', { at: 'top', size: 40 });
wh6.hud.clock('c', 60, finish);
function shoot() {
  if (!on || balls.length > 8) return;
  const f = wh6.me.face, b = wh6.ball({ at: [wh6.me.x - Math.sin(f) * 0.6, wh6.me.y + Math.cos(f) * 0.6, wh6.me.h + 1.9], r: 0.14, color: '#e8742c', still: true, bounce: 0.6 });
  const d = wh6.dist(wh6.me, RIM), v = Math.sqrt(9.8 * d * 1.25) , up = v * 0.78, go = d / ((up + Math.sqrt(Math.max(0.1, up * up - 2 * 9.8 * 1.15))) / 9.8);
  b.kick(-Math.sin(f) * go, Math.cos(f) * go, up); b.data.last = b.h; balls.push(b);
  setTimeout(() => { b.remove(); balls.splice(balls.indexOf(b), 1); }, 4000);
}
wh6.on('tick', () => { for (const b of balls) { if (!b.data.in && b.data.last >= RIM[2] && b.h < RIM[2] && wh6.dist(b, RIM) < 0.42) { b.data.in = true; score++; wh6.hud.text('s', score, { at: 'top', size: 40 }); wh6.sound.fx('coin'); wh6.fx.burst(RIM, { n: 30, color: '#ff9a3b' }); } b.data.last = b.h; } });
wh6.on('key', (k, down) => { if (down && k === 'f') shoot(); });
wh6.on('click', shoot);
async function finish() { on = false; wh6.board.add(score, { name: '60 秒投篮' }); const top = await wh6.board.top('60 秒投篮'); await wh6.hud.ask(`进了 ${score} 个`, top.slice(0, 5).map((r, i) => `${i + 1}. ${r.name} ${r.score}`).join('\n'), ['好']); wh6.end(); }
