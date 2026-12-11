// オンライン対戦の通信の形(クライアントとサーバーで共有)
import type { Bounds, Cell, FormKey, ModeKey, PerkKey, SeatState, StageKey } from '../engine/engine';

export interface PlayerInfo { id: number; name: string; form: FormKey; perk: PerkKey; cpu: boolean }

/** 1枚の盤の全情報(16x16でも数KB) */
export interface BoardSnap {
  g: number[][];
  b: Bounds;
  ids: number[];
  sk: StageKey;
  seam: number | null;
  seamR: number | null;
  protect: boolean;
  round: number;
  st: Record<number, SeatState>;
  col: Record<number, number>;
  prevQ?: number[];
  prevCnt?: Record<number, number>;
}

export type C2S =
  | { t: 'join'; mode: ModeKey; name: string; form: FormKey; perk: PerkKey } // ロビーへ
  | { t: 'hello'; ticket: string } // 部屋へ
  | { t: 'move'; r: number; c: number; turnNo: number }
  | { t: 'ping' };

export interface Ranked { id: number; name: string; cpu: boolean; reach: number; place: number; stones: number }

export type S2C =
  | { t: 'queue'; humans: number; startsIn: number } // 待合室の状況
  | { t: 'matched'; room: string; ticket: string }
  | { t: 'welcome'; you: number; mode: ModeKey; players: PlayerInfo[]; seed: number }
  | { t: 'stage'; si: number; board: BoardSnap; remaining: number }
  | { t: 'round'; board: BoardSnap; q: number[]; remaining: number }
  | { t: 'turn'; id: number; turnNo: number; ms: number }
  | { t: 'moved'; id: number; r: number; c: number; f: Cell[]; sc?: boolean }
  | { t: 'pass'; id: number; reason: 'nomove' | 'timeout' }
  | { t: 'roundEnd'; board: BoardSnap; out: number[]; ev: [number, 'harvest' | 'inherit', number, number][]; othersOut: number; remaining: number }
  | { t: 'stageEnd'; advanced: boolean; place: number; waiting: boolean }
  | { t: 'out'; rank: number; total: number; ranking: Ranked[] } // 自分の敗退が確定
  | { t: 'final'; ranking: Ranked[] }
  | { t: 'error'; msg: string }
  | { t: 'pong' };
