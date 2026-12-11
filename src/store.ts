import type { AiLevel, FormKey, PerkKey } from './engine/engine';

export interface Settings {
  name: string;
  form: FormKey;
  perk: PerkKey;
  lv: AiLevel | 'auto';
  speed: 0 | 1; // 0=ふつう 1=はやい
  sound: boolean;
  motion: 'auto' | 'reduce';
  tutorialDone: boolean;
}
export interface Stats {
  games: number;
  wins: number;
  best: number; // 最高順位(0=記録なし)
  finals: number;
  totalFlips: number;
  bestMove: number;
}

const KS = 'rbr-settings-v1', KT = 'rbr-stats-v1';
const defS: Settings = { name: 'あなた', form: 'block', perk: 'harvest', lv: 'auto', speed: 0, sound: true, motion: 'auto', tutorialDone: false };
const defT: Stats = { games: 0, wins: 0, best: 0, finals: 0, totalFlips: 0, bestMove: 0 };

function load<T>(k: string, d: T): T {
  try { return { ...d, ...JSON.parse(localStorage.getItem(k) || '{}') }; } catch { return { ...d }; }
}
export const settings: Settings = load(KS, defS);
export const stats: Stats = load(KT, defT);
export function saveSettings() { try { localStorage.setItem(KS, JSON.stringify(settings)); } catch { /* 保存できなくても遊べる */ } }
export function saveStats() { try { localStorage.setItem(KT, JSON.stringify(stats)); } catch { /* 同上 */ } }

export const reduceMotion = () =>
  settings.motion === 'reduce' || matchMedia('(prefers-reduced-motion: reduce)').matches;
