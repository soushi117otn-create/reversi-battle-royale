// オンライン対戦の試合進行(サーバー側・正)。通信と時計は外から渡すので Node でもテストできる。
import { type Board, type Entrant, type Game, type ModeKey, type Move, newRoom } from '../src/engine/engine';
import type { BoardSnap, C2S, PlayerInfo, Ranked, S2C } from '../src/net/protocol';

export interface RoomOpts {
  moveMs: number; // 1手の持ち時間
  afkMs: number; // 時間切れの次の手
  aiMs: [number, number]; // AIの考える時間
  gapMs: number; // 手と手の間
  stageGapMs: number; // 合流前の間
  seed?: number;
}
export const DEFAULT_OPTS: RoomOpts = { moveMs: 10000, afkMs: 5000, aiMs: [900, 2600], gapMs: 350, stageGapMs: 4000 };

export interface Transport {
  send(pid: number, msg: S2C): void;
  sleep(ms: number): Promise<void>;
}

export const snap = (b: Board): BoardSnap => ({
  g: b.g.map(r => r.slice()), b: { ...b.b }, ids: b.ids.slice(), sk: b.sk, seam: b.seam, seamR: b.seamR,
  protect: b.protect, round: b.round, st: JSON.parse(JSON.stringify(b.st)), col: { ...b.col },
  prevQ: b.prevQ?.slice(), prevCnt: b.prevCnt ? { ...b.prevCnt } : undefined,
});

interface Waiter { L: Move[]; turnNo: number; resolve: (m: Move | null) => void; timer?: unknown }

export class RoomCore {
  G: Game;
  mode: ModeKey;
  o: RoomOpts;
  tx: Transport;
  humans: number;
  connected = new Set<number>();
  afk = new Set<number>();
  outSent = new Set<number>();
  waiting = new Map<number, Waiter>();
  turnNo = 0;
  done = false;
  subMoves = 0; // 切断中の人間にAIが代打ちした回数

  constructor(mode: ModeKey, entrants: Entrant[], tx: Transport, o: Partial<RoomOpts> = {}) {
    this.mode = mode;
    this.o = { ...DEFAULT_OPTS, ...o };
    this.tx = tx;
    this.G = newRoom(mode, entrants, this.o.seed);
    this.humans = Math.min(entrants.length, Object.keys(this.G.P).length);
  }

  players(): PlayerInfo[] {
    return Object.values(this.G.P).map(p => ({ id: p.id, name: p.name, form: p.form, perk: p.perk, cpu: !p.human }));
  }
  isHuman(id: number) { return id >= 1 && id <= this.humans; }
  boardOf(id: number) { return this.G.boards.find(b => b.ids.includes(id)); }
  toBoard(b: Board, msg: S2C) { for (const id of b.ids) if (this.isHuman(id) && this.connected.has(id)) this.tx.send(id, msg); }

  connect(id: number) {
    this.connected.add(id);
    this.tx.send(id, { t: 'welcome', you: id, mode: this.mode, players: this.players(), seed: 0 });
    const b = this.boardOf(id);
    if (b && !this.outSent.has(id)) this.tx.send(id, { t: 'stage', si: this.G.si, board: snap(b), remaining: this.G.remaining() });
  }
  disconnect(id: number) {
    this.connected.delete(id);
    // 自分の番なら即AIに代打ち
    const w = this.waiting.get(id);
    if (w) { const b = this.boardOf(id)!; w.resolve(this.G.aiPick(b, id, w.L)); }
  }

  onMessage(id: number, m: C2S) {
    if (m.t === 'ping') return this.tx.send(id, { t: 'pong' });
    if (m.t !== 'move') return;
    const w = this.waiting.get(id);
    if (!w || w.turnNo !== m.turnNo) return;
    const mv = w.L.find(x => x.r === m.r && x.c === m.c);
    if (!mv) return this.tx.send(id, { t: 'error', msg: 'そこには置けません' });
    w.resolve(mv);
  }

  private askHuman(id: number, L: Move[]): Promise<Move | null> {
    const turnNo = ++this.turnNo;
    const ms = this.afk.has(id) ? this.o.afkMs : this.o.moveMs;
    return new Promise(res => {
      let settled = false;
      const w: Waiter = {
        L, turnNo, resolve: m => { if (settled) return; settled = true; this.waiting.delete(id); res(m); },
      };
      this.waiting.set(id, w);
      const b = this.boardOf(id)!;
      this.toBoard(b, { t: 'turn', id, turnNo, ms });
      // 少し余裕を持たせて時間切れ
      void this.tx.sleep(ms + 400).then(() => w.resolve(null));
    });
  }

  private rand(a: number, b: number) { return a + this.G.rand() * (b - a); }

  async playRound(b: Board) {
    const G = this.G;
    b.startCnt = G.count(b);
    const q = G.roundOrder(b);
    this.toBoard(b, { t: 'round', board: snap(b), q, remaining: G.remaining() });
    for (const id of q) {
      if (!b.st[id].alive) continue;
      const L = G.legal(b, id);
      if (!L.length) { b.st[id].nm++; this.toBoard(b, { t: 'pass', id, reason: 'nomove' }); await this.tx.sleep(this.o.gapMs); continue; }
      let m: Move | null;
      if (this.isHuman(id) && this.connected.has(id)) {
        m = await this.askHuman(id, L);
        if (!m) { this.afk.add(id); this.toBoard(b, { t: 'pass', id, reason: 'timeout' }); await this.tx.sleep(this.o.gapMs); continue; }
        this.afk.delete(id);
      } else {
        this.toBoard(b, { t: 'turn', id, turnNo: ++this.turnNo, ms: 0 });
        await this.tx.sleep(this.rand(this.o.aiMs[0], this.o.aiMs[1]) * (this.isHuman(id) ? 0.3 : 1));
        m = G.aiPick(b, id, L);
        if (this.isHuman(id)) this.subMoves++;
      }
      G.apply(b, id, m);
      this.toBoard(b, { t: 'moved', id, r: m.r, c: m.c, f: m.f, sc: m.sc });
      await this.tx.sleep(this.o.gapMs + Math.min(m.f.length, 8) * 40);
    }
    const out = G.endRound(b);
    return out;
  }

  /** 人間がいる盤は1手ずつ、いない盤は人間の盤のラウンドに合わせて進める */
  async playStage() {
    const G = this.G;
    const live = G.boards.filter(b => b.ids.some(id => this.isHuman(id)));
    const bots = G.boards.filter(b => !live.includes(b));
    const loops = live.map(async b => {
      while (!G.stageOver(b)) {
        const out = await this.playRound(b);
        let othersOut = 0;
        // 人間のいない盤は、一番進んでいる人間の盤に合わせて1ラウンド進める
        for (const ob of bots) if (!G.stageOver(ob) && ob.round <= b.round - 1) othersOut += G.simRound(ob).length;
        this.toBoard(b, { t: 'roundEnd', board: snap(b), out, ev: b.ev ?? [], othersOut, remaining: G.remaining() });
        for (const id of out) if (this.isHuman(id)) this.sendOut(id, false);
        await this.tx.sleep(this.o.gapMs * 2);
      }
      for (const id of b.ids) if (this.isHuman(id) && b.st[id].alive) {
        const adv = G.advancers(b).includes(id), last = G.si === G.lastSi;
        this.tx.send(id, { t: 'stageEnd', advanced: adv && !last, place: G.places(b).indexOf(id) + 1, waiting: !last && adv });
      }
    });
    await Promise.all(loops);
  }

  ranking(): Ranked[] {
    return this.G.ranking().map(p => ({ id: p.id, name: p.name, cpu: !p.human, reach: p.reach, place: p.place, stones: p.stones }));
  }

  /** 敗退が確定した人へ順位を送る。途中脱落の時点では仮の順位(このステージ内の最下位扱い) */
  sendOut(id: number, exact: boolean) {
    if (this.outSent.has(id)) return;
    this.outSent.add(id);
    const total = Object.keys(this.G.P).length;
    if (exact) {
      const rk = this.ranking();
      this.tx.send(id, { t: 'out', rank: rk.findIndex(p => p.id === id) + 1, total, ranking: rk.slice(0, 8) });
    } else {
      // 脱落した時点で、まだ残っている人数+1位が上限
      this.tx.send(id, { t: 'out', rank: this.G.remaining() + 1, total, ranking: [] });
    }
  }

  async run() {
    const G = this.G;
    for (const id of this.connected) this.tx.send(id, { t: 'stage', si: G.si, board: snap(this.boardOf(id)!), remaining: G.remaining() });
    for (;;) {
      await this.playStage();
      const adv = G.closeStage();
      if (!adv) break;
      const advSet = new Set(adv.flat());
      for (let id = 1; id <= this.humans; id++) if (!advSet.has(id) && !this.outSent.has(id)) this.sendOut(id, true);
      await this.tx.sleep(this.o.stageGapMs);
      for (let id = 1; id <= this.humans; id++) {
        if (!advSet.has(id) || !this.connected.has(id)) continue;
        this.tx.send(id, { t: 'stage', si: G.si, board: snap(this.boardOf(id)!), remaining: G.remaining() });
      }
    }
    const rk = this.ranking();
    for (const id of this.connected) this.tx.send(id, { t: 'final', ranking: rk });
    this.done = true;
    return rk;
  }
}
