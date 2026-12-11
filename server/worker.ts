// Cloudflare Workers の入口。静的ファイル(ゲーム画面)と、待合室・試合部屋の Durable Object。
import { DurableObject } from 'cloudflare:workers';
import type { Entrant, ModeKey } from '../src/engine/engine';
import type { C2S, S2C } from '../src/net/protocol';
import { RoomCore } from './room-core';

export interface Env {
  LOBBY: DurableObjectNamespace<Lobby>;
  ROOM: DurableObjectNamespace<Room>;
  ASSETS: Fetcher;
  LOBBY_WAIT_MS?: string;
}

const CAP: Record<ModeKey, number> = { w64: 64, w16: 16 };
const send = (ws: WebSocket, m: S2C) => { try { ws.send(JSON.stringify(m)); } catch { /* 切断済み */ } };
const parse = (d: unknown): C2S | null => { try { return JSON.parse(String(d)); } catch { return null; } };
const cleanName = (s: unknown) => String(s ?? '').replace(/[<>&"'\u0000-\u001f]/g, '').trim().slice(0, 8) || 'ゲスト';
const FORM = new Set(['block', 'front', 'outer']), PERK = new Set(['harvest', 'inherit', 'bomb']);

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/ws/lobby') {
      const mode: ModeKey = url.searchParams.get('mode') === 'w16' ? 'w16' : 'w64';
      return env.LOBBY.get(env.LOBBY.idFromName(mode)).fetch(req);
    }
    const m = url.pathname.match(/^\/ws\/room\/([0-9a-f]{64})$/);
    if (m) return env.ROOM.get(env.ROOM.idFromString(m[1])).fetch(req);
    if (url.pathname === '/api/health') return Response.json({ ok: true });
    return env.ASSETS.fetch(req);
  },
} satisfies ExportedHandler<Env>;

/** 待合室: 最初の人が来てから一定時間待ち、集まった人数ぶんだけ人間で、残りはAIで試合を始める */
export class Lobby extends DurableObject<Env> {
  q = new Map<WebSocket, Entrant>();
  mode: ModeKey = 'w64';
  startAt = 0;

  async fetch(req: Request): Promise<Response> {
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('websocket only', { status: 426 });
    this.mode = new URL(req.url).searchParams.get('mode') === 'w16' ? 'w16' : 'w64';
    const [client, server] = Object.values(new WebSocketPair());
    server.accept();
    server.addEventListener('message', e => {
      const m = parse(e.data);
      if (!m || m.t !== 'join' || this.q.has(server)) return;
      this.q.set(server, { name: cleanName(m.name), form: FORM.has(m.form) ? m.form : 'block', perk: PERK.has(m.perk) ? m.perk : 'harvest' });
      if (!this.startAt) {
        this.startAt = Date.now() + Number(this.env.LOBBY_WAIT_MS ?? 15000);
        void this.ctx.storage.setAlarm(this.startAt);
      }
      if (this.q.size >= CAP[this.mode]) void this.launch();
      else this.status();
    });
    const drop = () => { this.q.delete(server); this.status(); };
    server.addEventListener('close', drop);
    server.addEventListener('error', drop);
    return new Response(null, { status: 101, webSocket: client });
  }

  status() {
    const startsIn = Math.max(0, this.startAt - Date.now());
    for (const ws of this.q.keys()) send(ws, { t: 'queue', humans: this.q.size, startsIn });
  }

  async alarm() { await this.launch(); }

  async launch() {
    const list = [...this.q.entries()].slice(0, CAP[this.mode]);
    for (const [ws] of list) this.q.delete(ws);
    this.startAt = 0;
    await this.ctx.storage.deleteAlarm();
    if (!list.length) return;
    const id = this.env.ROOM.newUniqueId();
    const tickets = list.map(() => crypto.randomUUID());
    await this.env.ROOM.get(id).fetch('https://room/init', { method: 'POST', body: JSON.stringify({ mode: this.mode, entrants: list.map(x => x[1]), tickets }) });
    list.forEach(([ws], i) => { send(ws, { t: 'matched', room: id.toString(), ticket: tickets[i] }); try { ws.close(1000, 'matched'); } catch { /* */ } });
    // 残った人(定員超え)は次の試合へ
    if (this.q.size) { this.startAt = Date.now() + Number(this.env.LOBBY_WAIT_MS ?? 15000); await this.ctx.storage.setAlarm(this.startAt); this.status(); }
  }
}

/** 試合部屋: 1試合=1オブジェクト */
export class Room extends DurableObject<Env> {
  core: RoomCore | null = null;
  tickets = new Map<string, number>();
  socks = new Map<number, WebSocket>();
  started = false;

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/init' && req.method === 'POST') {
      if (this.core) return new Response('already', { status: 409 });
      const { mode, entrants, tickets } = await req.json<{ mode: ModeKey; entrants: Entrant[]; tickets: string[] }>();
      tickets.forEach((t, i) => this.tickets.set(t, i + 1));
      this.core = new RoomCore(mode, entrants, {
        send: (pid, m) => { const ws = this.socks.get(pid); if (ws) send(ws, m); },
        sleep: ms => new Promise(r => setTimeout(r, ms)),
      });
      // 全員そろうか6秒たったら開始
      setTimeout(() => this.start(), 6000);
      return new Response('ok');
    }
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('websocket only', { status: 426 });
    const pid = this.tickets.get(url.searchParams.get('ticket') ?? '');
    if (!this.core || !pid) return new Response('unknown ticket', { status: 403 });
    const [client, server] = Object.values(new WebSocketPair());
    server.accept();
    this.socks.get(pid)?.close(1000, 'replaced');
    this.socks.set(pid, server);
    this.core.connect(pid);
    server.addEventListener('message', e => { const m = parse(e.data); if (m) this.core!.onMessage(pid, m); });
    const drop = () => { if (this.socks.get(pid) === server) { this.socks.delete(pid); this.core!.disconnect(pid); } };
    server.addEventListener('close', drop);
    server.addEventListener('error', drop);
    if (this.socks.size >= this.core.humans) this.start();
    return new Response(null, { status: 101, webSocket: client });
  }

  start() {
    if (this.started || !this.core) return;
    this.started = true;
    void this.core.run().then(() => setTimeout(() => { for (const ws of this.socks.values()) try { ws.close(1000, 'done'); } catch { /* */ } }, 30000));
  }
}
