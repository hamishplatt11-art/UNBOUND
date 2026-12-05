import Peer, { type DataConnection, type PeerOptions } from 'peerjs';
import type { Frame } from './Frame';

/**
 * Online co-op over WebRTC data channels (PeerJS). One player hosts: their browser runs the
 * authoritative simulation. Up to three others join with a room code, send their inputs and
 * receive frames. The PeerJS server is only used to find each other (signalling); game
 * traffic goes peer to peer.
 */

export const MAX_PLAYERS = 4;
const PROTOCOL = 1;
const PREFIX = 'unbound-v1-';
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function makeRoomCode(): string {
  let s = '';
  const r = crypto.getRandomValues(new Uint32Array(5));
  for (const x of r) s += ALPHABET[x % ALPHABET.length];
  return s;
}

/** One player's controls for a step, in world space (already turned by their own camera). */
export interface NetInput {
  x: number;
  z: number;
  sprint: boolean;
  walk: boolean;
  /** Cumulative press counters: jump, crouch, crawl, pull, respawn request. */
  j: number;
  c: number;
  k: number;
  p: number;
  r: number;
  /** Emote: counter and which one. */
  em: number;
  ek: number;
}

export interface LobbyPlayer {
  seat: number;
  name: string;
  ready: boolean;
  connected: boolean;
}

export interface LobbyState {
  code: string;
  level: string;
  players: LobbyPlayer[];
  started: boolean;
}

type HostMsg =
  | { type: 'welcome'; seat: number; lobby: LobbyState }
  | { type: 'lobby'; lobby: LobbyState }
  | { type: 'start'; level: string; names: string[]; seats: number[] }
  | { type: 'f'; f: Frame }
  | { type: 'reject'; reason: string }
  | { type: 'end'; reason: string };

type ClientMsg = { type: 'hello'; name: string; v: number } | { type: 'ready'; ready: boolean } | { type: 'in'; i: NetInput };

/** Signalling server: the free PeerJS cloud by default, or `?peer=host:port` (local tests). */
function peerOptions(): PeerOptions {
  const q = new URLSearchParams(location.search).get('peer');
  const debug = 1;
  if (!q) return { debug };
  const [host, port] = q.split(':');
  return { host, port: Number(port || 9000), path: '/', secure: location.protocol === 'https:' && host !== 'localhost', debug };
}

function describe(err: unknown): string {
  const e = err as { type?: string; message?: string };
  switch (e?.type) {
    case 'peer-unavailable':
      return 'No game with that code. Check the code and that the host is still in the lobby.';
    case 'unavailable-id':
      return 'That room code is taken — try hosting again.';
    case 'network':
    case 'server-error':
    case 'socket-error':
    case 'socket-closed':
      return 'Could not reach the matchmaking server. Check your connection.';
    case 'browser-incompatible':
      return 'This browser does not support WebRTC.';
    default:
      return e?.message ?? String(err);
  }
}

export class NetHost {
  readonly code: string;
  onLobby: (l: LobbyState) => void = () => undefined;
  onInput: (seat: number, i: NetInput) => void = () => undefined;
  onLeave: (seat: number, name: string) => void = () => undefined;
  onError: (msg: string) => void = () => undefined;
  readonly lobby: LobbyState;
  private peer: Peer;
  private readonly conns = new Map<number, DataConnection>();
  private closed = false;

  private constructor(peer: Peer, code: string, name: string, level: string) {
    this.peer = peer;
    this.code = code;
    this.lobby = { code, level, players: [{ seat: 0, name, ready: true, connected: true }], started: false };
    peer.on('connection', (c) => this.accept(c));
    peer.on('error', (e) => this.onError(describe(e)));
    peer.on('disconnected', () => {
      // Lost the signalling server: games in progress keep running peer to peer; reconnect so
      // new players can still join.
      if (!this.closed) peer.reconnect();
    });
  }

  static open(name: string, level: string, timeoutMs = 12000): Promise<NetHost> {
    return new Promise((resolve, reject) => {
      const code = makeRoomCode();
      const peer = new Peer(PREFIX + code, peerOptions());
      const timer = setTimeout(() => {
        peer.destroy();
        reject(new Error('Timed out reaching the matchmaking server.'));
      }, timeoutMs);
      peer.once('open', () => {
        clearTimeout(timer);
        resolve(new NetHost(peer, code, name, level));
      });
      peer.once('error', (e) => {
        clearTimeout(timer);
        peer.destroy();
        reject(new Error(describe(e)));
      });
    });
  }

  private accept(c: DataConnection): void {
    c.on('data', (raw) => {
      const m = raw as ClientMsg;
      if (m.type === 'hello') {
        if (m.v !== PROTOCOL) return this.send(c, { type: 'reject', reason: 'Different game version — both players should reload the page.' });
        if (this.lobby.started) return this.send(c, { type: 'reject', reason: 'That game has already started.' });
        const used = new Set(this.lobby.players.filter((p) => p.connected).map((p) => p.seat));
        let seat = -1;
        for (let s = 1; s < MAX_PLAYERS; s++)
          if (!used.has(s)) {
            seat = s;
            break;
          }
        if (seat < 0) return this.send(c, { type: 'reject', reason: 'That game is full (4 players).' });
        this.lobby.players = this.lobby.players.filter((p) => p.seat !== seat);
        this.lobby.players.push({ seat, name: clean(m.name) || `Player ${seat + 1}`, ready: false, connected: true });
        this.lobby.players.sort((a, b) => a.seat - b.seat);
        this.conns.set(seat, c);
        (c as unknown as { seat: number }).seat = seat;
        this.send(c, { type: 'welcome', seat, lobby: this.lobby });
        this.pushLobby();
        return;
      }
      const seat = (c as unknown as { seat?: number }).seat;
      if (seat === undefined) return;
      if (m.type === 'ready') {
        const p = this.lobby.players.find((q) => q.seat === seat);
        if (p) p.ready = !!m.ready;
        this.pushLobby();
      } else if (m.type === 'in') this.onInput(seat, m.i);
    });
    const gone = () => {
      const seat = (c as unknown as { seat?: number }).seat;
      if (seat === undefined || this.conns.get(seat) !== c) return;
      this.conns.delete(seat);
      const p = this.lobby.players.find((q) => q.seat === seat);
      if (!p) return;
      if (this.lobby.started) p.connected = false;
      else this.lobby.players = this.lobby.players.filter((q) => q.seat !== seat);
      this.onLeave(seat, p.name);
      this.pushLobby();
    };
    c.on('close', gone);
    c.on('error', gone);
    // ICE failure surfaces as 'iceStateChanged' on the connection.
    c.on('iceStateChanged', (s) => {
      if (s === 'failed' || s === 'closed') gone();
    });
  }

  private send(c: DataConnection, m: HostMsg): void {
    if (c.open) void c.send(m);
  }

  private broadcast(m: HostMsg): void {
    for (const c of this.conns.values()) this.send(c, m);
  }

  pushLobby(): void {
    this.broadcast({ type: 'lobby', lobby: this.lobby });
    this.onLobby(this.lobby);
  }

  setLevel(id: string): void {
    this.lobby.level = id;
    this.pushLobby();
  }

  get allReady(): boolean {
    return this.lobby.players.every((p) => p.ready || !p.connected);
  }

  /** Seats in play, in order (the host is seat 0). */
  get seats(): number[] {
    return this.lobby.players.filter((p) => p.connected).map((p) => p.seat);
  }

  start(level: string): void {
    this.lobby.started = true;
    this.lobby.level = level;
    // Seats are compacted: whoever is connected plays, in seat order.
    const live = this.lobby.players.filter((p) => p.connected);
    this.broadcast({ type: 'start', level, names: live.map((p) => p.name), seats: live.map((p) => p.seat) });
    this.pushLobby();
  }

  frame(f: Frame): void {
    this.broadcast({ type: 'f', f });
  }

  close(reason = 'The host left the game.'): void {
    if (this.closed) return;
    this.closed = true;
    this.broadcast({ type: 'end', reason });
    // Give the goodbye a moment to leave before tearing the peer down.
    setTimeout(() => this.peer.destroy(), 300);
  }
}

export class NetClient {
  onLobby: (l: LobbyState, seat: number) => void = () => undefined;
  onStart: (level: string, names: string[], seats: number[]) => void = () => undefined;
  onFrame: (f: Frame) => void = () => undefined;
  onEnd: (reason: string) => void = () => undefined;
  seat = -1;
  lobby: LobbyState | null = null;
  private peer: Peer;
  private conn: DataConnection;
  private closed = false;
  /** Smoothed frames-per-second actually arriving (shown in the perf overlay). */
  rx = 0;
  private rxCount = 0;
  private rxT = performance.now();

  private constructor(peer: Peer, conn: DataConnection) {
    this.peer = peer;
    this.conn = conn;
  }

  static join(code: string, name: string, timeoutMs = 15000): Promise<NetClient> {
    return new Promise((resolve, reject) => {
      const peer = new Peer(peerOptions());
      let settled = false;
      const fail = (msg: string) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        peer.destroy();
        reject(new Error(msg));
      };
      const timer = setTimeout(() => fail('Timed out joining. Check the code, and that the host is still in the lobby.'), timeoutMs);
      peer.once('error', (e) => fail(describe(e)));
      peer.once('open', () => {
        const conn = peer.connect(PREFIX + code.trim().toUpperCase(), { reliable: true, serialization: 'json' });
        const client = new NetClient(peer, conn);
        conn.on('open', () => void conn.send({ type: 'hello', name: clean(name), v: PROTOCOL } satisfies ClientMsg));
        conn.on('data', (raw) => {
          const m = raw as HostMsg;
          if (m.type === 'reject') return fail(m.reason);
          if (m.type === 'welcome') {
            client.seat = m.seat;
            client.lobby = m.lobby;
            settled = true;
            clearTimeout(timer);
            resolve(client);
            client.onLobby(m.lobby, m.seat);
            return;
          }
          client.handle(m);
        });
        const lost = () => {
          if (!settled) return fail('Lost the connection to the host.');
          client.end('Lost the connection to the host.');
        };
        conn.on('close', lost);
        conn.on('error', lost);
        conn.on('iceStateChanged', (s) => {
          if (s === 'failed') lost();
        });
      });
    });
  }

  private handle(m: HostMsg): void {
    if (m.type === 'lobby') {
      this.lobby = m.lobby;
      this.onLobby(m.lobby, this.seat);
    } else if (m.type === 'start') this.onStart(m.level, m.names, m.seats);
    else if (m.type === 'f') {
      this.rxCount++;
      const now = performance.now();
      if (now - this.rxT > 1000) {
        this.rx = (this.rxCount * 1000) / (now - this.rxT);
        this.rxCount = 0;
        this.rxT = now;
      }
      this.onFrame(m.f);
    } else if (m.type === 'end') this.end(m.reason);
  }

  private end(reason: string): void {
    if (this.closed) return;
    this.closed = true;
    this.onEnd(reason);
    this.peer.destroy();
  }

  ready(r: boolean): void {
    if (this.conn.open) void this.conn.send({ type: 'ready', ready: r } satisfies ClientMsg);
  }

  input(i: NetInput): void {
    if (this.conn.open) void this.conn.send({ type: 'in', i } satisfies ClientMsg);
  }

  leave(): void {
    if (this.closed) return;
    this.closed = true;
    this.conn.close();
    setTimeout(() => this.peer.destroy(), 200);
  }
}

function clean(name: string): string {
  return String(name ?? '').replace(/[<>&"]/g, '').trim().slice(0, 16);
}
