// 选自己的形象:五种发型、两种细线颜色。点了马上换,别人也马上看到。
import { STYLES, LINES } from './people.js';

export function createLook({ button, now, pick, onOpen, onClose }) {
  const el = (tag, p = {}, ...kids) => { const n = Object.assign(document.createElement(tag), p); n.append(...kids); return n; };
  let box = null;
  const close = () => { if (!box) return; box.remove(); box = null; button.setAttribute('aria-expanded', 'false'); onClose?.(); };
  function open() {
    onOpen?.(); close(); button.setAttribute('aria-expanded', 'true'); let [style, line] = now();
    const cards = STYLES.map((s) => { const img = el('img', { alt: '', width: 105, height: 140 }), b = el('button', { type: 'button' }, img, el('span', { textContent: s.name })); b.onclick = () => set(s.id, line); return { b, img, id: s.id }; });
    const dots = LINES.map((l) => { const b = el('button', { type: 'button' }, el('i', { className: `line-${l.id}` }), l.name); b.onclick = () => set(style, l.id); return { b, id: l.id }; });
    const show = () => { for (const c of cards) { c.b.setAttribute('aria-pressed', String(c.id === style)); const u = `/people/${c.id}${line}-s.webp`; if (c.img.getAttribute('src') !== u) c.img.src = u; } for (const d of dots) d.b.setAttribute('aria-pressed', String(d.id === line)); };
    function set(s, l) { if (s === style && l === line) return; style = s; line = l; show(); pick(style + line); }
    const done = el('button', { type: 'button', className: 'done', textContent: '好了', onclick: close });
    box = el('section', { id: 'looks', className: 'hud' }, el('b', { textContent: '选形象' }), el('div', { className: 'who' }, ...cards.map((c) => c.b)), el('div', { className: 'foot' }, ...dots.map((d) => d.b), done)); box.setAttribute('aria-label', '选形象'); show();
    document.querySelector('#hud').append(box); cards.find((c) => c.id === style)?.b.focus();
    box.addEventListener('keydown', (e) => { if (e.key === 'Escape') { close(); button.focus(); } e.stopPropagation(); });
  }
  button.onclick = () => (box ? close() : open());
  return { close, get open() { return !!box; } };
}
