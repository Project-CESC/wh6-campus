// @title 鬼抓人
// @about 几个人一起玩:谁是鬼由大家的电脑说好,碰到就换人。一个人的时候有机器人陪你。
// @scope world
// 这个例子演示联机:room.set 存大家都看得到的状态,room.send 发一次性的消息,isHost 是说了算的那台电脑
const me = wh6.me; let shield = 0, bot = null, since = 0;
const it = () => wh6.room.get('it');
function mark() {
  const mine = it() === me.id;
  wh6.hud.text('it', mine ? '你是鬼,去碰别人' : it() === 'bot' ? '机器人是鬼,跑' : `${wh6.players.find((p) => p.id === it())?.name || '……'} 是鬼,跑`, { at: 'top', size: 22, color: mine ? '#ff5a5a' : '#ffffff' });
  me.speedup(mine ? 1.15 : 1); me.wear(mine ? { shape: 'cone', at: [0, 0, 1.95], size: [0.3, 0.3, 0.45], color: '#ff2f4f', glow: 2 } : null);
}
wh6.on('state', (k) => { if (k === 'it') { shield = wh6.time + 3; since = wh6.time; mark(); wh6.sound.fx('hit'); } });
wh6.on('tick', () => {
  // 只有主机负责开局和补位,免得每台电脑各说各的
  if (wh6.isHost) {
    const all = [me.id, ...wh6.players.map((p) => p.id)];
    if (!it() || (it() !== 'bot' && !all.includes(it()))) { wh6.room.set('it', all.length > 1 ? wh6.pick(all) : 'bot'); mark(); shield = wh6.time + 3; }
  }
  if (!wh6.players.length) { // 一个人:机器人当鬼
    if (!bot) { bot = wh6.npc({ at: [me.x + 12, me.y], name: '机器人', look: { top: '#ff2f4f' } }); bot.follow(me, 0.5, 2.6); }
    if (it() === 'bot' && wh6.time > shield && wh6.dist(bot, me) < 1) { wh6.hud.toast(`坚持了 ${Math.round(wh6.time - since)} 秒`); wh6.board.add(Math.round(wh6.time - since), { name: '坚持最久' }); shield = wh6.time + 4; since = wh6.time; bot.set({ at: [me.x + wh6.rand(-14, 14), me.y + 12] }); bot.follow(me, 0.5, 2.6 + wh6.rand(0.8)); }
  } else if (bot) { bot.remove(); bot = null; }
  if (it() === me.id && wh6.time > shield) for (const p of wh6.players) if (wh6.dist(p, me) < 1.2) { wh6.room.set('it', p.id); wh6.room.send('抓到', { who: p.name, by: me.name }); wh6.hud.toast(`抓到 ${p.name}`); shield = wh6.time + 3; mark(); break; }
});
wh6.on('message', (type, d) => { if (type === '抓到') wh6.hud.toast(`${d.by} 抓到了 ${d.who}`); });
wh6.on('start', mark);
