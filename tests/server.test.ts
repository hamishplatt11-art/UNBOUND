import { afterAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
// @ts-expect-error plain ESM server module without types
import { startServer } from '../server/server.mjs';

const PORT = 18787;
const wss = startServer(PORT);
afterAll(() => wss.close());

function client(): Promise<{ ws: WebSocket; next: () => Promise<Record<string, unknown>> }> {
  return new Promise((res) => {
    const ws = new WebSocket(`ws://localhost:${PORT}`);
    const queue: Record<string, unknown>[] = [];
    const waiters: ((m: Record<string, unknown>) => void)[] = [];
    ws.on('message', (raw) => {
      const m = JSON.parse(String(raw));
      const w = waiters.shift();
      if (w) w(m);
      else queue.push(m);
    });
    ws.on('open', () => res({ ws, next: () => (queue.length ? Promise.resolve(queue.shift()!) : new Promise((r) => waiters.push(r))) }));
  });
}

describe('lobby server', () => {
  it('creates a room, lets a second client join by code, and relays messages', async () => {
    const a = await client();
    const b = await client();
    expect((await a.next()).t).toBe('hello');
    expect((await b.next()).t).toBe('hello');
    a.ws.send(JSON.stringify({ t: 'create', name: 'Reyes' }));
    const joined = await a.next();
    expect(joined.t).toBe('joined');
    const code = joined.code as string;
    expect(code).toMatch(/^[A-Z]{4}$/);
    b.ws.send(JSON.stringify({ t: 'join', code: code.toLowerCase(), name: 'Kade' }));
    const bj = await b.next();
    expect(bj.t).toBe('joined');
    expect((bj.players as unknown[]).length).toBe(2);
    expect((await a.next()).t).toBe('roster');
    b.ws.send(JSON.stringify({ t: 'relay', data: { input: [1, 0] } }));
    const r = await a.next();
    expect(r.t).toBe('relay');
    expect(r.data).toEqual({ input: [1, 0] });
    // Host leaves: B becomes host.
    a.ws.close();
    const roster = await b.next();
    expect((roster.players as { host: boolean }[])[0].host).toBe(true);
    b.ws.close();
  });

  it('rejects unknown room codes', async () => {
    const c = await client();
    await c.next();
    c.ws.send(JSON.stringify({ t: 'join', code: 'ZZZZ' }));
    expect((await c.next()).error).toBe('no such room');
    c.ws.close();
  });
});
