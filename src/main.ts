import './style.css';
import { FORMS, type FormKey } from './engine/engine';
import { settings, saveSettings, stats } from './store';
import { sfx, unlockAudio } from './sound';
import { $, show, choose } from './ui/dom';
import { SEAT } from './ui/board';
import { Match, bindBoardInput, current, openMenu } from './ui/match';
import { startTutorial } from './ui/tutorial';
import { initPlatform } from './platform';
import { NetMatch, onlineAvailable } from './ui/online';

const DESC: Record<string, string> = {
  block: '2×2の固まりで始める標準の型。崩されにくい',
  front: '中央寄りに散らばって始める攻めの型。最初から打てる場所が多い',
  outer: '盤の外寄りで始める型。角に近いが、最初の縮小に巻き込まれやすい',
  harvest: '偶数ラウンドの終わりに角を持っていると、自分の石の隣に石が1個増える',
  inherit: '持っている角が縮小で消えると、新しい盤の同じ側の角とその隣が自分の色になる',
  bomb: '角に置くと、角から3マス以内の石がすべて自分の色に。挟めなくても、近くに自分の石があれば角に置ける',
};

/* ---------- タイトル ---------- */
function demo() {
  const pat = ['........', '.00..11.', '.0n01n1.', '..0n31..', '..2n33..', '.2n22n3.', '.22..33.', '........'];
  const el = $('#demo');
  el.style.gridTemplateColumns = 'repeat(8,1fr)';
  el.innerHTML = pat.map((row, r) => [...row].map((ch, c) => {
    const w = r === 0 || r === 7 || c === 0 || c === 7 ? ' w' : '';
    const s = ch === '.' ? '' : ch === 'n' ? '<i class="s n"></i>' : `<i class="s" style="--k:${SEAT[+ch]}"></i>`;
    return `<div class="c${w}">${s}</div>`;
  }).join('')).join('');
  // ときどき石が裏返る
  setInterval(() => {
    if ($('#title').hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const ss = [...el.querySelectorAll<HTMLElement>('.s:not(.n)')];
    const s = ss[Math.random() * ss.length | 0];
    if (!s) return;
    s.style.setProperty('--k', SEAT[Math.random() * 4 | 0]);
    s.classList.remove('flip'); void s.offsetWidth; s.classList.add('flip');
  }, 900);
}

function formPreview(k: FormKey) {
  const F = FORMS[k], g: string[][] = Array.from({ length: 6 }, () => Array(6).fill('.'));
  for (const [r, c] of F.own) g[r][c] = 'o';
  for (const [r, c] of F.neu) g[r][c] = 'n';
  return `<div class="bd pv" style="grid-template-columns:repeat(6,1fr)">${g.flat().map(v => `<div class="c">${v === 'o' ? `<i class="s" style="--k:${SEAT[0]}"></i>` : v === 'n' ? '<i class="s n"></i>' : ''}</div>`).join('')}</div>`;
}

function segs() {
  for (const sg of document.querySelectorAll<HTMLElement>('.seg')) {
    const k = sg.dataset.k as keyof typeof settings;
    for (const b of sg.children) (b as HTMLElement).setAttribute('aria-pressed', String(String((b as HTMLElement).dataset.v) === String(settings[k])));
  }
  $('#dform').innerHTML = `${formPreview(settings.form)}<span>${DESC[settings.form]}<br><small>左上の区画の場合。灰色は中立石</small></span>`;
  $('#dperk').textContent = DESC[settings.perk];
  $('#sname').textContent = settings.name || 'あなた';
  $('#rec').innerHTML = stats.games
    ? `通算 <b>${stats.games}</b>試合・優勝 <b>${stats.wins}</b>回${stats.best ? `・最高 <b>${stats.best}</b>位` : ''}`
    : 'はじめての方は、まずチュートリアル(約2分)がおすすめです';
  $('#gotut').classList.toggle('glow', !settings.tutorialDone);
}

document.querySelectorAll<HTMLElement>('.seg').forEach(sg => sg.addEventListener('click', e => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('button');
  if (!b) return;
  const k = sg.dataset.k!, v = b.dataset.v!;
  (settings as unknown as Record<string, unknown>)[k] = v === 'true' ? true : v === 'false' ? false : isNaN(+v) ? v : +v;
  saveSettings(); segs(); sfx.ui();
}));

async function startBattle(kind: 'w64' | 'w16' | 'practice') {
  unlockAudio();
  if (!settings.tutorialDone && kind !== 'practice') {
    const i = await choose('<h2>はじめてですか?</h2><p>約2分のチュートリアルで、挟み方・縮む盤・合流を体験できます。</p>', [{ label: 'このまま始める', sub: true }, { label: 'チュートリアル' }]);
    if (i === 1) return tutorial();
  }
  void new Match(kind).run();
}
function tutorial() {
  unlockAudio();
  startTutorial(to => {
    if (to === 'practice') void new Match('practice').run();
    else if (to === 'battle') void new Match('w64').run();
    else { segs(); show('title'); }
  });
}

$('#go64').onclick = () => startBattle('w64');
$('#go16').onclick = () => startBattle('w16');
$('#goPR').onclick = () => startBattle('practice');
$('#gotut').onclick = tutorial;
$('#goOn').onclick = () => { unlockAudio(); void new NetMatch('w64').run(); };
$('#goOn16').onclick = () => { unlockAudio(); void new NetMatch('w16').run(); };
void onlineAvailable().then(ok => { if (ok) { $('#online').hidden = false; $('#soon').hidden = true; } });
$('#gotset').onclick = () => { renderSettings(); show('settings'); };
$('#menu').onclick = () => void openMenu();
$('#tquit').onclick = () => $('#tskip').click();

/* ---------- 設定 ---------- */
function renderSettings() {
  $<HTMLInputElement>('#nameIn').value = settings.name === 'あなた' ? '' : settings.name;
  segs();
}
$('#nameIn').addEventListener('input', e => {
  const v = (e.target as HTMLInputElement).value.replace(/[<>&"']/g, '').trim().slice(0, 8);
  settings.name = v || 'あなた'; saveSettings();
});
$('#setBack').onclick = () => { segs(); show('title'); };
$('#retut').onclick = () => tutorial();

/* ---------- その他 ---------- */
bindBoardInput();
document.addEventListener('visibilitychange', () => {
  if (document.hidden && current && !current.paused) void openMenu();
});
addEventListener('keydown', e => {
  if (e.key === 'Escape' && current && !$('#game').hidden && $('#ov').hidden) void openMenu();
});
let rz = 0;
addEventListener('resize', () => { clearTimeout(rz); rz = window.setTimeout(() => { if (current) { current.bv.reset(); current.render(); } }, 150); });

demo(); segs(); show('title');
void initPlatform();
