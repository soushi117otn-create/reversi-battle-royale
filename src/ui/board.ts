// 盤の描画。セルの要素を使い回して差分だけ更新し、裏返しをアニメーションさせる。
import { type Board, type Game, type Move, inside, NEU, VOID } from '../engine/engine';
import { reduceMotion } from '../store';

// 演出の時間(ms)。置く→裏返しが途切れずにつながるようにそろえる
export const DROP = 140, FLIP = 200, STEP = 28, LAND = 70, CRIT = 7, HITSTOP = 320;
/** この手の裏返しが終わるまでの時間 */
export function moveDur(m: { r: number; c: number; f: [number, number][] }, crit: boolean) {
  if (!m.f.length) return DROP;
  if (crit) return FLIP + 120;
  const d = Math.max(...m.f.map(([r, c]) => Math.max(Math.abs(r - m.r), Math.abs(c - m.c))));
  return LAND + d * STEP + FLIP;
}

export const SEAT = ['#f7f5ee', '#22252a', '#e0483a', '#3a78e0'];
export const SEAT_NAME = ['白', '黒', '赤', '青'];

export interface View {
  moves?: Map<number, Move>; // 自分が打てる手
  sel?: number | null; // 選択中のマス
  last?: { r: number; c: number } | null;
  flipFrom?: { r: number; c: number } | null; // 裏返しの起点
  newCells?: Set<number>; // ぽんと出す石(合流直後の中立石など)
  warnAll?: boolean;
  crit?: boolean; // 一気に裏返す(クリティカル)
}

export class BoardView {
  el: HTMLElement;
  cells: HTMLButtonElement[] = [];
  stones: HTMLElement[] = [];
  prev: number[] = [];
  shape = '';
  tp = false;

  constructor(el: HTMLElement) { this.el = el; }

  /** 横長の盤をスマホでは縦にする */
  private layout(b: Board) {
    this.tp = b.C > b.R && innerWidth < 760;
    const rows = this.tp ? b.C : b.R, cols = this.tp ? b.R : b.C;
    const shape = `${rows}x${cols}`;
    if (shape === this.shape) return;
    this.shape = shape;
    this.el.style.gridTemplateColumns = `repeat(${cols},minmax(0,1fr))`;
    this.el.style.gridTemplateRows = `repeat(${rows},minmax(0,1fr))`;
    this.el.style.aspectRatio = `${cols + 0.6} / ${rows + 0.6}`;
    this.el.style.setProperty('--n', String(Math.max(rows, cols)));
    this.el.innerHTML = '';
    this.cells = []; this.stones = []; this.prev = [];
    for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) {
      const r = this.tp ? j : i, c = this.tp ? i : j;
      const cell = document.createElement('button');
      cell.className = 'c';
      cell.dataset.r = String(r); cell.dataset.c = String(c);
      cell.setAttribute('aria-label', `${r + 1}行${c + 1}列`);
      const s = document.createElement('i');
      s.className = 's';
      cell.appendChild(s);
      this.el.appendChild(cell);
      this.cells[r * 100 + c] = cell;
      this.stones[r * 100 + c] = s;
      this.prev[r * 100 + c] = -99;
    }
  }

  reset() { this.shape = ''; }

  render(G: Game, b: Board, v: View = {}) {
    this.layout(b);
    const t = G.target(b), mv = v.moves ?? new Map<number, Move>();
    const sm = v.sel != null ? mv.get(v.sel) : undefined;
    const fx = new Set(sm ? sm.f.map(([r, c]) => r * 100 + c) : []);
    const anim = !reduceMotion();
    for (let r = 0; r < b.R; r++) for (let c = 0; c < b.C; c++) {
      const key = r * 100 + c, cell = this.cells[key], s = this.stones[key], val = b.g[r][c];
      if (!cell) continue;
      let cl = 'c';
      if (val === VOID) cl += ' v';
      else {
        if (v.warnAll || !inside(t, r, c)) cl += ' w';
        const m = mv.get(key);
        if (m) cl += m.sc ? ' h hs' : ' h';
      }
      if (b.seam != null && c === b.seam && val !== VOID) cl += this.tp ? ' st' : ' sl';
      if (b.seamR != null && r === b.seamR && val !== VOID) cl += this.tp ? ' sl' : ' st';
      if (b.protect && (b.seam != null || b.seamR != null)) cl += ' prot';
      if (v.last && v.last.r === r && v.last.c === c) cl += ' p';
      if (fx.has(key)) cl += ' x';
      if (sm && key === v.sel) cl += ' sel';
      cell.className = cl;
      cell.tabIndex = mv.has(key) ? 0 : -1;

      const old = this.prev[key];
      if (old !== val) {
        s.className = 's';
        if (val > 0) s.style.setProperty('--k', SEAT[b.col[val] ?? 0]);
        if (val === NEU) s.classList.add('n');
        if (val === VOID || val === 0) s.classList.add('e');
        if (anim && old !== -99 && val !== VOID) {
          if (v.last && v.last.r === r && v.last.c === c) s.classList.add('drop');
          else if (old > 0 || old === NEU) {
            if (val > 0) {
              const o = v.flipFrom ?? v.last;
              const d = o ? Math.max(Math.abs(o.r - r), Math.abs(o.c - c)) : 0;
              s.style.animationDelay = v.crit ? '0ms' : `${LAND + d * STEP}ms`;
              if (v.crit) s.classList.add('crit');
              s.classList.add('flip');
            }
          } else if (val !== 0) {
            s.style.animationDelay = `${Math.random() * 250 | 0}ms`;
            s.classList.add('drop');
          }
        } else if (anim && old === -99 && v.newCells?.has(key)) {
          s.style.animationDelay = `${Math.random() * 400 | 0}ms`;
          s.classList.add('drop');
        }
        if (!s.classList.contains('flip') && !s.classList.contains('drop')) s.style.animationDelay = '';
        this.prev[key] = val;
      }
    }
  }

  /** 消えるマスを崩す演出 */
  collapse(G: Game, b: Board): number {
    if (reduceMotion()) return 0;
    const t = G.target(b);
    let n = 0;
    for (let r = 0; r < b.R; r++) for (let c = 0; c < b.C; c++) {
      if (b.g[r][c] === VOID || inside(t, r, c)) continue;
      const cell = this.cells[r * 100 + c];
      if (!cell) continue;
      cell.style.animationDelay = `${(Math.abs(r - (b.R - 1) / 2) + Math.abs(c - (b.C - 1) / 2)) * 10 | 0}ms`;
      cell.classList.add('fall');
      n++;
    }
    return n ? 650 : 0;
  }
}

/** 小さな盤(合流演出・タイトル用)。HTML文字列を返す */
export function miniBoard(b: Board, x: { r0: number; r1: number; c0: number; c1: number }, keep?: (v: number) => boolean): string {
  let h = '';
  for (let r = x.r0; r <= x.r1; r++) for (let c = x.c0; c <= x.c1; c++) {
    const v = b.g[r]?.[c];
    let s = '';
    if (v !== undefined && v > 0) s = `<i class="s${keep && !keep(v) ? ' gone' : ''}" style="--k:${SEAT[b.col[v] ?? 0]}"></i>`;
    else if (v === NEU) s = '<i class="s n"></i>';
    h += `<div class="c${v === VOID || v === undefined ? ' v' : ''}">${s}</div>`;
  }
  return h;
}
