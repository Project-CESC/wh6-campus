// @title 下课抢饭
// @about 铃一响就往二层平台冲,路上捡三张饭票,抢在同学前面打到红烧肉。
// @scope world
// @entrance -30 60
// 学这个:倒计时、大家抢的东西、会自己绕楼上楼梯的对手(walkTo)、榜单、再来一局
const START = [-6, 60], END = [-93, 16.5], TICKETS = [[-22, 62], [-30, 40], [-62, 35]];
const RIVALS = [['小胖', '#d9483b', 3.6], ['班长', '#3b6fd9', 4.1], ['体育生', '#2f9d5b', 4.7]];
let have = 0, running = false, t0 = 0, things = [], done = [];
const clean = () => { for (const t of things) t.remove(); things = []; };
async function round() {
  clean(); have = 0; done = []; running = false;
  wh6.me.go(...START); wh6.me.freeze(true); wh6.me.view('third');
  wh6.hud.text('饭票', '0 / 3', { at: 'top', size: 26, color: '#ffd166' });
  for (const [i, at] of TICKETS.entries()) {
    const t = wh6.put({ shape: 'box', at: [...at, wh6.ground(...at) + 1], size: [0.7, 0.08, 0.4], color: '#ffd166', glow: 2, spin: 1.5, bob: 0.15, label: '饭票' });
    t.on('touch', () => { if (!running) return; t.remove(); have++; wh6.sound.fx('coin'); wh6.fx.burst([...at, 1.2], { n: 40, color: ['#ffd166', '#fff'] }); wh6.hud.text('饭票', `${have} / 3`, { at: 'top', size: 26, color: '#ffd166' }); if (have === 3) wh6.hud.point(goal, '打饭窗口'); });
    things.push(t);
  }
  const goal = wh6.put({ shape: 'torus', at: [...END, wh6.ground(...END) + 0.4], size: 2.4, color: '#ff5a3c', glow: 3, label: '打饭窗口' }); things.push(goal);
  const rivals = RIVALS.map(([name, top, speed], i) => { const n = wh6.npc({ at: [START[0] - 2 + i * 2, START[1] - 2], name, look: { top }, speed }); things.push(n); return { n, name, speed }; });
  wh6.hud.banner('下课抢饭', '捡满 3 张饭票,第一个冲到打饭窗口');
  for (const n of [3, 2, 1]) { wh6.hud.text('倒数', n, { at: 'center', size: 80, color: '#fff' }); wh6.sound.fx('click'); await wh6.wait(1); }
  wh6.hud.text('倒数', null); wh6.sound.fx('bell'); wh6.me.freeze(false); wh6.me.speedup(1.4); running = true; t0 = wh6.time;
  for (const r of rivals) (async () => { for (const p of [...TICKETS, END]) await r.n.walkTo(...p); if (running) { done.push(r.name); wh6.hud.toast(`${r.name}打到饭了`); } })();
  goal.on('touch', async () => {
    if (!running) return; if (have < 3) { wh6.hud.toast('阿姨:饭票呢?'); return; }
    running = false; const s = Math.round((wh6.time - t0) * 10) / 10, place = done.length + 1;
    wh6.sound.fx(place === 1 ? 'win' : 'lose'); wh6.board.add(s, { name: '最快打到饭', order: 'low' });
    const top = await wh6.board.top('最快打到饭');
    const k = await wh6.hud.ask(place === 1 ? '最后一份红烧肉是你的' : `第 ${place} 名,只剩青菜了`, `用时 ${s} 秒\n${top.slice(0, 5).map((r, i) => `${i + 1}. ${r.name} ${r.score}`).join('\n')}`, ['再来一次', '不玩了']);
    if (k === 0) round(); else wh6.end();
  });
}
round();
