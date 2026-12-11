// 遊びながら覚えるチュートリアル(約2分)
import { type Board, EMPTY, Game, type Move, NEU, crop8, newBattle } from '../engine/engine';
import { settings, saveSettings, reduceMotion } from '../store';
import { sfx } from '../sound';
import { $, esc, show, sleep } from './dom';
import { BoardView, SEAT, miniBoard, moveDur } from './board';

class Stop extends Error {}
let run = 0;

export function startTutorial(after: (to: 'practice' | 'battle' | 'title') => void) {
  const my = ++run;
  const G = new Game('tutorial', 12345);
  const names = ['ハヤテ', 'こはる', 'ソラ'];
  G.P[1] = { id: 1, name: 'あなた', human: true, lv: 1, form: 'block', perk: 'none', reach: 0, place: 0, stones: 0 };
  names.forEach((n, i) => { G.P[i + 2] = { id: i + 2, name: n, human: false, lv: 1, form: 'block', perk: 'none', reach: 0, place: 0, stones: 0 }; });
  const bv = new BoardView($('#tbd'));
  const total = 6;
  let moves = new Map<number, Move>(), sel: number | null = null, resolve: ((m: Move) => void) | null = null;
  let cur: Board | null = null, last: { r: number; c: number } | null = null;
  let ptype = 'mouse';

  const alive = () => { if (my !== run) throw new Stop(); };
  const wait = async (ms: number) => { await sleep(ms); alive(); };
  const draw = (extra: { newCells?: Set<number> } = {}) => { if (cur) bv.render(G, cur, { moves: resolve ? moves : undefined, sel, last, ...extra }); };
  const say = (step: number, title: string, body: string) => {
    $('#tstep').textContent = `${step} / ${total}`;
    $('#ttitle').textContent = title;
    $('#tbody').innerHTML = body;
    $('#tnote').textContent = '';
  };
  const note = (t: string) => { $('#tnote').innerHTML = t; };
  const nextBtn = (label = '次へ') => new Promise<void>(res => {
    const b = $<HTMLButtonElement>('#tnext');
    b.textContent = label; b.hidden = false; b.focus();
    b.onclick = () => { b.hidden = true; sfx.ui(); res(); };
  }).then(alive);
  const humanMove = (b: Board) => new Promise<Move>(res => {
    moves = new Map(G.legal(b, 1).map(m => [m.r * 100 + m.c, m]));
    sel = null;
    resolve = m => { resolve = null; moves.clear(); sel = null; res(m); };
    draw();
  }).then(m => { alive(); return m; });
  const parse = (rows: string[]): Board => {
    const map: Record<string, number> = { '.': EMPTY, W: 1, K: 2, R: 3, B: 4, n: NEU };
    const g = rows.map(r => [...r].map(ch => map[ch]));
    const b = G.mk(g, [1, 2, 3, 4], 'T');
    bv.reset();
    return b;
  };
  const play = async (b: Board, id: number, m: Move) => {
    G.apply(b, id, m); last = { r: m.r, c: m.c };
    sfx.place(); if (m.f.length) sfx.flip(m.f.length, 70);
    draw();
    await wait(reduceMotion() ? 200 : moveDur(m, false) + 250);
  };
  const playRound = async (b: Board, label: (id: number, i: number) => void) => {
    b.startCnt = G.count(b);
    const q = G.roundOrder(b);
    showOrder(b, q);
    for (let i = 0; i < q.length; i++) {
      const id = q[i];
      if (!b.st[id].alive) continue;
      label(id, i);
      showOrder(b, q, id);
      const L = G.legal(b, id);
      if (!L.length) { note(`${G.P[id].name}は打てる場所がなくパス`); await wait(600); continue; }
      if (id === 1) { sfx.myTurn(); await play(b, 1, await humanMove(b)); }
      else { await wait(700); await play(b, id, G.aiPick(b, id, L)); }
    }
    showOrder(b, []);
  };
  const showOrder = (b: Board, q: number[], on?: number) => {
    const n = G.count(b);
    $('#tpl').innerHTML = q.length ? q.map((id, i) => `<li class="${id === on ? 'on' : ''}${id === 1 ? ' me' : ''}"><i class="s" style="--k:${SEAT[b.col[id]]}"></i><b>${esc(G.P[id].name)}</b><span class="cnt">${n[id] || 0}</span><em>${i + 1}</em></li>`).join('') : '';
  };

  // 盤のクリック
  const bd = $('#tbd');
  bd.onpointerdown = e => { ptype = e.pointerType || 'mouse'; };
  bd.onclick = e => {
    const c = (e.target as HTMLElement).closest<HTMLElement>('.c');
    if (!c || !resolve) return;
    const k = +c.dataset.r! * 100 + +c.dataset.c!, m = moves.get(k);
    if (!m) return;
    if (ptype === 'mouse' || sel === k) return resolve(m);
    sel = k; sfx.ui(); draw();
    note(`ここに置くと<b>${m.f.length}個</b>裏返ります。もう一度タップで決定`);
  };
  bd.onmouseover = e => {
    if (ptype !== 'mouse' || !resolve) return;
    const c = (e.target as HTMLElement).closest<HTMLElement>('.c');
    const k = c ? +c.dataset.r! * 100 + +c.dataset.c! : null;
    const nk = k != null && moves.has(k) ? k : null;
    if (nk !== sel) { sel = nk; draw(); note(nk != null ? `ここに置くと<b>${moves.get(nk)!.f.length}個</b>裏返ります` : ''); }
  };

  $('#tskip').onclick = () => { run++; settings.tutorialDone = true; saveSettings(); after('title'); };

  const steps = async () => {
    show('tutorial');
    $('#tnext').hidden = true;
    $('#tmerge').innerHTML = ''; $('#tmerge').hidden = true; $('#tbd').hidden = false;

    // 1. 置いて挟む
    say(1, '挟んで、自分の色に', 'あなたは<b>白</b>。相手の石を自分の石で挟むと、挟んだ石が全部白になります。<b>点のあるマス</b>に置いてみましょう。');
    cur = parse(['......', '......', '.WRR..', '......', '......', '......']); last = null; draw();
    let m = await humanMove(cur);
    await play(cur, 1, m);
    note(`${m.f.length}個を裏返しました!`);
    await nextBtn();

    // 2. 中立石・いちばん多く返す
    say(2, '灰色の石も挟める', '灰色は<b>中立石</b>。誰のものでもないけれど、挟めば自分の色になります。1手で一番多く返せるマスを探してみましょう。<span class="sm">マスに触れると、返る石に黄色い枠が出ます。</span>');
    cur = parse(['WnRK..', 'R.....', 'n.....', '......', '......', '......']); last = null; draw();
    m = await humanMove(cur);
    await play(cur, 1, m);
    note(m.f.length >= 3 ? `お見事、${m.f.length}個! 横に3個まとめて返しました。` : `${m.f.length}個返しました。右上なら3個返せました。`);
    await nextBtn();

    // 3. 4人で順番に
    say(3, '4人で1手ずつ', '4人が1手ずつ打つと<b>1ラウンド</b>。打順は<b>前のラウンドで石が減った人から</b>です(後に打つほど有利なので、取られた人が先にやり返せます)。本番は1手10秒。');
    const q = G.newQ([1, 2, 3, 4], 'T');
    q.sk = 'T'; cur = q; last = null; bv.reset(); draw();
    await wait(600);
    await playRound(q, (id, i) => note(id === 1 ? `${i + 1}番目: あなたの番です` : `${i + 1}番目: ${G.P[id].name}の番`));
    note('1ラウンド終了。次のラウンドは、いま石が減った人から打ちます。');
    await nextBtn();

    // 4. 縮小と脱落
    say(4, '盤が縮む', '<b>赤い縞のマス</b>はこのラウンドの後に消えます。そこにある石も消えるので、内側に置くのが基本。<b>石が0個になったら脱落</b>です。');
    q.sk = 'P'; q.round = 3; draw();
    await playRound(q, (id, i) => note(id === 1 ? `${i + 1}番目: あなたの番。内側に置こう` : `${i + 1}番目: ${G.P[id].name}の番`));
    sfx.shrink();
    await wait(bv.collapse(G, q) || 200);
    G.endRound(q); q.sk = 'T'; bv.reset(); last = null; draw();
    note('外周が消えて10×10になりました。予選は12×12から始まり、だんだん小さくなります。');
    await nextBtn();

    // 5. 合流
    say(5, '1位だけが勝ち上がり', '各盤の<b>1位だけ</b>が勝ち上がります。近くの4つの盤の中央8×8がくっついて<b>16×16</b>の盤に。負けた人の石は消え、空いたマスの半分に中立石が入ります。最初の1ラウンドは黄色い境目をまたいで返せません。');
    const D = newBattle('w16', { name: 'あなた', form: 'block', perk: 'harvest', lv: 1 }, 77);
    for (const b of D.boards) D.simStage(b);
    const group = D.boards.slice(), adv = group.map(b => D.advancers(b));
    $('#tbd').hidden = true;
    const mg = $('#tmerge');
    mg.hidden = false;
    mg.innerHTML = `<div class="merge">${group.map((ob, i) => `<div class="mq"><div class="bd mini" style="grid-template-columns:repeat(8,1fr)">${miniBoard(ob, crop8(ob.b), v => adv[i].includes(v))}</div><span class="who"><i class="s" style="--k:${SEAT[ob.col[adv[i][0]]]}"></i>${esc(D.P[adv[i][0]].human ? 'あなた' : D.P[adv[i][0]].name)}</span></div>`).join('')}</div>`;
    await wait(1100);
    mg.querySelectorAll('.s.gone').forEach(s => s.classList.add('fade'));
    await wait(900);
    sfx.merge();
    mg.querySelector('.merge')!.classList.add('join');
    await wait(1300);
    D.closeStage();
    const fb = D.boards[0], tv = new BoardView(document.createElement('div'));
    mg.innerHTML = '';
    mg.appendChild(tv.el); tv.el.className = 'bd';
    tv.render(D, fb, {});
    note('これが決勝の盤。黄色い線が元の盤の境目です。');
    await nextBtn();

    // 6. 決勝と準備
    $('#tmerge').hidden = true; $('#tbd').hidden = false;
    say(6, '決勝は石の数で決着', '決勝は<b>縮まない10ラウンド</b>。石の数は最後まで<b>秘密</b>で、最後に一番多い人が優勝です。<br>試合の前に<b>初期配置の型</b>と<b>角の効果</b>を選べます(タイトル画面の「戦術」)。64人の頂点を目指しましょう!');
    cur = null; $('#tbd').innerHTML = ''; bv.reset(); $('#tpl').innerHTML = '';
    settings.tutorialDone = true; saveSettings();
    const go = await new Promise<'practice' | 'battle' | 'title'>(res => {
      $('#tnext').hidden = true;
      $('#tend').hidden = false;
      $('#tend').querySelectorAll<HTMLButtonElement>('button').forEach(b => b.onclick = () => { $('#tend').hidden = true; res(b.dataset.go as 'practice'); });
    });
    alive();
    run++;
    after(go);
  };
  steps().catch(e => { if (!(e instanceof Stop)) throw e; });
}
