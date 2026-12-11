// "Suggest Next Guess" in the browser: the response is checked before it is
// shown, any failure becomes a plain "not available", and an old suggestion
// is never shown for a game that has moved on.

import { describe, expect, it } from 'vitest';
import { createApiClient, parseSuggestion, parseView } from '../../src/client/api.js';
import { suggestionFits, suggestionIsCurrent, suggestionText } from '../../src/client/present.js';

// Secret is hidden; range left is 11..30 after one guess of 10.
const PLAYING = {
  status: 'playing',
  min: 1,
  max: 30,
  maxAttempts: 5,
  attemptsRemaining: 4,
  hintsRemaining: 3,
  availableHints: ['parity', 'prime', 'divisibility'],
  interval: { low: 11, high: 30 },
  guesses: [{ value: 10, feedback: 'higher' }],
  hints: [],
};

const response = (value: number, source = 'service', state: unknown = PLAYING) => ({
  accepted: true,
  sessionId: 'abc',
  state,
  message: '',
  suggestion: { value, source },
});

const view = () => parseView(PLAYING)!;

describe('suggestionFits', () => {
  it('accepts a number inside the range that is left', () => {
    expect(suggestionFits(view(), 20)).toBe(true);
    expect(suggestionFits(view(), 11)).toBe(true);
    expect(suggestionFits(view(), 30)).toBe(true);
  });

  it.each([10, 5, 31, 0, -1, 2.5, Number.NaN])('refuses %s', (value) => {
    expect(suggestionFits(view(), value)).toBe(false);
  });

  it('refuses everything once the round is over', () => {
    const over = parseView({ ...PLAYING, status: 'lost', secret: 25 })!;
    expect(suggestionFits(over, 20)).toBe(false);
  });
});

describe('suggestionIsCurrent', () => {
  it('is true only for the same number of guesses and a number that still fits', () => {
    expect(suggestionIsCurrent(view(), 20, 1)).toBe(true);
    expect(suggestionIsCurrent(view(), 20, 0)).toBe(false); // made before the first guess
    expect(suggestionIsCurrent(null, 20, 1)).toBe(false);
  });

  it('is false when a later guess ruled the number out', () => {
    const later = parseView({
      ...PLAYING,
      attemptsRemaining: 3,
      interval: { low: 11, high: 17 },
      guesses: [...PLAYING.guesses, { value: 18, feedback: 'lower' }],
    })!;
    expect(suggestionIsCurrent(later, 20, 1)).toBe(false);
    expect(suggestionIsCurrent(later, 20, 2)).toBe(false);
  });
});

describe('parseSuggestion', () => {
  it('reads a good response', () => {
    expect(parseSuggestion(response(20))).toEqual({ value: 20, source: 'service', guessCount: 1 });
    expect(parseSuggestion(response(11, 'fallback'))).toEqual({ value: 11, source: 'fallback', guessCount: 1 });
  });

  it.each([
    ['a number already guessed', response(10)],
    ['a number outside 1 to 30', response(99)],
    ['a number ruled out by earlier feedback', response(5)],
    ['a decimal', response(20.5)],
    ['a text number', { ...response(20), suggestion: { value: '20', source: 'service' } }],
    ['an unknown source', response(20, 'oracle')],
    ['a missing suggestion', { accepted: true, sessionId: 'abc', state: PLAYING, message: '' }],
    ['a rejected answer', { ...response(20), accepted: false }],
    ['a finished round', response(20, 'service', { ...PLAYING, status: 'lost', secret: 25 })],
    ['a state that leaks the secret', response(20, 'service', { ...PLAYING, secret: 14 })],
    ['not an object', 'hello'],
    ['null', null],
  ])('refuses %s', (_name, body) => {
    expect(parseSuggestion(body)).toBeNull();
  });
});

describe('api.suggestion', () => {
  const ok = (body: unknown, status = 200) => async () =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

  it('returns a valid suggestion', async () => {
    const api = createApiClient(ok(response(20)));
    expect(await api.suggestion('abc')).toEqual({ ok: true, suggestion: { value: 20, source: 'service', guessCount: 1 } });
  });

  it('asks the suggestion route with GET', async () => {
    let seen = '';
    let method = '';
    const api = createApiClient(async (url, init) => {
      seen = url;
      method = init?.method ?? 'GET';
      return new Response(JSON.stringify(response(20)), { status: 200 });
    });
    await api.suggestion('abc');
    expect(seen).toBe('/api/games/abc/suggestion');
    expect(method).toBe('GET');
  });

  it.each([
    ['a network error', async () => Promise.reject(new TypeError('offline'))],
    ['a server error', ok({ message: 'boom' }, 500)],
    ['an unknown route (404)', ok({ accepted: false, code: 'NOT_FOUND' }, 404)],
    ['a finished round (409)', ok({ accepted: false, code: 'GAME_OVER' }, 409)],
    ['text instead of JSON', async () => new Response('<html>', { status: 200 })],
    ['a suggestion that does not fit', ok(response(10))],
  ])('says "not available" for %s', async (_name, fetchFn) => {
    const api = createApiClient(fetchFn as never);
    expect(await api.suggestion('abc')).toEqual({ ok: false });
  });

  it('gives up when the server is too slow', async () => {
    // A fetch that only ends when the request is aborted by the timeout.
    const hanging = (_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      });
    const api = createApiClient(hanging, '');
    const started = Date.now();
    const result = await api.suggestion('abc');
    expect(result).toEqual({ ok: false });
    expect(Date.now() - started).toBeLessThan(6000);
  }, 10000);
});

describe('suggestionText', () => {
  it('marks the simple backup suggestion', () => {
    expect(suggestionText(15, 'service')).toBe('Suggested guess: 15');
    expect(suggestionText(11, 'fallback')).toBe('Suggested guess: 11 (basic suggestion)');
  });
});
