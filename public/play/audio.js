// 玩法的声音:音符、现成的音效、上传的音频。都从一个总音量出去,用户能一键静音。
const num = (v, lo, hi, d) => { v = Number(v); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d; };
const FX = { // [波形, 起音高, 末音高, 时长, 音量] 依次响
  coin: [['square', 988, 988, 0.07, 0.12], ['square', 1319, 1319, 0.22, 0.12]], win: [['triangle', 523, 523, 0.12, 0.25], ['triangle', 659, 659, 0.12, 0.25], ['triangle', 784, 784, 0.12, 0.25], ['triangle', 1047, 1047, 0.4, 0.28]],
  lose: [['sawtooth', 392, 370, 0.2, 0.14], ['sawtooth', 311, 294, 0.2, 0.14], ['sawtooth', 233, 175, 0.5, 0.15]], hit: [['noise', 900, 120, 0.12, 0.4]], jump: [['square', 260, 620, 0.14, 0.09]], whoosh: [['noise', 300, 2400, 0.35, 0.22]],
  bell: [['sine', 1175, 1175, 1.1, 0.24], ['sine', 1568, 1568, 1.4, 0.16]], step: [['noise', 500, 200, 0.06, 0.16]], click: [['triangle', 900, 700, 0.04, 0.15]], alarm: [['square', 880, 880, 0.14, 0.1], ['square', 660, 660, 0.14, 0.1], ['square', 880, 880, 0.14, 0.1]], boom: [['noise', 400, 40, 0.7, 0.6], ['sine', 90, 30, 0.6, 0.5]], magic: [['sine', 660, 1320, 0.16, 0.16], ['sine', 990, 1980, 0.2, 0.14], ['sine', 1320, 2640, 0.4, 0.12]],
};
export function createAudio({ fileUrl }) {
  let ctx = null, out = null, on = localStorage.getItem('sound') !== '0', live = 0, last = -1e9;
  const playing = new Map(), decoded = new Map();
  const ready = () => { if (!on) return false; if (!ctx) { try { ctx = new AudioContext(); } catch { return false; } out = ctx.createGain(); out.gain.value = 0.7; const lim = ctx.createDynamicsCompressor(); out.connect(lim).connect(ctx.destination); } if (ctx.state === 'suspended') ctx.resume().catch(() => {}); return true; };
  function blip(type, f0, f1, t, secs, vol, pan = 0) {
    if (live > 40) return; live++;
    const g = ctx.createGain(), p = ctx.createStereoPanner(); p.pan.value = pan; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.008); g.gain.setTargetAtTime(0, t + secs * 0.6, secs * 0.18); g.connect(p).connect(out);
    let s;
    if (type === 'noise') { const b = ctx.createBuffer(1, ctx.sampleRate * secs * 1.5, ctx.sampleRate), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; s = ctx.createBufferSource(); s.buffer = b; const l = ctx.createBiquadFilter(); l.type = 'bandpass'; l.Q.value = 0.8; l.frequency.setValueAtTime(f0, t); l.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + secs); s.connect(l).connect(g); } else { s = ctx.createOscillator(); s.type = ['sine', 'square', 'sawtooth', 'triangle'].includes(type) ? type : 'triangle'; s.frequency.setValueAtTime(f0, t); s.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + secs); s.connect(g); }
    s.onended = () => { live--; g.disconnect(); }; s.start(t); s.stop(t + secs * 1.5 + 0.02);
  }
  return {
    get on() { return on; }, get busy() { return playing.size > 0 || performance.now() - last < 8000; }, // 玩法自己在奏乐,配乐就让开
    toggle() { on = !on; localStorage.setItem('sound', on ? '1' : '0'); if (!on) this.clear(); return on; },
    run(o) {
      if (!ready()) return; const t = ctx.currentTime + num(o.at, 0, 20, 0), vol = num(o.vol, 0, 1, 0.3);
      if (o.act === 'note') { last = performance.now(); const f = 440 * 2 ** ((num(o.midi, 0, 127, 60) - 69) / 12); blip(o.wave, f, f * num(o.slide, 0.1, 8, 1), t, num(o.secs, 0.03, 8, 0.3), vol * 0.7, num(o.pan, -1, 1, 0)); }
      else if (o.act === 'fx') { let at = t; for (const [w, a, b, s, v] of FX[o.name] || FX.click) { const k = num(o.pitch, 0.25, 4, 1); blip(w, a * k, b * k, at, s, v * num(o.vol, 0, 2, 1)); at += s * 0.8; } }
      else if (o.act === 'play') { const url = fileUrl(o.file); if (!url || playing.has(o.file)) return; playing.set(o.file, null); if (!decoded.has(url)) decoded.set(url, fetch(url).then((r) => r.arrayBuffer()).then((b) => ctx.decodeAudioData(b))); decoded.get(url).then((b) => { if (!playing.has(o.file)) return; const s = ctx.createBufferSource(), g = ctx.createGain(); s.buffer = b; s.loop = !!o.loop; g.gain.value = vol; s.connect(g).connect(out); s.onended = () => playing.delete(o.file); s.start(); playing.set(o.file, s); }).catch(() => playing.delete(o.file)); }
      else if (o.act === 'stop') { for (const [k, s] of playing) if (!o.file || k === o.file) { try { s?.stop(); } catch {} playing.delete(k); } }
    },
    clear() { for (const s of playing.values()) try { s?.stop(); } catch {} playing.clear(); },
  };
}
