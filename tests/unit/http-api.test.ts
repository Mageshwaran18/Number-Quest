// HTTP-level tests against a real node:http server on a random port.

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/server/app.js';
import { MemoryRepository } from '../../src/server/repository.js';
import { fixedSecretProvider, GameService } from '../../src/server/session.js';
import { MemoryCollector, Telemetry } from '../../src/server/telemetry.js';

let server: Server;
let base: string;

beforeAll(async () => {
  const events = new MemoryCollector();
  const service = new GameService({
    repository: new MemoryRepository(),
    telemetry: new Telemetry([events]),
    secretProvider: fixedSecretProvider(14),
  });
  const handler = createApp({
    service,
    events,
    publicDir: resolve('public'),
    distDir: resolve('dist'),
  });
  server = createServer((req, res) => void handler(req, res));
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>((done) => server.close(() => done())));

async function call(path: string, init?: { method?: string; body?: unknown; raw?: string; type?: string }) {
  const headers: Record<string, string> = {};
  let body: string | undefined;
  if (init?.raw !== undefined) {
    body = init.raw;
    headers['Content-Type'] = init.type ?? 'application/json';
  } else if (init?.body !== undefined) {
    body = JSON.stringify(init.body);
    headers['Content-Type'] = init.type ?? 'application/json';
  }
  const res = await fetch(`${base}${path}`, { method: init?.method ?? (body ? 'POST' : 'GET'), headers, body });
  const text = await res.text();
  return { status: res.status, text, json: JSON.parse(text) };
}

async function start() {
  const r = await call('/api/games', { method: 'POST' });
  expect(r.status).toBe(201);
  return r.json.sessionId as string;
}

describe('service endpoints', () => {
  it('GET /healthz', async () => {
    expect(await call('/healthz')).toMatchObject({ status: 200, json: { status: 'ok' } });
  });

  it('GET /api/game-config returns the contract', async () => {
    const { json } = await call('/api/game-config');
    expect(json).toMatchObject({ min: 1, max: 30, maxAttempts: 5 });
    expect(json.hints.map((h: { type: string }) => h.type)).toEqual(['parity', 'prime', 'divisibility']);
  });
});

describe('odd request targets', () => {
  // Node's HTTP parser hands these to the handler unchanged and the URL parser refuses them. They used to
  // end in an unhandled error that stopped the whole server.
  it.each(['//', '///', '//[', '//?x=1'])('answers a request for %s with a 400 and keeps serving', async (target) => {
    const refused = await call(target);
    expect(refused.status).toBe(400);
    expect(refused.json).toMatchObject({ accepted: false, code: 'MALFORMED_REQUEST' });
    expect(await call('/healthz')).toMatchObject({ status: 200, json: { status: 'ok' } });
  });
});

describe('game flow over HTTP (secret 14)', () => {
  it('plays the example from the brief and never leaks the secret before the end', async () => {
    const id = await start();
    const bodies: string[] = [];

    const g1 = await call(`/api/games/${id}/guesses`, { body: { guess: 10 } });
    bodies.push(g1.text);
    expect(g1.status).toBe(200);
    expect(g1.json).toMatchObject({ accepted: true, message: 'Try higher', state: { attemptsRemaining: 4, interval: { low: 11, high: 30 } } });

    const h1 = await call(`/api/games/${id}/hints`, { body: { type: 'parity' } });
    bodies.push(h1.text);
    expect(h1.json.state.hints[0].text).toBe('Even');
    expect(h1.json.state.attemptsRemaining).toBe(4);

    const g2 = await call(`/api/games/${id}/guesses`, { body: { guess: '16' } });
    bodies.push(g2.text);
    expect(g2.json).toMatchObject({ message: 'Try lower', state: { attemptsRemaining: 3, interval: { low: 11, high: 15 } } });

    const h2 = await call(`/api/games/${id}/hints`, { body: { type: 'prime' } });
    bodies.push(h2.text);
    expect(h2.json.state.hints[1].text).toBe('Not prime');

    const get = await call(`/api/games/${id}`);
    bodies.push(get.text);

    for (const text of bodies) {
      // Drop the random session ID, which could contain the digits "14" by chance.
      const { sessionId: _ignored, ...rest } = JSON.parse(text);
      const visible = JSON.stringify(rest);
      expect(visible).not.toContain('"secret"');
      expect(visible).not.toMatch(/\b14\b/);
    }

    const win = await call(`/api/games/${id}/guesses`, { body: { guess: 14 } });
    expect(win.json.state).toMatchObject({ status: 'won', secret: 14, attemptsRemaining: 2 });

    const late = await call(`/api/games/${id}/guesses`, { body: { guess: 15 } });
    expect(late.status).toBe(409);
    expect(late.json).toMatchObject({ accepted: false, code: 'GAME_OVER' });
    expect(late.json.state).toEqual(win.json.state);

    const restart = await call(`/api/games/${id}/restart`, { method: 'POST' });
    expect(restart.status).toBe(201);
    expect(restart.json.sessionId).not.toBe(id);
    expect(restart.json.state).toMatchObject({ status: 'playing', attemptsRemaining: 5, hintsRemaining: 3, guesses: [], hints: [] });
  });

  it('records events that match the visible state', async () => {
    const id = await start();
    await call(`/api/games/${id}/guesses`, { body: { guess: 10 } });
    await call(`/api/games/${id}/guesses`, { body: { guess: 'oops' } });
    const state = (await call(`/api/games/${id}`)).json.state;
    const { json } = await call(`/api/games/${id}/events`);
    expect(json.runId).toBe(id);
    expect(json.events.map((e: { sequence: number; action: string; accepted: boolean }) => [e.sequence, e.action, e.accepted])).toEqual([
      [1, 'start', true],
      [2, 'guess', true],
      [3, 'guess', false],
    ]);
    expect(json.events.at(-1).after).toEqual(state);
  });
});

describe('rejections and status codes', () => {
  const cases: [string, unknown, number, string][] = [
    ['empty', '', 400, 'EMPTY_GUESS'],
    ['decimal', 7.5, 400, 'NOT_INTEGER'],
    ['text', '10abc', 400, 'NOT_A_NUMBER'],
    ['out of range', 31, 400, 'OUT_OF_RANGE'],
  ];
  for (const [label, guess, status, code] of cases) {
    it(`${label} guess -> ${status} ${code}, state unchanged`, async () => {
      const id = await start();
      const before = (await call(`/api/games/${id}`)).json.state;
      const r = await call(`/api/games/${id}/guesses`, { body: { guess } });
      expect(r.status).toBe(status);
      expect(r.json).toMatchObject({ accepted: false, code });
      expect(r.json.state).toEqual(before);
    });
  }

  it('duplicate guess and repeated hint are 409 conflicts', async () => {
    const id = await start();
    await call(`/api/games/${id}/guesses`, { body: { guess: 3 } });
    expect((await call(`/api/games/${id}/guesses`, { body: { guess: 3 } })).status).toBe(409);
    await call(`/api/games/${id}/hints`, { body: { type: 'prime' } });
    const again = await call(`/api/games/${id}/hints`, { body: { type: 'prime' } });
    expect(again.status).toBe(409);
    expect(again.json.code).toBe('HINT_ALREADY_USED');
  });

  it('unknown hint type is 400', async () => {
    const id = await start();
    const r = await call(`/api/games/${id}/hints`, { body: { type: 'magic' } });
    expect(r).toMatchObject({ status: 400, json: { code: 'UNKNOWN_HINT' } });
  });

  it('malformed bodies are 400 MALFORMED_REQUEST', async () => {
    const id = await start();
    const bad = [
      { raw: '{not json' },
      { raw: '[1]' },
      { raw: '{}' },
      { raw: '{"guess": 3}', type: 'text/plain' },
      { raw: JSON.stringify({ guess: 'x'.repeat(2000) }) },
    ];
    for (const b of bad) {
      const r = await call(`/api/games/${id}/guesses`, b);
      expect(r.status, b.raw.slice(0, 20)).toBe(400);
      expect(r.json.code).toBe('MALFORMED_REQUEST');
    }
    // None of those spent an attempt.
    expect((await call(`/api/games/${id}`)).json.state.attemptsRemaining).toBe(5);
  });

  it('client-supplied counters are ignored', async () => {
    const id = await start();
    const r = await call(`/api/games/${id}/guesses`, { body: { guess: 2, attemptsRemaining: 99, secret: 2 } });
    expect(r.json.state.attemptsRemaining).toBe(4);
    expect(r.json.message).toBe('Try higher');
  });

  it('unknown session is 404; malformed session ID is 400', async () => {
    const missing = '00000000-0000-4000-8000-000000000000';
    expect((await call(`/api/games/${missing}`)).status).toBe(404);
    expect((await call(`/api/games/${missing}/guesses`, { body: { guess: 3 } })).json.code).toBe('SESSION_NOT_FOUND');
    expect((await call('/api/games/not-a-uuid')).status).toBe(400);
  });

  it('wrong method is 405 and unknown API path is 404', async () => {
    expect((await call('/api/games')).status).toBe(405);
    expect((await call('/api/nothing')).status).toBe(404);
  });
});

describe('static files', () => {
  it('serves the page with a content security policy', async () => {
    const res = await fetch(`${base}/`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-security-policy')).toContain("default-src 'self'");
    expect(await res.text()).toContain('<h1>Number Quest</h1>');
  });

  it('does not serve server code or escape the dist folder', async () => {
    for (const path of ['/js/server/session.js', '/js/client/..%2Fserver%2Fsession.js', '/js/client/%2e%2e/%2e%2e/package.json', '/js/client/%E0%A4%A']) {
      const res = await fetch(`${base}${path}`);
      expect(res.status, path).toBe(404);
    }
  });
});
