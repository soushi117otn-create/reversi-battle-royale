import { muteAll } from './sound';
// 配信先ごとの差分(広告・ゲームプレイ通知)。CrazyGames上でだけSDKを読み込み、それ以外では何もしない。
type Cb = { adStarted?: () => void; adFinished?: () => void; adError?: (e: unknown) => void };
interface CGSDK {
  init(): Promise<void>;
  environment: 'local' | 'crazygames' | 'disabled';
  ad: { requestAd(type: 'midgame' | 'rewarded', cb: Cb): void };
  game: { gameplayStart(): void; gameplayStop(): void; loadingStart(): void; loadingStop(): void; happytime(): void };
}
declare global { interface Window { CrazyGames?: { SDK: CGSDK } } }

let sdk: CGSDK | null = null;
let playing = false;
let matchesSinceAd = 0;
export let adPlaying = false;

const wantSdk = () => /(^|\.)crazygames\./.test(location.hostname) || /[?&]useLocalSdk=true/.test(location.search);

export async function initPlatform() {
  if (!wantSdk()) return;
  try {
    await new Promise<void>((res, rej) => {
      const s = document.createElement('script');
      s.src = 'https://sdk.crazygames.com/crazygames-sdk-v3.js';
      s.onload = () => res(); s.onerror = () => rej(new Error('sdk load'));
      document.head.appendChild(s);
    });
    await window.CrazyGames!.SDK.init();
    if (window.CrazyGames!.SDK.environment !== 'disabled') sdk = window.CrazyGames!.SDK;
  } catch { sdk = null; }
}

const safe = (f: () => void) => { try { f(); } catch { /* SDKが使えなくても遊べる */ } };
export function gameplayStart() { if (sdk && !playing) { playing = true; safe(() => sdk!.game.gameplayStart()); } }
export function gameplayStop() { if (sdk && playing) { playing = false; safe(() => sdk!.game.gameplayStop()); } }
export function happytime() { if (sdk) safe(() => sdk!.game.happytime()); }

function request(type: 'midgame' | 'rewarded'): Promise<boolean> {
  if (!sdk) return Promise.resolve(false);
  return new Promise(res => {
    let done = false;
    const end = (ok: boolean) => { if (done) return; done = true; if (adPlaying) muteAll(false); adPlaying = false; res(ok); };
    safe(() => sdk!.ad.requestAd(type, {
      adStarted: () => { adPlaying = true; muteAll(true); },
      adFinished: () => end(true),
      adError: () => end(false),
    }));
    setTimeout(() => { if (!adPlaying) end(false); }, 8000);
  });
}

/** 試合の合間の広告。2試合に1回まで */
export async function betweenMatches() {
  matchesSinceAd++;
  if (matchesSinceAd < 2) return;
  if (await request('midgame')) matchesSinceAd = 0;
}
/** 見たら報酬が出る広告(本人が押したときだけ呼ぶ) */
export const rewarded = () => request('rewarded');
