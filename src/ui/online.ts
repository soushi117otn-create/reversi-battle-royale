// オンライン対戦(画面側)。盤の進行はサーバーが決め、こちらは届いた内容を描くだけ。
import { type Board, Game, type ModeKey, type Move, ST } from '../engine/engine';
import type { BoardSnap, C2S, Ranked, S2C } from '../net/protocol';
import { settings, stats, saveStats } from '../store';
import { sfx, buzz } from '../sound';
import { $, esc, show, choose, overlay, hideOv, banner, sleep } from './dom';
import { Match, setCurrent } from './match';
import { SEAT } from './board';
import { showResult } from './result';
import { gameplayStart, gameplayStop, happytime } from '../platform';

export const serverBase = () => {
  const q = new URLSearchParams(location.search).get('server') || import.meta.env.VITE_SERVER;
  if (q) return String(q).replace(/\/$/, '');
  return location.origin.replace(/^http/, 'ws');
};
/** オンラインが使えるか。サーバーURLの指定があるか、同じ場所でサーバーが応答したときだけ true */
export async function onlineAvailable(): Promise<boolean> {
  if (import.meta.env.VITE_SERVER || new URLSearchParams(location.search).has('server')) return true;
  if (!/^https?:/.test(location.protocol) || /claude\.ai|claudeusercontent|crazygames/.test(location.hostname)) return false;
  try {
    const r = await fetch('/api/health', { cache: 'no-store' });
    return r.ok && (await r.json()).ok === true;
  } catch { return false; }
}

const toBoard = (s: BoardSnap): Board => ({ ...s, R: s.g.length, C: s.g[0].length, startCnt: {}, prevQ: s.prevQ, prevCnt: s.prevCnt });

export class NetMatch extends Match {
  mode: ModeKey;
  ws: WebSocket | null = null;
  rem = 0;
  turnNo = 0;
  ended = false;
  outRank = 0;
  queueTimer = 0;

  constructor(mode: ModeKey) {
    super(mode);
    this.mode = mode;
    this.G = new Game(mode);
    this.me = 0;
  }

  override remaining() { return this.rem; }
  override pause() { /* オンラインは止まらない */ }
  override resume() { /* 同上 */ }
  override nm(id: number) { return id === this.me ? 'あなた' : this.G.P[id]?.name ?? '?'; }

  override async run() {
    setCurrent(this);
    show('game');
    this.bv.reset();
    $('#bd').innerHTML = '';
    $('#pl').innerHTML = ''; $('#feed').innerHTML = ''; $('#msg').innerHTML = '';
    this.queue(0, 0);
    try {
      const lob = new WebSocket(`${serverBase()}/ws/lobby?mode=${this.mode}`);
      this.ws = lob;
      lob.onopen = () => this.send({ t: 'join', mode: this.mode, name: settings.name || 'あなた', form: settings.form, perk: settings.perk });
      lob.onmessage = e => {
        const m = JSON.parse(String(e.data)) as S2C;
        if (m.t === 'queue') this.queue(m.humans, m.startsIn);
        if (m.t === 'matched') { lob.onclose = null; this.enter(m.room, m.ticket); }
      };
      lob.onclose = () => { if (!this.dead && !this.ended) void this.fail('サーバーにつながりませんでした。時間をおいて試してください。'); };
    } catch { void this.fail('サーバーにつながりませんでした。'); }
  }

  queue(humans: number, startsIn: number) {
    clearInterval(this.queueTimer);
    const end = Date.now() + startsIn;
    const draw = () => {
      const s = Math.max(0, Math.ceil((end - Date.now()) / 1000));
      const b = overlay(`<h2>対戦相手を探しています</h2><p>集まった人: <b>${humans || 1}人</b>。足りない分はコンピューターが入ります。</p><p class="sm">${startsIn ? `あと${s}秒で開始` : '待合室に接続中…'}</p><div class="row"><button class="btn sub" id="qCancel">やめる</button></div>`);
      b.querySelector<HTMLButtonElement>('#qCancel')!.onclick = () => { this.quit(); show('title'); };
    };
    draw();
    if (startsIn) this.queueTimer = window.setInterval(draw, 1000);
  }

  enter(room: string, ticket: string) {
    clearInterval(this.queueTimer);
    overlay('<h2>試合に入ります</h2><p class="sm">全員がそろうのを待っています…</p>');
    const ws = new WebSocket(`${serverBase()}/ws/room/${room}?ticket=${encodeURIComponent(ticket)}`);
    this.ws = ws;
    let chain = Promise.resolve();
    ws.onmessage = e => {
      const m = JSON.parse(String(e.data)) as S2C;
      // 演出を順番に再生するため、メッセージは1つずつ処理する
      chain = chain.then(() => this.handle(m)).catch(err => { if (!this.dead) console.error(err); });
    };
    ws.onclose = () => { if (!this.dead && !this.ended) void this.fail('通信が切れました。'); };
  }

  send(m: C2S) { try { this.ws?.send(JSON.stringify(m)); } catch { /* */ } }

  async fail(msg: string) {
    if (this.dead) return;
    clearInterval(this.queueTimer);
    this.dead = true; this.stopTimer(); gameplayStop();
    await choose(`<h2>オンライン対戦</h2><p>${esc(msg)}</p>`, [{ label: 'タイトルへ' }]);
    show('title');
  }

  override quit() {
    clearInterval(this.queueTimer);
    this.ended = true;
    try { this.ws?.close(); } catch { /* */ }
    super.quit();
  }

  async handle(m: S2C) {
    if (this.dead) return;
    const G = this.G;
    switch (m.t) {
      case 'welcome': {
        this.me = m.you;
        for (const p of m.players) G.P[p.id] = { id: p.id, name: p.name, human: p.id === m.you, lv: 1, form: p.form, perk: p.perk, reach: 0, place: 9, stones: 0 };
        break;
      }
      case 'stage': {
        hideOv();
        const first = G.boards.length === 0;
        G.si = m.si; this.rem = m.remaining;
        G.boards = [toBoard(m.board)];
        this.q = []; this.turn = null; this.last = null;
        this.bv.reset();
        const nb = G.boards[0];
        this.newCells = new Set();
        for (let r = 0; r < nb.R; r++) for (let c = 0; c < nb.C; c++) if (nb.g[r][c] > 0 || nb.g[r][c] === -1) this.newCells.add(r * 100 + c);
        this.log = [first ? '試合開始。この盤の1位だけが勝ち上がります' : '合流しました。最初の1ラウンドは黄色い境目をまたいで裏返せません'];
        this.render(); this.newCells = undefined;
        gameplayStart();
        if (!first) sfx.merge();
        const humans = Object.values(G.P).filter(p => p.id !== this.me && G.P[p.id] && nb.ids.includes(p.id)).length;
        await banner(`${ST[nb.sk].name} スタート`, first ? `${Object.keys(G.P).length}人バトロワ・この盤の相手${humans}人` : ST[nb.sk].hide ? '縮小なしの10ラウンド。石の数は最後まで秘密' : '16×16の盤。この盤の1位だけが決勝へ', 1800);
        break;
      }
      case 'round': {
        G.boards = [toBoard(m.board)];
        this.q = m.q; this.rem = m.remaining;
        const b = G.boards[0];
        if (!G.stageOver(b) && ST[b.sk].shr[b.round]) this.note('このラウンドの後、赤い縞のマスが消えます');
        this.render();
        break;
      }
      case 'turn': {
        this.turn = m.id;
        const b = this.cur!;
        if (m.id === this.me && m.ms > 0) {
          const L = G.legal(b, this.me);
          this.turnNo = m.turnNo;
          this.afk = m.ms < 8000;
          void this.ask(L, m.ms);
        } else this.render();
        break;
      }
      case 'moved': {
        const b = this.cur!;
        this.stopTimer(); this.resolveHuman = null; this.moves.clear(); this.sel = null;
        const dur = await this.play(b, m.id, { r: m.r, c: m.c, f: m.f, sc: m.sc });
        await sleep(Math.min(dur, 500));
        break;
      }
      case 'pass': {
        if (m.id === this.me) { this.stopTimer(); this.resolveHuman = null; this.moves.clear(); sfx.pass(); }
        this.note(m.reason === 'timeout' ? `${this.nm(m.id)}は時間切れでパス` : `${this.nm(m.id)}は打てる場所がなくパス`);
        this.render();
        break;
      }
      case 'roundEnd': {
        const b = this.cur!;
        const shrink = JSON.stringify(b.b) !== JSON.stringify(m.board.b);
        if (shrink) { sfx.shrink(); buzz(120); await sleep(this.bv.collapse(G, b) || 200); }
        G.boards = [toBoard(m.board)];
        this.rem = m.remaining; this.turn = null; this.q = []; this.last = null;
        const msgs: string[] = [];
        if (shrink) msgs.push('盤が縮みました');
        for (const [id, k] of m.ev) msgs.push(`${this.nm(id)}が${k === 'harvest' ? '収穫で石を1個増やした' : '角を継承した'}`);
        const nb = G.boards[0];
        for (const id of m.out) { msgs.push(`${this.nm(id)}が脱落`); this.pushFeed(`<b style="--k:${SEAT[nb.col[id]]}">${esc(this.nm(id))}</b> 脱落`); }
        if (m.othersOut) this.pushFeed(`ほかの盤で ${m.othersOut}人 脱落`);
        this.note(msgs.join('。') || `ラウンド${nb.round - 1} 終了`);
        if (shrink) this.bv.reset();
        this.render();
        break;
      }
      case 'stageEnd': {
        this.stopTimer();
        const b = this.cur!;
        if (G.si === G.lastSi) { await this.reveal(b); break; }
        if (m.advanced) {
          sfx.advance(); buzz([40, 40, 120]); happytime();
          overlay(`<h2 class="big">${esc(ST[b.sk].name)}突破!</h2><p>この盤の1位です。ほかの盤の決着を待っています…</p>`, 'win');
        } else {
          sfx.out();
          overlay(`<h2>${esc(ST[b.sk].name)}敗退</h2><p>この盤で${m.place}位でした。勝ち上がれるのは1位だけです。</p><p class="sm">最終順位を集計中…</p>`);
        }
        break;
      }
      case 'out': {
        this.outRank = m.rank;
        if (m.ranking.length) this.done(m.ranking, m.rank, m.total);
        else {
          sfx.out();
          const i = await choose(`<h2>脱落…</h2><p>石が0個になりました。暫定 ${m.rank}位 / ${m.total}人。</p>`, [{ label: '結果を待つ', sub: true }, { label: 'タイトルへ' }]);
          if (i === 1) { this.quit(); show('title'); }
        }
        break;
      }
      case 'final': {
        const k = m.ranking.findIndex(p => p.id === this.me) + 1;
        this.done(m.ranking, k, m.ranking.length);
        break;
      }
      case 'error': this.note(m.msg); this.render(); break;
    }
  }

  ask(L: Move[], ms: number) {
    this.humanTurnNet(L, ms).then(mv => { if (mv) this.send({ t: 'move', r: mv.r, c: mv.c, turnNo: this.turnNo }); });
  }
  humanTurnNet(L: Move[], ms: number): Promise<Move | null> {
    return new Promise(res => {
      this.moves = new Map(L.map(m => [m.r * 100 + m.c, m]));
      this.sel = null; this.tl = ms; this.deadline = Date.now() + ms;
      this.resolveHuman = m => { this.resolveHuman = null; this.moves.clear(); this.sel = null; this.stopTimer(); res(m); };
      this.note(L[0]?.sc ? '3ラウンド打てなかったので、自分の石の隣に足場を1個置けます' : 'あなたの番です');
      sfx.myTurn(); buzz(30);
      this.render(); this.startTimer();
    });
  }

  done(list: Ranked[], rank: number, total: number) {
    if (this.ended) return;
    this.ended = true; this.dead = true;
    gameplayStop(); this.stopTimer(); hideOv();
    try { this.ws?.close(); } catch { /* */ }
    for (const r of list) if (this.G.P[r.id]) Object.assign(this.G.P[r.id], { reach: r.reach, place: r.place, stones: r.stones });
    stats.games++;
    if (rank === 1) stats.wins++;
    if (!stats.best || rank < stats.best) stats.best = rank;
    stats.totalFlips += this.my.flips; stats.bestMove = Math.max(stats.bestMove, this.my.best);
    saveStats();
    const players = list.map(r => this.G.P[r.id] ?? { id: r.id, name: r.name, human: false, lv: 1 as const, form: 'block' as const, perk: 'none' as const, reach: r.reach, place: r.place, stones: r.stones });
    const me = this.G.P[this.me];
    if (me && !players.includes(me)) players.push(me);
    showResult({ kind: this.mode, G: this.G, rank, total, my: this.my, ms: this.elapsed(), list: players, again: () => void new NetMatch(this.mode).run(), online: true });
  }
}
