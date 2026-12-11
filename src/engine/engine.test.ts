import { describe, expect, it } from 'vitest';
import { EMPTY, Game, NEU, newBattle, newPractice, ST } from './engine';

const opts = { name: 'あなた', form: 'block', perk: 'harvest', lv: 'auto' } as const;

/** 人間の手もAIに打たせて最後まで進める */
function playOut(G: Game) {
  let stages = 0;
  for (;;) {
    for (const b of G.boards) G.simStage(b);
    stages++;
    if (!G.closeStage()) break;
  }
  return stages;
}

describe('engine', () => {
  it('64人戦が最後まで進み、順位が64人分そろう', () => {
    for (let s = 1; s <= 20; s++) {
      const G = newBattle('w64', opts, s);
      expect(G.boards.length).toBe(16);
      expect(playOut(G)).toBe(3);
      const rk = G.ranking();
      expect(rk.length).toBe(64);
      expect(rk[0].reach).toBe(2);
      expect(rk.filter(p => p.reach === 2).length).toBe(4);
      expect(rk.filter(p => p.reach >= 1).length).toBe(16);
    }
  }, 60000);

  it('16人戦は予選→決勝の2段', () => {
    const G = newBattle('w16', opts, 7);
    expect(G.boards.length).toBe(4);
    expect(playOut(G)).toBe(2);
  });

  it('同じシードなら同じ結果になる', () => {
    const a = newBattle('w64', opts, 42), b = newBattle('w64', opts, 42);
    playOut(a); playOut(b);
    expect(a.ranking().map(p => p.id)).toEqual(b.ranking().map(p => p.id));
  });

  it('合流盤は16x16で、境目をまたいで裏返せない保護ターンから始まる', () => {
    const G = newBattle('w64', opts, 3);
    for (const b of G.boards) G.simStage(b);
    G.closeStage();
    const b = G.boards[0];
    expect([b.R, b.C]).toEqual([16, 16]);
    expect(b.protect).toBe(true);
    expect(b.ids.length).toBe(4);
    for (const id of b.ids) for (const m of G.legal(b, id)) for (const [, c] of m.f) expect(c < 8).toBe(m.c < 8);
  });

  it('打順は同じ人が2手続けない', () => {
    const G = newPractice(opts, 5), b = G.boards[0];
    let last = 0;
    for (let i = 0; i < 8; i++) {
      const q = G.roundOrder(b);
      expect(q[0]).not.toBe(last);
      last = q[q.length - 1];
      G.endRound(b);
    }
  });

  it('挟んだ石が自分の色になる', () => {
    const G = newPractice(opts, 9), b = G.boards[0];
    for (let r = 0; r < 12; r++) for (let c = 0; c < 12; c++) b.g[r][c] = EMPTY;
    b.g[5][5] = 1; b.g[5][6] = NEU; b.g[5][7] = 2;
    const m = G.legal(b, 1).find(m => m.r === 5 && m.c === 8)!;
    expect(m.f).toEqual([[5, 7], [5, 6]]);
    G.apply(b, 1, m);
    expect(b.g[5].slice(5, 9)).toEqual([1, 1, 1, 1]);
  });

  it('予選のラウンド数と縮小', () => {
    const G = newPractice(opts, 1), b = G.boards[0];
    b.sk = 'Q1';
    const sizes: number[] = [];
    while (b.round <= ST.Q1.maxR) { G.endRound(b); sizes.push(b.b.r1 - b.b.r0 + 1); }
    expect(sizes).toEqual([12, 12, 10, 10, 10, 8, 8]);
  });
});
