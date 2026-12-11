import { describe, expect, it } from 'vitest';
import { RoomCore, type Transport } from './room-core';
import type { S2C } from '../src/net/protocol';

const fast = { moveMs: 50, afkMs: 20, aiMs: [0, 0] as [number, number], gapMs: 0, stageGapMs: 0 };
const ent = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `P${i + 1}`, form: 'block' as const, perk: 'harvest' as const }));

/** 人間役のクライアント。'turn' が来たら一番多く返せる手を即答する(behave='idle' は何もしない) */
function setup(mode: 'w64' | 'w16', humans: number, behave: (id: number) => 'greedy' | 'idle' = () => 'greedy', seed = 1) {
  const log = new Map<number, S2C[]>();
  // eslint-disable-next-line prefer-const
  let room: RoomCore;
  const tx: Transport = {
    send(pid, msg) {
      (log.get(pid) ?? log.set(pid, []).get(pid)!).push(msg);
      if (msg.t === 'turn' && msg.id === pid && msg.ms > 0 && behave(pid) === 'greedy') {
        const b = room.boardOf(pid)!, L = room.G.legal(b, pid);
        const m = L.reduce((a, z) => (z.f.length > a.f.length ? z : a), L[0]);
        room.onMessage(pid, { t: 'move', r: m.r, c: m.c, turnNo: msg.turnNo });
      }
    },
    sleep: ms => new Promise(r => setTimeout(r, Math.min(ms, 5))),
  };
  room = new RoomCore(mode, ent(humans), tx, { ...fast, seed });
  for (let i = 1; i <= humans; i++) room.connect(i);
  return { room, log };
}

describe('RoomCore', () => {
  it('64人戦: 人間5人+AIで最後まで進み、全員に結果が届く', async () => {
    const { room, log } = setup('w64', 5);
    const rk = await room.run();
    expect(rk.length).toBe(64);
    expect(room.done).toBe(true);
    for (let id = 1; id <= 5; id++) {
      const msgs = log.get(id)!;
      expect(msgs.some(m => m.t === 'final')).toBe(true);
      expect(msgs.some(m => m.t === 'moved' && m.id === id)).toBe(true);
    }
  }, 30000);

  it('人間は別々の盤に散らばる', () => {
    const { room } = setup('w64', 16);
    for (const b of room.G.boards) expect(b.ids.filter(id => id <= 16).length).toBe(1);
  });

  it('同じ盤の人間2人は色が違う', () => {
    const { room } = setup('w16', 8);
    for (const b of room.G.boards) expect(new Set(b.ids.map(id => b.col[id])).size).toBe(4);
  });

  it('放置した人は時間切れでパスになり、試合は止まらない', async () => {
    const { room, log } = setup('w16', 2, id => (id === 2 ? 'idle' : 'greedy'), 3);
    await room.run();
    expect(log.get(2)!.some(m => m.t === 'pass' && m.id === 2 && m.reason === 'timeout')).toBe(true);
  }, 30000);

  it('切断した人の番はAIが代わりに打つ', async () => {
    const { room, log } = setup('w16', 2, () => 'greedy', 4);
    room.disconnect(2);
    await room.run();
    expect(room.subMoves).toBeGreaterThan(0);
    void log;
  }, 30000);

  it('不正な手は受け付けない', () => {
    const { room, log } = setup('w16', 1, () => 'idle');
    room.onMessage(1, { t: 'move', r: 0, c: 0, turnNo: 999 });
    expect(log.get(1)!.some(m => m.t === 'moved')).toBe(false);
  });
});
