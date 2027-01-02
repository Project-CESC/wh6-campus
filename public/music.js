// 配乐:真乐器录好的曲子(public/music)。一首约 1 MB,什么时候下由用的人定,别和校园模型抢网。
// 用一个 <audio> 放,不整首解开,手机也不占内存。下不下来就当没有,不打扰。
export function createMusic({ pick, allowed = () => true, level = 0.5, gap = () => 3000, onStart }) {
  let ctx = null, gain = null, tag = null, src = '', has = false, going = false, loading = false, next = 0, rest = 0, fails = 0, dead = false;
  const fade = (v, s) => { gain.gain.cancelScheduledValues(ctx.currentTime); gain.gain.setTargetAtTime(v, ctx.currentTime, s / 3); };
  function build() {
    ctx = new AudioContext(); gain = ctx.createGain(); gain.gain.value = 0; gain.connect(ctx.destination);
    tag = new Audio(); ctx.createMediaElementSource(tag).connect(gain);
    tag.onended = () => { has = going = false; next = performance.now() + gap(); };
  }
  async function load() {
    loading = true;
    try {
      const r = await fetch(`/music/${pick()}.m4a`, { priority: 'low' }); if (!r.ok) throw new Error(r.status);
      const b = await r.blob(); if (dead) return;
      if (!ctx) build(); if (src) URL.revokeObjectURL(src); tag.src = src = URL.createObjectURL(b); has = true; fails = 0;
    } catch (e) { fails++; next = performance.now() + 30000 * 2 ** fails; console.info('配乐没下来', e.message); }
    loading = false; tick();
  }
  function play() {
    if (ctx.state !== 'running') ctx.resume().catch(() => {});
    clearTimeout(rest); going = true;
    tag.play().then(() => { if (going && !dead) { fade(level, 2); onStart?.(); } }, () => { going = false; }); // 浏览器要先点一下才给出声,见 poke
  }
  function hush(s = 1) { going = false; fade(0, s); clearTimeout(rest); rest = setTimeout(() => tag.pause(), s * 1500); }
  function tick() {
    if (dead) return; const ok = allowed() && !document.hidden;
    if (!ok) { if (going) hush(document.hidden ? 0.2 : 1); return; }
    if (has) { if (!going) play(); } else if (!loading && performance.now() >= next && fails < 4) load();
  }
  const poke = () => { if (ctx && ctx.state !== 'running') ctx.resume().catch(() => {}); if (has && !going) tick(); };
  const timer = setInterval(tick, 500); for (const n of ['pointerup', 'keydown']) addEventListener(n, poke, true); document.addEventListener('visibilitychange', tick); tick();
  return {
    tick, get playing() { return going && !tag.paused; }, get at() { return tag?.currentTime || 0; },
    stop() { if (dead) return; dead = true; clearInterval(timer); for (const n of ['pointerup', 'keydown']) removeEventListener(n, poke, true); document.removeEventListener('visibilitychange', tick); if (ctx) { hush(1); setTimeout(() => { ctx.close(); URL.revokeObjectURL(src); }, 2500); } },
  };
}
