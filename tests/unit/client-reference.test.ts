// The "Reference" on banners: the request ID the server sends with every answer is carried by the API client
// (header first, then the body) and shown by the controller whenever a SERVER ANSWER made something go wrong.
// No answer (network failure, offline) means no reference.

import { describe, expect, it, vi } from 'vitest';
import { type ApiClient, ApiError, createApiClient, parseEnvelope } from '../../src/client/api.js';
import { GameController, MESSAGES } from '../../src/client/core/controller.js';
import { createMemoryStore } from '../../src/client/core/storage.js';
import type { PlayerHistory } from '../../src/shared/models.js';
import { DEFAULT_CONFIG } from '../../src/shared/rules.js';

const ID = 'req-abc.123_X';
const NOT_FOUND = { accepted: false, sessionId: null, state: null, message: 'No such game.', code: 'SESSION_NOT_FOUND' };

function answer(status: number, body: unknown, headers: Record<string, string> = {}) {
  return async () =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}

async function failure(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ApiError) return error;
  }
  throw new Error('expected an ApiError');
}

describe('createApiClient request ids', () => {
  it('keeps the header id on an envelope answer', async () => {
    const api = createApiClient(answer(404, NOT_FOUND, { 'X-Request-Id': ID }));
    const result = await api.getGame('x');
    expect(result.requestId).toBe(ID);
    expect(result.envelope.requestId).toBe(ID);
  });

  it('puts the header id on a 503 ApiError', async () => {
    const api = createApiClient(answer(503, { message: 'Down' }, { 'X-Request-Id': ID }));
    const error = await failure(api.getGame('x'));
    expect(error.status).toBe(503);
    expect(error.requestId).toBe(ID);
  });

  it('falls back to body.requestId when there is no header', async () => {
    const api = createApiClient(answer(404, { ...NOT_FOUND, requestId: 'from-body' }));
    expect((await api.getGame('x')).requestId).toBe('from-body');
  });

  it('ignores an invalid header', async () => {
    const api = createApiClient(answer(404, NOT_FOUND, { 'X-Request-Id': 'bad id' }));
    expect((await api.getGame('x')).requestId).toBeUndefined();
  });

  it('reports the id of a failed player lookup', async () => {
    const body = { message: 'No player.', code: 'PLAYER_NOT_FOUND' };
    const api = createApiClient(answer(404, body, { 'X-Request-Id': ID }));
    expect(await api.enterPlayer('Alice')).toEqual({
      ok: false,
      code: 'PLAYER_NOT_FOUND',
      message: 'No player.',
      requestId: ID,
    });
  });

  it('puts the id on a failed history request', async () => {
    const api = createApiClient(answer(404, { code: 'PLAYER_NOT_FOUND' }, { 'X-Request-Id': ID }));
    expect((await failure(api.history('p'))).requestId).toBe(ID);
  });

  it('has no id after a network failure', async () => {
    const api = createApiClient(async () => {
      throw new TypeError('offline');
    });
    const error = await failure(api.getGame('x'));
    expect(error.kind).toBe('network');
    expect(error.requestId).toBeUndefined();
  });
});

describe('parseEnvelope request ids', () => {
  it('keeps a valid requestId and drops an invalid one', () => {
    expect(parseEnvelope({ ...NOT_FOUND, requestId: ID })?.requestId).toBe(ID);
    expect(parseEnvelope({ ...NOT_FOUND, requestId: 'bad id' })?.requestId).toBeUndefined();
  });
});

describe('controller banners', () => {
  function setup(overrides: Partial<ApiClient>) {
    const player = { id: 'p1', username: 'Alice', createdAt: '2026-01-01T00:00:00.000Z' };
    const history: PlayerHistory = {
      player,
      stats: { gamesPlayed: 0, wins: 0, losses: 0, winPercentage: null, totalPoints: 0, currentStreak: 0, bestStreak: 0 },
      games: [],
    };
    const api: ApiClient = {
      getConfig: vi.fn(async () => DEFAULT_CONFIG),
      enterPlayer: vi.fn(async () => ({ ok: true as const, player, returning: false })),
      findPlayer: vi.fn(async () => ({ ok: false as const, code: 'PLAYER_NOT_FOUND', message: 'none' })),
      history: vi.fn(async () => history),
      startGame: vi.fn(),
      getGame: vi.fn(),
      guess: vi.fn(),
      hint: vi.fn(),
      restart: vi.fn(),
      suggestion: vi.fn(async () => ({ ok: false as const })),
      events: vi.fn(async () => []),
      ...overrides,
    };
    return { api, controller: new GameController({ api, local: createMemoryStore(), session: createMemoryStore(), rng: () => 0 }) };
  }

  async function signedIn(overrides: Partial<ApiClient>) {
    const h = setup(overrides);
    await h.controller.boot();
    await h.controller.signIn('Alice', 'fox');
    return h;
  }

  it('shows the reference when the player is missing at round start', async () => {
    const h = await signedIn({
      startGame: vi.fn(async () => ({
        status: 404,
        requestId: ID,
        envelope: { ...NOT_FOUND, code: 'PLAYER_NOT_FOUND', requestId: ID },
      })) as ApiClient['startGame'],
    });
    await h.controller.startRound();
    expect(h.controller.getState().banner).toMatchObject({ kind: 'info', message: MESSAGES.playerMissing, reference: ID });
  });

  it('shows the reference on a 503 for a guess', async () => {
    const good = {
      status: 200,
      envelope: {
        accepted: true,
        sessionId: 's1',
        message: 'ok',
        state: {
          status: 'playing', min: 1, max: 30, maxAttempts: 5, attemptsRemaining: 5, hintsRemaining: 3,
          availableHints: ['parity', 'range', 'divisibility'], interval: { low: 1, high: 30 }, guesses: [], hints: [],
        },
      },
    };
    const h = await signedIn({
      startGame: vi.fn(async () => good) as unknown as ApiClient['startGame'],
      guess: vi.fn(async () => {
        throw new ApiError('http', 'Down (HTTP 503)', 503, undefined, ID);
      }),
    });
    await h.controller.startRound();
    await h.controller.submitGuess(7);
    expect(h.controller.getState().banner).toMatchObject({ kind: 'error', reference: ID });
  });

  it('shows the reference when the round is missing (no state)', async () => {
    const good = {
      status: 200,
      envelope: {
        accepted: true, sessionId: 's1', message: 'ok',
        state: {
          status: 'playing', min: 1, max: 30, maxAttempts: 5, attemptsRemaining: 5, hintsRemaining: 3,
          availableHints: ['parity', 'range', 'divisibility'], interval: { low: 1, high: 30 }, guesses: [], hints: [],
        },
      },
    };
    const h = await signedIn({
      startGame: vi.fn(async () => good) as unknown as ApiClient['startGame'],
      guess: vi.fn(async () => ({ status: 404, requestId: ID, envelope: { ...NOT_FOUND, requestId: ID } })) as ApiClient['guess'],
    });
    await h.controller.startRound();
    await h.controller.submitGuess(7);
    expect(h.controller.getState().banner).toMatchObject({ kind: 'info', message: MESSAGES.roundMissing, reference: ID });
  });

  it('has no reference for a network error or when offline, and success clears the banner', async () => {
    const start = vi
      .fn()
      .mockRejectedValueOnce(new ApiError('network', 'Could not reach the game server.'))
      .mockResolvedValue({
        status: 200,
        envelope: {
          accepted: true, sessionId: 's1', message: 'ok',
          state: {
            status: 'playing', min: 1, max: 30, maxAttempts: 5, attemptsRemaining: 5, hintsRemaining: 3,
            availableHints: ['parity', 'range', 'divisibility'], interval: { low: 1, high: 30 }, guesses: [], hints: [],
          },
        },
      });
    const h = await signedIn({ startGame: start as unknown as ApiClient['startGame'] });
    await h.controller.startRound();
    const banner = h.controller.getState().banner;
    expect(banner?.kind).toBe('error');
    expect(banner?.reference).toBeUndefined();

    h.controller.setOnline(false);
    expect(h.controller.getState().banner?.kind).toBe('offline');
    expect(h.controller.getState().banner?.reference).toBeUndefined();

    h.controller.setOnline(true);
    await h.controller.startRound();
    expect(h.controller.getState().banner).toBeNull();
  });
});
