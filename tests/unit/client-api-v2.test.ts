// Second client API suite: what the first one (client-api.test.ts) predates.
//
//   parseView       the optional guess extras: missedClue { contradicts } and close: true
//   parseEnvelope   the wrapper around a view, including views that carry those extras
//   parseHistory    points and streaks: passed through when the server sends them, worked out
//                   locally when a backend (the .NET one) does not
//   points.ts       the shared scoring and streak rules
//
// Every expected number is worked out by hand from the rule, never read back from the code:
//   win  = 50 + 20 x lives left + 10 x unused hints - 10 x missed clues (never below 10)
//   loss = 5
// with 5 lives, 3 hints and a hidden number from 1 to 30.

import { describe, expect, it, vi } from 'vitest';
import {
  type ApiClient,
  ApiError,
  createApiClient,
  parseEnvelope,
  parseHistory,
  parseView,
  REQUEST_TIMEOUT_MS,
} from '../../src/client/api.js';
import type { FinishedView, GameResult } from '../../src/shared/models.js';
import {
  computeStreaks,
  countMissedClues,
  POINTS,
  scoreFinishedView,
  scoreGame,
  scoreRound,
} from '../../src/shared/points.js';
import { DEFAULT_CONFIG } from '../../src/shared/rules.js';
import { cases, show } from './cases.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function jsonFetch(status: number, body: unknown) {
  return async () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function textFetch(status: number, body: string) {
  return async () => new Response(body, { status });
}

/** A fake fetch that keeps every request it is given. */
function recordingFetch(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const fetchFn = async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status });
  };
  return { fetchFn, calls };
}

async function rejection(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ApiError);
    return error as ApiError;
  }
  throw new Error('expected the call to fail');
}

// ---------------------------------------------------------------------------
// Game views. Each one follows a real round, so the records are what a server would send.
// ---------------------------------------------------------------------------

/** Secret 14, after one guess of 10 ("higher", so 11-30 is left). */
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

const playingWith = (guesses: unknown[]) => ({ ...PLAYING, guesses });

function guessesOf(value: unknown) {
  const view = parseView(value);
  if (!view) throw new Error('expected the view to parse');
  return view.guesses;
}

/**
 * Secret 14. 20 leaves 1-19. 25 is a missed clue (20 had already ruled out everything above 19).
 * 12 is two away from 14, so it is close, and leaves 13-19.
 */
const AFTER_THREE_GUESSES = {
  ...PLAYING,
  attemptsRemaining: 2,
  interval: { low: 13, high: 19 },
  guesses: [
    { value: 20, feedback: 'lower' },
    { value: 25, feedback: 'lower', missedClue: { contradicts: 20 } },
    { value: 12, feedback: 'higher', close: true },
  ],
};

/** Secret 14. 15 leaves 1-14. 16 is ruled out by it (a missed clue) and still two away (close). */
const MISSED_AND_CLOSE = {
  ...PLAYING,
  attemptsRemaining: 3,
  interval: { low: 1, high: 14 },
  guesses: [
    { value: 15, feedback: 'lower', close: true },
    { value: 16, feedback: 'lower', missedClue: { contradicts: 15 }, close: true },
  ],
};

/**
 * Secret 14, won on the last attempt after one hint (parity). 20 leaves 1-19 and 25 is a missed
 * clue. 5 leaves 6-19 and 3 is a missed clue. 14 is then right.
 */
const WON_WITH_MISSED_CLUES = {
  status: 'won',
  secret: 14,
  min: 1,
  max: 30,
  maxAttempts: 5,
  attemptsRemaining: 0,
  hintsRemaining: 0,
  availableHints: [],
  interval: { low: 14, high: 14 },
  guesses: [
    { value: 20, feedback: 'lower' },
    { value: 25, feedback: 'lower', missedClue: { contradicts: 20 } },
    { value: 5, feedback: 'higher' },
    { value: 3, feedback: 'higher', missedClue: { contradicts: 5 } },
    { value: 14, feedback: 'correct' },
  ],
  hints: [{ type: 'parity', parity: 'even', text: 'Even' }],
};

/** Secret 14, won on guess 3 with two hints (parity, prime). 16 was close but not a missed clue. */
const WON_IN_THREE = {
  status: 'won',
  secret: 14,
  min: 1,
  max: 30,
  maxAttempts: 5,
  attemptsRemaining: 2,
  hintsRemaining: 0,
  availableHints: [],
  interval: { low: 14, high: 14 },
  guesses: [
    { value: 10, feedback: 'higher' },
    { value: 16, feedback: 'lower', close: true },
    { value: 14, feedback: 'correct' },
  ],
  hints: [
    { type: 'parity', parity: 'even', text: 'Even' },
    { type: 'prime', primality: 'not-prime', text: 'Not prime' },
  ],
};

/** Secret 7, lost with no hints. 10 is close; 15, 12 and 20 are missed clues (10 had ruled them out). */
const LOST_WITH_MISSED_CLUES = {
  status: 'lost',
  secret: 7,
  min: 1,
  max: 30,
  maxAttempts: 5,
  attemptsRemaining: 0,
  hintsRemaining: 0,
  availableHints: [],
  interval: { low: 2, high: 9 },
  guesses: [
    { value: 10, feedback: 'lower', close: true },
    { value: 15, feedback: 'lower', missedClue: { contradicts: 10 } },
    { value: 12, feedback: 'lower', missedClue: { contradicts: 10 } },
    { value: 20, feedback: 'lower', missedClue: { contradicts: 10 } },
    { value: 1, feedback: 'higher' },
  ],
  hints: [],
};

function finishedView(value: unknown): FinishedView {
  const view = parseView(value);
  if (!view || view.status === 'playing') throw new Error('expected a finished view');
  return view;
}

// ---------------------------------------------------------------------------
// parseView: the optional guess extras
// ---------------------------------------------------------------------------

describe('parseView: guess extras', () => {
  it('keeps a missed clue on the record it arrived with', () => {
    const view = parseView(playingWith([{ value: 25, feedback: 'lower', missedClue: { contradicts: 20 } }]));
    expect(view?.guesses).toStrictEqual([{ value: 25, feedback: 'lower', missedClue: { contradicts: 20 } }]);
  });

  it('keeps close: true on the record it arrived with', () => {
    const view = parseView(playingWith([{ value: 12, feedback: 'higher', close: true }]));
    expect(view?.guesses).toStrictEqual([{ value: 12, feedback: 'higher', close: true }]);
  });

  it('keeps a missed clue and close together on one record', () => {
    expect(guessesOf(MISSED_AND_CLOSE)).toStrictEqual([
      { value: 15, feedback: 'lower', close: true },
      { value: 16, feedback: 'lower', missedClue: { contradicts: 15 }, close: true },
    ]);
  });

  it('gives each record only the extras it was sent, in the order sent', () => {
    const guesses = guessesOf(AFTER_THREE_GUESSES);
    expect(guesses.map((g) => g.value)).toEqual([20, 25, 12]);
    expect(guesses.map((g) => Object.keys(g).sort())).toEqual([
      ['feedback', 'value'],
      ['feedback', 'missedClue', 'value'],
      ['close', 'feedback', 'value'],
    ]);
    expect(guesses[1]?.missedClue).toEqual({ contradicts: 20 });
    expect(guesses[2]?.close).toBe(true);
  });

  it('keeps a contradicts of 0: a whole number, even though it is falsy', () => {
    const view = parseView(playingWith([{ value: 5, feedback: 'higher', missedClue: { contradicts: 0 } }]));
    expect(view?.guesses[0]?.missedClue).toEqual({ contradicts: 0 });
  });

  it('keeps extras on a won view and still reveals the secret', () => {
    const view = parseView(WON_WITH_MISSED_CLUES);
    expect(view?.status).toBe('won');
    expect((view as FinishedView).secret).toBe(14);
    expect(view?.guesses.map((g) => g.missedClue)).toEqual([
      undefined,
      { contradicts: 20 },
      undefined,
      { contradicts: 5 },
      undefined,
    ]);
  });

  it('keeps extras on a lost view and still reveals the secret', () => {
    const view = parseView(LOST_WITH_MISSED_CLUES);
    expect(view?.status).toBe('lost');
    expect((view as FinishedView).secret).toBe(7);
    expect(view?.guesses.map((g) => g.close)).toEqual([true, undefined, undefined, undefined, undefined]);
    expect(view?.guesses.filter((g) => g.missedClue !== undefined)).toHaveLength(3);
  });

  it('copies the missed clue rather than sharing the object it was sent', () => {
    const sent = { contradicts: 20 };
    const view = parseView(playingWith([{ value: 25, feedback: 'lower', missedClue: sent }]));
    sent.contradicts = 99;
    expect(view?.guesses[0]?.missedClue).toEqual({ contradicts: 20 });
  });
});

describe('parseView: a malformed missedClue', () => {
  cases<[string, unknown]>(
    [
      ['null', null],
      ['a string', 'earlier guess'],
      ['a number', 20],
      ['a boolean', true],
      ['an empty array', []],
      ['an array holding the number', [20]],
      ['an object without contradicts', {}],
      ['an object with the key spelled wrongly', { contradict: 20 }],
      ['an object with a fractional contradicts', { contradicts: 20.5 }],
      ['an object with a string contradicts', { contradicts: '20' }],
      ['an object with a null contradicts', { contradicts: null }],
      ['an object with a boolean contradicts', { contradicts: true }],
      ['an object with an array contradicts', { contradicts: [20] }],
      ['an object with a nested object as contradicts', { contradicts: { value: 20 } }],
      ['an object with a NaN contradicts', { contradicts: Number.NaN }],
      ['an object with an infinite contradicts', { contradicts: Number.POSITIVE_INFINITY }],
    ],
    (label) => `rejects the view when missedClue is ${label}`,
    (_label, missedClue) => {
      expect(parseView(playingWith([{ value: 25, feedback: 'lower', missedClue }]))).toBeNull();
    },
  );

  it('rejects a bad missedClue on a finished view too', () => {
    const bad = { ...WON_IN_THREE, guesses: [{ value: 10, feedback: 'higher', missedClue: { contradicts: 'ten' } }] };
    expect(parseView(bad)).toBeNull();
  });

  it('rejects the whole view, not just the record, when one of several records is bad', () => {
    const good = { value: 20, feedback: 'lower' };
    const bad = { value: 25, feedback: 'lower', missedClue: { contradicts: 20.5 } };
    expect(parseView(playingWith([good, bad]))).toBeNull();
    expect(parseView(playingWith([bad, good]))).toBeNull();
  });
});

describe('parseView: close that is not true', () => {
  cases<[unknown]>(
    [[false], [1], [0], ['yes'], ['true'], [null], [{}], [[]], [[true]]],
    (close) => `rejects the view when close is ${show(close)}`,
    (close) => {
      expect(parseView(playingWith([{ value: 12, feedback: 'higher', close }]))).toBeNull();
    },
  );

  it('rejects close: false even next to a valid missedClue', () => {
    const record = { value: 25, feedback: 'lower', missedClue: { contradicts: 20 }, close: false };
    expect(parseView(playingWith([record]))).toBeNull();
  });

  it('rejects a bad close on a finished view too', () => {
    const bad = { ...LOST_WITH_MISSED_CLUES, guesses: [{ value: 10, feedback: 'lower', close: 'yes' }] };
    expect(parseView(bad)).toBeNull();
  });
});

describe('parseView: records without extras', () => {
  it('parses a plain record and gives it no extra keys', () => {
    const record = parseView(PLAYING)?.guesses[0];
    expect(record).toStrictEqual({ value: 10, feedback: 'higher' });
    expect(Object.keys(record ?? {}).sort()).toEqual(['feedback', 'value']);
    expect(record && 'missedClue' in record).toBe(false);
    expect(record && 'close' in record).toBe(false);
  });

  it('treats extras that are explicitly undefined as absent', () => {
    const record = guessesOf(playingWith([{ value: 10, feedback: 'higher', missedClue: undefined, close: undefined }]))[0];
    expect(Object.keys(record ?? {}).sort()).toEqual(['feedback', 'value']);
  });

  it('parses a view of plain records equal to what was sent, with no secret key', () => {
    expect(parseView(PLAYING)).toStrictEqual(PLAYING);
  });

  it('parses an empty guess list', () => {
    expect(parseView({ ...PLAYING, attemptsRemaining: 5, interval: { low: 1, high: 30 }, guesses: [] })?.guesses).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// parseView: the rest of the shape
// ---------------------------------------------------------------------------

describe('parseView: shape checks', () => {
  cases<[unknown]>(
    [[null], [undefined], ['playing'], [42], [true], [[]], [[PLAYING]]],
    (value) => `rejects a view that is ${show(value)}`,
    (value) => {
      expect(parseView(value)).toBeNull();
    },
  );

  cases<[string, Record<string, unknown>]>(
    [
      ['an unknown status', { status: 'draw' }],
      ['a status in the wrong case', { status: 'PLAYING' }],
      ['a missing status', { status: undefined }],
      ['a string min', { min: '1' }],
      ['a missing min', { min: undefined }],
      ['a fractional max', { max: 30.5 }],
      ['a null maxAttempts', { maxAttempts: null }],
      ['a string attemptsRemaining', { attemptsRemaining: '4' }],
      ['a fractional hintsRemaining', { hintsRemaining: 2.5 }],
      ['a missing interval', { interval: undefined }],
      ['an interval given as an array', { interval: [11, 30] }],
      ['a string interval low', { interval: { low: '11', high: 30 } }],
      ['a missing interval high', { interval: { low: 11 } }],
      ['guesses that are not a list', { guesses: {} }],
      ['hints that are not a list', { hints: 'none' }],
      ['availableHints that are not a list', { availableHints: 'all' }],
      ['an unknown available hint', { availableHints: ['parity', 'prime', 'magic'] }],
      ['availableHints that disagree with hintsRemaining', { availableHints: ['parity'] }],
      ['a guess that is a bare number', { guesses: [10] }],
      ['a fractional guess value', { guesses: [{ value: 10.5, feedback: 'higher' }] }],
      ['a string guess value', { guesses: [{ value: '10', feedback: 'higher' }] }],
      ['an unknown feedback', { guesses: [{ value: 10, feedback: 'warmer' }] }],
      ['a guess without feedback', { guesses: [{ value: 10 }] }],
      ['a hint of an unknown type', { hints: [{ type: 'magic', text: 'x' }] }],
      ['a hint without text', { hints: [{ type: 'parity', parity: 'even' }] }],
      ['a hint that is a bare string', { hints: ['Even'] }],
      ['a secret on a playing view', { secret: 14 }],
    ],
    (label) => `rejects a playing view with ${label}`,
    (_label, patch) => {
      expect(parseView({ ...PLAYING, ...patch })).toBeNull();
    },
  );

  cases<[string, unknown]>(
    [
      ['missing', undefined],
      ['a string', '14'],
      ['fractional', 14.5],
      ['null', null],
    ],
    (label) => `rejects a won view whose secret is ${label}`,
    (_label, secret) => {
      expect(parseView({ ...WON_IN_THREE, secret })).toBeNull();
    },
  );

  it('rejects a lost view that has no secret', () => {
    expect(parseView({ ...LOST_WITH_MISSED_CLUES, secret: undefined })).toBeNull();
  });

  it('accepts a playing view with every hint used', () => {
    const hints = [
      { type: 'parity', parity: 'even', text: 'Even' },
      { type: 'prime', primality: 'not-prime', text: 'Not prime' },
      { type: 'divisibility', divisibleBy3: false, divisibleBy5: false, text: 'Not divisible by 3; not divisible by 5' },
    ];
    const view = parseView({ ...PLAYING, hintsRemaining: 0, availableHints: [], hints });
    expect(view?.status).toBe('playing');
    expect(view?.hints).toHaveLength(3);
  });
});

// ---------------------------------------------------------------------------
// parseEnvelope
// ---------------------------------------------------------------------------

describe('parseEnvelope', () => {
  const accepted = { accepted: true, sessionId: 'abc', state: PLAYING, message: 'Try higher' };

  it('returns an accepted envelope with its state parsed and no code key', () => {
    expect(parseEnvelope(accepted)).toStrictEqual({
      accepted: true,
      sessionId: 'abc',
      state: PLAYING,
      message: 'Try higher',
    });
  });

  it('keeps the code of a rejection that still carries a state', () => {
    const body = { accepted: false, sessionId: 'abc', state: PLAYING, message: 'You already guessed 10.', code: 'DUPLICATE_GUESS' };
    expect(parseEnvelope(body)).toStrictEqual(body);
  });

  it('accepts a rejection with no session and no state', () => {
    const body = { accepted: false, sessionId: null, state: null, message: 'No such game.', code: 'SESSION_NOT_FOUND' };
    expect(parseEnvelope(body)).toStrictEqual(body);
  });

  it('turns a missing state into null for a rejection', () => {
    expect(parseEnvelope({ accepted: false, sessionId: null, message: 'Nothing here.' })).toStrictEqual({
      accepted: false,
      sessionId: null,
      state: null,
      message: 'Nothing here.',
    });
  });

  it('carries missed clues and close flags through to the state', () => {
    const envelope = parseEnvelope({ ...accepted, state: AFTER_THREE_GUESSES });
    expect(envelope?.state?.guesses).toStrictEqual([
      { value: 20, feedback: 'lower' },
      { value: 25, feedback: 'lower', missedClue: { contradicts: 20 } },
      { value: 12, feedback: 'higher', close: true },
    ]);
  });

  it('carries a finished state with its secret', () => {
    const envelope = parseEnvelope({ ...accepted, state: WON_WITH_MISSED_CLUES, message: 'Correct!' });
    expect(envelope?.state?.status).toBe('won');
    expect((envelope?.state as FinishedView).secret).toBe(14);
  });

  it('rejects the whole envelope when the state has a bad missedClue, even for a rejection', () => {
    const state = playingWith([{ value: 25, feedback: 'lower', missedClue: { contradicts: '20' } }]);
    expect(parseEnvelope({ ...accepted, state })).toBeNull();
    expect(parseEnvelope({ accepted: false, sessionId: 'abc', state, message: 'No', code: 'GAME_OVER' })).toBeNull();
  });

  cases<[string, unknown]>(
    [
      ['null', null],
      ['undefined', undefined],
      ['a string', 'ok'],
      ['a number', 200],
      ['an array', [accepted]],
    ],
    (label) => `rejects a body that is ${label}`,
    (_label, body) => {
      expect(parseEnvelope(body)).toBeNull();
    },
  );

  cases<[string, unknown]>(
    [
      ['accepted as a string', { ...accepted, accepted: 'true' }],
      ['accepted as a number', { ...accepted, accepted: 1 }],
      ['accepted missing', { ...accepted, accepted: undefined }],
      ['a missing message', { ...accepted, message: undefined }],
      ['a numeric message', { ...accepted, message: 5 }],
      ['a null message', { ...accepted, message: null }],
      ['a missing sessionId', { ...accepted, sessionId: undefined }],
      ['a numeric sessionId', { ...accepted, sessionId: 7 }],
      ['an object sessionId', { ...accepted, sessionId: {} }],
      ['a state that is a string', { ...accepted, state: 'playing' }],
      ['a state that is an array', { ...accepted, state: [] }],
      ['a state with an unknown status', { ...accepted, state: { ...PLAYING, status: 'draw' } }],
    ],
    (label) => `rejects an envelope with ${label}`,
    (_label, body) => {
      expect(parseEnvelope(body)).toBeNull();
    },
  );

  cases<[string, unknown]>(
    [
      ['no state', { ...accepted, state: undefined }],
      ['a null state', { ...accepted, state: null }],
      ['a null sessionId', { ...accepted, sessionId: null }],
      ['an empty sessionId', { ...accepted, sessionId: '' }],
    ],
    (label) => `rejects an accepted envelope with ${label}`,
    (_label, body) => {
      expect(parseEnvelope(body)).toBeNull();
    },
  );
});

// ---------------------------------------------------------------------------
// The game calls: views with extras through the client
// ---------------------------------------------------------------------------

describe('game calls: views with extras', () => {
  const GAME_CALLS: [string, (api: ApiClient) => Promise<unknown>][] = [
    ['startGame', (api) => api.startGame('p1')],
    ['getGame', (api) => api.getGame('s1')],
    ['guess', (api) => api.guess('s1', '12')],
    ['hint', (api) => api.hint('s1', 'parity')],
    ['restart', (api) => api.restart('s1')],
  ];

  it('hands missed clues and close flags to the caller', async () => {
    const body = { accepted: true, sessionId: 's1', state: AFTER_THREE_GUESSES, message: 'Try higher' };
    const { status, envelope } = await createApiClient(jsonFetch(200, body)).guess('s1', '12');
    expect(status).toBe(200);
    expect(envelope.state?.guesses).toStrictEqual([
      { value: 20, feedback: 'lower' },
      { value: 25, feedback: 'lower', missedClue: { contradicts: 20 } },
      { value: 12, feedback: 'higher', close: true },
    ]);
  });

  it('returns a 409 rejection that carries a view with extras as an envelope', async () => {
    const body = {
      accepted: false,
      sessionId: 's1',
      state: MISSED_AND_CLOSE,
      message: 'You already guessed 16.',
      code: 'DUPLICATE_GUESS',
    };
    const { status, envelope } = await createApiClient(jsonFetch(409, body)).guess('s1', '16');
    expect(status).toBe(409);
    expect(envelope.accepted).toBe(false);
    expect(envelope.code).toBe('DUPLICATE_GUESS');
    expect(envelope.state?.guesses[1]).toStrictEqual({
      value: 16,
      feedback: 'lower',
      missedClue: { contradicts: 15 },
      close: true,
    });
  });

  cases<[string, (api: ApiClient) => Promise<unknown>]>(
    GAME_CALLS,
    (name) => `${name} reports a 200 whose missedClue is malformed as a malformed response`,
    async (_name, call) => {
      const state = playingWith([{ value: 25, feedback: 'lower', missedClue: { contradicts: 'twenty' } }]);
      const body = { accepted: true, sessionId: 's1', state, message: '' };
      const error = await rejection(call(createApiClient(jsonFetch(200, body))));
      expect(error.kind).toBe('malformed');
      expect(error.status).toBe(200);
      expect(error.message).toBe('The server sent game data in an unexpected format.');
    },
  );

  it('reports a 200 whose close flag is false as malformed', async () => {
    const state = playingWith([{ value: 12, feedback: 'higher', close: false }]);
    const body = { accepted: true, sessionId: 's1', state, message: '' };
    const error = await rejection(createApiClient(jsonFetch(200, body)).getGame('s1'));
    expect(error.kind).toBe('malformed');
  });

  it('reports a 4xx whose body is not an envelope as an HTTP error with its status', async () => {
    const state = playingWith([{ value: 25, feedback: 'lower', missedClue: 'yes' }]);
    const body = { accepted: false, sessionId: 's1', state, message: 'No', code: 'DUPLICATE_GUESS' };
    const error = await rejection(createApiClient(jsonFetch(409, body)).guess('s1', '25'));
    expect(error).toMatchObject({ kind: 'http', status: 409 });
    expect(error.message).toBe('The server returned an error (HTTP 409).');
  });

  it('reports a 200 that is not JSON as an unreadable response', async () => {
    const error = await rejection(createApiClient(textFetch(200, '<html>maintenance</html>')).getGame('s1'));
    expect(error).toMatchObject({ kind: 'malformed', status: 200 });
    expect(error.message).toBe('The server sent a response the game could not read.');
  });
});

// ---------------------------------------------------------------------------
// History fixtures. Points are worked out by hand beside each stored game.
// ---------------------------------------------------------------------------

const PLAYER = { id: '11111111-1111-4111-8111-111111111111', username: 'Alice', createdAt: '2026-12-11T09:00:00.000Z' };

function stored(gameId: string, result: 'win' | 'loss', secret: number, guesses: number[], hintsUsed: number) {
  return {
    gameId,
    startedAt: '2026-12-11T09:00:00.000Z',
    finishedAt: '2026-12-11T09:05:00.000Z',
    result,
    secret,
    attemptsUsed: guesses.length,
    guesses,
    hintsUsed,
  };
}

// 10 leaves 11-30, 16 leaves 11-15, 14 wins. No missed clue, 2 lives left, 1 hint unused.
const WIN_14 = stored('win-14', 'win', 14, [10, 16, 14], 2); // 50 + 2 x 20 + 1 x 10 = 100
// Right first time with no hints: 4 lives left, 3 hints unused.
const WIN_20 = stored('win-20', 'win', 20, [20], 0); // 50 + 4 x 20 + 3 x 10 = 160
// 15 leaves 1-14, then 7 wins on guess 2 after all three hints.
const WIN_7 = stored('win-7', 'win', 7, [15, 7], 3); // 50 + 3 x 20 + 0 = 110
// 20 leaves 1-19 (25 is a missed clue), 5 leaves 6-19 (3 is a missed clue), 14 wins on guess 5.
const WIN_2_MISSED = stored('win-14-two-missed', 'win', 14, [20, 25, 5, 3, 14], 0); // 50 + 0 + 3 x 10 - 2 x 10 = 60
// 20 leaves 1-19; 25, 28 and 30 are all missed clues; 14 wins on guess 5 after all three hints.
const WIN_3_MISSED = stored('win-14-three-missed', 'win', 14, [20, 25, 28, 30, 14], 3); // 50 + 0 + 0 - 3 x 10 = 20
const LOSS_9 = stored('loss-9', 'loss', 9, [1, 2, 3, 4, 5], 3); // 5
const LOSS_23 = stored('loss-23', 'loss', 23, [3, 25, 8, 28, 30], 0); // 5

/** Games are listed newest first, so LOSS_9 is the latest game here. */
const LEGACY_TWO = {
  player: PLAYER,
  stats: { gamesPlayed: 2, wins: 1, losses: 1, winPercentage: 50 },
  games: [LOSS_9, WIN_14],
};

/** Newest first: win, loss, win, win, win. */
const LEGACY_FIVE = {
  player: PLAYER,
  stats: { gamesPlayed: 5, wins: 4, losses: 1, winPercentage: 80 },
  games: [WIN_20, LOSS_9, WIN_14, WIN_7, WIN_2_MISSED],
};

/**
 * What this project's server sends: 12 games played, but only the latest two listed, so the totals
 * and streaks reach past the list.
 */
const SERVER_BODY = {
  player: PLAYER,
  stats: { gamesPlayed: 12, wins: 9, losses: 3, winPercentage: 75, totalPoints: 980, currentStreak: 3, bestStreak: 6 },
  games: [
    { ...WIN_20, points: 160 },
    { ...WIN_14, points: 100 },
  ],
};

const historyOf = (body: unknown) => createApiClient(jsonFetch(200, body)).history(PLAYER.id);

// ---------------------------------------------------------------------------
// history: a server that sends points and streaks
// ---------------------------------------------------------------------------

describe('history: a server that sends points and streaks', () => {
  it('passes every sent value through unchanged', async () => {
    expect(await historyOf(SERVER_BODY)).toStrictEqual(SERVER_BODY);
  });

  it('trusts totals and streaks that cover games the list leaves out', async () => {
    // The two listed games are worth 160 + 100 = 260 and make a streak of 2, but the server
    // counted all 12 games.
    const { stats } = await historyOf(SERVER_BODY);
    expect(stats.totalPoints).toBe(980);
    expect(stats.currentStreak).toBe(3);
    expect(stats.bestStreak).toBe(6);
  });

  it('does not second-guess a points value that differs from the shared rule', async () => {
    const body = { ...SERVER_BODY, games: [{ ...WIN_14, points: 95 }] }; // the shared rule says 100
    const { games, stats } = await historyOf(body);
    expect(games[0]?.points).toBe(95);
    expect(stats.totalPoints).toBe(980);
  });

  // Zero is falsy, so each sent zero is checked on its own against what working it out locally would give.
  // The data is deliberately odd (a win listed beside a streak of 0): the point is that a sent value wins.

  it('treats a sent totalPoints of 0 as a value, not as missing', async () => {
    // The listed games are worth 160 + 100 = 260.
    const body = { ...SERVER_BODY, stats: { ...SERVER_BODY.stats, totalPoints: 0 } };
    expect((await historyOf(body)).stats.totalPoints).toBe(0);
  });

  it('treats sent streaks of 0 as values, not as missing', async () => {
    // Both listed games are wins, so worked out locally both streaks would be 2.
    const body = { ...SERVER_BODY, stats: { ...SERVER_BODY.stats, currentStreak: 0, bestStreak: 0 } };
    const { stats } = await historyOf(body);
    expect(stats.currentStreak).toBe(0);
    expect(stats.bestStreak).toBe(0);
  });

  it('treats a sent points value of 0 as a value, not as missing', async () => {
    // Worked out locally this win would be 100.
    const body = { ...SERVER_BODY, games: [{ ...WIN_14, points: 0 }] };
    expect((await historyOf(body)).games[0]?.points).toBe(0);
  });

  it('keeps the order of the listed games', async () => {
    const { games } = await historyOf(SERVER_BODY);
    expect(games.map((g) => g.gameId)).toEqual(['win-20', 'win-14']);
  });

  it('accepts large whole numbers for the new fields', async () => {
    const body = { ...SERVER_BODY, stats: { ...SERVER_BODY.stats, totalPoints: 1_000_000, currentStreak: 500, bestStreak: 500 } };
    const { stats } = await historyOf(body);
    expect([stats.totalPoints, stats.currentStreak, stats.bestStreak]).toEqual([1_000_000, 500, 500]);
  });
});

// ---------------------------------------------------------------------------
// history: a backend that does not send them
// ---------------------------------------------------------------------------

describe('history: a backend that sends no points or streaks', () => {
  it('fills in a complete history for the example win and loss', async () => {
    expect(await historyOf(LEGACY_TWO)).toStrictEqual({
      player: PLAYER,
      stats: { gamesPlayed: 2, wins: 1, losses: 1, winPercentage: 50, totalPoints: 105, currentStreak: 0, bestStreak: 1 },
      games: [
        { ...LOSS_9, points: 5 },
        { ...WIN_14, points: 100 },
      ],
    });
  });

  it('scores the example win (secret 14, guesses 10 16 14, two hints) as 100', async () => {
    const { games } = await historyOf({ ...LEGACY_TWO, games: [WIN_14] });
    expect(games[0]?.points).toBe(100);
  });

  it('scores a loss as 5 whatever the hints', async () => {
    const { games } = await historyOf({ ...LEGACY_TWO, games: [LOSS_9, LOSS_23] });
    expect(games.map((g) => g.points)).toEqual([5, 5]);
  });

  it('works out the points of each game with the shared rule', async () => {
    const { games } = await historyOf(LEGACY_FIVE);
    expect(games.map((g) => g.points)).toEqual([160, 5, 100, 110, 60]);
  });

  it('takes the missed-clue penalty off a win by replaying the stored guesses', async () => {
    const { games } = await historyOf({ ...LEGACY_TWO, games: [WIN_2_MISSED, WIN_3_MISSED] });
    expect(games.map((g) => g.points)).toEqual([60, 20]);
  });

  it('adds up the listed games for the total', async () => {
    // 160 + 5 + 100 + 110 + 60
    expect((await historyOf(LEGACY_FIVE)).stats.totalPoints).toBe(435);
  });

  it('reads games[0] as the newest game when working out streaks', async () => {
    // Newest first: win, loss, win, win, win. The newest run is 1; the best is the three older wins.
    const { stats } = await historyOf(LEGACY_FIVE);
    expect(stats.currentStreak).toBe(1);
    expect(stats.bestStreak).toBe(3);
  });

  it('has no current streak when the newest game is a loss', async () => {
    // Newest first: loss, win, win, win. Read oldest-first it would wrongly give a current streak of 3.
    const body = { ...LEGACY_TWO, stats: { gamesPlayed: 4, wins: 3, losses: 1, winPercentage: 75 }, games: [LOSS_9, WIN_20, WIN_14, WIN_7] };
    const { stats } = await historyOf(body);
    expect(stats.currentStreak).toBe(0);
    expect(stats.bestStreak).toBe(3);
    expect(stats.totalPoints).toBe(375); // 5 + 160 + 100 + 110
  });

  it('counts a history of only wins as one streak', async () => {
    const body = { ...LEGACY_TWO, stats: { gamesPlayed: 3, wins: 3, losses: 0, winPercentage: 100 }, games: [WIN_20, WIN_14, WIN_7] };
    const { stats } = await historyOf(body);
    expect(stats.currentStreak).toBe(3);
    expect(stats.bestStreak).toBe(3);
    expect(stats.totalPoints).toBe(370); // 160 + 100 + 110
  });

  it('has no streaks and 5 points a game when every game is a loss', async () => {
    const body = { ...LEGACY_TWO, stats: { gamesPlayed: 2, wins: 0, losses: 2, winPercentage: 0 }, games: [LOSS_9, LOSS_23] };
    const { stats } = await historyOf(body);
    expect(stats.currentStreak).toBe(0);
    expect(stats.bestStreak).toBe(0);
    expect(stats.totalPoints).toBe(10);
  });

  it('gives an empty history zero points and zero streaks', async () => {
    const body = { player: PLAYER, stats: { gamesPlayed: 0, wins: 0, losses: 0, winPercentage: null }, games: [] };
    expect(await historyOf(body)).toStrictEqual({
      player: PLAYER,
      stats: { gamesPlayed: 0, wins: 0, losses: 0, winPercentage: null, totalPoints: 0, currentStreak: 0, bestStreak: 0 },
      games: [],
    });
  });

  it('uses a sent total and works out the streaks', async () => {
    const body = { ...LEGACY_TWO, stats: { ...LEGACY_TWO.stats, totalPoints: 500 } };
    const { stats } = await historyOf(body);
    expect(stats.totalPoints).toBe(500); // sent, not 5 + 100
    expect(stats.currentStreak).toBe(0); // newest game is a loss
    expect(stats.bestStreak).toBe(1);
  });

  it('uses sent streaks and works out the total', async () => {
    const body = { ...LEGACY_TWO, stats: { ...LEGACY_TWO.stats, currentStreak: 4, bestStreak: 6 } };
    const { stats } = await historyOf(body);
    expect(stats.totalPoints).toBe(105); // 5 + 100
    expect(stats.currentStreak).toBe(4);
    expect(stats.bestStreak).toBe(6);
  });

  it('uses a sent per-game points value and works out the games that lack one', async () => {
    const body = { ...LEGACY_TWO, games: [LOSS_9, { ...WIN_14, points: 90 }] };
    const { games, stats } = await historyOf(body);
    expect(games.map((g) => g.points)).toEqual([5, 90]);
    expect(stats.totalPoints).toBe(95); // 5 + 90
  });

  it('keeps the stored facts of every game next to its points', async () => {
    const { games } = await historyOf({ ...LEGACY_TWO, games: [WIN_2_MISSED] });
    expect(games[0]).toStrictEqual({ ...WIN_2_MISSED, points: 60 });
  });
});

// ---------------------------------------------------------------------------
// history: new fields that are not sound
// ---------------------------------------------------------------------------

/** Each new field, patched onto an otherwise valid older-backend history. */
const NEW_FIELDS: [string, (bad: unknown) => unknown][] = [
  ['stats.totalPoints', (bad) => ({ ...LEGACY_TWO, stats: { ...LEGACY_TWO.stats, totalPoints: bad } })],
  ['stats.currentStreak', (bad) => ({ ...LEGACY_TWO, stats: { ...LEGACY_TWO.stats, currentStreak: bad } })],
  ['stats.bestStreak', (bad) => ({ ...LEGACY_TWO, stats: { ...LEGACY_TWO.stats, bestStreak: bad } })],
  ['games[1].points', (bad) => ({ ...LEGACY_TWO, games: [LOSS_9, { ...WIN_14, points: bad }] })],
];

describe('history: new fields that are negative or not whole numbers', () => {
  const BAD_VALUES: [string, unknown][] = [
    ['negative', -1],
    ['fractional', 2.5],
    ['a numeric string', '7'],
    ['null', null],
    ['true', true],
    ['an array', [7]],
  ];

  for (const [field, withBad] of NEW_FIELDS) {
    for (const [label, bad] of BAD_VALUES) {
      it(`makes the whole history malformed when ${field} is ${label}`, async () => {
        const error = await rejection(historyOf(withBad(bad)));
        expect(error.kind).toBe('malformed');
        expect(error.message).toBe('The game history from the server was in an unexpected format.');
      });
    }
  }

  for (const [field, withBad] of NEW_FIELDS) {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      it(`rejects ${show(bad)} for ${field} (numbers JSON cannot carry)`, () => {
        expect(parseHistory(withBad(bad))).toBeNull();
      });
    }
  }

  it('rejects a bad points value in a later game even when the earlier games are fine', async () => {
    const body = {
      ...LEGACY_FIVE,
      games: [{ ...WIN_20, points: 160 }, { ...LOSS_9, points: 5 }, { ...WIN_14, points: 100 }, { ...WIN_7, points: -110 }, WIN_2_MISSED],
    };
    expect((await rejection(historyOf(body))).kind).toBe('malformed');
  });

  it('rejects a bad new field even next to valid ones', async () => {
    const body = { ...SERVER_BODY, stats: { ...SERVER_BODY.stats, bestStreak: -6 } };
    expect((await rejection(historyOf(body))).kind).toBe('malformed');
  });

  it('accepts zero for every new field', async () => {
    const body = {
      player: PLAYER,
      stats: { gamesPlayed: 1, wins: 0, losses: 1, winPercentage: 0, totalPoints: 0, currentStreak: 0, bestStreak: 0 },
      games: [{ ...LOSS_9, points: 0 }],
    };
    expect(await historyOf(body)).toStrictEqual(body);
  });
});

describe('history: wins and losses must add up to gamesPlayed', () => {
  // gamesPlayed, wins, losses
  const MISMATCHES: [string, number, number, number][] = [
    ['one win too many', 2, 2, 1],
    ['one game unaccounted for', 3, 1, 1],
    ['a win with no games played', 0, 1, 0],
    ['a loss with no games played', 0, 0, 1],
  ];
  const NEW = { totalPoints: 105, currentStreak: 0, bestStreak: 1 };

  for (const [label, gamesPlayed, wins, losses] of MISMATCHES) {
    it(`rejects ${label} when no new fields are sent`, async () => {
      const stats = { gamesPlayed, wins, losses, winPercentage: 50 };
      expect((await rejection(historyOf({ ...LEGACY_TWO, stats }))).kind).toBe('malformed');
    });

    it(`rejects ${label} when the new fields are sent too`, async () => {
      const stats = { gamesPlayed, wins, losses, winPercentage: 50, ...NEW };
      const games = [{ ...LOSS_9, points: 5 }, { ...WIN_14, points: 100 }];
      expect((await rejection(historyOf({ ...LEGACY_TWO, stats, games }))).kind).toBe('malformed');
    });
  }

  it('accepts matching counts even when fewer games are listed than were played', async () => {
    const history = await historyOf(SERVER_BODY);
    expect(history.stats.gamesPlayed).toBe(12);
    expect(history.games).toHaveLength(2);
  });
});

describe('history: other malformed bodies', () => {
  const withGame = (patch: Record<string, unknown>) => ({ ...LEGACY_TWO, games: [{ ...LOSS_9, ...patch }] });
  const withStats = (patch: Record<string, unknown>) => ({ ...LEGACY_TWO, stats: { ...LEGACY_TWO.stats, ...patch } });

  cases<[string, unknown]>(
    [
      ['a body that is JSON null', null],
      ['a body that is an array', []],
      ['a body that is a string', 'history'],
      ['a missing player', { ...LEGACY_TWO, player: undefined }],
      ['a player without an id', { ...LEGACY_TWO, player: { username: 'Alice', createdAt: PLAYER.createdAt } }],
      ['a player whose id is a number', { ...LEGACY_TWO, player: { ...PLAYER, id: 1 } }],
      ['missing stats', { ...LEGACY_TWO, stats: undefined }],
      ['stats given as an array', { ...LEGACY_TWO, stats: [] }],
      ['a missing games list', { ...LEGACY_TWO, games: undefined }],
      ['games given as an object', { ...LEGACY_TWO, games: {} }],
      ['a gamesPlayed that is a string', withStats({ gamesPlayed: '2' })],
      ['fractional wins and losses that add up', withStats({ wins: 1.5, losses: 0.5 })],
      ['a missing losses count', withStats({ losses: undefined })],
      ['a missing winPercentage', withStats({ winPercentage: undefined })],
      ['a winPercentage that is a string', withStats({ winPercentage: '50' })],
      ['a game that is a bare string', { ...LEGACY_TWO, games: ['loss-9'] }],
      ['a game without a gameId', withGame({ gameId: undefined })],
      ['a game whose gameId is a number', withGame({ gameId: 9 })],
      ['a game without startedAt', withGame({ startedAt: undefined })],
      ['a game whose finishedAt is a number', withGame({ finishedAt: 5 })],
      ['a game result of "draw"', withGame({ result: 'draw' })],
      ['a game whose secret is a string', withGame({ secret: '9' })],
      ['a game whose attemptsUsed is fractional', withGame({ attemptsUsed: 4.5 })],
      ['a game whose hintsUsed is a string', withGame({ hintsUsed: '3' })],
      ['a game whose guesses are not a list', withGame({ guesses: '1,2,3' })],
      ['a game with a string among its guesses', withGame({ guesses: [1, '2', 3] })],
      ['a game with a fractional guess', withGame({ guesses: [1, 2.5] })],
    ],
    (label) => `rejects ${label} as malformed`,
    async (_label, body) => {
      const error = await rejection(historyOf(body));
      expect(error.kind).toBe('malformed');
      expect(parseHistory(body)).toBeNull();
    },
  );

  it('accepts a winPercentage of null only as "no games yet" data, and any number otherwise', () => {
    const empty = { player: PLAYER, stats: { gamesPlayed: 0, wins: 0, losses: 0, winPercentage: null }, games: [] };
    expect(parseHistory(empty)?.stats.winPercentage).toBeNull();
    expect(parseHistory(withStats({ winPercentage: 66.7 }))?.stats.winPercentage).toBe(66.7);
  });
});

// ---------------------------------------------------------------------------
// history(): requests and transport errors
// ---------------------------------------------------------------------------

describe('history(): requests and transport errors', () => {
  it('asks for the history of the player with the ID encoded and nothing else attached', async () => {
    const { fetchFn, calls } = recordingFetch(200, LEGACY_TWO);
    await createApiClient(fetchFn).history('a/b c');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('/api/players/a%2Fb%20c/history');
    expect(calls[0]?.init?.method).toBeUndefined(); // a plain GET
    expect(calls[0]?.init?.body).toBeUndefined();
    expect(calls[0]?.init?.headers).toEqual({ Accept: 'application/json' });
  });

  it('puts the base URL in front of the path', async () => {
    const { fetchFn, calls } = recordingFetch(200, LEGACY_TWO);
    await createApiClient(fetchFn, 'https://quest.example').history('p1');
    expect(calls[0]?.url).toBe('https://quest.example/api/players/p1/history');
  });

  it('reports a network failure', async () => {
    const api = createApiClient(async () => {
      throw new TypeError('Failed to fetch');
    });
    const error = await rejection(api.history(PLAYER.id));
    expect(error.kind).toBe('network');
    expect(error.message).toBe('Could not reach the game server. Check your connection and try again.');
  });

  it('uses the message of a 5xx response', async () => {
    const body = { accepted: false, sessionId: null, state: null, message: 'Game history could not be saved or loaded right now.', code: 'DATABASE_UNAVAILABLE' };
    const error = await rejection(createApiClient(jsonFetch(503, body)).history(PLAYER.id));
    expect(error).toMatchObject({ kind: 'http', status: 503 });
    expect(error.message).toBe('Game history could not be saved or loaded right now. (HTTP 503)');
  });

  it('reports a 5xx with no readable message by its status alone', async () => {
    const error = await rejection(createApiClient(textFetch(502, '<html>Bad gateway</html>')).history(PLAYER.id));
    expect(error).toMatchObject({ kind: 'http', status: 502 });
    expect(error.message).toBe('The server returned an error (HTTP 502).');
  });

  it('reports a 404 as an HTTP error that names the history, and keeps the code the server gave', async () => {
    const body = { accepted: false, sessionId: null, state: null, message: 'No games yet.', code: 'PLAYER_NOT_FOUND' };
    const error = await rejection(createApiClient(jsonFetch(404, body)).history(PLAYER.id));
    expect(error).toMatchObject({ kind: 'http', status: 404, code: 'PLAYER_NOT_FOUND' });
    expect(error.message).toBe('Could not load your game history (HTTP 404).');
  });

  it('has no code on a 404 that does not carry one (a missing page is not a missing player)', async () => {
    const error = await rejection(createApiClient(textFetch(404, 'Not found')).history(PLAYER.id));
    expect(error).toMatchObject({ kind: 'http', status: 404 });
    expect(error.code).toBeUndefined();
  });

  it('reports a 200 that is not JSON as an unreadable response', async () => {
    const error = await rejection(createApiClient(textFetch(200, 'not json')).history(PLAYER.id));
    expect(error).toMatchObject({ kind: 'malformed', status: 200 });
    expect(error.message).toBe('The server sent a response the game could not read.');
  });
});

// ---------------------------------------------------------------------------
// A server that accepts a request and never answers
// ---------------------------------------------------------------------------

describe('a request that never gets an answer', () => {
  /** A fetch that waits until it is told to stop, as the browser's does when its signal is aborted. */
  const hangingFetch = () => (_url: string, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('The operation was aborted.', 'AbortError')));
    });

  it('is given up after REQUEST_TIMEOUT_MS and reported as a lost connection, so Retry can appear', async () => {
    vi.useFakeTimers();
    try {
      let settled = false;
      const waiting = rejection(createApiClient(hangingFetch()).getGame('s1')).then((error) => {
        settled = true;
        return error;
      });

      await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS - 1);
      expect(settled).toBe(false); // still waiting, a moment before the limit

      await vi.advanceTimersByTimeAsync(1);
      const error = await waiting;
      expect(error).toMatchObject({ kind: 'network' });
      expect(error.message).toBe('Could not reach the game server. Check your connection and try again.');
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives the browser a signal for every request but the suggestion, which brings its own', async () => {
    const { fetchFn, calls } = recordingFetch(200, LEGACY_TWO);
    await createApiClient(fetchFn).history('p1');
    expect(calls[0]?.init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('does not leave a timer behind when the answer arrives in time', async () => {
    vi.useFakeTimers();
    try {
      await createApiClient(jsonFetch(200, LEGACY_TWO)).history('p1');
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

// ---------------------------------------------------------------------------
// points.ts: the scoring rule
// ---------------------------------------------------------------------------

describe('POINTS', () => {
  it('holds the published rule and cannot be changed', () => {
    expect(POINTS).toEqual({ winBase: 50, perLifeLeft: 20, perUnusedHint: 10, perMissedClue: 10, winMinimum: 10, loss: 5 });
    expect(Object.isFrozen(POINTS)).toBe(true);
  });
});

describe('scoreRound: wins', () => {
  // attemptsUsed, hintsUsed, missedClues, total, the sum
  cases<[number, number, number, number, string]>(
    [
      [1, 0, 0, 160, '50 + 4 lives x 20 + 3 hints x 10'],
      [2, 1, 0, 130, '50 + 3 x 20 + 2 x 10'],
      [3, 2, 0, 100, '50 + 2 x 20 + 1 x 10'],
      [4, 3, 0, 70, '50 + 1 x 20 + 0'],
      [5, 0, 0, 80, '50 + 0 + 3 x 10'],
      [5, 3, 0, 50, '50 + 0 + 0'],
      [1, 3, 0, 130, '50 + 4 x 20 + 0'],
      [2, 0, 1, 130, '50 + 3 x 20 + 3 x 10 - 1 x 10'],
      [4, 1, 2, 70, '50 + 1 x 20 + 2 x 10 - 2 x 10'],
      [3, 3, 2, 70, '50 + 2 x 20 + 0 - 2 x 10'],
      [5, 3, 3, 20, '50 + 0 + 0 - 3 x 10'],
    ],
    (attempts, hints, missed, total, sum) => `a win on attempt ${attempts} with ${hints} hints and ${missed} missed clues is ${total} (${sum})`,
    (attemptsUsed, hintsUsed, missedClues, total) => {
      const score = scoreRound({ result: 'win', attemptsUsed, hintsUsed, missedClues });
      expect(score.total).toBe(total);
      expect(score.raisedToMinimum).toBe(false);
    },
  );

  it('breaks a win down into the lines shown on the result screen', () => {
    // 4 attempts used: 1 life left. 2 hints used: 1 unused. 1 missed clue.
    expect(scoreRound({ result: 'win', attemptsUsed: 4, hintsUsed: 2, missedClues: 1 })).toEqual({
      result: 'win',
      base: 50,
      livesLeft: 1,
      livesBonus: 20,
      hintsUnused: 1,
      hintsBonus: 10,
      missedClues: 1,
      missedCluePenalty: 10,
      total: 70, // 50 + 20 + 10 - 10
      raisedToMinimum: false,
    });
  });
});

describe('scoreRound: the 10-point floor', () => {
  // attemptsUsed, hintsUsed, missedClues, total, raised, the sum before the floor
  cases<[number, number, number, number, boolean, number]>(
    [
      [5, 3, 4, 10, false, 10], // 50 - 40: exactly the floor, not lifted
      [4, 3, 6, 10, false, 10], // 50 + 20 - 60
      [5, 3, 5, 10, true, 0], // 50 - 50
      [4, 3, 7, 10, true, 0], // 50 + 20 - 70
      [5, 3, 9, 10, true, -40], // 50 - 90
    ],
    (attempts, hints, missed, total, raised) =>
      `a win on attempt ${attempts} with ${hints} hints and ${missed} missed clues pays ${total} (lifted: ${raised})`,
    (attemptsUsed, hintsUsed, missedClues, total, raised) => {
      const score = scoreRound({ result: 'win', attemptsUsed, hintsUsed, missedClues });
      expect(score.total).toBe(total);
      expect(score.raisedToMinimum).toBe(raised);
    },
  );

  it('still lists the full penalty when the floor lifts a win', () => {
    expect(scoreRound({ result: 'win', attemptsUsed: 5, hintsUsed: 3, missedClues: 5 })).toEqual({
      result: 'win',
      base: 50,
      livesLeft: 0,
      livesBonus: 0,
      hintsUnused: 0,
      hintsBonus: 0,
      missedClues: 5,
      missedCluePenalty: 50,
      total: 10,
      raisedToMinimum: true,
    });
  });
});

describe('scoreRound: losses', () => {
  cases<[number, number, number]>(
    [
      [5, 0, 0],
      [5, 3, 0],
      [5, 0, 4],
      [5, 3, 4],
      [3, 1, 2],
    ],
    (attempts, hints, missed) => `a loss after ${attempts} attempts, ${hints} hints and ${missed} missed clues pays 5`,
    (attemptsUsed, hintsUsed, missedClues) => {
      const score = scoreRound({ result: 'loss', attemptsUsed, hintsUsed, missedClues });
      expect(score).toMatchObject({
        result: 'loss',
        base: 5,
        livesBonus: 0,
        hintsBonus: 0,
        missedCluePenalty: 0,
        total: 5,
        raisedToMinimum: false,
      });
    },
  );
});

describe('scoreRound: out-of-range counts and other configurations', () => {
  it('never pays for fewer than zero lives left', () => {
    // 7 attempts used of 5: no lives left, 3 hints unused. 50 + 0 + 30
    expect(scoreRound({ result: 'win', attemptsUsed: 7, hintsUsed: 0, missedClues: 0 }).total).toBe(80);
  });

  it('never pays for more lives than the game has', () => {
    // -2 attempts used would be 7 lives; the game only has 5. 50 + 5 x 20 + 0
    const score = scoreRound({ result: 'win', attemptsUsed: -2, hintsUsed: 3, missedClues: 0 });
    expect(score.livesLeft).toBe(5);
    expect(score.total).toBe(150);
  });

  it('never pays for fewer than zero unused hints', () => {
    // 6 hints used of 3: none unused. 50 + 0 + 0
    const score = scoreRound({ result: 'win', attemptsUsed: 5, hintsUsed: 6, missedClues: 0 });
    expect(score.hintsUnused).toBe(0);
    expect(score.total).toBe(50);
  });

  it('never pays for more unused hints than the game has', () => {
    // -1 hints used would be 4 unused; the game only has 3. 50 + 0 + 3 x 10
    const score = scoreRound({ result: 'win', attemptsUsed: 5, hintsUsed: -1, missedClues: 0 });
    expect(score.hintsUnused).toBe(3);
    expect(score.total).toBe(80);
  });

  it('treats a negative missed-clue count as none', () => {
    const score = scoreRound({ result: 'win', attemptsUsed: 5, hintsUsed: 3, missedClues: -3 });
    expect(score.missedClues).toBe(0);
    expect(score.missedCluePenalty).toBe(0);
    expect(score.total).toBe(50);
  });

  it('follows the number of attempts in the configuration', () => {
    const config = { ...DEFAULT_CONFIG, maxAttempts: 8 };
    // 3 of 8 attempts used: 5 lives left. 1 hint used: 2 unused. 1 missed clue. 50 + 100 + 20 - 10
    expect(scoreRound({ result: 'win', attemptsUsed: 3, hintsUsed: 1, missedClues: 1 }, config).total).toBe(160);
  });

  it('follows the number of hints in the configuration', () => {
    const config = { ...DEFAULT_CONFIG, hints: DEFAULT_CONFIG.hints.slice(0, 2) };
    // First guess with no hints used: 4 lives left, 2 hints unused. 50 + 80 + 20
    expect(scoreRound({ result: 'win', attemptsUsed: 1, hintsUsed: 0, missedClues: 0 }, config).total).toBe(150);
    // Both hints used: none unused. 50 + 80
    expect(scoreRound({ result: 'win', attemptsUsed: 1, hintsUsed: 2, missedClues: 0 }, config).total).toBe(130);
  });
});

// ---------------------------------------------------------------------------
// points.ts: missed clues in a stored game
// ---------------------------------------------------------------------------

describe('countMissedClues', () => {
  // Each replay is worked out by hand: the range left after every guess is in the comment.
  cases<[string, number[], number, number]>(
    [
      ['no guesses', [], 12, 0],
      ['a first-guess win', [14], 14, 0],
      ['a plain game', [10, 16, 14], 14, 0], // 11-30, 11-15, found
      ['three guesses above the range left by 20', [20, 25, 28, 30, 14], 14, 3], // 1-19, then 25, 28, 30 are all above it
      ['one above and one below the range', [20, 25, 5, 3, 14], 14, 2], // 1-19, 25 above, 6-19, 3 below
      ['one guess above the range', [20, 25, 3, 5], 5, 1], // 1-19, 25 above, 4-19, 5 found
      ['misses on both sides', [8, 20, 3, 25, 12], 12, 2], // 9-30, 9-19, 3 below, 25 above
      ['a guess on the edge of the range, then one below it', [10, 11, 9], 14, 1], // 11-30, 11 on the edge, 12-30, 9 below
      ['a guess on the top edge', [16, 15], 14, 0], // 1-15, 15 is still inside
      ['a guess just above the top edge', [16, 17], 14, 1], // 1-15, 17 is outside
      ['a guess after the range has closed on the secret', [13, 15, 12, 14], 14, 1], // 14-30, 14-14, 12 is outside
      ['a lost game with every guess inside the range', [1, 30, 2, 29, 8], 7, 0], // 2-30, 2-29, 3-29, 3-28, 3-7
      ['a lost game that repeats an old clue three times', [10, 15, 12, 20, 1], 7, 3], // 1-9, then 15, 12, 20 all above it
    ],
    (title) => `counts ${title}`,
    (_title, guesses, secret, expected) => {
      expect(countMissedClues(guesses, secret)).toBe(expected);
    },
  );

  it('starts from the range of the configuration it is given', () => {
    // With the range cut to 1-10, a guess of 12 is already out of range (a missed clue); with 1-30 it is not.
    expect(countMissedClues([12], 4, { ...DEFAULT_CONFIG, max: 10 })).toBe(1);
    expect(countMissedClues([12], 4)).toBe(0);
  });

  it('does not change the guesses it is given', () => {
    const guesses = Object.freeze([20, 25, 5, 3, 14]);
    expect(countMissedClues(guesses, 14)).toBe(2);
    expect(guesses).toEqual([20, 25, 5, 3, 14]);
  });
});

describe('scoreGame', () => {
  it('replays a stored win and shows every line', () => {
    // 3 attempts: 2 lives left. 2 hints: 1 unused. No missed clue. 50 + 40 + 10
    expect(scoreGame({ result: 'win', secret: 14, guesses: [10, 16, 14], attemptsUsed: 3, hintsUsed: 2 })).toEqual({
      result: 'win',
      base: 50,
      livesLeft: 2,
      livesBonus: 40,
      hintsUnused: 1,
      hintsBonus: 10,
      missedClues: 0,
      missedCluePenalty: 0,
      total: 100,
      raisedToMinimum: false,
    });
  });

  it('finds the missed clues of a stored win and takes them off', () => {
    // 5 attempts: no lives left. No hints: 3 unused. 2 missed clues. 50 + 0 + 30 - 20
    const score = scoreGame({ result: 'win', secret: 14, guesses: [20, 25, 5, 3, 14], attemptsUsed: 5, hintsUsed: 0 });
    expect(score).toMatchObject({ livesLeft: 0, hintsUnused: 3, missedClues: 2, missedCluePenalty: 20, total: 60 });
  });

  it('scores the lowest real win as 20', () => {
    // 3 missed clues, no lives left, no hints unused. 50 - 30
    const score = scoreGame({ result: 'win', secret: 14, guesses: [20, 25, 28, 30, 14], attemptsUsed: 5, hintsUsed: 3 });
    expect(score.missedClues).toBe(3);
    expect(score.total).toBe(20);
  });

  it('scores a first-guess win with no hints as 160', () => {
    expect(scoreGame({ result: 'win', secret: 20, guesses: [20], attemptsUsed: 1, hintsUsed: 0 }).total).toBe(160);
  });

  it('scores a stored loss as 5 even when it was full of missed clues', () => {
    const score = scoreGame({ result: 'loss', secret: 7, guesses: [10, 15, 12, 20, 1], attemptsUsed: 5, hintsUsed: 0 });
    expect(score.total).toBe(5);
    expect(score.missedCluePenalty).toBe(0);
  });

  it('follows the configuration it is given', () => {
    const config = { ...DEFAULT_CONFIG, maxAttempts: 8 };
    // 3 of 8 attempts: 5 lives left. 2 hints used: 1 unused. 50 + 100 + 10
    expect(scoreGame({ result: 'win', secret: 14, guesses: [10, 16, 14], attemptsUsed: 3, hintsUsed: 2 }, config).total).toBe(160);
  });
});

describe('scoreFinishedView', () => {
  it('scores the won view with two missed clues and one hint as 50', () => {
    // 5 guesses: no lives left. 1 hint: 2 unused (+20). 2 missed clues (-20). 50 + 0 + 20 - 20
    const score = scoreFinishedView(finishedView(WON_WITH_MISSED_CLUES));
    expect(score).toMatchObject({
      result: 'win',
      livesLeft: 0,
      hintsUnused: 2,
      hintsBonus: 20,
      missedClues: 2,
      missedCluePenalty: 20,
      total: 50,
    });
  });

  it('scores a won view with no missed clues as 100, counting hints used rather than hints available', () => {
    // 3 guesses: 2 lives left (+40). 2 hints used: 1 unused (+10). 16 was close, which changes nothing.
    expect(scoreFinishedView(finishedView(WON_IN_THREE)).total).toBe(100);
  });

  it('scores a first-guess win with no hints as 160', () => {
    const view = { ...WON_IN_THREE, attemptsRemaining: 4, guesses: [{ value: 14, feedback: 'correct' }], hints: [] };
    expect(scoreFinishedView(finishedView(view)).total).toBe(160);
  });

  it('scores a lost view as 5, whatever its missed clues', () => {
    const score = scoreFinishedView(finishedView(LOST_WITH_MISSED_CLUES));
    expect(score.result).toBe('loss');
    expect(score.total).toBe(5);
  });

  it('gives the same breakdown as the stored version of the same game', () => {
    const stored = { result: 'win', secret: 14, guesses: [20, 25, 5, 3, 14], attemptsUsed: 5, hintsUsed: 1 } as const;
    expect(scoreFinishedView(finishedView(WON_WITH_MISSED_CLUES))).toEqual(scoreGame(stored));
  });

  it('finds the missed clues itself when the server sends no markers (the .NET server sends none)', () => {
    const withoutMarkers = {
      ...WON_WITH_MISSED_CLUES,
      guesses: WON_WITH_MISSED_CLUES.guesses.map(({ value, feedback }) => ({ value, feedback })),
    };
    const score = scoreFinishedView(finishedView(withoutMarkers));
    expect(score).toMatchObject({ missedClues: 2, missedCluePenalty: 20, total: 50 });
    expect(score).toEqual(scoreFinishedView(finishedView(WON_WITH_MISSED_CLUES)));
  });

  it('does not count a marker the guesses do not back up', () => {
    // 16 is inside the range, so a stray marker on it changes nothing: the replay decides.
    const stray = {
      ...WON_IN_THREE,
      guesses: WON_IN_THREE.guesses.map((g) => (g.value === 16 ? { ...g, missedClue: { contradicts: 10 } } : g)),
    };
    expect(scoreFinishedView(finishedView(stray)).missedClues).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// points.ts: streaks
// ---------------------------------------------------------------------------

describe('computeStreaks', () => {
  const W: GameResult = 'win';
  const L: GameResult = 'loss';

  // Newest game first.
  cases<[string, GameResult[], number, number]>(
    [
      ['no games', [], 0, 0],
      ['a single win', [W], 1, 1],
      ['a single loss', [L], 0, 0],
      ['only wins', [W, W, W], 3, 3],
      ['only losses', [L, L, L, L], 0, 0],
      ['a newest loss ahead of three wins', [L, W, W, W], 0, 3],
      ['a short newest run behind a longer old one', [W, L, W, W, W], 1, 3],
      ['a newest run that ties the old best', [W, W, L, W, W], 2, 2],
      ['a newest run that is the best', [W, W, W, L, W], 3, 3],
      ['alternating results', [W, L, W, L, W, L], 1, 1],
      ['a best run in the middle', [L, W, W, L, W, L], 0, 2],
      ['a newest win and a run of four further back', [W, L, W, W, W, W, L, W, W], 1, 4],
    ],
    (title, _results, current, best) => `${title}: current ${current}, best ${best}`,
    (_title, results, current, best) => {
      expect(computeStreaks(results)).toEqual({ current, best });
    },
  );

  it('reads the first entry as the newest game', () => {
    expect(computeStreaks([W, W, L]).current).toBe(2);
    expect(computeStreaks([L, W, W]).current).toBe(0);
  });

  it('counts a long run of wins', () => {
    expect(computeStreaks(Array.from({ length: 12 }, () => W))).toEqual({ current: 12, best: 12 });
  });

  it('does not change the list it is given', () => {
    const results = Object.freeze([W, L, W]);
    expect(computeStreaks(results)).toEqual({ current: 1, best: 1 });
    expect(results).toEqual([W, L, W]);
  });

  it('agrees with a plain reading of the win/loss text for every sequence up to length 8', () => {
    // An independent check: write each sequence as text such as "WWLW" and read it with regular expressions.
    for (let length = 0; length <= 8; length++) {
      for (let mask = 0; mask < 1 << length; mask++) {
        const results: GameResult[] = Array.from({ length }, (_, i) => ((mask >> i) & 1 ? W : L));
        const text = results.map((r) => (r === 'win' ? 'W' : 'L')).join('');
        const runs = text.match(/W+/g) ?? [];
        const expected = {
          current: /^W*/.exec(text)?.[0].length ?? 0,
          best: Math.max(0, ...runs.map((run) => run.length)),
        };
        expect(computeStreaks(results), text || '(empty)').toEqual(expected);
      }
    }
  });
});
