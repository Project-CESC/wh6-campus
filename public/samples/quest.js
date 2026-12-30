// @title 门卫大爷的怀表
// @about 一段小剧情:大爷的怀表丢了,帮他找回来。有对话、选择、存档。
// @spot -1 4 30
const at = [2.5, 3], old = wh6.npc({ at, rot: 90, name: '门卫大爷', look: { top: '#5b6b7a', bottom: '#30343a', hat: '#223344' } });
let step = wh6.load('step', 0), watch = null;
const SAY = [
  async () => { const c = await wh6.hud.ask('门卫大爷', '同学,我那块怀表不见了,早上还在花坛边修剪来着……', ['我帮您找', '赶时间']); if (c === 0) go(1); else old.say('唉,这孩子'); },
  async () => { old.say('就在前面花坛那一带,会反光的'); },
  async () => { await wh6.hud.ask('门卫大爷', '就是它!我老伴儿送的。来,这个给你。', ['谢谢大爷']); wh6.me.wear({ shape: 'torus', at: [0, 0, 1.98], size: [0.4, 0.4, 0.06], color: '#ffd36b', glow: 2, tilt: [90, 0] }); wh6.sound.fx('win'); wh6.fx.burst([...at, 2], { n: 120, color: ['#ffd36b', '#ffffff'] }); go(3); },
  async () => { old.say('校门给你留着,早点回家'); }];
function go(n) { step = n; wh6.save('step', n); scene(); }
function scene() {
  watch?.remove(); watch = null; wh6.hud.point(null);
  if (step === 1) { watch = wh6.put({ shape: 'cylinder', at: [-5, 14, wh6.ground(-5, 14) + 0.05], size: [0.25, 0.25, 0.05], color: '#e8c25a', metal: 1, rough: 0.2, glow: 0.6, spin: 1 }); watch.on('touch', () => { wh6.sound.fx('coin'); wh6.hud.toast('捡到一块怀表'); go(2); }); wh6.hud.text('q', '找到大爷的怀表', { at: 'left' }); }
  else if (step === 2) { wh6.hud.text('q', '把怀表还给大爷', { at: 'left' }); wh6.hud.point(old, '门卫大爷'); }
  else wh6.hud.text('q', null);
}
let talking = false;
wh6.hud.text('tip', null);
wh6.on('tick', () => { const near = old.near(2.2); wh6.hud.text('tip', near && !talking ? '按 E 说话' : null, { at: 'bottom' }); });
const talk = async () => { if (talking || !old.near(2.2)) return; talking = true; await SAY[step](); talking = false; };
wh6.on('key', (k, down) => { if (down && k === 'e') talk(); });
old.on('click', talk);
scene();
