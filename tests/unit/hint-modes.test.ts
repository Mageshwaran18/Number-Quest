// Hint modes (docs/observability.md, section 2). Written before the code:
// the failing run is kept in evidence/raw/baseline/node-server-before.txt.

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { GameEvent } from '../../src/shared/models.js';
import { applyGuess, createRound, DEFAULT_CONFIG, toPublicView } from '../../src/shared/rules.js';
import { suggestionFits } from '../../src/shared/suggestion.js';
import { createApp } from '../../src/server/app.js';
import { MemoryRepository } from '../../src/server/repository.js';
import { fixedSecretProvider, GameService } from '../../src/server/session.js';
import { getSuggestion, HINT_MODES, parseHintMode, simulatedSuggestionService, type SuggestionService } from '../../src/server/suggestion.js';
import { MemoryCollector, Telemetry } from '../../src/server/telemetry.js';

const view = (secret: number, ...guesses: number[]) => {
  let round = createRound(secret, DEFAULT_CONFIG);
  for (const guess of guesses) round = applyGuess(round, guess).round;
  return toPublicView(round);
};

describe('NQ_HINT_MODE values (section 2)', () => {
  it('knows three modes', () => {
    expect([...HINT_MODES]).toEqual(['success', 'validation', 'timeout']);
  });

  it.each([[undefined], [''], ['   ']])('defaults to success for %j', (value) => {
    expect(parseHintMode(value)).toBe('success');
  });

  it.each([['success', 'success'], ['VALIDATION', 'validation'], [' timeout ', 'timeout']])('reads %j as %s', (value, mode) => {
    expect(parseHintMode(value)).toBe(mode);
  });

  it('refuses anything else with the documented message', () => {
    expect(() => parseHintMode('bogus')).toThrowError('NQ_HINT_MODE must be one of: success, validation, timeout.');
  });
});

describe('fallback reasons (section 2)', () => {
  const playing = view(20, 10); // range left 11-30
  const answer = (value: unknown): SuggestionService => ({ suggest: async () => value as number });

  it('a good answer has source service and no reason at all', async () => {
    const result = await getSuggestion(playing, answer(25), 200);
    expect(result).toEqual({ value: 25, source: 'service' });
    expect('reason' in result!).toBe(false);
  });

  it.each([[10], [5], [99], [0], [-3], [20.5], [Number.NaN], ['20'], [undefined]])('advice %j is refused: fallback with reason invalid', async (value) => {
    expect(await getSuggestion(playing, answer(value), 200)).toEqual({ value: 11, source: 'fallback', reason: 'invalid' });
  });

  it('a service that fails gives reason error', async () => {
    const failing: SuggestionService = { suggest: async () => Promise.reject(new Error('down')) };
    expect(await getSuggestion(playing, failing, 200)).toEqual({ value: 11, source: 'fallback', reason: 'error' });
  });

  it('a service that is too slow gives reason timeout', async () => {
    const slow: SuggestionService = { suggest: () => new Promise<number>((done) => setTimeout(() => done(25), 3000)) };
    expect(await getSuggestion(playing, slow, 100)).toEqual({ value: 11, source: 'fallback', reason: 'timeout' });
  });
});

describe('the simulated services (section 2, table)', () => {
  it('success gives the legal middle suggestion', async () => {
    expect(await simulatedSuggestionService('success', 100).suggest(view(20, 10))).toBe(20);
  });

  it('validation repeats the last guess, or goes one past the top when there is none', async () => {
    const service = simulatedSuggestionService('validation', 100);
    expect(await service.suggest(view(20, 10, 25))).toBe(25);
    expect(await service.suggest(view(20))).toBe(DEFAULT_CONFIG.max + 1);
  });

  it('timeout is answered by the fallback quickly, not after the simulated delay', async () => {
    const started = Date.now();
    const result = await getSuggestion(view(20, 10), simulatedSuggestionService('timeout', 100), 100);
    expect(result).toEqual({ value: 11, source: 'fallback', reason: 'timeout' });
    expect(Date.now() - started).toBeLessThan(900);
  });
});

describe.each([['success'], ['validation'], ['timeout']] as const)('GET /suggestion in %s mode (section 2, table and invariants)', (mode) => {
  async function run() {
    const lines: string[] = [];
    const events = new MemoryCollector();
    const service = new GameService({ repository: new MemoryRepository(), telemetry: new Telemetry([events]), secretProvider: fixedSecretProvider(14) });
    const handler = createApp({
      service,
      events,
      suggestionService: simulatedSuggestionService(mode, 150),
      suggestionTimeoutMs: 150,
      publicDir: resolve('public'),
      distDir: resolve('dist'),
      log: (line) => lines.push(line),
    });
    const server: Server = createServer((req, res) => void handler(req, res));
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const call = async (path: string, body?: unknown) => {
      const res = await fetch(`${base}${path}`, { method: body === undefined && !path.endsWith('/games') ? 'GET' : 'POST', ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }) });
      const text = await res.text();
      return { status: res.status, text, json: JSON.parse(text), header: res.headers.get('x-request-id') };
    };
    return { lines, call, close: () => new Promise<void>((done) => server.close(() => done())) };
  }

  it('answers as the table says, never changes the round, and the game stays playable', async () => {
    const app = await run();
    try {
      const id = (await app.call('/api/games')).json.sessionId as string;
      await app.call(`/api/games/${id}/guesses`, { guess: 10 });
      const before = (await app.call(`/api/games/${id}`)).json.state;
      const eventsBefore = ((await app.call(`/api/games/${id}/events`)).json.events as GameEvent[]).length;

      const started = Date.now();
      const asked = await app.call(`/api/games/${id}/suggestion`);
      const took = Date.now() - started;
      expect(asked.status).toBe(200);
      expect(asked.text).not.toContain('"secret"');

      const expected = {
        success: { value: 20, source: 'service' },
        validation: { value: 11, source: 'fallback', reason: 'invalid' },
        timeout: { value: 11, source: 'fallback', reason: 'timeout' },
      }[mode];
      expect(asked.json.suggestion).toEqual(expected);
      expect(suggestionFits(asked.json.state, asked.json.suggestion.value)).toBe(true);
      if (mode === 'timeout') {
        expect(took).toBeGreaterThanOrEqual(100);
        expect(took).toBeLessThan(950);
      }

      const tail = expected.source === 'service' ? 'hint=service' : `hint=fallback:${expected.reason}`;
      expect(app.lines).toContainEqual(expect.stringMatching(new RegExp(`^GET /api/games/${id}/suggestion 200 \\d+ms requestId=${asked.header} ${tail}$`)));

      expect((await app.call(`/api/games/${id}`)).json.state).toEqual(before);
      expect(((await app.call(`/api/games/${id}/events`)).json.events as GameEvent[]).length).toBe(eventsBefore);

      const next = await app.call(`/api/games/${id}/guesses`, { guess: 12 });
      expect(next.json.accepted).toBe(true);
      expect(next.json.state.attemptsRemaining).toBe(before.attemptsRemaining - 1);

      await app.call(`/api/games/${id}/guesses`, { guess: 14 }); // wins
      const over = await app.call(`/api/games/${id}/suggestion`);
      expect(over.status).toBe(409);
      expect(over.json.code).toBe('GAME_OVER');
    } finally {
      await app.close();
    }
  });
});
