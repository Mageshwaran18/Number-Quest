// Suggest Next Guess on the Node server: the suggestion logic, the fallback
// when the service fails, is slow or answers badly, and the HTTP route.

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { PublicView } from '../../src/shared/models.js';
import { applyGuess, createRound, DEFAULT_CONFIG, toPublicView } from '../../src/shared/rules.js';
import { lowestSuggestion, middleSuggestion, suggestionFits } from '../../src/shared/suggestion.js';
import { createApp } from '../../src/server/app.js';
import { MemoryRepository } from '../../src/server/repository.js';
import { fixedSecretProvider, GameService } from '../../src/server/session.js';
import { getSuggestion, type SuggestionService } from '../../src/server/suggestion.js';
import { MemoryCollector, Telemetry } from '../../src/server/telemetry.js';

/** What the player can see after the given guesses against a secret. */
function viewAfter(secret: number, ...guesses: number[]): PublicView {
  let round = createRound(secret, DEFAULT_CONFIG);
  for (const guess of guesses) round = applyGuess(round, guess).round;
  return toPublicView(round);
}

describe('suggestion logic (same answers as the C# tests)', () => {
  it('a new game suggests a number near the middle', () => {
    expect(middleSuggestion(viewAfter(20))).toBe(15);
  });

  it('follows the range that is left', () => {
    expect(middleSuggestion(viewAfter(20, 10))).toBe(20); // 11-30
    expect(middleSuggestion(viewAfter(20, 10, 25))).toBe(17); // 11-24
  });

  it('skips numbers that were already guessed', () => {
    // The game never leaves a guessed number inside the range; check it anyway.
    const view = { ...viewAfter(20), guesses: [{ value: 15, feedback: 'higher' as const }] };
    expect(middleSuggestion(view)).toBe(16);
    expect(lowestSuggestion({ ...view, guesses: [{ value: 1, feedback: 'higher' as const }] })).toBe(2);
  });

  it('suggests the one number that is left', () => {
    expect(middleSuggestion(viewAfter(5, 4, 6))).toBe(5);
  });

  it('suggests nothing once the round is over', () => {
    const won = viewAfter(10, 10);
    expect(middleSuggestion(won)).toBeUndefined();
    expect(lowestSuggestion(won)).toBeUndefined();
    expect(suggestionFits(won, 10)).toBe(false);
  });

  it('the fallback is the lowest number still possible', () => {
    expect(lowestSuggestion(viewAfter(20))).toBe(1);
    expect(lowestSuggestion(viewAfter(20, 10))).toBe(11);
  });

  it.each([
    [15, true],
    [11, true],
    [30, true],
    [10, false], // already guessed
    [5, false], // ruled out by feedback
    [31, false],
    [0, false],
    [2.5, false],
    [Number.NaN, false],
    ['15', false],
    [null, false],
  ])('suggestionFits(%s) is %s when the range is 11-30', (value, expected) => {
    expect(suggestionFits(viewAfter(20, 10), value)).toBe(expected);
  });

  it('works out a suggestion without changing the view', () => {
    const view = viewAfter(20, 10);
    const copy = structuredClone(view);
    middleSuggestion(view);
    lowestSuggestion(view);
    expect(view).toEqual(copy);
  });
});

describe('getSuggestion: validation, fallback and timeout', () => {
  const view = viewAfter(20, 10); // range left is 11-30
  const answer = (value: unknown): SuggestionService => ({ suggest: async () => value as number });

  it('uses the service answer when it is valid', async () => {
    expect(await getSuggestion(view, answer(25), 200)).toEqual({ value: 25, source: 'service' });
  });

  it('the built-in service gives the middle', async () => {
    expect(await getSuggestion(view)).toEqual({ value: 20, source: 'service' });
  });

  it.each([
    ['a number already guessed', 10],
    ['a number the feedback ruled out', 5],
    ['a number outside the game', 99],
    ['zero', 0],
    ['a negative number', -3],
    ['a decimal', 20.5],
    ['not a number', Number.NaN],
    ['text', '20'],
    ['nothing', undefined],
  ])('falls back when the service gives %s', async (_name, value) => {
    expect(await getSuggestion(view, answer(value), 200)).toEqual({ value: 11, source: 'fallback', reason: 'invalid' });
  });

  it('falls back when the service fails', async () => {
    const failing: SuggestionService = { suggest: async () => Promise.reject(new Error('service is down')) };
    expect(await getSuggestion(view, failing, 200)).toEqual({ value: 11, source: 'fallback', reason: 'error' });
  });

  it('falls back when the service throws straight away', async () => {
    const throwing: SuggestionService = {
      suggest: () => {
        throw new Error('broken');
      },
    };
    expect(await getSuggestion(view, throwing, 200)).toEqual({ value: 11, source: 'fallback', reason: 'error' });
  });

  it('falls back when the service is too slow, without waiting for it', async () => {
    const slow: SuggestionService = { suggest: () => new Promise<number>((resolve) => setTimeout(() => resolve(25), 5000)) };
    const started = Date.now();
    expect(await getSuggestion(view, slow, 100)).toEqual({ value: 11, source: 'fallback', reason: 'timeout' });
    expect(Date.now() - started).toBeLessThan(1500);
  });

  it('a late answer after the timeout changes nothing', async () => {
    const late: SuggestionService = { suggest: () => new Promise<number>((resolve) => setTimeout(() => resolve(25), 150)) };
    expect(await getSuggestion(view, late, 50)).toEqual({ value: 11, source: 'fallback', reason: 'timeout' });
    await new Promise((done) => setTimeout(done, 250)); // the late answer arrives; nothing should blow up
  });

  it('suggests nothing when the round is over', async () => {
    expect(await getSuggestion(viewAfter(10, 10), answer(5), 200)).toBeUndefined();
  });

  it('the service gets the public view, which has no secret', async () => {
    let seen: PublicView | undefined;
    await getSuggestion(view, { suggest: async (v) => ((seen = v), 25) }, 200);
    expect(seen).toBeDefined();
    expect('secret' in seen!).toBe(false);
  });
});

describe('GET /api/games/{id}/suggestion', () => {
  let server: Server | undefined;
  let base = '';
  let events: MemoryCollector;
  let service: GameService;

  async function run(suggestionService?: SuggestionService, suggestionTimeoutMs = 200) {
    events = new MemoryCollector();
    service = new GameService({
      repository: new MemoryRepository(),
      telemetry: new Telemetry([events]),
      secretProvider: fixedSecretProvider(14),
    });
    const handler = createApp({
      service,
      events,
      ...(suggestionService ? { suggestionService } : {}),
      suggestionTimeoutMs,
      publicDir: resolve('public'),
      distDir: resolve('dist'),
    });
    server = createServer((req, res) => void handler(req, res));
    await new Promise<void>((done) => server!.listen(0, '127.0.0.1', done));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  afterEach(async () => {
    await new Promise<void>((done) => (server ? server.close(() => done()) : done()));
    server = undefined;
  });

  async function call(path: string, method = 'GET', body?: unknown) {
    const res = await fetch(`${base}${path}`, {
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }),
    });
    const text = await res.text();
    return { status: res.status, text, json: JSON.parse(text) };
  }

  const start = async () => (await call('/api/games', 'POST')).json.sessionId as string;
  /** Two answers to the same question differ in their requestId only, so compare everything else. */
  const withoutRequestId = (body: string) => JSON.stringify({ ...JSON.parse(body), requestId: undefined });

  it('returns a suggestion that follows the range, and the secret stays hidden', async () => {
    await run();
    const id = await start();
    const first = await call(`/api/games/${id}/suggestion`);
    expect(first.status).toBe(200);
    expect(first.json).toMatchObject({ accepted: true, sessionId: id, suggestion: { value: 15, source: 'service' } });
    expect(first.text).not.toContain('"secret"');

    await call(`/api/games/${id}/guesses`, 'POST', { guess: 10 }); // secret is 14
    const second = await call(`/api/games/${id}/suggestion`);
    expect(second.json.suggestion).toEqual({ value: 20, source: 'service' });
  });

  it('uses no attempt, changes nothing and adds no event', async () => {
    await run();
    const id = await start();
    await call(`/api/games/${id}/guesses`, 'POST', { guess: 10 });

    const before = withoutRequestId((await call(`/api/games/${id}`)).text);
    const eventsBefore = (await call(`/api/games/${id}/events`)).text;
    for (let i = 0; i < 3; i++) await call(`/api/games/${id}/suggestion`);

    expect(withoutRequestId((await call(`/api/games/${id}`)).text)).toBe(before);
    expect((await call(`/api/games/${id}/events`)).text).toBe(eventsBefore);
    expect(service.view(id)!.attemptsRemaining).toBe(4);
  });

  it('gives the fallback when the service fails', async () => {
    await run({ suggest: async () => Promise.reject(new Error('down')) });
    const id = await start();
    const r = await call(`/api/games/${id}/suggestion`);
    expect(r.status).toBe(200);
    expect(r.json.suggestion).toEqual({ value: 1, source: 'fallback', reason: 'error' });
  });

  it('gives the fallback when the service times out', async () => {
    await run({ suggest: () => new Promise<number>(() => {}) }, 100); // never answers
    const id = await start();
    const started = Date.now();
    const r = await call(`/api/games/${id}/suggestion`);
    expect(r.json.suggestion.source).toBe('fallback');
    expect(r.json.suggestion.reason).toBe('timeout');
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('never shows an invalid number', async () => {
    await run({ suggest: async () => 10 });
    const id = await start();
    await call(`/api/games/${id}/guesses`, 'POST', { guess: 10 });
    const r = await call(`/api/games/${id}/suggestion`);
    expect(r.json.suggestion).toEqual({ value: 11, source: 'fallback', reason: 'invalid' });
  });

  it('is 409 GAME_OVER once the round has ended', async () => {
    await run();
    const id = await start();
    await call(`/api/games/${id}/guesses`, 'POST', { guess: 14 });
    const r = await call(`/api/games/${id}/suggestion`);
    expect(r.status).toBe(409);
    expect(r.json).toMatchObject({ accepted: false, code: 'GAME_OVER' });
    expect(r.json.suggestion).toBeUndefined();
  });

  it('rejects unknown sessions, bad IDs and other methods', async () => {
    await run();
    const id = await start();
    expect((await call('/api/games/11111111-1111-1111-1111-111111111111/suggestion')).json.code).toBe('SESSION_NOT_FOUND');
    expect((await call('/api/games/nope/suggestion')).status).toBe(400);
    const post = await call(`/api/games/${id}/suggestion`, 'POST', {});
    expect(post.status).toBe(405);
  });
});
