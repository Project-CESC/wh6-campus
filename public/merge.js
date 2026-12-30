// 站长的合并面板:同学交上来的平行世界,一条条挑进主世界;主世界里现有的,也在这里开关、退回。
const el = (tag, props = {}, ...kids) => { const n = document.createElement(tag); for (const [k, v] of Object.entries(props)) if (k === 'class') n.className = v; else n[k] = v; n.append(...kids.flat().filter((x) => x || x === 0)); return n; };

export function createMerge({ api, say, me, button, go, here, reload }) {
  const box = el('aside', { id: 'merge', hidden: true }); document.body.append(box);
  const post = async (u, b) => (await api(u, b)).json();
  let data = null, open = false, count = 0, opened = null; const picks = new Map(), gates = new Map(), forced = new Set();
  const badge = () => { button.textContent = count ? `合并 (${count})` : '合并'; };
  async function load() { try { data = await (await api('/api/worlds/queue')).json(); count = data.pending.length; badge(); draw(); } catch (e) { say(e.message); } }
  const act = (label, fn, cls = '') => { const b = el('button', { type: 'button', class: cls, textContent: label }); b.onclick = async () => { b.disabled = true; try { await fn(); await load(); } catch (e) { if (!e.quiet) say(e.message); b.disabled = false; } }; return b; };
  const sure = (label, fn) => { let t = 0; const b = act(label, async () => { if (Date.now() - t > 4000) { t = Date.now(); b.textContent = '再点一下'; b.disabled = false; setTimeout(() => { b.textContent = label; }, 4000); throw Object.assign(new Error('再点一下确定'), { quiet: true }); } await fn(); }); return b; };
  const when = (t) => new Date(t).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });
  const to = (at, label = '去看') => at && el('button', { type: 'button', textContent: label, onclick: () => { me.x = at[0] + 3; me.y = at[1] - 7; me.yaw = 0.35; me.z = undefined; me.h = undefined; me.air = 0; } });
  const select = (list, value, set) => { const s = el('select', { onchange: () => set(s.value) }, Object.entries(list).map(([v, t]) => el('option', { value: v, textContent: t }))); s.value = value; return s; };

  function card(w) {
    const want = picks.get(w.id) || new Set(w.items.filter((x) => !x.gone && !x.merged && !x.clash).map((x) => x.key)); picks.set(w.id, want);
    const head = el('header', {}, el('b', { textContent: w.name }), el('span', { textContent: `${w.author} · ${when(w.review.at)} 交的` }));
    if (opened !== w.id) return el('article', {}, head, el('div', { class: 'row' }, el('button', { type: 'button', class: 'hot', textContent: '进去看看', onclick: () => { opened = w.id; go(w.id, { title: w.name }); draw(); } }), el('button', { type: 'button', textContent: `${w.items.length} 条改动`, onclick: () => { opened = w.id; draw(); } })));
    const line = (x) => {
      const c = el('input', { type: 'checkbox', checked: want.has(x.key), onchange: () => { if (c.checked) want.add(x.key); else want.delete(x.key); forced.delete(w.id); draw(); } });
      return el('div', { class: 'item' }, el('label', {}, c, el('b', { textContent: x.title }), el('span', { textContent: [x.what, x.merged && '已经在主世界了'].filter(Boolean).join(' · ') })),
        x.fix && el('p', { textContent: `依据:${x.fix}` }), x.real && !x.fix && el('p', { class: 'warn', textContent: '动了学校原有的东西,没写依据' }), ...(x.clash || []).map((t) => el('p', { class: 'warn', textContent: `撞了:${t}` })), here() === w.id && to(x.at));
    };
    const mod = (x) => {
      const key = `${w.id}/${x.mod}`, g = gates.get(key) || { name: x.gate?.name || x.title, style: x.gate?.style || 'arch', mode: x.gate?.mode || (x.scope === 'spot' ? 'here' : 'enter'), at: x.gate?.at || x.entrance, rot: x.gate?.rot || 0 }; gates.set(key, g);
      const name = el('input', { type: 'text', value: g.name, maxLength: 20, oninput: () => { g.name = name.value; } });
      return el('div', { class: 'item' }, line(x).firstChild, x.about && el('p', { textContent: x.about }),
        want.has(x.key) && el('div', { class: 'gate' }, el('p', { textContent: '在主世界放一个入口' }), el('div', { class: 'row' }, name, select(data.styles, g.style, (v) => { g.style = v; }), select({ here: '在原地玩', enter: '进去玩(单独一份世界)' }, g.mode, (v) => { g.mode = v; draw(); })),
          el('div', { class: 'row' }, el('span', { textContent: g.at ? `位置 ${g.at.slice(0, 2).map((v) => Math.round(v)).join(', ')}` : '还没定位置' }), el('button', { type: 'button', textContent: '放在我面前', onclick: () => { g.at = [+(me.x - Math.sin(me.yaw) * 3).toFixed(2), +(me.y + Math.cos(me.yaw) * 3).toFixed(2)]; g.rot = Math.round(me.yaw * 180 / Math.PI); draw(); } }), to(g.at, '去看位置')),
          g.mode === 'here' && el('p', { class: 'hint', textContent: `入口周围 ${Math.round(x.spot?.[2] || 25)} 米里玩,走远自动结束。${x.scope === 'world' ? '这个玩法是按全校设计的,更适合“进去玩”。' : ''}` })));
    };
    const groups = [['修复原样(要看依据)', w.items.filter((x) => x.kind === 'map' && (x.line === 'fix' || x.real) && !x.gone), line], ['装饰和气氛', w.items.filter((x) => x.kind === 'map' && x.line !== 'fix' && !x.real && !x.gone), line], ['玩法', w.items.filter((x) => x.kind === 'mod'), mod], ['作者后来去掉的', w.items.filter((x) => x.gone), line]];
    const why = el('input', { type: 'text', maxLength: 200, placeholder: '退回的话,写一句为什么' }), force = forced.has(w.id);
    return el('article', { class: 'open' }, head, w.review.note && el('p', { textContent: `他说:${w.review.note}` }),
      el('div', { class: 'row' }, here() !== w.id ? el('button', { type: 'button', class: 'hot', textContent: '进去看看', onclick: () => go(w.id, { title: w.name }) }) : el('span', { textContent: '你正站在这个世界里' }), el('button', { type: 'button', textContent: '收起', onclick: () => { opened = null; draw(); } })),
      ...groups.filter(([, l]) => l.length).flatMap(([t, l, f]) => [el('h3', { textContent: t }), ...l.map(f)]),
      el('div', { class: 'row' }, act(force ? '撞了也合并' : `把挑中的 ${want.size} 条合并进主世界`, async () => {
        const pick = [...want], g = Object.fromEntries(w.items.filter((x) => x.kind === 'mod' && want.has(x.key)).map((x) => [x.mod, gates.get(`${w.id}/${x.mod}`)]));
        try { const r = await post(`/api/worlds/${w.id}/review`, { act: 'approve', pick, gates: g, force }); say(`${r.took.length} 条进主世界了`); opened = null; picks.delete(w.id); if (here() === w.id) go('main'); } catch (e) { if (/撞了/.test(e.message)) { forced.add(w.id); setTimeout(draw); } throw e; }
      }, 'hot')), el('div', { class: 'row' }, why, act('退回', () => post(`/api/worlds/${w.id}/review`, { act: 'reject', reply: why.value }))));
  }
  function draw() {
    if (!open || !data) return;
    const layer = (l) => el('article', { class: l.on ? '' : 'off' }, el('header', {}, el('b', { textContent: l.name }), el('span', { textContent: `${l.author} · ${when(l.at)}` })),
      ...l.items.map((x) => el('div', { class: 'item row' }, el('span', { textContent: `${x.title}(${x.what})` }), here() === 'main' && to(x.at), sure('拿掉', () => post(`/api/layers/${l.key}`, { act: 'drop', item: x.key })))),
      el('div', { class: 'row' }, act(l.on ? '先关掉' : '打开', () => post(`/api/layers/${l.key}`, { act: l.on ? 'off' : 'on' })), l.older > 0 && act('退回上一版', () => post(`/api/layers/${l.key}`, { act: 'back' })), sure('全部拿掉', () => post(`/api/layers/${l.key}`, { act: 'remove' }))));
    const gate = (g) => { const set = (o) => post(`/api/gates/${g.key}`, { act: 'set', ...o }).then(load).catch((e) => say(e.message)); return el('article', { class: g.on ? '' : 'off' }, el('header', {}, el('b', { textContent: g.name }), el('span', { textContent: `${g.author} 做的` })),
      el('div', { class: 'row' }, select(data.styles, g.style, (v) => set({ style: v })), select({ here: '在原地玩', enter: '进去玩' }, g.mode, (v) => set({ mode: v })), here() === 'main' && to(g.at), here() === 'main' && act('搬到我面前', () => post(`/api/gates/${g.key}`, { act: 'set', at: [+(me.x - Math.sin(me.yaw) * 3).toFixed(2), +(me.y + Math.cos(me.yaw) * 3).toFixed(2)], rot: Math.round(me.yaw * 180 / Math.PI) }))),
      el('div', { class: 'row' }, act(g.on ? '先关掉' : '打开', () => post(`/api/gates/${g.key}`, { act: g.on ? 'off' : 'on' })), g.older > 0 && act('退回上一版', () => post(`/api/gates/${g.key}`, { act: 'back' })), sure('拿掉', () => post(`/api/gates/${g.key}`, { act: 'remove' })))); };
    box.replaceChildren(el('header', {}, el('b', { textContent: '合并进主世界' }), el('button', { type: 'button', textContent: '关', onclick: () => toggle(false) })),
      ...(data.pending.length ? data.pending.map(card) : [el('p', { class: 'hint', textContent: '没有等你看的。同学在“创作工坊”里点“交给站长”,就会出现在这里。' })]),
      data.gates.length > 0 && el('h3', { textContent: '主世界里的玩法入口' }), ...data.gates.map(gate), data.layers.length > 0 && el('h3', { textContent: '已经并进主世界的' }), ...data.layers.map(layer),
      data.shared.length > 0 && el('h3', { textContent: '公开的平行世界' }), ...data.shared.map((w) => el('article', {}, el('header', {}, el('b', { textContent: w.name }), el('span', { textContent: `${w.author}${w.banned ? ' · 被你收起来了' : ''}` })), el('div', { class: 'row' }, el('button', { type: 'button', textContent: '进去看看', onclick: () => go(w.id, { title: w.name }) }), w.banned ? act('放出来', () => post(`/api/worlds/${w.id}/review`, { act: 'unban' })) : sure('收起来', () => post(`/api/worlds/${w.id}/review`, { act: 'ban' }))))));
  }
  function toggle(v = !open) { open = v; box.hidden = !v; if (v) { document.exitPointerLock?.(); load(); } }
  void reload;
  return { toggle, load, get data() { return data; }, message(m) { if (m.worlds === undefined) return; count = m.worlds; badge(); if (open) load(); } };
}
