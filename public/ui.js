// 进校园以后的界面:暂停菜单、在线同学、设置、手机上的按钮、淡出的操作提示。样子在 hud.css。
const el = (tag, p = {}, ...kids) => { const n = Object.assign(document.createElement(tag), p); n.append(...kids.filter(Boolean)); return n; }, $ = (q) => document.querySelector(q);
const kept = (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch { return d; } }, keep = (k, v) => { try { localStorage.setItem(k, v); } catch {} };

export const prefs = { get feel() { return Math.min(2.5, Math.max(0.3, +kept('feel', 1) || 1)); }, get stats() { return kept('stats', '0') === '1'; }, get third() { return kept('third', '1') === '1'; }, set third(v) { keep('third', v ? '1' : '0'); } };

export function createUI({ touch, me, others, account, onOpen, onShut, setThird, jump }) {
  const menu = $('#menu'), list = $('#mates'), hints = $('#keys'), pads = $('#pads'); let open = false, seen = '';
  // ---------------------------------------------------------------- 菜单
  function toggle(v = !open, quiet = false) { if (v === open) return; open = v; menu.hidden = !v; $('#btnMenu').setAttribute('aria-expanded', String(v)); if (v) { onOpen(); seen = ''; mates(); if (!touch) $('#btnBack').focus({ preventScroll: true }); } else { document.activeElement?.blur?.(); onShut(quiet); } }
  $('#btnMenu').onclick = () => toggle(); $('#btnBack').onclick = () => toggle(false); menu.addEventListener('click', (e) => { if (e.target === menu) toggle(false); });
  $('#tools').addEventListener('click', (e) => { const b = e.target.closest?.('button'); if (b && b.id !== 'btnBack') toggle(false, true); }, true); // 点了哪一项,菜单先让开
  // 在线的同学:名字、离你多远,点一下走到旁边
  function mates() {
    const l = [...others.values()].map((o) => [o, Math.round(Math.hypot(o.x - me.x, o.y - me.y))]).sort((a, b) => a[1] - b[1]), key = l.map(([o, d]) => `${o.id}${o.name}${d}`).join(); if (key === seen && list.childNodes.length) return; seen = key;
    list.replaceChildren(el('li', { className: 'self' }, el('b', { textContent: account.name || '访客' }), el('span', { textContent: '你' })), ...l.slice(0, 40).map(([o, d]) => el('li', {}, el('b', { textContent: o.name }), el('span', { textContent: `${d} 米` }), el('button', { type: 'button', textContent: '过去', onclick: () => { toggle(false); go?.(o); } })))); $('#count').textContent = `${others.size + 1} 人在线`;
  }
  let go = null;
  // ---------------------------------------------------------------- 设置
  const feel = $('#feel'); feel.value = prefs.feel; feel.oninput = () => keep('feel', feel.value);
  const stats = $('#stats'); stats.checked = prefs.stats; const fps = $('#fps'); stats.onchange = () => { keep('stats', stats.checked ? '1' : '0'); fps.hidden = !stats.checked; }; fps.hidden = !prefs.stats;
  const view = () => { $('#btnView').textContent = me.third ? '视角:背后' : '视角:眼睛'; }; $('#btnView').onclick = () => { setThird(!me.third); view(); };
  // ---------------------------------------------------------------- 手机按钮
  const pad = (id, label, down) => { const b = el('button', { type: 'button', id, ariaLabel: label }); b.addEventListener('pointerdown', (e) => { e.preventDefault(); down(b); }); pads.append(b); return b; };
  if (touch) { pad('padView', '换视角', () => { setThird(!me.third); view(); }); pad('padRun', '一直跑', (b) => { me.dash = !me.dash; b.setAttribute('aria-pressed', String(me.dash)); }); }
  const hop = touch && pad('padJump', '跳', jump); if (hop) hop.hidden = true;
  // ---------------------------------------------------------------- 刚进来时提示几秒按键
  const cap = (k, t) => el('span', {}, el('kbd', { textContent: k }), t); let fade = 0;
  function tips() { if (touch) return; hints.replaceChildren(cap('WASD', '走'), cap('Shift', '跑'), me.canJump ? cap('空格', '跳') : '', cap('V', '视角'), cap('M', '地图'), cap('回车', '聊天'), cap('Esc', '菜单')); hints.hidden = false; hints.classList.remove('gone'); clearTimeout(fade); fade = setTimeout(() => hints.classList.add('gone'), 14000); }
  // 合并、批注有几条等着看:标在菜单按钮上
  const due = () => { const n = ['#btnMerge', '#btnStudio'].reduce((a, q) => a + Number(/\((\d+)\)/.exec($(q).hidden ? '' : $(q).textContent)?.[1] || 0), 0), u = $('#due'); if (u.textContent !== String(n)) u.textContent = n; u.hidden = !n; }; let beat = 0;
  return {
    toggle, view, tips, get open() { return open; }, set go(f) { go = f; },
    /** 走到一个地方,上面浮出地名 */
    place(text) { const n = $('#place'); n.textContent = text; n.hidden = false; n.style.animation = 'none'; void n.offsetWidth; n.style.animation = ''; },
    frame() { if (++beat % 30 === 0) due(); if (open && beat % 15 === 0) mates(); if (hop && hop.hidden === !!me.canJump) hop.hidden = !me.canJump; },
  };
}
