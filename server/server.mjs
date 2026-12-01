// UNBOUND lobby/relay server (WebSocket).
//
// PHASE 0 STATUS: rooms, 4-letter room codes, join/leave, ready flags, host hand-over and
// message relay work and are covered by tests/server.test.ts. The game client does NOT use it
// yet: authoritative-host gameplay sync is Phase 2 (see docs/ROADMAP.md).
//
// Run:  npm run server            (port 8787, or PORT=xxxx npm run server)
import { WebSocketServer } from 'ws';

const MAX_PLAYERS = 4;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

export function startServer(port = Number(process.env.PORT ?? 8787)) {
  const wss = new WebSocketServer({ port });
  /** code -> { host: id, players: Map<id, {ws, name, ready}> } */
  const rooms = new Map();
  let nextId = 1;

  const send = (ws, msg) => ws.readyState === 1 && ws.send(JSON.stringify(msg));
  const roster = (room) => [...room.players.entries()].map(([id, p]) => ({ id, name: p.name, ready: p.ready, host: id === room.host }));
  const broadcast = (room, msg, except) => {
    for (const [id, p] of room.players) if (id !== except) send(p.ws, msg);
  };
  const newCode = () => {
    let c;
    do c = Array.from({ length: 4 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join('');
    while (rooms.has(c));
    return c;
  };

  wss.on('connection', (ws) => {
    const id = nextId++;
    let code = null;
    send(ws, { t: 'hello', id });

    const leave = () => {
      if (!code) return;
      const room = rooms.get(code);
      code = null;
      if (!room) return;
      room.players.delete(id);
      if (room.players.size === 0) return void rooms.delete(room.code);
      if (room.host === id) room.host = room.players.keys().next().value;
      broadcast(room, { t: 'roster', players: roster(room) });
    };

    ws.on('message', (raw) => {
      let m;
      try {
        m = JSON.parse(String(raw));
      } catch {
        return send(ws, { t: 'error', error: 'bad json' });
      }
      if (m.t === 'create') {
        leave();
        code = newCode();
        const room = { code, host: id, players: new Map([[id, { ws, name: String(m.name ?? 'Player').slice(0, 16), ready: false }]]) };
        rooms.set(code, room);
        send(ws, { t: 'joined', code, players: roster(room) });
      } else if (m.t === 'join') {
        const room = rooms.get(String(m.code ?? '').toUpperCase());
        if (!room) return send(ws, { t: 'error', error: 'no such room' });
        if (room.players.size >= MAX_PLAYERS) return send(ws, { t: 'error', error: 'room full' });
        leave();
        code = room.code;
        room.players.set(id, { ws, name: String(m.name ?? 'Player').slice(0, 16), ready: false });
        send(ws, { t: 'joined', code, players: roster(room) });
        broadcast(room, { t: 'roster', players: roster(room) }, id);
      } else if (m.t === 'ready' && code) {
        const room = rooms.get(code);
        room.players.get(id).ready = !!m.ready;
        broadcast(room, { t: 'roster', players: roster(room) });
      } else if (m.t === 'relay' && code) {
        // Gameplay payloads (inputs to the host, snapshots from the host).
        const room = rooms.get(code);
        const to = m.to;
        for (const [pid, p] of room.players) if (pid !== id && (to === undefined || to === pid)) send(p.ws, { t: 'relay', from: id, data: m.data });
      } else if (m.t === 'leave') leave();
    });
    ws.on('close', leave);
  });
  return wss;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const wss = startServer();
  console.log(`UNBOUND lobby server listening on ws://localhost:${wss.options.port}`);
}
