// 効果音はすべてWebAudioで合成(素材ファイルなし)
import { settings } from './store';

let ctx: AudioContext | null = null;
function ac(): AudioContext | null {
  if (!settings.sound) return null;
  if (!ctx) {
    try { ctx = new AudioContext(); } catch { return null; }
  }
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}
export function unlockAudio() { ac(); }
export function muteAll(on: boolean) { if (!ctx) return; void (on ? ctx.suspend() : ctx.resume()); }

function tone(freq: number, dur: number, opt: { type?: OscillatorType; vol?: number; at?: number; slide?: number } = {}) {
  const a = ac(); if (!a) return;
  const t = a.currentTime + (opt.at ?? 0);
  const o = a.createOscillator(), g = a.createGain();
  o.type = opt.type ?? 'sine';
  o.frequency.setValueAtTime(freq, t);
  if (opt.slide) o.frequency.exponentialRampToValueAtTime(opt.slide, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(opt.vol ?? 0.15, t + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(a.destination);
  o.start(t); o.stop(t + dur + 0.02);
}
function noise(dur: number, vol = 0.12, at = 0, lp = 900) {
  const a = ac(); if (!a) return;
  const t = a.currentTime + at, n = Math.floor(a.sampleRate * dur);
  const buf = a.createBuffer(1, n, a.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
  const s = a.createBufferSource(), f = a.createBiquadFilter(), g = a.createGain();
  s.buffer = buf; f.type = 'lowpass'; f.frequency.value = lp; g.gain.value = vol;
  s.connect(f).connect(g).connect(a.destination);
  s.start(t);
}

export const sfx = {
  place() { tone(420, 0.09, { type: 'triangle', vol: 0.22, slide: 260 }); noise(0.05, 0.08, 0, 2400); },
  flip(n: number, stagger: number) {
    const k = Math.min(n, 8);
    for (let i = 0; i < k; i++) tone(700 + i * 45, 0.05, { type: 'square', vol: 0.035, at: (i * stagger) / 1000 + 0.05 });
  },
  myTurn() { tone(660, 0.12, { vol: 0.12 }); tone(990, 0.16, { vol: 0.12, at: 0.1 }); },
  tick() { tone(1200, 0.03, { type: 'square', vol: 0.03 }); },
  pass() { tone(300, 0.15, { type: 'sine', vol: 0.08, slide: 200 }); },
  shrink() { noise(0.6, 0.25, 0, 300); tone(90, 0.5, { type: 'sawtooth', vol: 0.06, slide: 50 }); },
  out() { tone(440, 0.18, { type: 'triangle', vol: 0.1 }); tone(330, 0.18, { type: 'triangle', vol: 0.1, at: 0.16 }); tone(220, 0.35, { type: 'triangle', vol: 0.1, at: 0.32 }); },
  advance() { [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.22, { type: 'triangle', vol: 0.12, at: i * 0.09 })); },
  merge() { noise(0.4, 0.15, 0, 600); tone(180, 0.4, { type: 'sine', vol: 0.15, slide: 360 }); },
  win() { [523, 659, 784, 1047, 784, 1047, 1319].forEach((f, i) => tone(f, 0.3, { type: 'triangle', vol: 0.13, at: i * 0.11 })); },
  crit() {
    // 打撃音: 低いドンと高い金属音
    tone(70, 0.25, { type: 'sine', vol: 0.4, slide: 40 });
    noise(0.12, 0.35, 0, 5000);
    tone(1760, 0.12, { type: 'square', vol: 0.07 });
    tone(2637, 0.18, { type: 'square', vol: 0.05, at: 0.02 });
  },
  burst(n: number) {
    noise(0.25, 0.18, 0, 1800);
    const k = Math.min(n, 12);
    for (let i = 0; i < k; i++) tone(660 * Math.pow(1.06, i), 0.07, { type: 'triangle', vol: 0.06, at: i * 0.012 });
    tone(1320, 0.3, { type: 'triangle', vol: 0.08, at: 0.05 });
  },
  ui() { tone(880, 0.04, { type: 'sine', vol: 0.06 }); },
};

export function buzz(ms: number | number[]) {
  try { navigator.vibrate?.(ms); } catch { /* 非対応端末 */ }
}
