// Browser-side API client. It never trusts a response blindly: configuration
// and every game envelope are shape-checked before the UI sees them. Transport
// problems (network, HTTP 5xx, unreadable JSON) raise ApiError; game
// rejections come back as ordinary envelopes with accepted: false.

import {
  type ApiEnvelope,
  type Feedback,
  type GameRecord,
  type GameResult,
  type GameConfig,
  type GameEvent,
  type GuessRecord,
  HINT_TYPES,
  type HintResult,
  type HintType,
  isHintType,
  type Player,
  type PlayerHistory,
  type PublicView,
} from '../shared/models.js';
import { suggestionFits } from './present.js';

export type ApiErrorKind = 'network' | 'http' | 'malformed' | 'unexpected';

export class ApiError extends Error {
  constructor(
    readonly kind: ApiErrorKind,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface EnvelopeResult {
  readonly status: number;
  readonly envelope: ApiEnvelope;
}

/** Result of a player lookup: validation and "not found" are normal outcomes, not errors. */
export type PlayerResult =
  | { readonly ok: true; readonly player: Player; readonly returning: boolean }
  | { readonly ok: false; readonly code: string; readonly message: string };

/** An idea for the next guess. "fallback" means the server used its simple backup. */
export interface Suggestion {
  readonly value: number;
  readonly source: 'service' | 'fallback';
  /** How many guesses had been made when it was worked out. */
  readonly guessCount: number;
}

/** Asking for a suggestion never throws: any problem is just "not available". */
export type SuggestionOutcome = { readonly ok: true; readonly suggestion: Suggestion } | { readonly ok: false };

/** How long the browser waits for a suggestion before giving up. */
export const SUGGESTION_TIMEOUT_MS = 4000;

export interface ApiClient {
  getConfig(): Promise<GameConfig>;
  /** Finds or creates the player with this name. */
  enterPlayer(username: string): Promise<PlayerResult>;
  /** Looks a player up by name without creating one. */
  findPlayer(username: string): Promise<PlayerResult>;
  history(playerId: string): Promise<PlayerHistory>;
  startGame(playerId: string): Promise<EnvelopeResult>;
  getGame(id: string): Promise<EnvelopeResult>;
  guess(id: string, guess: string): Promise<EnvelopeResult>;
  hint(id: string, type: HintType): Promise<EnvelopeResult>;
  restart(id: string): Promise<EnvelopeResult>;
  suggestion(id: string): Promise<SuggestionOutcome>;
  events(id: string): Promise<readonly GameEvent[]>;
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** The UI is written for exactly this contract, so any drift is treated as an error. */
export const EXPECTED_CONTRACT = { min: 1, max: 30, maxAttempts: 5 } as const;

export function createApiClient(fetchFn: FetchLike = (i, init) => fetch(i, init), baseUrl = ''): ApiClient {
  /** Returns `body: undefined` with `readable: false` when the response is not JSON. */
  async function send(
    path: string,
    init?: RequestInit,
  ): Promise<{ status: number; body: unknown; readable: boolean }> {
    let response: Response;
    try {
      response = await fetchFn(`${baseUrl}${path}`, {
        ...init,
        headers: { Accept: 'application/json', ...(init?.body ? { 'Content-Type': 'application/json' } : {}) },
      });
    } catch {
      throw new ApiError('network', 'Could not reach the game server. Check your connection and try again.');
    }

    const text = await response.text().catch(() => '');
    try {
      return { status: response.status, body: JSON.parse(text), readable: true };
    } catch {
      return { status: response.status, body: undefined, readable: false };
    }
  }

  const unreadable = (status: number) =>
    new ApiError('malformed', 'The server sent a response the game could not read.', status);

  /** 5xx is always a transport error; the server's own message is used when it sent one. */
  const serverError = (status: number, body: unknown) =>
    new ApiError(
      'http',
      isObject(body) && typeof body.message === 'string' && body.message
        ? `${body.message} (HTTP ${status})`
        : `The server returned an error (HTTP ${status}).`,
      status,
    );

  async function envelopeRequest(path: string, init?: RequestInit): Promise<EnvelopeResult> {
    const { status, body, readable } = await send(path, init);
    if (status >= 500) throw serverError(status, body);
    if (!readable && status < 400) throw unreadable(status);
    const envelope = parseEnvelope(body);
    if (!envelope) {
      if (status >= 400) throw new ApiError('http', `The server returned an error (HTTP ${status}).`, status);
      throw new ApiError('malformed', 'The server sent game data in an unexpected format.', status);
    }
    return { status, envelope };
  }

  async function playerRequest(path: string, init?: RequestInit): Promise<PlayerResult> {
    const { status, body, readable } = await send(path, init);
    if (status >= 500) throw serverError(status, body);
    if (!readable) throw unreadable(status);
    if (status >= 400) {
      if (isObject(body) && typeof body.message === 'string' && typeof body.code === 'string') {
        return { ok: false, code: body.code, message: body.message };
      }
      throw new ApiError('http', `The server returned an error (HTTP ${status}).`, status);
    }
    const player = isObject(body) ? parsePlayer(body.player) : null;
    if (!player) throw new ApiError('malformed', 'The server sent player data in an unexpected format.');
    return { ok: true, player, returning: isObject(body) && body.returning === true };
  }

  const post = (body?: unknown): RequestInit => ({
    method: 'POST',
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const enc = encodeURIComponent;

  return {
    async getConfig() {
      const { status, body, readable } = await send('/api/game-config');
      if (status < 200 || status >= 300) {
        throw new ApiError('http', `Could not load the game settings (HTTP ${status}).`, status);
      }
      if (!readable) throw unreadable(status);
      const config = parseConfig(body);
      if (!config) {
        throw new ApiError('unexpected', 'The game settings from the server were not what this page expects.');
      }
      return config;
    },
    enterPlayer: (username) => playerRequest('/api/players', post({ username })),
    findPlayer: (username) => playerRequest(`/api/players?username=${enc(username)}`),
    async history(playerId) {
      const { status, body, readable } = await send(`/api/players/${enc(playerId)}/history`);
      if (status >= 500) throw serverError(status, body);
      if (status !== 200) throw new ApiError('http', `Could not load your game history (HTTP ${status}).`, status);
      if (!readable) throw unreadable(status);
      const history = parseHistory(body);
      if (!history) throw new ApiError('malformed', 'The game history from the server was in an unexpected format.');
      return history;
    },
    startGame: (playerId) => envelopeRequest('/api/games', post({ playerId })),
    getGame: (id) => envelopeRequest(`/api/games/${enc(id)}`),
    guess: (id, guess) => envelopeRequest(`/api/games/${enc(id)}/guesses`, post({ guess })),
    hint: (id, type) => envelopeRequest(`/api/games/${enc(id)}/hints`, post({ type })),
    restart: (id) => envelopeRequest(`/api/games/${enc(id)}/restart`, post()),
    async suggestion(id) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), SUGGESTION_TIMEOUT_MS);
      try {
        const { status, body } = await send(`/api/games/${enc(id)}/suggestion`, { signal: controller.signal });
        const suggestion = status === 200 ? parseSuggestion(body) : null;
        return suggestion ? { ok: true, suggestion } : { ok: false };
      } catch {
        return { ok: false }; // network problem, timeout, or anything unexpected
      } finally {
        clearTimeout(timer);
      }
    },
    async events(id) {
      const { status, body } = await send(`/api/games/${enc(id)}/events`); // unreadable -> body undefined -> error below
      if (status !== 200 || !isObject(body) || !Array.isArray(body.events)) {
        throw new ApiError('http', `Could not load the event log (HTTP ${status}).`, status);
      }
      return body.events as GameEvent[];
    },
  };
}

// ---------------------------------------------------------------------------
// Shape validation
// ---------------------------------------------------------------------------

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value);
}

export function parseConfig(value: unknown): GameConfig | null {
  if (!isObject(value)) return null;
  const { min, max, maxAttempts, hints } = value;
  if (min !== EXPECTED_CONTRACT.min || max !== EXPECTED_CONTRACT.max) return null;
  if (maxAttempts !== EXPECTED_CONTRACT.maxAttempts) return null;
  if (!Array.isArray(hints) || hints.length !== HINT_TYPES.length) return null;

  const parsedHints = [];
  for (const hint of hints) {
    if (!isObject(hint) || !isHintType(hint.type)) return null;
    if (typeof hint.label !== 'string' || typeof hint.description !== 'string') return null;
    parsedHints.push({ type: hint.type, label: hint.label, description: hint.description });
  }
  const types = new Set(parsedHints.map((h) => h.type));
  if (types.size !== HINT_TYPES.length) return null;
  return { min, max, maxAttempts, hints: parsedHints };
}

const FEEDBACK: readonly Feedback[] = ['correct', 'higher', 'lower'];

function parseGuessRecord(value: unknown): GuessRecord | null {
  if (!isObject(value) || !isInt(value.value)) return null;
  if (!FEEDBACK.includes(value.feedback as Feedback)) return null;
  return { value: value.value, feedback: value.feedback as Feedback };
}

function parseHintResult(value: unknown): HintResult | null {
  if (!isObject(value) || !isHintType(value.type) || typeof value.text !== 'string') return null;
  return value as unknown as HintResult;
}

export function parseView(value: unknown): PublicView | null {
  if (!isObject(value)) return null;
  const v = value;
  if (v.status !== 'playing' && v.status !== 'won' && v.status !== 'lost') return null;
  for (const key of ['min', 'max', 'maxAttempts', 'attemptsRemaining', 'hintsRemaining'] as const) {
    if (!isInt(v[key])) return null;
  }
  if (!isObject(v.interval) || !isInt(v.interval.low) || !isInt(v.interval.high)) return null;
  if (!Array.isArray(v.guesses) || !Array.isArray(v.hints) || !Array.isArray(v.availableHints)) return null;
  if (!v.availableHints.every(isHintType)) return null;
  if (v.availableHints.length !== v.hintsRemaining) return null;

  const guesses = v.guesses.map(parseGuessRecord);
  const hints = v.hints.map(parseHintResult);
  if (guesses.includes(null) || hints.includes(null)) return null;

  const fields = {
    min: v.min as number,
    max: v.max as number,
    maxAttempts: v.maxAttempts as number,
    attemptsRemaining: v.attemptsRemaining as number,
    hintsRemaining: v.hintsRemaining as number,
    availableHints: v.availableHints as HintType[],
    interval: { low: v.interval.low, high: v.interval.high },
    guesses: guesses as GuessRecord[],
    hints: hints as HintResult[],
  };

  if (v.status === 'playing') {
    // A playing state must never carry the secret; treat that as a broken server.
    if ('secret' in v) return null;
    return { status: 'playing', ...fields };
  }
  if (!isInt(v.secret)) return null;
  return { status: v.status, secret: v.secret, ...fields };
}

export function parseEnvelope(value: unknown): ApiEnvelope | null {
  if (!isObject(value) || typeof value.accepted !== 'boolean' || typeof value.message !== 'string') return null;
  const sessionId = value.sessionId;
  if (sessionId !== null && typeof sessionId !== 'string') return null;

  let state: PublicView | null = null;
  if (value.state !== null && value.state !== undefined) {
    state = parseView(value.state);
    if (!state) return null;
  }
  if (value.accepted && (!state || !sessionId)) return null;

  const code = typeof value.code === 'string' ? (value.code as ApiEnvelope['code']) : undefined;
  return code
    ? { accepted: value.accepted, sessionId, state, message: value.message, code }
    : { accepted: value.accepted, sessionId, state, message: value.message };
}

/** Checks a suggestion response, including that the number really is a possible next guess. */
export function parseSuggestion(value: unknown): Suggestion | null {
  if (!isObject(value) || value.accepted !== true || !isObject(value.suggestion)) return null;
  const { value: number, source } = value.suggestion;
  if (!isInt(number) || (source !== 'service' && source !== 'fallback')) return null;

  const state = parseView(value.state);
  if (!state || !suggestionFits(state, number)) return null;
  return { value: number, source, guessCount: state.guesses.length };
}

export function parsePlayer(value: unknown): Player | null {
  if (!isObject(value)) return null;
  if (typeof value.id !== 'string' || typeof value.username !== 'string' || typeof value.createdAt !== 'string') {
    return null;
  }
  return { id: value.id, username: value.username, createdAt: value.createdAt };
}

export function parseHistory(value: unknown): PlayerHistory | null {
  if (!isObject(value) || !isObject(value.stats) || !Array.isArray(value.games)) return null;
  const player = parsePlayer(value.player);
  if (!player) return null;

  const { gamesPlayed, wins, losses, winPercentage } = value.stats;
  if (!isInt(gamesPlayed) || !isInt(wins) || !isInt(losses)) return null;
  if (wins + losses !== gamesPlayed) return null;
  if (winPercentage !== null && typeof winPercentage !== 'number') return null;

  const games: GameRecord[] = [];
  for (const g of value.games) {
    if (!isObject(g)) return null;
    if (typeof g.gameId !== 'string' || typeof g.startedAt !== 'string' || typeof g.finishedAt !== 'string') return null;
    if (g.result !== 'win' && g.result !== 'loss') return null;
    if (!isInt(g.secret) || !isInt(g.attemptsUsed) || !isInt(g.hintsUsed)) return null;
    if (!Array.isArray(g.guesses) || !g.guesses.every(isInt)) return null;
    games.push({
      gameId: g.gameId,
      startedAt: g.startedAt,
      finishedAt: g.finishedAt,
      result: g.result as GameResult,
      secret: g.secret,
      attemptsUsed: g.attemptsUsed,
      guesses: g.guesses as number[],
      hintsUsed: g.hintsUsed,
    });
  }
  return {
    player,
    stats: { gamesPlayed, wins, losses, winPercentage: winPercentage as number | null },
    games,
  };
}
