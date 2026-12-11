// リバーシバトロワ ゲームエンジン
// 画面にもサーバーにも依存しない純粋なロジック。乱数は Game ごとのシード付き。
// 試作版 (prototype/index.html の <script id="eng">) を移植したもの。

export const VOID = -2;
export const EMPTY = 0;
export const NEU = -1;

const DIRS: ReadonlyArray<readonly [number, number]> = [
  [-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1],
];

export type FormKey = 'block' | 'front' | 'outer';
export type PerkKey = 'harvest' | 'inherit' | 'bomb' | 'none';
export type StageKey = 'Q1' | 'W4' | 'WF' | 'P' | 'T';
export type ModeKey = 'w64' | 'w16';
export type AiLevel = 0 | 1 | 2 | 3;

export interface Bounds { r0: number; r1: number; c0: number; c1: number }
export type Cell = [number, number];
export interface Move { r: number; c: number; f: Cell[]; sc?: boolean }

export interface StageCfg {
  name: string;
  maxR: number;
  end: number; // この人数以下になったら終了
  shr: Record<number, 'ring' | 'col'>;
  crop: boolean; // 最終ラウンド後に中央8x8を切り出す
  hide: boolean; // 石数を非表示
}

export const ST: Record<StageKey, StageCfg> = {
  Q1: { name: '予選', maxR: 7, end: 1, shr: { 3: 'ring', 6: 'ring' }, crop: true, hide: false },
  W4: { name: '本戦', maxR: 6, end: 1, shr: { 2: 'ring', 4: 'ring', 6: 'ring' }, crop: true, hide: false },
  WF: { name: '決勝', maxR: 10, end: 1, shr: {}, crop: false, hide: true },
  P: { name: '4人盤 練習', maxR: 12, end: 1, shr: { 3: 'ring', 6: 'ring', 9: 'ring' }, crop: false, hide: false },
  T: { name: 'チュートリアル', maxR: 99, end: 0, shr: {}, crop: false, hide: false },
};

export interface ModeCfg { n: number; order: StageKey[] }
export const MODES: Record<ModeKey, ModeCfg> = {
  w64: { n: 64, order: ['Q1', 'W4', 'WF'] },
  w16: { n: 16, order: ['Q1', 'WF'] },
};

export const FORMS: Record<FormKey, { name: string; own: Cell[]; neu: Cell[] }> = {
  block: { name: 'ブロック', own: [[2, 2], [2, 3], [3, 2], [3, 3]], neu: [[4, 3], [3, 4]] },
  front: { name: '前線', own: [[2, 2], [3, 3], [2, 4], [4, 2]], neu: [[4, 3], [3, 4]] },
  outer: { name: '外周', own: [[1, 1], [1, 2], [2, 1], [2, 2]], neu: [[3, 2], [1, 3]] },
};
export const PERKS: Record<PerkKey, string> = { harvest: '収穫', inherit: '継承', bomb: '爆発', none: 'なし' };

export interface Player {
  id: number;
  name: string;
  human: boolean;
  lv: AiLevel;
  form: FormKey;
  perk: PerkKey;
  reach: number; // 到達したステージ番号
  place: number; // そのステージでの順位
  stones: number;
}

export interface SeatState { alive: boolean; nm: number; elim: number; start: number }

export interface Board {
  g: number[][];
  R: number;
  C: number;
  b: Bounds;
  ids: number[];
  sk: StageKey;
  seam: number | null;
  seamR: number | null;
  protect: boolean;
  round: number;
  st: Record<number, SeatState>;
  col: Record<number, number>; // 表示用の色番号
  startCnt: Record<number, number>;
  prevQ?: number[];
  prevCnt?: Record<number, number>;
  ev?: [number, 'harvest' | 'inherit', number, number][];
}

export const grid = (R: number, C: number, v: number): number[][] =>
  Array.from({ length: R }, () => Array<number>(C).fill(v));
export const inside = (x: Bounds, r: number, c: number) => r >= x.r0 && r <= x.r1 && c >= x.c0 && c <= x.c1;
export const corners = (x: Bounds): Cell[] => [[x.r0, x.c0], [x.r0, x.c1], [x.r1, x.c0], [x.r1, x.c1]];
export const isCorner = (b: Board, r: number, c: number) =>
  (r === b.b.r0 || r === b.b.r1) && (c === b.b.c0 || c === b.b.c1);

export function crop8(x: Bounds): Bounds {
  const h = x.r1 - x.r0 + 1, w = x.c1 - x.c0 + 1;
  const r0 = x.r0 + (Math.max(0, h - 8) >> 1), c0 = x.c0 + (Math.max(0, w - 8) >> 1);
  return { r0, r1: r0 + Math.min(8, h) - 1, c0, c1: c0 + Math.min(8, w) - 1 };
}

/** シード付き乱数 (mulberry32) */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Game {
  P: Record<number, Player> = {};
  rand: () => number;
  boards: Board[] = [];
  si = 0;
  mode: ModeKey | 'practice' | 'tutorial';

  constructor(mode: ModeKey | 'practice' | 'tutorial', seed = (Math.random() * 2 ** 32) >>> 0) {
    this.mode = mode;
    this.rand = rng(seed);
  }

  shuffle<T>(a: T[]): T[] {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(this.rand() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  pick<T>(a: readonly T[]): T { return a[Math.floor(this.rand() * a.length)]; }

  get order(): StageKey[] {
    return this.mode === 'w64' || this.mode === 'w16' ? MODES[this.mode].order : ['P'];
  }
  get lastSi() { return this.order.length - 1; }

  /** 盤を作る。humanId の人は色0(白)になる */
  mk(g: number[][], ids: number[], sk: StageKey, seam?: number | null, seamR?: number | null): Board {
    const b: Board = {
      g, R: g.length, C: g[0].length, b: { r0: 0, r1: g.length - 1, c0: 0, c1: g[0].length - 1 },
      ids: ids.slice(), sk, seam: seam ?? null, seamR: seamR ?? null, protect: seam != null || seamR != null,
      round: 1, st: {}, col: {}, startCnt: {},
    };
    // 人間が1人だけの盤はその人を白に。それ以外は席順で色を振る
    const hs = ids.filter(id => this.P[id]?.human);
    let k = 1;
    ids.forEach((id, i) => {
      b.st[id] = { alive: true, nm: 0, elim: 0, start: 0 };
      b.col[id] = hs.length === 1 ? (this.P[id]?.human ? 0 : (k++) % 4) : i % 4;
    });
    return b;
  }

  newQ(ids: number[], sk: StageKey): Board {
    const g = grid(12, 12, EMPTY);
    const mir: ((r: number, c: number) => Cell)[] = [
      (r, c) => [r, c], (r, c) => [r, 11 - c], (r, c) => [11 - r, c], (r, c) => [11 - r, 11 - c],
    ];
    const cand = this.shuffle<Cell>([[4, 4], [4, 5], [5, 4], [5, 5]]).slice(0, 2);
    ids.forEach((id, i) => {
      const F = FORMS[this.P[id]?.form ?? 'block'] ?? FORMS.block, m = mir[i];
      for (const [r, c] of F.neu.concat(cand)) { const [rr, cc] = m(r, c); g[rr][cc] = NEU; }
      for (const [r, c] of F.own) { const [rr, cc] = m(r, c); g[rr][cc] = id; }
    });
    return this.mk(g, ids, sk);
  }

  perk(id: number): PerkKey { return this.P[id]?.perk ?? 'none'; }

  count(b: Board): Record<number, number> {
    const n: Record<number, number> = {}, x = b.b;
    for (let r = x.r0; r <= x.r1; r++) for (let c = x.c0; c <= x.c1; c++) {
      const v = b.g[r][c];
      if (v > 0) n[v] = (n[v] || 0) + 1;
    }
    return n;
  }

  flipsAt(b: Board, id: number, r: number, c: number): Cell[] {
    const out: Cell[] = [];
    for (const [dr, dc] of DIRS) {
      let rr = r + dr, cc = c + dc, ok = false;
      const run: Cell[] = [];
      while (rr >= 0 && rr < b.R && cc >= 0 && cc < b.C) {
        if (b.protect && ((b.seam != null && (cc < b.seam) !== (c < b.seam)) || (b.seamR != null && (rr < b.seamR) !== (r < b.seamR)))) break;
        const v = b.g[rr][cc];
        if (v === id) { ok = run.length > 0; break; }
        if (v === EMPTY || v === VOID) break;
        run.push([rr, cc]); rr += dr; cc += dc;
      }
      if (ok) out.push(...run);
    }
    return out;
  }

  legal(b: Board, id: number): Move[] {
    const L: Move[] = [], x = b.b;
    const near = (r: number, c: number, d: number) => {
      for (let dr = -d; dr <= d; dr++) for (let dc = -d; dc <= d; dc++) if (b.g[r + dr]?.[c + dc] === id) return true;
      return false;
    };
    for (let r = x.r0; r <= x.r1; r++) for (let c = x.c0; c <= x.c1; c++) {
      if (b.g[r][c] !== EMPTY) continue;
      const f = this.flipsAt(b, id, r, c);
      if (this.perk(id) === 'bomb' && isCorner(b, r, c) && (f.length || near(r, c, 3))) {
        const k = new Set(f.map(([a, z]) => a * 100 + z));
        for (let dr = -3; dr <= 3; dr++) for (let dc = -3; dc <= 3; dc++) {
          const rr = r + dr, cc = c + dc, v = b.g[rr]?.[cc];
          if (v !== undefined && ((v > 0 && v !== id) || v === NEU) && !k.has(rr * 100 + cc)) f.push([rr, cc]);
        }
      }
      if (f.length) L.push({ r, c, f });
    }
    if (L.length || b.st[id].nm < 3) return L;
    // 3ラウンド打てなかった人は自分の石の隣に足場を置ける
    for (let r = x.r0; r <= x.r1; r++) for (let c = x.c0; c <= x.c1; c++) {
      if (b.g[r][c] !== EMPTY) continue;
      if (DIRS.some(([dr, dc]) => b.g[r + dr]?.[c + dc] === id)) L.push({ r, c, f: [], sc: true });
    }
    return L;
  }

  apply(b: Board, id: number, m: Move): number[] {
    const vic = new Set<number>();
    b.g[m.r][m.c] = id;
    for (const [r, c] of m.f) { const v = b.g[r][c]; if (v > 0) vic.add(v); b.g[r][c] = id; }
    b.st[id].nm = 0;
    return [...vic];
  }

  /** 打順: 前ラウンドで石が減った人から(1R目は石の多い人から)。同じ人の2手連続は禁止 */
  roundOrder(b: Board): number[] {
    const n = this.count(b), last = b.prevQ ? b.prevQ[b.prevQ.length - 1] : null, pc = b.prevCnt || {};
    const key = (id: number) => { const s = n[id] || 0, d = s - (pc[id] ?? s); return [d, -s]; };
    const q = b.ids.filter(id => b.st[id].alive)
      .map(id => [id, ...key(id), this.rand()] as const)
      .sort((a, z) => a[1] - z[1] || a[2] - z[2] || a[3] - z[3]).map(a => a[0]);
    if (q.length > 1 && q[0] === last) [q[0], q[1]] = [q[1], q[0]];
    b.prevQ = q; b.prevCnt = n;
    return q;
  }

  /** このラウンドの後の盤の範囲 */
  target(b: Board): Bounds {
    const cfg = ST[b.sk], r = b.round;
    let x = { ...b.b };
    const s = cfg.shr[r];
    if (s === 'ring') { x.r0++; x.r1--; x.c0++; x.c1--; }
    if (s === 'col') { x.c0++; x.c1--; }
    if (cfg.crop && r === cfg.maxR) x = crop8(x);
    return x;
  }

  setBounds(b: Board, x: Bounds) {
    for (let r = 0; r < b.R; r++) for (let c = 0; c < b.C; c++) if (!inside(x, r, c)) b.g[r][c] = VOID;
    b.b = x;
  }

  /** ラウンド終了処理。脱落した人のidを返す */
  endRound(b: Board): number[] {
    const t = this.target(b), ev: NonNullable<Board['ev']> = [];
    for (const id of b.ids) {
      if (this.perk(id) !== 'harvest' || !b.st[id].alive) continue;
      if (!corners(b.b).some(([r, c]) => b.g[r][c] === id)) continue;
      const cs: Cell[] = [];
      for (let r = t.r0; r <= t.r1; r++) for (let c = t.c0; c <= t.c1; c++)
        if (b.g[r][c] === EMPTY && DIRS.some(([dr, dc]) => b.g[r + dr]?.[c + dc] === id)) cs.push([r, c]);
      if (!cs.length) continue;
      const [r, c] = this.pick(cs); b.g[r][c] = id; ev.push([id, 'harvest', r, c]);
    }
    const ob = corners(b.b), oc = ob.map(([r, c]) => b.g[r][c]);
    this.setBounds(b, t);
    corners(t).forEach(([r, c], i) => {
      const v = oc[i];
      if (v > 0 && this.perk(v) === 'inherit' && b.st[v].alive && !inside(t, ob[i][0], ob[i][1])) {
        const dr = r === t.r0 ? 1 : -1, dc = c === t.c0 ? 1 : -1;
        for (const [rr, cc] of [[r, c], b.C > b.R ? [r + dr, c] : [r, c + dc]] as Cell[])
          if (inside(t, rr, cc) && b.g[rr][cc] !== v) { b.g[rr][cc] = v; ev.push([v, 'inherit', rr, cc]); }
      }
    });
    b.ev = ev;
    b.protect = false;
    const n = this.count(b), out: number[] = [];
    for (const id of b.ids) {
      const s = b.st[id];
      if (s.alive && !n[id]) { s.alive = false; s.elim = b.round; s.start = b.startCnt[id] || 0; out.push(id); }
    }
    b.round++;
    return out;
  }

  alive(b: Board) { return b.ids.filter(id => b.st[id].alive).length; }
  stageOver(b: Board) { return this.alive(b) <= ST[b.sk].end || b.round > ST[b.sk].maxR; }

  places(b: Board): number[] {
    const n = this.count(b);
    return b.ids.slice().sort((a, z) => {
      const A = b.st[a], Z = b.st[z];
      return (+Z.alive - +A.alive) || (Z.elim - A.elim) || ((n[z] || 0) - (n[a] || 0)) || (Z.start - A.start);
    });
  }

  threat(b: Board, id: number, m: Move): number {
    const c: Board = { ...b, g: b.g.map(r => r.slice()) };
    c.g[m.r][m.c] = id;
    for (const [r, cc] of m.f) c.g[r][cc] = id;
    let worst = 0;
    for (const o of b.ids) {
      if (o === id || !b.st[o].alive) continue;
      for (const m2 of this.legal(c, o)) {
        let loss = 0;
        for (const [r, cc] of m2.f) if (c.g[r][cc] === id) loss++;
        if (isCorner(c, m2.r, m2.c)) loss += 2;
        if (loss > worst) worst = loss;
      }
    }
    return worst;
  }

  aiPick(b: Board, id: number, L: Move[]): Move {
    const lv = this.P[id].lv, t = this.target(b), n = this.count(b);
    if (lv === 0 && this.rand() < 0.6) return this.pick(L);
    let lead = 0, mx = -1;
    for (const k in n) if (+k !== id && n[k] > mx) { mx = n[k]; lead = +k; }
    const cr = (t.r0 + t.r1) / 2, cc = (t.c0 + t.c1) / 2;
    let best = L[0], bs = -1e9;
    for (const m of L) {
      let s = 0;
      for (const [r, c] of m.f) s += inside(t, r, c) ? 1 : 0.2;
      if (lv > 0 && !inside(t, m.r, m.c)) s -= 3;
      if (lv >= 2) {
        if ((m.r === t.r0 || m.r === t.r1) && (m.c === t.c0 || m.c === t.c1)) s += 3;
        for (const [r, c] of m.f) if (b.g[r][c] === lead) s += 0.6;
        s -= (Math.abs(m.r - cr) + Math.abs(m.c - cc)) * 0.08;
      }
      if (lv === 3) s -= 0.8 * this.threat(b, id, m);
      s += this.rand() * (lv === 0 ? 3 : lv === 1 ? 1 : lv === 2 ? 0.25 : 0.05);
      if (s > bs) { bs = s; best = m; }
    }
    return best;
  }

  /** 人間のいない盤を1ラウンド進める */
  simRound(b: Board): number[] {
    b.startCnt = this.count(b);
    for (const id of this.roundOrder(b)) {
      if (!b.st[id].alive) continue;
      const L = this.legal(b, id);
      if (!L.length) { b.st[id].nm++; continue; }
      this.apply(b, id, this.aiPick(b, id, L));
    }
    return this.endRound(b);
  }
  simStage(b: Board) { while (!this.stageOver(b)) this.simRound(b); }

  /** 4盤の中央8x8を2x2に並べて16x16の盤を作る。勝ち上がれなかった人の石は消え、空きの半分に中立石 */
  merge(list: Board[], advs: number[][], sk: StageKey): Board {
    const g = grid(16, 16, EMPTY), offs: Cell[] = [[0, 0], [0, 8], [8, 0], [8, 8]];
    list.forEach((X, i) => {
      const x = crop8(X.b), adv = advs[i], [ro, co] = offs[i];
      for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
        const v = X.g[x.r0 + r]?.[x.c0 + c];
        g[r + ro][c + co] = v === undefined || v === VOID ? EMPTY : v > 0 && !adv.includes(v) ? EMPTY : v;
      }
    });
    for (const [ro, co] of offs) {
      const cs: Cell[] = [];
      for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) if (g[r + ro][c + co] === EMPTY) cs.push([r + ro, c + co]);
      this.shuffle(cs);
      for (const [r, c] of cs.slice(0, Math.round(cs.length * 0.5))) g[r][c] = NEU;
    }
    return this.mk(g, advs.flat(), sk, 8, 8);
  }

  advancers(b: Board): number[] {
    const pl = this.places(b), a = pl.filter(id => b.st[id].alive).slice(0, 1);
    return a.length ? a : pl.slice(0, 1);
  }

  /** 現ステージを締める。全盤を最後まで進め、次のステージの盤を作る。最終ステージなら null */
  closeStage(): number[][] | null {
    for (const b of this.boards) this.simStage(b);
    for (const b of this.boards) {
      const n = this.count(b);
      this.places(b).forEach((id, i) => { const p = this.P[id]; p.reach = this.si; p.place = i + 1; p.stones = n[id] || 0; });
    }
    if (this.si >= this.lastSi) return null;
    const adv = this.boards.map(b => this.advancers(b)), nb: Board[] = [];
    for (let k = 0; k < this.boards.length; k += 4)
      nb.push(this.merge(this.boards.slice(k, k + 4), adv.slice(k, k + 4), this.order[this.si + 1]));
    this.boards = nb; this.si++;
    return adv;
  }

  ranking(): Player[] {
    return Object.values(this.P).sort((a, z) => (z.reach - a.reach) || (a.place - z.place) || (z.stones - a.stones));
  }

  /** 現ステージでまだ勝ち残っている人数(バトロワの「残り」) */
  remaining(): number {
    return this.boards.reduce((s, b) => s + this.alive(b), 0);
  }
}

export const NAMES = ['たぬき', 'ペンギン', 'こはる', 'ゆず', 'ハヤテ', 'もち', 'かえで', 'ソラ', 'ぽんず', 'レン', 'みかん', 'ツバサ', 'あずき', 'カイ', 'しずく', 'ノア', 'くるみ', 'タクミ', 'わかば', 'リク', 'ひなた', 'ジン', 'さくら', 'ユウ', 'こむぎ', 'アオイ', 'たまご', 'ケイ', 'すずめ', 'ミナト', 'ほたる', 'ルカ', 'いちご', 'ハル', 'つむぎ', 'ナギ', 'しらたま', 'コウ', 'まめ', 'ヒカリ', 'おもち', 'セナ', 'ぶどう', 'トワ', 'あんず', 'ミオ', 'きなこ', 'ユキ', 'だいふく', 'カナタ', 'れもん', 'シオン', 'ぷりん', 'アキ', 'もみじ', 'イブキ', 'こまち', 'ヨル', 'ゆきみ', 'サク', 'ふく', 'マオ', 'ねね', 'ジュン'];

export interface SetupOpts { name: string; form: FormKey; perk: PerkKey; lv: AiLevel | 'auto' }

/** バトロワの試合を作る。人間は id=1 */
export function newBattle(mode: ModeKey, o: SetupOpts, seed?: number): Game {
  const G = new Game(mode, seed);
  const n = MODES[mode].n;
  const names = G.shuffle(NAMES.slice());
  const forms: FormKey[] = ['block', 'front', 'outer'], perks: PerkKey[] = ['harvest', 'inherit', 'bomb'];
  G.P[1] = { id: 1, name: o.name, human: true, lv: 1, form: o.form, perk: o.perk, reach: 0, place: 9, stones: 0 };
  for (let i = 2; i <= n; i++) {
    const lv: AiLevel = o.lv === 'auto' ? G.pick([0, 1, 1, 2, 2, 3] as AiLevel[]) : o.lv;
    G.P[i] = { id: i, name: names[(i - 2) % names.length], human: false, lv, form: G.pick(forms), perk: G.pick(perks), reach: 0, place: 9, stones: 0 };
  }
  const others = G.shuffle(Object.keys(G.P).map(Number).filter(i => i !== 1));
  for (let i = 0; i < n / 4; i++) {
    const ids = i === 0 ? G.shuffle([1, ...others.splice(0, 3)]) : others.splice(0, 4);
    G.boards.push(G.newQ(ids, MODES[mode].order[0]));
  }
  return G;
}

export function newPractice(o: SetupOpts, seed?: number): Game {
  const G = new Game('practice', seed);
  const names = G.shuffle(NAMES.slice());
  G.P[1] = { id: 1, name: o.name, human: true, lv: 1, form: o.form, perk: o.perk, reach: 0, place: 9, stones: 0 };
  for (let i = 2; i <= 4; i++)
    G.P[i] = { id: i, name: names[i], human: false, lv: o.lv === 'auto' ? 1 : o.lv, form: G.pick(['block', 'front', 'outer'] as FormKey[]), perk: G.pick(['harvest', 'inherit', 'bomb'] as PerkKey[]), reach: 0, place: 9, stones: 0 };
  G.boards = [G.newQ(G.shuffle([1, 2, 3, 4]), 'P')];
  return G;
}

export interface Entrant { name: string; form: FormKey; perk: PerkKey }

/** オンライン用: 人間 humans.length 人 + AI で試合を作る。人間の id は 1..h。人間はなるべく別々の盤に散らす */
export function newRoom(mode: ModeKey, humans: Entrant[], seed?: number, aiLv: AiLevel | 'auto' = 'auto'): Game {
  const G = new Game(mode, seed);
  const n = MODES[mode].n, h = Math.min(humans.length, n);
  const names = G.shuffle(NAMES.slice());
  const forms: FormKey[] = ['block', 'front', 'outer'], perks: PerkKey[] = ['harvest', 'inherit', 'bomb'];
  for (let i = 0; i < h; i++) G.P[i + 1] = { id: i + 1, name: humans[i].name, human: true, lv: 1, form: humans[i].form, perk: humans[i].perk, reach: 0, place: 9, stones: 0 };
  for (let i = h + 1; i <= n; i++) {
    const lv: AiLevel = aiLv === 'auto' ? G.pick([0, 1, 1, 2, 2, 3] as AiLevel[]) : aiLv;
    G.P[i] = { id: i, name: names[(i - 1) % names.length], human: false, lv, form: G.pick(forms), perk: G.pick(perks), reach: 0, place: 9, stones: 0 };
  }
  const nb = n / 4, seats: number[][] = Array.from({ length: nb }, () => []);
  const hs = G.shuffle(Array.from({ length: h }, (_, i) => i + 1));
  const order = G.shuffle(Array.from({ length: nb }, (_, i) => i));
  hs.forEach((id, i) => seats[order[i % nb]].push(id));
  const ai = G.shuffle(Array.from({ length: n - h }, (_, i) => h + 1 + i));
  for (const s of seats) while (s.length < 4) s.push(ai.pop()!);
  for (const s of seats) G.boards.push(G.newQ(G.shuffle(s), MODES[mode].order[0]));
  return G;
}
