import { type Game, type ModeKey, type Player, ST } from '../engine/engine';
import { settings, stats } from '../store';
import { $, esc, show } from './dom';
import type { MyStats } from './match';
import { betweenMatches } from '../platform';

export interface ResultData {
  kind: ModeKey | 'practice';
  G: Game;
  rank: number;
  total: number;
  my: MyStats;
  ms: number;
  list: Player[];
  again: () => void;
  online?: boolean;
}

const fmt = (ms: number) => { const t = Math.round(ms / 1000); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };

export function showResult(d: ResultData) {
  const { G, rank, total } = d, me = Object.values(G.P).find(p => p.human)!, last = G.lastSi;
  const sn = (si: number) => ST[G.order[si]].name;
  const sub = d.kind === 'practice'
    ? (rank === 1 ? '4人盤を制しました' : `4人盤で${rank}位`)
    : rank === 1 ? `${total}人の頂点に立ちました` : me.reach === last ? `決勝 ${me.place}位` : `${sn(me.reach)}で敗退`;
  const title = rank === 1 ? '優勝!' : `${rank}位`;
  const top = d.list.slice(0, 8);
  if (rank > 8) top.push(me);
  const line = (p: Player) => {
    if (d.kind === 'practice') return '';
    if (p.reach === last) return `決勝 ${p.place}位・${p.stones}個`;
    return `${sn(p.reach)}敗退`;
  };
  $('#result').innerHTML = `
    <div class="wrap res${rank === 1 ? ' champ' : ''}">
      <p class="kick">${d.kind === 'practice' ? '練習' : `${d.online ? 'オンライン ' : ''}${total}人バトロワ`}</p>
      <h1>${title}<small>${rank === 1 ? '' : ` / ${total}人`}</small></h1>
      <p class="lead">${esc(sub)}</p>
      <div class="kpis">
        <div><b>${d.my.flips}</b><span>裏返した石</span></div>
        <div><b>${d.my.best}</b><span>1手の最多</span></div>
        <div><b>${d.my.corners}</b><span>取った角</span></div>
        <div><b>${fmt(d.ms)}</b><span>プレイ時間</span></div>
      </div>
      <ol class="rk">${top.map(p => `<li class="${p.human ? 'me' : ''}"><b>${d.list.indexOf(p) + 1}</b>${esc(p.human ? (settings.name || 'あなた') : p.name)}<span>${line(p)}</span></li>`).join('')}</ol>
      <p class="sm rec">通算 ${stats.games}試合・優勝${stats.wins}回${stats.best ? `・最高${stats.best}位` : ''}</p>
      <div class="go">
        <button class="btn" id="rAgain">もう一度</button>
        <a class="btn sub" id="rShare" target="_blank" rel="noopener">結果をXでシェア</a>
        <button class="btn sub" id="rTitle">タイトルへ</button>
      </div>
    </div>`;
  show('result');
  $('#rAgain').onclick = async () => { await betweenMatches(); d.again(); };
  $('#rTitle').onclick = async () => { await betweenMatches(); show('title'); };
  const text = d.kind === 'practice'
    ? `リバーシバトロワの4人盤で${rank}位!`
    : rank === 1 ? `リバーシバトロワで${total}人中 優勝しました!` : `リバーシバトロワで${total}人中 ${rank}位(${sub})`;
  const sh = $<HTMLAnchorElement>('#rShare');
  const own = /^https?:/.test(location.protocol) && !/claude\.ai|claudeusercontent/.test(location.hostname);
  sh.href = `https://twitter.com/intent/tweet?text=${encodeURIComponent(text + ' #リバーシバトロワ')}` + (own ? `&url=${encodeURIComponent(location.origin + '/')}` : '');
}
