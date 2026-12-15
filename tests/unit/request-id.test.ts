// Request IDs (docs/observability.md, section 1). These tests were written before the code:
// the failing run is kept in evidence/raw/baseline/node-server-before.txt.

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/server/app.js';
import { DatabaseError } from '../../src/server/database.js';
import { MemoryRepository, type SessionRepository } from '../../src/server/repository.js';
import { fixedSecretProvider, GameService } from '../../src/server/session.js';
import { ConsoleCollector, MemoryCollector, Telemetry } from '../../src/server/telemetry.js';
import type { GameEvent } from '../../src/shared/models.js';
import { isValidRequestId } from '../../src/shared/request-id.js';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

interface Running {
  base: string;
  lines: string[];
  events: MemoryCollector;
  close: () => Promise<void>;
}

/** A real HTTP server on a random port. `service` may be replaced to provoke failures. */
async function run(makeService?: (events: MemoryCollector) => GameService): Promise<Running> {
  const lines: string[] = [];
  const events = new MemoryCollector();
  const service =
    makeService?.(events) ??
    new GameService({ repository: new MemoryRepository(), telemetry: new Telemetry([events]), secretProvider: fixedSecretProvider(14) });
  const handler = createApp({ service, events, publicDir: resolve('public'), distDir: resolve('dist'), log: (line) => lines.push(line) });
  const server: Server = createServer((req, res) => void handler(req, res));
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { base, lines, events, close: () => new Promise<void>((done) => server.close(() => done())) };
}

async function call(app: Running, path: string, init: { method?: string; body?: unknown; raw?: string; id?: string } = {}) {
  const headers: Record<string, string> = {};
  if (init.id !== undefined) headers['X-Request-Id'] = init.id;
  let body: string | undefined;
  if (init.raw !== undefined) body = init.raw;
  else if (init.body !== undefined) body = JSON.stringify(init.body);
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${app.base}${path}`, { method: init.method ?? (body !== undefined ? 'POST' : 'GET'), headers, body });
  const text = await res.text();
  let json: any;
  try {
    json = JSON.parse(text);
  } catch {
    json = undefined;
  }
  return { status: res.status, header: res.headers.get('x-request-id'), text, json };
}

let app: Running;
let sessionId: string;

beforeAll(async () => {
  app = await run();
  sessionId = (await call(app, '/api/games', { method: 'POST' })).json.sessionId;
});
afterAll(() => app.close());

describe('the ID rule and resolveRequestId (section 1, Rules)', () => {
  it.each([['a'], ['A-b_c.9'], ['x'.repeat(64)], ['3f2b8c1e-5d4a-4e6f-9a0b-1c2d3e4f5a6b']])('accepts %s', (id) => {
    expect(isValidRequestId(id)).toBe(true);
  });

  it.each([[''], ['x'.repeat(65)], ['has space'], ['semi;colon'], ['new\nline'], ['tab\t'], ['é'], ['a,b'], [undefined], [5], [null], [{}]])(
    'refuses %j',
    (id) => {
      expect(isValidRequestId(id)).toBe(false);
    },
  );

  it('keeps a valid incoming ID and makes a lower-case UUID v4 for anything else', async () => {
    const { resolveRequestId } = await import('../../src/server/request-id.js');
    expect(resolveRequestId('trace-me.001')).toBe('trace-me.001');
    for (const bad of [undefined, '', 'has space', 'x'.repeat(65), ['a', 'b']]) {
      expect(resolveRequestId(bad as string | undefined)).toMatch(UUID_V4);
    }
    expect(resolveRequestId(undefined)).not.toBe(resolveRequestId(undefined));
  });
});

describe('the X-Request-Id header (section 1, Rules)', () => {
  it('is on EVERY response, generated as a UUID v4 when the caller sent none', async () => {
    const requests: [string, string, { method?: string; body?: unknown; raw?: string }?][] = [
      ['healthz', '/healthz'],
      ['config', '/api/game-config'],
      ['start 201', '/api/games', { method: 'POST' }],
      ['guess accepted', `/api/games/${sessionId}/guesses`, { body: { guess: 10 } }],
      ['guess rejected 400', `/api/games/${sessionId}/guesses`, { body: { guess: '' } }],
      ['guess rejected 409', `/api/games/${sessionId}/guesses`, { body: { guess: 10 } }],
      ['get game', `/api/games/${sessionId}`],
      ['static page', '/'],
      ['static css', '/styles.css'],
      ['unknown static path', '/nope.txt'],
      ['unknown API path', '/api/nope'],
      ['wrong method', '/healthz', { method: 'POST' }],
      ['malformed JSON', `/api/games/${sessionId}/guesses`, { raw: '{oops' }],
      ['odd target', '//'],
    ];
    const seen = new Set<string>();
    for (const [name, path, init] of requests) {
      const answer = await call(app, path, init);
      expect(answer.status, name).toBeGreaterThan(0);
      expect(answer.header, name).toMatch(UUID_V4);
      seen.add(answer.header!);
    }
    expect(seen.size).toBe(requests.length);
  });

  it('reuses a valid incoming ID, on a success and on an error', async () => {
    expect((await call(app, '/healthz', { id: 'trace-me.001' })).header).toBe('trace-me.001');
    const failed = await call(app, '/api/nope', { id: 'trace-me.002' });
    expect(failed.status).toBe(404);
    expect(failed.header).toBe('trace-me.002');
    expect(failed.json.requestId).toBe('trace-me.002');
  });

  it.each([['65 characters', 'x'.repeat(65)], ['a space', 'has space'], ['a comma', 'a,b']])('replaces an invalid incoming ID (%s) and never echoes it', async (_name, bad) => {
    const answer = await call(app, '/healthz', { id: bad });
    expect(answer.status).toBe(200);
    expect(answer.header).toMatch(UUID_V4);
    expect(answer.header).not.toBe(bad);
  });
});

describe('the requestId in the JSON body (section 1, Envelope)', () => {
  it('equals the header on every envelope answer', async () => {
    const cases: [string, string, { method?: string; body?: unknown; raw?: string }?][] = [
      ['start', '/api/games', { method: 'POST' }],
      ['guess accepted', `/api/games/${sessionId}/guesses`, { body: { guess: 20 } }],
      ['rejected 400', `/api/games/${sessionId}/guesses`, { body: { guess: '' } }],
      ['rejected 409', `/api/games/${sessionId}/guesses`, { body: { guess: 20 } }],
      ['hint', `/api/games/${sessionId}/hints`, { body: { type: 'parity' } }],
      ['get game', `/api/games/${sessionId}`],
      ['suggestion', `/api/games/${sessionId}/suggestion`],
      ['404 session', '/api/games/3f2b8c1e-5d4a-4e6f-9a0b-1c2d3e4f5a6b'],
      ['400 malformed', `/api/games/${sessionId}/guesses`, { raw: '{oops' }],
      ['404 not found', '/api/nope'],
      ['405', '/api/game-config', { method: 'POST' }],
    ];
    for (const [name, path, init] of cases) {
      const answer = await call(app, path, init);
      expect(answer.header, name).toMatch(UUID_V4);
      expect(answer.json.requestId, name).toBe(answer.header);
    }
  });

  it('is left out of /healthz and /api/game-config, which carry the header only', async () => {
    for (const path of ['/healthz', '/api/game-config']) {
      const answer = await call(app, path);
      expect(answer.header).toMatch(UUID_V4);
      expect('requestId' in answer.json).toBe(false);
    }
  });

  it('a rejected action leaves the stored state unchanged', async () => {
    const before = (await call(app, `/api/games/${sessionId}`)).json.state;
    expect((await call(app, `/api/games/${sessionId}/guesses`, { body: { guess: 'abc' } })).status).toBe(400);
    expect((await call(app, `/api/games/${sessionId}`)).json.state).toEqual(before);
  });
});

describe('the request log line (section 1, Log lines)', () => {
  it('ends with requestId and, for an error or a rejection, code', async () => {
    const id = (await call(app, '/api/games', { method: 'POST' })).json.sessionId as string;
    await call(app, `/api/games/${id}/guesses`, { body: { guess: 14 } }); // wins (secret 14)
    const late = await call(app, `/api/games/${id}/guesses`, { body: { guess: 15 }, id: 'log-late-1' });
    expect(late.status).toBe(409);
    expect(late.header).toBe('log-late-1');
    expect(app.lines).toContainEqual(expect.stringMatching(new RegExp(`^POST /api/games/${id}/guesses 409 \\d+ms requestId=log-late-1 code=GAME_OVER$`)));

    const ok = await call(app, '/healthz', { id: 'log-ok-1' });
    const okLine = app.lines.find((line) => line.includes('requestId=log-ok-1'));
    expect(ok.status).toBe(200);
    expect(okLine).toMatch(/^GET \/healthz 200 \d+ms requestId=log-ok-1$/);
  });
});

describe('failures are logged with the same ID (section 1, Log lines)', () => {
  it('500: an unexpected error gives INTERNAL_ERROR, the ID in the body and an [error] line before the request line', async () => {
    const broken: SessionRepository = { get: () => { throw new Error('boom'); }, save: () => {} };
    const failing = await run((events) => new GameService({ repository: broken, telemetry: new Telemetry([events]), secretProvider: fixedSecretProvider(14) }));
    try {
      const id = '3f2b8c1e-5d4a-4e6f-9a0b-1c2d3e4f5a6b';
      const answer = await call(failing, `/api/games/${id}`, { id: 'boom-1' });
      expect(answer.status).toBe(500);
      expect(answer.json).toMatchObject({ accepted: false, code: 'INTERNAL_ERROR' });
      expect(answer.json.requestId).toBe('boom-1');
      const errorAt = failing.lines.findIndex((line) => line === `[error] GET /api/games/${id}: boom requestId=boom-1`);
      const requestAt = failing.lines.findIndex((line) => /^GET \/api\/games\/\S+ 500 \d+ms requestId=boom-1 code=INTERNAL_ERROR$/.test(line));
      expect(errorAt).toBeGreaterThanOrEqual(0);
      expect(requestAt).toBeGreaterThan(errorAt);
    } finally {
      await failing.close();
    }
  });

  it('503: a database failure gives DATABASE_UNAVAILABLE, the ID in the body and a [database] line', async () => {
    const recorder = {
      getPlayer: (id: string) => ({ id, username: 'Stub', createdAt: '2026-01-01T00:00:00.000Z' }),
      recordCompletedGame: () => { throw new DatabaseError('disk full'); },
    };
    const failing = await run((events) => new GameService({ repository: new MemoryRepository(), telemetry: new Telemetry([events]), secretProvider: fixedSecretProvider(14), history: recorder }));
    try {
      const started = await call(failing, '/api/games', { body: { playerId: '3f2b8c1e-5d4a-4e6f-9a0b-1c2d3e4f5a6b' } });
      expect(started.status).toBe(201);
      const answer = await call(failing, `/api/games/${started.json.sessionId}/guesses`, { body: { guess: 14 }, id: 'db-1' });
      expect(answer.status).toBe(503);
      expect(answer.json).toMatchObject({ accepted: false, code: 'DATABASE_UNAVAILABLE' });
      expect(answer.json.requestId).toBe('db-1');
      expect(failing.lines.some((line) => line.startsWith('[database] POST ') && line.endsWith(' requestId=db-1'))).toBe(true);
      expect(failing.lines).toContainEqual(expect.stringMatching(/ 503 \d+ms requestId=db-1 code=DATABASE_UNAVAILABLE$/));
    } finally {
      await failing.close();
    }
  });
});

describe('game events carry the request ID (section 1, Events)', () => {
  it('a rejected guess is in the event list with its requestId and before equal to after', async () => {
    const id = (await call(app, '/api/games', { method: 'POST', id: 'ev-start' })).json.sessionId as string;
    const rejected = await call(app, `/api/games/${id}/guesses`, { body: { guess: '' }, id: 'ev-1' });
    expect(rejected.status).toBe(400);
    const { events } = (await call(app, `/api/games/${id}/events`)).json as { events: GameEvent[] };
    expect(events[0]).toMatchObject({ action: 'start', requestId: 'ev-start' });
    const last = events[events.length - 1]!;
    expect(last).toMatchObject({ action: 'guess', accepted: false, code: 'EMPTY_GUESS', requestId: 'ev-1' });
    expect(last.after).toEqual(last.before);
  });

  it('a restart records the same ID on the old round (restart) and the new round (start)', async () => {
    const id = (await call(app, '/api/games', { method: 'POST' })).json.sessionId as string;
    const restarted = await call(app, `/api/games/${id}/restart`, { method: 'POST', id: 'rs-1' });
    expect(restarted.status).toBe(201);
    const oldEvents = ((await call(app, `/api/games/${id}/events`)).json as { events: GameEvent[] }).events;
    const newEvents = ((await call(app, `/api/games/${restarted.json.sessionId}/events`)).json as { events: GameEvent[] }).events;
    expect(oldEvents[oldEvents.length - 1]).toMatchObject({ action: 'restart', requestId: 'rs-1' });
    expect(newEvents[0]).toMatchObject({ action: 'start', requestId: 'rs-1' });
  });

  it('GameService stores the optional ID, and leaves the property out when there is none', () => {
    const events = new MemoryCollector();
    const service = new GameService({ repository: new MemoryRepository(), telemetry: new Telemetry([events]), secretProvider: fixedSecretProvider(14) });
    const id = service.start()!.sessionId;
    (service.guess as (id: string, raw: unknown, requestId?: string) => unknown)(id, 10, 'req-1');
    service.guess(id, 11);
    const list = events.list(id);
    expect(list[1]).toMatchObject({ action: 'guess', requestId: 'req-1' });
    expect('requestId' in list[2]!).toBe(false);
  });

  it('the console collector prints the requestId', () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      new ConsoleCollector().record({ runId: 'r', sequence: 1, timestamp: 't', action: 'guess', input: '1', accepted: false, code: 'EMPTY_GUESS', before: null, after: { status: 'playing' }, requestId: 'c-1' } as unknown as GameEvent);
      expect(JSON.parse(String(spy.mock.calls[0]?.[0])).requestId).toBe('c-1');
    } finally {
      spy.mockRestore();
    }
  });
});
