// Client API module against a fake fetch: transport failures, malformed data
// and unexpected configuration must surface as accurate ApiErrors, while game
// rejections come back as normal envelopes.

import { describe, expect, it } from 'vitest';
import { ApiError, createApiClient, parseView } from '../../src/client/api.js';
import {
  describeAccepted,
  describeEvent,
  describeGame,
  describeView,
  formatInterval,
  formatWinRate,
  historyRow,
  numberWord,
  resultSummary,
} from '../../src/client/present.js';
import { DEFAULT_CONFIG } from '../../src/shared/rules.js';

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

function fakeFetch(status: number, body: string) {
  return async () => new Response(body, { status, headers: { 'Content-Type': 'application/json' } });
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

describe('getConfig', () => {
  it('accepts the expected configuration', async () => {
    const api = createApiClient(fakeFetch(200, JSON.stringify(DEFAULT_CONFIG)));
    expect((await api.getConfig()).hints).toHaveLength(3);
  });

  it('reports a network failure', async () => {
    const api = createApiClient(async () => {
      throw new TypeError('Failed to fetch');
    });
    const error = await rejection(api.getConfig());
    expect(error.kind).toBe('network');
    expect(error.message).toMatch(/could not reach/i);
  });

  it('reports an HTTP failure with its status', async () => {
    // Regression: a non-JSON error body used to lose the "game settings" wording.
    const error = await rejection(createApiClient(fakeFetch(503, 'Service Unavailable')).getConfig());
    expect(error).toMatchObject({ kind: 'http', status: 503 });
    expect(error.message).toBe('Could not load the game settings (HTTP 503).');
  });

  it('reports malformed JSON', async () => {
    const error = await rejection(createApiClient(fakeFetch(200, '{"min": 1,')).getConfig());
    expect(error.kind).toBe('malformed');
  });

  const unexpected: [string, unknown][] = [
    ['different range', { ...DEFAULT_CONFIG, max: 100 }],
    ['different attempts', { ...DEFAULT_CONFIG, maxAttempts: 6 }],
    ['the old 1–20 range', { ...DEFAULT_CONFIG, max: 20 }],
    ['missing hint', { ...DEFAULT_CONFIG, hints: DEFAULT_CONFIG.hints.slice(0, 2) }],
    ['duplicated hint', { ...DEFAULT_CONFIG, hints: [DEFAULT_CONFIG.hints[0], DEFAULT_CONFIG.hints[0], DEFAULT_CONFIG.hints[1]] }],
    ['unknown hint', { ...DEFAULT_CONFIG, hints: [...DEFAULT_CONFIG.hints.slice(0, 2), { type: 'magic', label: 'x', description: 'y' }] }],
    ['not an object', [1, 30, 5]],
  ];
  for (const [label, body] of unexpected) {
    it(`rejects unexpected configuration: ${label}`, async () => {
      const error = await rejection(createApiClient(fakeFetch(200, JSON.stringify(body))).getConfig());
      expect(error.kind).toBe('unexpected');
    });
  }
});

describe('game envelopes', () => {
  it('returns an accepted envelope', async () => {
    const body = { accepted: true, sessionId: 'abc', state: PLAYING, message: 'Try higher' };
    const { status, envelope } = await createApiClient(fakeFetch(200, JSON.stringify(body))).guess('abc', '10');
    expect(status).toBe(200);
    expect(envelope.state?.attemptsRemaining).toBe(4);
  });

  it('returns a 409 game rejection as an envelope, not an error', async () => {
    const body = { accepted: false, sessionId: 'abc', state: PLAYING, message: 'Already guessed', code: 'DUPLICATE_GUESS' };
    const { status, envelope } = await createApiClient(fakeFetch(409, JSON.stringify(body))).guess('abc', '10');
    expect(status).toBe(409);
    expect(envelope).toMatchObject({ accepted: false, code: 'DUPLICATE_GUESS' });
  });

  it('treats 5xx as a transport error even with a JSON body', async () => {
    const body = { accepted: false, sessionId: null, state: null, message: 'boom', code: 'INTERNAL_ERROR' };
    const error = await rejection(createApiClient(fakeFetch(500, JSON.stringify(body))).getGame('abc'));
    expect(error).toMatchObject({ kind: 'http', status: 500 });
  });

  it('treats a non-JSON 502 page as an HTTP error', async () => {
    const error = await rejection(createApiClient(fakeFetch(502, '<html>Bad gateway</html>')).getGame('abc'));
    expect(error).toMatchObject({ kind: 'http', status: 502 });
  });

  it('rejects a playing state that carries the secret', async () => {
    const body = { accepted: true, sessionId: 'abc', state: { ...PLAYING, secret: 14 }, message: '' };
    const error = await rejection(createApiClient(fakeFetch(200, JSON.stringify(body))).getGame('abc'));
    expect(error.kind).toBe('malformed');
  });

  it('rejects inconsistent hint counts and bad feedback values', () => {
    expect(parseView({ ...PLAYING, hintsRemaining: 2 })).toBeNull();
    expect(parseView({ ...PLAYING, guesses: [{ value: 10, feedback: 'warmer' }] })).toBeNull();
    expect(parseView({ ...PLAYING, status: 'won' })).toBeNull(); // finished needs a secret
    expect(parseView({ ...PLAYING, status: 'won', secret: 14 })).not.toBeNull();
  });

  it('sends the guess as typed and encodes the session ID', async () => {
    let seen: { url: string; body: unknown } | undefined;
    const api = createApiClient(async (url, init) => {
      seen = { url, body: init?.body };
      return new Response(JSON.stringify({ accepted: true, sessionId: 'a/b', state: PLAYING, message: '' }), { status: 200 });
    });
    await api.guess('a/b', ' 10 ');
    expect(seen).toEqual({ url: '/api/games/a%2Fb/guesses', body: '{"guess":" 10 "}' });
  });
});

describe('presentation helpers', () => {
  it('formats the interval and headline without relying on colour', () => {
    const view = parseView(PLAYING)!;
    expect(formatInterval(view)).toBe('11–30');
    // Wording from the UI redesign brief (docs/ui-design.md); was '↑ Try higher'.
    expect(describeView(view)).toEqual({ text: '↑ Too Low: Try a higher number.', tone: 'info' });
  });

  it('summarises wins and losses', () => {
    const won = parseView({ ...PLAYING, status: 'won', secret: 14, attemptsRemaining: 2, availableHints: [], hintsRemaining: 0 })!;
    // Titles from the UI redesign brief (docs/ui-design.md); were 'You won!' and 'Out of attempts'.
    // The win screen now also lists attempts and hints used, as the brief asks.
    expect(resultSummary(won)).toEqual({
      title: 'Congratulations! You Won!',
      text: 'The number was 14. You found it in 3 guesses.',
      details: [
        { label: 'Attempts used', value: '3 of 5' },
        { label: 'Hints used', value: '0' },
      ],
    });
    const lost = parseView({ ...PLAYING, status: 'lost', secret: 7, attemptsRemaining: 0, availableHints: [], hintsRemaining: 0 })!;
    expect(resultSummary(lost)).toEqual({
      title: 'Game Over',
      text: 'The number was 7. Have another go?',
      details: [{ label: 'Attempts used', value: '5 of 5' }],
    });
  });

  it('words every headline with an arrow or mark as well as text', () => {
    const lower = parseView({ ...PLAYING, interval: { low: 11, high: 15 }, guesses: [{ value: 10, feedback: 'higher' }, { value: 16, feedback: 'lower' }], attemptsRemaining: 3 })!;
    expect(describeView(lower).text).toBe('↓ Too High: Try a lower number.');
    const won = parseView({ ...PLAYING, status: 'won', secret: 14, attemptsRemaining: 3, availableHints: [], hintsRemaining: 0, guesses: [{ value: 10, feedback: 'higher' }, { value: 14, feedback: 'correct' }] })!;
    expect(describeView(won)).toEqual({ text: '✓ Correct: Congratulations! You found the number.', tone: 'success' });
    const lost = parseView({ ...PLAYING, status: 'lost', secret: 7, attemptsRemaining: 0, availableHints: [], hintsRemaining: 0 })!;
    expect(describeView(lost)).toEqual({ text: '✗ Game Over: The number was 7.', tone: 'danger' });
  });

  it('uses the server message only before the first guess', () => {
    const fresh = parseView({ ...PLAYING, attemptsRemaining: 5, interval: { low: 1, high: 30 }, guesses: [] })!;
    expect(describeAccepted(fresh, 'Guess a number.')).toEqual({ text: 'Guess a number.', tone: 'neutral' });
    expect(describeAccepted(parseView(PLAYING)!, 'Try higher').text).toBe('↑ Too Low: Try a higher number.');
  });

  it('derives the game description from the config, not fixed text', () => {
    expect(describeGame(DEFAULT_CONFIG)).toBe('Find the hidden number between 1 and 30 within five attempts.');
    expect(describeGame({ min: 1, max: 20, maxAttempts: 6 })).toBe('Find the hidden number between 1 and 20 within six attempts.');
    expect(describeGame({ min: 5, max: 9, maxAttempts: 1 })).toBe('Find the hidden number between 5 and 9 within one attempt.');
    expect(numberWord(12)).toBe('12');
  });

  it('describes events in one line', () => {
    const after = parseView(PLAYING)!;
    const text = describeEvent({ runId: 'r', sequence: 2, timestamp: 't', action: 'guess', input: '10', accepted: true, code: null, before: null, after });
    expect(text).toBe('#2 guess "10": accepted → playing, 4 attempts, 3 hints, range 11–30');
  });
});

// ---------------------------------------------------------------------------
// Players and history
// ---------------------------------------------------------------------------

const PLAYER = { id: '11111111-1111-4111-8111-111111111111', username: 'Alice', createdAt: '2026-12-11T09:00:00.000Z' };
const HISTORY = {
  player: PLAYER,
  stats: { gamesPlayed: 2, wins: 1, losses: 1, winPercentage: 50 },
  games: [
    { gameId: 'g2', startedAt: 'a', finishedAt: '2026-12-11T10:05:00.000Z', result: 'loss', secret: 9, attemptsUsed: 5, guesses: [1, 2, 3, 4, 5], hintsUsed: 3 },
    { gameId: 'g1', startedAt: 'a', finishedAt: '2026-12-11T09:05:00.000Z', result: 'win', secret: 14, attemptsUsed: 3, guesses: [10, 16, 14], hintsUsed: 2 },
  ],
};

describe('player and history calls', () => {
  it('enterPlayer returns the player and whether they are returning', async () => {
    const api = createApiClient(fakeFetch(200, JSON.stringify({ player: PLAYER, returning: true })));
    expect(await api.enterPlayer('Alice')).toEqual({ ok: true, player: PLAYER, returning: true });
  });

  it('enterPlayer reports a username rejection as a normal outcome', async () => {
    const body = { accepted: false, sessionId: null, state: null, message: 'Names must be 2 to 20 characters long.', code: 'INVALID_USERNAME' };
    const api = createApiClient(fakeFetch(400, JSON.stringify(body)));
    expect(await api.enterPlayer('a')).toEqual({ ok: false, code: 'INVALID_USERNAME', message: body.message });
  });

  it('findPlayer reports an unknown name as PLAYER_NOT_FOUND', async () => {
    const body = { accepted: false, sessionId: null, state: null, message: 'No games yet.', code: 'PLAYER_NOT_FOUND' };
    const api = createApiClient(fakeFetch(404, JSON.stringify(body)));
    expect(await api.findPlayer('Nobody')).toMatchObject({ ok: false, code: 'PLAYER_NOT_FOUND' });
  });

  it('passes the server message through for a 503', async () => {
    const body = { accepted: false, sessionId: null, state: null, message: 'Game history could not be saved or loaded right now.', code: 'DATABASE_UNAVAILABLE' };
    const error = await rejection(createApiClient(fakeFetch(503, JSON.stringify(body))).enterPlayer('Alice'));
    expect(error).toMatchObject({ kind: 'http', status: 503 });
    expect(error.message).toBe('Game history could not be saved or loaded right now. (HTTP 503)');
  });

  it('startGame sends the player ID', async () => {
    let sent: unknown;
    const api = createApiClient(async (_url, init) => {
      sent = init?.body;
      return new Response(JSON.stringify({ accepted: true, sessionId: 's', state: PLAYING, message: '' }), { status: 201 });
    });
    await api.startGame(PLAYER.id);
    expect(sent).toBe(JSON.stringify({ playerId: PLAYER.id }));
  });

  it('history validates the response shape', async () => {
    expect(await createApiClient(fakeFetch(200, JSON.stringify(HISTORY))).history(PLAYER.id)).toEqual(HISTORY);
    const broken = [
      { ...HISTORY, stats: { ...HISTORY.stats, wins: 2 } }, // wins + losses != played
      { ...HISTORY, games: [{ ...HISTORY.games[0], result: 'draw' }] },
      { ...HISTORY, games: [{ ...HISTORY.games[0], guesses: ['1'] }] },
      { ...HISTORY, player: { id: 1 } },
    ];
    for (const body of broken) {
      const error = await rejection(createApiClient(fakeFetch(200, JSON.stringify(body))).history(PLAYER.id));
      expect(error.kind).toBe('malformed');
    }
  });
});

describe('history presentation', () => {
  it('formats the win rate', () => {
    expect(formatWinRate({ gamesPlayed: 0, wins: 0, losses: 0, winPercentage: null })).toBe('–');
    expect(formatWinRate({ gamesPlayed: 2, wins: 1, losses: 1, winPercentage: 50 })).toBe('50%');
    expect(formatWinRate({ gamesPlayed: 3, wins: 2, losses: 1, winPercentage: 66.7 })).toBe('66.7%');
  });

  it('builds a table row with words for the result', () => {
    const row = historyRow(HISTORY.games[1] as never, () => '11 Dec 2026, 09:05');
    expect(row).toEqual(['11 Dec 2026, 09:05', '✓ Win', '14', '3', '10, 16, 14', '2']);
    expect(historyRow(HISTORY.games[0] as never, () => 'd')[1]).toBe('✗ Loss');
  });
});
