// 1試合の進行(画面つき)。自分は this.me(ひとりプレイでは 1)。
import { type Board, type Game, type Move, isCorner, ST, VOID, crop8, newBattle, newPractice, type ModeKey } from '../engine/engine';
import { settings, stats, saveStats, reduceMotion } from '../store';
import { sfx, buzz } from '../sound';
import { $, esc, sleep, show, choose, overlay, hideOv, banner } from './dom';
import { BoardView, SEAT, miniBoard, CRIT, HITSTOP, moveDur } from './board';
import { critPop } from './fx';
import { showResult } from './result';
import { gameplayStart, gameplayStop, happytime } from '../platform';

class Abort extends Error {}

export interface MyStats { flips: number; best: number; corners: number; outs: number }

export let current: Match | null = null;
export const setCurrent = (m: Match | null) => { current = m; };

export class Match {
  G: Game;
  me = 1;
  kind: ModeKey | 'practice';
  bv = new BoardView($('#bd'));
  dead = false;
  paused = false;
  t0 = Date.now();
  pausedMs = 0;
  pauseAt = 0;
  afk = false;
  spectate = false;
  my: MyStats = { flips: 0, best: 0, corners: 0, outs: 0 };
  q: number[] = [];
  turn: number | null = null;
  moves = new Map<number, Move>();
  sel: number | null = null;
  last: { r: number; c: number } | null = null;
  log: string[] = [];
  feed: string[] = [];
  resolveHuman: ((m: Move | null) => void) | null = null;
  deadline = 0;
  tl = 10000;
  tmr = 0;
  newCells?: Set<number>;

  constructor(kind: ModeKey | 'practice') {
    this.kind = kind;
    const o = { name: settings.name || 'あなた', form: settings.form, perk: settings.perk, lv: settings.lv };
    this.G = kind === 'practice' ? newPractice(o) : newBattle(kind, o);
  }

  get cur(): Board | undefined { return this.G.boards.find(b => b.ids.includes(this.me)); }
  remaining() { const b = this.cur ?? this.G.boards[0]; return this.kind === 'practice' ? this.G.alive(b) : this.G.remaining(); }
  nm(id: number) { return this.G.P[id].human ? 'あなた' : this.G.P[id].name; }
  elapsed() { return Date.now() - this.t0 - this.pausedMs - (this.paused ? Date.now() - this.pauseAt : 0); }

  async wait(ms: number) {
    await sleep(ms);
    while (this.paused && !this.dead) await sleep(120);
    if (this.dead) throw new Abort();
  }
  thinkMs() { return settings.speed === 1 ? 260 : 650 + Math.random() * 900; }

  stageName(si = this.G.si) { return ST[this.G.order[si]].name; }

  async run() {
    current = this;
    show('game');
    gameplayStart();
    this.bv.reset();
    try {
      this.render();
      await banner(this.kind === 'practice' ? '4人盤 練習' : '予選 スタート', this.kind === 'practice' ? '最後の1人か、12ラウンド後に石が一番多い人の勝ち' : `${this.G.P ? Object.keys(this.G.P).length : 64}人バトルロワイヤル。この盤の1位だけが勝ち上がり`, 2000);
      for (;;) {
        const b = this.cur!;
        while (!this.G.stageOver(b)) {
          await this.round(b);
          if (!b.st[this.me].alive && !this.spectate) {
            sfx.out(); buzz([80, 60, 80]);
            const i = await choose('<h2>脱落…</h2><p>石が0個になりました。</p>', [{ label: '観戦を続ける', sub: true }, { label: '結果を見る' }]);
            if (i === 1) return this.finish();
            this.spectate = true;
          }
        }
        if (this.kind === 'practice') { await this.reveal(b); return this.finish(); }
        const last = this.G.si === this.G.lastSi;
        if (last) { await this.reveal(b); this.G.closeStage(); return this.finish(); }
        const pl = this.G.places(b), won = this.G.advancers(b).includes(this.me), myPlace = pl.indexOf(this.me) + 1;
        if (!won) {
          if (b.st[this.me].alive) { sfx.out(); await choose(`<h2>${esc(this.stageName())}敗退</h2><p>この盤で${myPlace}位でした。勝ち上がれるのは1位だけです。</p><p class="sm">1位: ${esc(this.nm(pl[0]))}</p>`, [{ label: '結果を見る' }]); }
          return this.finish();
        }
        sfx.advance(); buzz([40, 40, 120]); happytime();
        await choose(`<h2 class="big">${esc(this.stageName())}突破!</h2><p>この盤の1位です。次は<b>${esc(this.stageName(this.G.si + 1))}</b>。近くの4つの盤の1位が合流します。</p>`, [{ label: '合流する' }], 'win');
        const idx = this.G.boards.indexOf(b), g0 = idx - (idx % 4), group = this.G.boards.slice(g0, g0 + 4);
        const adv = this.G.closeStage()!;
        await this.mergeScene(group, adv.slice(g0, g0 + 4));
        this.bv.reset();
        const nb = this.cur!;
        this.newCells = new Set();
        for (let r = 0; r < nb.R; r++) for (let c = 0; c < nb.C; c++) if (nb.g[r][c] !== 0 && nb.g[r][c] !== VOID) this.newCells.add(r * 100 + c);
        this.log = ['合流しました。最初の1ラウンドは黄色い境目をまたいで裏返せません'];
        this.render();
        this.newCells = undefined;
        await banner(`${this.stageName()} スタート`, ST[nb.sk].hide ? '縮小なしの10ラウンド。石の数は最後まで秘密' : '16×16の盤。この盤の1位だけが決勝へ', 2000);
      }
    } catch (e) {
      if (!(e instanceof Abort)) throw e;
    } finally {
      this.stopTimer();
      if (current === this) current = null;
    }
  }

  async round(b: Board) {
    const G = this.G;
    b.startCnt = G.count(b);
    this.q = G.roundOrder(b);
    this.render();
    for (const id of this.q) {
      if (!b.st[id].alive) continue;
      this.turn = id;
      const L = G.legal(b, id);
      if (!L.length) {
        b.st[id].nm++;
        this.note(`${this.nm(id)}は打てる場所がなくパス`);
        if (id === this.me) sfx.pass();
        this.render();
        await this.wait(settings.speed ? 150 : 450);
        continue;
      }
      let m: Move | null;
      if (G.P[id].human) {
        m = await this.humanTurn(L);
        if (this.dead) throw new Abort();
        if (!m) { this.afk = true; this.note('時間切れでパス。次の手は5秒です'); sfx.pass(); this.render(); await this.wait(300); continue; }
        this.afk = false;
      } else {
        this.render();
        await this.wait(this.thinkMs());
        m = G.aiPick(b, id, L);
      }
      const dur = await this.play(b, id, m);
      await this.wait((settings.speed ? 60 : 140) + (reduceMotion() ? 0 : dur));
    }
    this.turn = null; this.q = [];
    // ラウンド終了: 縮小
    const t = G.target(b), shrink = t.r0 !== b.b.r0 || t.r1 !== b.b.r1 || t.c0 !== b.b.c0 || t.c1 !== b.b.c1;
    if (shrink) {
      sfx.shrink(); buzz(120);
      this.render();
      await this.wait(this.bv.collapse(G, b) || 200);
    }
    const before = G.count(b);
    const out = G.endRound(b);
    this.last = null;
    const msgs: string[] = [];
    if (shrink) msgs.push('盤が縮みました');
    for (const [id, k] of b.ev ?? []) msgs.push(`${this.nm(id)}が${k === 'harvest' ? '収穫で石を1個増やした' : '角を継承した'}`);
    for (const id of out) {
      msgs.push(`${this.nm(id)}が脱落`);
      this.pushFeed(`<b style="--k:${SEAT[b.col[id]]}">${esc(this.nm(id))}</b> 脱落${before[id] ? '(縮小で石が消えた)' : ''}`);
    }
    if (out.length && !out.includes(this.me) && b.st[this.me].alive) this.my.outs += out.length;
    // ほかの盤も1ラウンド進める
    let others = 0;
    for (const ob of G.boards) if (ob !== b && !G.stageOver(ob)) others += G.simRound(ob).length;
    if (others) this.pushFeed(`ほかの盤で ${others}人 脱落`);
    this.note(msgs.join('。') || `ラウンド${b.round - 1} 終了`);
    if (shrink) this.bv.reset();
    this.render();
    if (shrink || out.length) await this.wait(700);
    else await this.wait(settings.speed ? 150 : 400);
    if (!G.stageOver(b) && ST[b.sk].shr[b.round]) this.note('このラウンドの後、赤い縞のマスが消えます');
  }

  humanTurn(L: Move[]): Promise<Move | null> {
    return new Promise(res => {
      this.moves = new Map(L.map(m => [m.r * 100 + m.c, m]));
      this.sel = null;
      this.tl = this.afk ? 5000 : 10000;
      this.deadline = Date.now() + this.tl;
      this.resolveHuman = m => { this.resolveHuman = null; this.moves.clear(); this.sel = null; this.stopTimer(); res(m); };
      this.note(L[0].sc ? '3ラウンド打てなかったので、自分の石の隣に足場を1個置けます(裏返しなし)' : 'あなたの番です');
      sfx.myTurn(); buzz(30);
      this.render();
      this.startTimer();
    });
  }

  pick(key: number, instant: boolean) {
    const m = this.moves.get(key);
    if (!m || !this.resolveHuman) return;
    if (instant || this.sel === key) return this.resolveHuman(m);
    this.sel = key; sfx.ui(); this.render();
  }
  hover(key: number | null) {
    if (!this.resolveHuman) return;
    const k = key != null && this.moves.has(key) ? key : null;
    if (k !== this.sel) { this.sel = k; this.render(); }
  }

  critNow = false;
  async play(b: Board, id: number, m: Move): Promise<number> {
    const G = this.G, P = G.P[id];
    const bomb = P.perk === 'bomb' && isCorner(b, m.r, m.c);
    if (id === this.me) {
      this.my.flips += m.f.length;
      this.my.best = Math.max(this.my.best, m.f.length);
      if (isCorner(b, m.r, m.c)) this.my.corners++;
    }
    const mine = m.f.filter(([r, c]) => b.g[r][c] === this.me).length;
    const crit = m.f.length >= CRIT;
    this.last = { r: m.r, c: m.c };
    sfx.place();
    if (crit) {
      // クリティカル: 石だけ置いて一瞬止め、そのあと一気に裏返す
      const bd = this.bv.el, keep = b.g[m.r][m.c];
      b.g[m.r][m.c] = id;
      this.render();
      sfx.crit(); buzz([30, 30, 90]);
      bd.classList.add('hit');
      critPop(bd, m.f.length, id === this.me);
      await sleep(reduceMotion() ? 120 : HITSTOP);
      bd.classList.remove('hit');
      b.g[m.r][m.c] = keep;
    }
    const vic = G.apply(b, id, m);
    if (crit) sfx.burst(m.f.length);
    else if (m.f.length) sfx.flip(m.f.length, 28);
    if (mine && id !== this.me) buzz(20);
    this.note(bomb ? `${this.nm(id)}が角で爆発! ${m.f.length}個が${this.nm(id)}の色に` : m.sc ? `${this.nm(id)}が足場を置いた` : `${this.nm(id)}が${m.f.length}個裏返した` + (vic.length ? `(${vic.map(v => this.nm(v)).join('・')}の石)` : ''));
    if (bomb) this.pushFeed(`<b style="--k:${SEAT[b.col[id]]}">${esc(this.nm(id))}</b> 角で爆発 ${m.f.length}個`);
    else if (id === this.me && m.f.length >= 6) this.pushFeed(`あなた ${m.f.length}個返し!`);
    else if (mine >= 4) this.pushFeed(`<b style="--k:${SEAT[b.col[id]]}">${esc(this.nm(id))}</b> があなたの石を${mine}個返した`);
    this.critNow = crit;
    this.render();
    this.critNow = false;
    if (crit && !reduceMotion()) {
      const bd = this.bv.el;
      bd.classList.remove('shake'); void bd.offsetWidth; bd.classList.add('shake');
      setTimeout(() => bd.classList.remove('shake'), 400);
    }
    return moveDur(m, crit);
  }

  note(t: string) { this.log.unshift(t); this.log.length = Math.min(this.log.length, 2); }
  pushFeed(h: string) { this.feed.unshift(h); this.feed.length = Math.min(this.feed.length, 6); }

  startTimer() {
    this.stopTimer();
    $('#tm').classList.add('on');
    let lastSec = 99;
    this.tmr = window.setInterval(() => {
      if (this.paused) return;
      const left = this.deadline - Date.now();
      $('#tb').style.width = Math.max(0, (left / this.tl) * 100) + '%';
      $('#tm').classList.toggle('hurry', left < 3500);
      const s = Math.ceil(Math.max(0, left) / 1000);
      $('#tt').textContent = `残り${s}秒`;
      if (s < lastSec && s <= 3 && s > 0) sfx.tick();
      lastSec = s;
      if (left <= 0) this.resolveHuman?.(null);
    }, 100);
  }
  stopTimer() {
    if (this.tmr) { clearInterval(this.tmr); this.tmr = 0; }
    $('#tm').classList.remove('on', 'hurry');
    $('#tt').textContent = '';
  }

  pause() {
    if (this.paused || this.dead) return;
    this.paused = true; this.pauseAt = Date.now(); gameplayStop();
  }
  resume() {
    if (!this.paused) return;
    const d = Date.now() - this.pauseAt;
    this.pausedMs += d; this.deadline += d; this.paused = false; gameplayStart();
  }
  quit() {
    this.dead = true;
    gameplayStop();
    this.resolveHuman?.(null);
    this.stopTimer();
    hideOv();
  }

  shrinkText(b: Board) {
    const cfg = ST[b.sk];
    if (cfg.hide) return '縮小なし。10ラウンド後の石の数で順位が決まります(石の数は最後まで秘密)';
    const ks = Object.keys(cfg.shr).map(Number).filter(k => k >= b.round);
    if (cfg.crop) ks.push(cfg.maxR);
    if (!ks.length) return 'これ以上縮みません';
    const k = Math.min(...ks);
    return k === b.round ? '<b class="warn">このラウンドの後、赤い縞のマスが消えます</b>' : `${k}ラウンド目の後に盤が縮みます`;
  }

  render() {
    const b = this.cur ?? this.G.boards[0];
    if (!b) return;
    const G = this.G, cfg = ST[b.sk], x = b.b;
    const order = G.order;
    $('#steps').innerHTML = this.kind === 'practice' ? '<span class="on">練習</span>' : order.map((k, i) => `<span class="${i === G.si ? 'on' : i < G.si ? 'done' : ''}">${ST[k].name}</span>`).join('<i>›</i>');
    const rem = this.remaining();
    const ae = $('#alive');
    if (ae.textContent !== String(rem)) { ae.textContent = String(rem); ae.parentElement!.classList.remove('bump'); void ae.offsetWidth; ae.parentElement!.classList.add('bump'); }
    $('#stg').textContent = cfg.name;
    $('#rnd').textContent = `ラウンド ${Math.min(b.round, cfg.maxR)}/${cfg.maxR} ・ ${x.r1 - x.r0 + 1}×${x.c1 - x.c0 + 1}`;
    $('#info').innerHTML = (b.protect ? '<b class="seam">保護ターン: 黄色い境目をまたいで裏返せません</b><br>' : '') + this.shrinkText(b);
    const n = G.count(b);
    const ord = this.q.concat(b.ids.filter(id => !this.q.includes(id)));
    $('#pl').innerHTML = ord.map(id => {
      const s = b.st[id], P = G.P[id], qi = this.q.indexOf(id);
      return `<li class="${id === this.turn ? 'on' : ''}${s.alive ? '' : ' out'}${P.human ? ' me' : ''}">` +
        `<i class="s" style="--k:${SEAT[b.col[id]]}"></i><b>${esc(P.human ? (settings.name || 'あなた') : P.name)}</b>` +
        `<span class="cnt">${s.alive ? (cfg.hide ? '？' : (n[id] || 0)) : '脱落'}</span>` +
        `<small>${P.form === 'block' ? 'ブロック' : P.form === 'front' ? '前線' : '外周'}・${({ harvest: '収穫', inherit: '継承', bomb: '爆発', none: '' } as const)[P.perk]}</small>` +
        (qi >= 0 ? `<em>${qi + 1}</em>` : '') + '</li>';
    }).join('');
    this.bv.render(G, b, { moves: this.resolveHuman ? this.moves : undefined, sel: this.sel, last: this.last, newCells: this.newCells, crit: this.critNow });
    const sm = this.sel != null ? this.moves.get(this.sel) : undefined;
    $('#msg').innerHTML = sm ? `<p>ここに置くと<b>${sm.f.length}個</b>裏返ります${sm.sc ? '(足場)' : ''}。${matchMedia('(hover: hover)').matches ? '' : 'もう一度タップで決定'}</p>` : this.log.map(l => `<p>${esc(l)}</p>`).join('');
    $('#feed').innerHTML = this.feed.map(f => `<li>${f}</li>`).join('');
    $('#game').classList.toggle('myturn', !!this.resolveHuman);
  }

  /** 4つの盤の中央8x8が寄り合わさる演出 */
  async mergeScene(group: Board[], advs: number[][]) {
    sfx.merge();
    const html = group.map((ob, i) => {
      const x = crop8(ob.b), w = advs[i][0];
      return `<div class="mq"><div class="bd mini" style="grid-template-columns:repeat(8,1fr)">${miniBoard(ob, x, v => advs[i].includes(v))}</div><span class="who${w === this.me ? ' me' : ''}"><i class="s" style="--k:${SEAT[ob.col[w]]}"></i>${esc(this.nm(w))}</span></div>`;
    }).join('');
    const el = overlay(`<h2>合流</h2><p class="sm">4つの盤の1位だけが残り、中央8×8が1枚の16×16になります。</p><div class="merge">${html}</div>`, 'mergebox');
    const rm = reduceMotion();
    await this.wait(rm ? 600 : 900);
    el.querySelectorAll('.s.gone').forEach(s => s.classList.add('fade'));
    await this.wait(rm ? 300 : 800);
    el.querySelector('.merge')!.classList.add('join');
    await this.wait(rm ? 300 : 1100);
    hideOv();
  }

  /** 最終ラウンド後: 石の数を発表 */
  async reveal(b: Board) {
    const G = this.G, n = G.count(b), pl = G.places(b);
    const rows = pl.slice().reverse();
    const el = overlay(`<h2>結果発表</h2><ol class="rv">${rows.map(id => `<li class="${id === this.me ? 'me' : ''}"><i class="s" style="--k:${SEAT[b.col[id]]}"></i><b>${esc(this.nm(id))}</b><span data-n="${b.st[id].alive ? n[id] || 0 : -1}">…</span></li>`).join('')}</ol>`, 'reveal');
    const lis = [...el.querySelectorAll<HTMLLIElement>('.rv li')];
    for (const li of lis) {
      await this.wait(reduceMotion() ? 150 : 650);
      const sp = li.querySelector('span')!, v = +sp.dataset.n!;
      li.classList.add('shown');
      sp.textContent = v < 0 ? '脱落' : `${v}個`;
      sfx.ui();
    }
    lis[lis.length - 1].classList.add('top');
    if (pl[0] === this.me) { happytime(); sfx.win(); buzz([60, 40, 60, 40, 200]); }
    await this.wait(1500);
    hideOv();
  }

  finish() {
    if (this.dead) return;
    this.dead = true;
    gameplayStop();
    this.stopTimer();
    hideOv();
    const G = this.G;
    // 残りを最後まで進める
    if (this.kind !== 'practice') while (G.closeStage());
    const rk = this.kind === 'practice' ? G.places(G.boards[0]).map(id => G.P[id]) : G.ranking();
    const me = rk.findIndex(p => p.human) + 1;
    stats.games++;
    if (me === 1) stats.wins++;
    if (this.kind !== 'practice') {
      if (!stats.best || me < stats.best) stats.best = me;
      if (G.P[this.me].reach === G.lastSi) stats.finals++;
    }
    stats.totalFlips += this.my.flips;
    stats.bestMove = Math.max(stats.bestMove, this.my.best);
    saveStats();
    showResult({ kind: this.kind, G, rank: me, total: rk.length, my: this.my, ms: this.elapsed(), list: rk, again: () => void new Match(this.kind).run() });
  }
}

/** 盤のクリック・ホバー */
export function bindBoardInput() {
  let ptype = 'mouse';
  const bd = $('#bd');
  const keyOf = (t: EventTarget | null) => {
    const c = (t as HTMLElement | null)?.closest<HTMLElement>('.c');
    return c ? +c.dataset.r! * 100 + +c.dataset.c! : null;
  };
  bd.addEventListener('pointerdown', e => { ptype = e.pointerType || 'mouse'; });
  bd.addEventListener('click', e => {
    const k = keyOf(e.target);
    if (k != null && current) current.pick(k, ptype === 'mouse');
  });
  bd.addEventListener('mouseover', e => { if (ptype === 'mouse' && current) current.hover(keyOf(e.target)); });
  bd.addEventListener('mouseleave', () => { if (ptype === 'mouse' && current) current.hover(null); });
  bd.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') { const k = keyOf(e.target); if (k != null && current) { e.preventDefault(); current.pick(k, true); } }
  });
  bd.addEventListener('focusin', e => { if (current) current.hover(keyOf(e.target)); });
}

export async function openMenu() {
  const m = current;
  if (!m) return;
  m.pause();
  const online = m.kind !== 'practice' && 'ws' in m;
  const i = await choose(online ? '<h2>メニュー</h2><p class="sm">オンライン対戦は止まりません。やめると、残りはコンピューターが代わりに打ちます。</p>' : '<h2>一時停止</h2><p class="sm">ひとりプレイ中は時間も止まります。</p>', [{ label: 'やめてタイトルへ', sub: true }, { label: '続ける' }]);
  if (i === 0) { m.quit(); show('title'); return; }
  m.resume();
}
