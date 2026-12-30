// @title 拾光
// @about 全校散着 12 颗发光的星,越快收齐越好。有榜单,有倒计时。
// @scope world
const spots = wh6.places.map((p) => [p.x, p.y]);
let got = 0, t0 = 0, left = [];
const N = 12;

function begin() {
  for (const s of left) s.remove();
  got = 0; t0 = wh6.time; left = [];
  for (let i = 0; i < N; i++) {
    // 在地标附近挑能站人的地方
    let x, y, n = 0;
    do { const c = spots[i % spots.length]; x = c[0] + wh6.rand(-9, 9); y = c[1] + wh6.rand(-9, 9); } while (!wh6.walkable(x, y) && ++n < 40);
    const s = wh6.put({ shape: 'sphere', at: [x, y, wh6.ground(x, y) + 0.9], size: 0.35, color: '#ffe27a', glow: 5, bob: 0.12, light: { color: '#ffd36b', power: 6, range: 7 } });
    s.on('touch', () => take(s));
    left.push(s);
  }
  wh6.hud.banner('拾光', `${N} 颗星藏在学校各处`);
  show();
}
function show() {
  wh6.hud.text('n', `✦ ${got} / ${N}`, { at: 'top', size: 26 });
  const near = left.slice().sort((a, b) => wh6.dist(a, wh6.me) - wh6.dist(b, wh6.me))[0];
  wh6.hud.point(near || null, '最近的星');
}
async function take(s) {
  left.splice(left.indexOf(s), 1); s.remove(); got++;
  wh6.fx.burst([s.x, s.y, s.h], { n: 60, color: ['#fff3c4', '#ffb03b'], speed: 3 });
  wh6.sound.note(['C5', 'D5', 'E5', 'G5', 'A5', 'C6'][got % 6], 0.35, { wave: 'triangle' });
  show();
  if (got < N) return;
  const secs = Math.round((wh6.time - t0) * 10) / 10;
  wh6.board.add(secs, { order: 'low' });
  const top = await wh6.board.top();
  const again = await wh6.hud.ask(`${secs} 秒收齐`, top.slice(0, 5).map((r, i) => `${i + 1}. ${r.name} ${r.score} 秒`).join('\n') || '你是第一个', ['再来', '不玩了']);
  if (again === 0) begin(); else wh6.end();
}
wh6.on('tick', () => { wh6.hud.text('t', `${(wh6.time - t0).toFixed(1)} 秒`, { at: 'top', size: 16 }); });
let beat = 0; wh6.on('tick', (dt) => { if ((beat += dt) > 1) { beat = 0; if (left.length) show(); } });
begin();
