// Shared types for the Number Quest game contract.
//
// The private `Round` (which holds the secret) only ever exists on the server.
// The browser receives a `PublicView`, which carries the secret only once the
// round has finished.

export const HINT_TYPES = ['parity', 'prime', 'divisibility'] as const;
export type HintType = (typeof HINT_TYPES)[number];

export function isHintType(value: unknown): value is HintType {
  return typeof value === 'string' && (HINT_TYPES as readonly string[]).includes(value);
}

export interface HintDefinition {
  readonly type: HintType;
  readonly label: string;
  readonly description: string;
}

export interface GameConfig {
  readonly min: number;
  readonly max: number;
  readonly maxAttempts: number;
  readonly hints: readonly HintDefinition[];
}

/** Direction relative to the secret: `higher` means "the secret is higher than this guess". */
export type Feedback = 'correct' | 'higher' | 'lower';

/**
 * A guess that fell outside the range earlier clues had already ruled out.
 * It still costs an attempt, but it teaches the player nothing new.
 */
export interface MissedClue {
  /** The earlier guess whose feedback had already ruled this guess out. */
  readonly contradicts: number;
}

export interface GuessRecord {
  readonly value: number;
  /** Direction toward the secret. It stays true for a missed clue too. */
  readonly feedback: Feedback;
  /** Present only when this guess contradicted an earlier clue. */
  readonly missedClue?: MissedClue;
  /** Present when a wrong guess landed within a few numbers of the secret. */
  readonly close?: true;
}

/** The reaction a guess earns: the three directions, plus `missed_clue` for a wasted one. */
export type GuessKind = Feedback | 'missed_clue';

/** Inclusive range of values that are still possible given all feedback so far. */
export interface Interval {
  readonly low: number;
  readonly high: number;
}

export type HintResult =
  | { readonly type: 'parity'; readonly parity: 'even' | 'odd'; readonly text: string }
  | {
      readonly type: 'prime';
      readonly primality: 'prime' | 'not-prime' | 'neither';
      readonly text: string;
    }
  | {
      readonly type: 'divisibility';
      readonly divisibleBy3: boolean;
      readonly divisibleBy5: boolean;
      readonly text: string;
    };

export type GameStatus = 'playing' | 'won' | 'lost';

interface RoundFields {
  readonly config: GameConfig;
  readonly secret: number;
  readonly attemptsRemaining: number;
  readonly guesses: readonly GuessRecord[];
  readonly hints: readonly HintResult[];
  readonly interval: Interval;
}

/** Private, server-side round state. Never serialise this to the browser. */
export type Round =
  | (RoundFields & { readonly status: 'playing' })
  | (RoundFields & { readonly status: 'won' })
  | (RoundFields & { readonly status: 'lost' });

interface ViewFields {
  readonly min: number;
  readonly max: number;
  readonly maxAttempts: number;
  readonly attemptsRemaining: number;
  readonly hintsRemaining: number;
  readonly availableHints: readonly HintType[];
  readonly interval: Interval;
  readonly guesses: readonly GuessRecord[];
  readonly hints: readonly HintResult[];
}

export interface PlayingView extends ViewFields {
  readonly status: 'playing';
}

export interface FinishedView extends ViewFields {
  readonly status: 'won' | 'lost';
  /** Revealed only after the round is over. */
  readonly secret: number;
}

export type PublicView = PlayingView | FinishedView;

/** Client-side phase: `ready` is the welcome screen before any round exists. */
export type ClientPhase = { readonly status: 'ready' } | PublicView;

export type GuessRejectionCode =
  | 'EMPTY_GUESS'
  | 'NOT_A_NUMBER'
  | 'NOT_INTEGER'
  | 'OUT_OF_RANGE'
  | 'DUPLICATE_GUESS';

export type RejectionCode =
  | GuessRejectionCode
  | 'GAME_OVER'
  | 'UNKNOWN_HINT'
  | 'HINT_ALREADY_USED';

export type Decision =
  | { readonly accepted: true; readonly round: Round; readonly message: string }
  | {
      readonly accepted: false;
      readonly round: Round;
      readonly code: RejectionCode;
      readonly message: string;
    };

/** Codes the HTTP layer can return in addition to game rejections. */
export type ApiErrorCode =
  | RejectionCode
  | 'MALFORMED_REQUEST'
  | 'SESSION_NOT_FOUND'
  | 'NOT_FOUND'
  | 'INTERNAL_ERROR'
  | 'INVALID_USERNAME'
  | 'PLAYER_REQUIRED'
  | 'PLAYER_NOT_FOUND'
  | 'DATABASE_UNAVAILABLE';

// ---------------------------------------------------------------------------
// Players and game history (stored in SQLite on the server)
// ---------------------------------------------------------------------------

/** A username is a display name, not a credential: anyone who types it sees its history. */
export interface Player {
  readonly id: string;
  readonly username: string;
  readonly createdAt: string;
}

export type GameResult = 'win' | 'loss';

/** One completed game. Only finished games are stored, so the secret is always safe to show. */
export interface GameRecord {
  readonly gameId: string;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly result: GameResult;
  readonly secret: number;
  readonly attemptsUsed: number;
  readonly guesses: readonly number[];
  readonly hintsUsed: number;
  /** Worked out from the stored game, never stored (see points.ts). */
  readonly points: number;
}

export interface HistoryStats {
  readonly gamesPlayed: number;
  readonly wins: number;
  readonly losses: number;
  /** Rounded to one decimal place; null when no games have been played. */
  readonly winPercentage: number | null;
  /** Points over every finished game, not just the ones listed. */
  readonly totalPoints: number;
  /** Wins in a row, counting back from the newest game. */
  readonly currentStreak: number;
  /** Longest run of wins across all games. */
  readonly bestStreak: number;
}

export interface PlayerHistory {
  readonly player: Player;
  readonly stats: HistoryStats;
  /** Most recent first, limited to the latest games. */
  readonly games: readonly GameRecord[];
}

/** Every JSON API response from /api/games uses this envelope. */
export interface ApiEnvelope {
  readonly accepted: boolean;
  readonly sessionId: string | null;
  readonly state: PublicView | null;
  readonly message: string;
  readonly code?: ApiErrorCode;
  /** The ID of the request that produced this answer (also in the X-Request-Id header). */
  readonly requestId?: string;
}

export type GameAction = 'start' | 'guess' | 'hint' | 'restart';

export interface GameEvent {
  readonly runId: string;
  readonly sequence: number;
  readonly timestamp: string;
  readonly action: GameAction;
  /** Sanitised copy of the submitted input; never the secret. */
  readonly input: string | null;
  readonly accepted: boolean;
  readonly code: RejectionCode | null;
  readonly before: PublicView | null;
  readonly after: PublicView;
  /** For `restart`, the run ID of the round that replaced this one. */
  readonly nextRunId?: string;
  /** The ID of the HTTP request that caused this event, so it can be found in the server log. */
  readonly requestId?: string;
}
