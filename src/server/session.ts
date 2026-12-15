// Session boundary: the only place randomness enters the game. It creates
// rounds, stores private state, applies pure rules, and emits telemetry.

import { randomInt, randomUUID } from 'node:crypto';
import type { GameAction, GameConfig, GameEvent, PublicView, RejectionCode, Round } from '../shared/models.js';
import { applyGuess, applyHint, createRound, DEFAULT_CONFIG, toPublicView } from '../shared/rules.js';
import type { GameRecorder } from './history.js';
import type { SessionRepository, StoredSession } from './repository.js';
import { sanitiseInput, Telemetry } from './telemetry.js';

/** Returns an integer in [min, max]. Injected so tests can fix the secret. */
export type SecretProvider = (min: number, max: number) => number;

export const randomSecretProvider: SecretProvider = (min, max) => randomInt(min, max + 1);

export const fixedSecretProvider =
  (secret: number): SecretProvider =>
  () =>
    secret;

/** Returns each value in turn, then repeats the last one. */
export function sequenceSecretProvider(values: readonly number[]): SecretProvider {
  let index = 0;
  return () => {
    const value = values[Math.min(index, values.length - 1)];
    index++;
    if (value === undefined) throw new Error('sequenceSecretProvider needs at least one value');
    return value;
  };
}

export interface ActionResult {
  readonly accepted: boolean;
  readonly code: RejectionCode | null;
  readonly message: string;
  readonly sessionId: string;
  readonly view: PublicView;
}

export interface GameServiceOptions {
  readonly repository: SessionRepository;
  readonly telemetry: Telemetry;
  readonly secretProvider?: SecretProvider;
  readonly config?: GameConfig;
  readonly idGenerator?: () => string;
  readonly clock?: () => Date;
  /**
   * Player and history store. When present (as it always is in the running
   * server), every round must belong to a player and each finished round is
   * recorded. Pure gameplay tests can leave it out.
   */
  readonly history?: GameRecorder;
}

/** A request the service refuses before any game state exists (mapped to 400/404 by the HTTP layer). */
export class PlayerError extends Error {
  constructor(
    readonly code: 'PLAYER_REQUIRED' | 'PLAYER_NOT_FOUND',
    message: string,
  ) {
    super(message);
  }
}

export class GameService {
  readonly config: GameConfig;
  private readonly repository: SessionRepository;
  private readonly telemetry: Telemetry;
  private readonly secretProvider: SecretProvider;
  private readonly idGenerator: () => string;
  private readonly clock: () => Date;
  private readonly history: GameRecorder | undefined;

  constructor(options: GameServiceOptions) {
    this.repository = options.repository;
    this.telemetry = options.telemetry;
    this.secretProvider = options.secretProvider ?? randomSecretProvider;
    this.config = options.config ?? DEFAULT_CONFIG;
    this.idGenerator = options.idGenerator ?? randomUUID;
    this.clock = options.clock ?? (() => new Date());
    this.history = options.history;
  }

  start(playerId?: string, requestId?: string): ActionResult {
    if (this.history) {
      if (!playerId) throw new PlayerError('PLAYER_REQUIRED', 'Enter your name before starting a game.');
      if (!this.history.getPlayer(playerId)) {
        throw new PlayerError('PLAYER_NOT_FOUND', 'That player could not be found. Enter your name again.');
      }
    }

    const secret = this.secretProvider(this.config.min, this.config.max);
    // createRound rejects a provider that returns something out of range.
    const round = createRound(secret, this.config);
    const session: StoredSession = {
      id: this.idGenerator(),
      createdAt: this.clock().toISOString(),
      sequence: 0,
      round,
      ...(playerId ? { playerId } : {}),
    };
    const view = toPublicView(round);
    const stored = this.record(session, round, 'start', null, true, null, null, view, undefined, requestId);
    return {
      accepted: true,
      code: null,
      message: `New round started. Guess a number from ${this.config.min} to ${this.config.max}.`,
      sessionId: stored.id,
      view,
    };
  }

  view(id: string): PublicView | undefined {
    const session = this.repository.get(id);
    return session ? toPublicView(session.round) : undefined;
  }

  guess(id: string, raw: unknown, requestId?: string): ActionResult | undefined {
    return this.act(id, 'guess', raw, (round) => applyGuess(round, raw), requestId);
  }

  hint(id: string, type: unknown, requestId?: string): ActionResult | undefined {
    return this.act(id, 'hint', type, (round) => applyHint(round, type), requestId);
  }

  /**
   * Restart issues a new session ID (each round is its own run in telemetry).
   * Restarting an already-replaced session returns its replacement, so a
   * double-clicked Play Again does not spawn two rounds.
   */
  restart(id: string, requestId?: string): ActionResult | undefined {
    const old = this.repository.get(id);
    if (!old) return undefined;

    if (old.replacedBy) {
      const replacement = this.repository.get(old.replacedBy);
      if (replacement) {
        return {
          accepted: true,
          code: null,
          message: 'New round started.',
          sessionId: replacement.id,
          view: toPublicView(replacement.round),
        };
      }
    }

    // The new round belongs to the same player as the old one.
    const next = this.start(old.playerId, requestId);
    const before = toPublicView(old.round);
    this.record({ ...old, replacedBy: next.sessionId }, old.round, 'restart', null, true, null, before, before, next.sessionId, requestId);
    return { ...next, message: 'New round started. Good luck!' };
  }

  private act(
    id: string,
    action: GameAction,
    raw: unknown,
    rule: (round: Round) => ReturnType<typeof applyGuess>,
    requestId?: string,
  ): ActionResult | undefined {
    const session = this.repository.get(id);
    if (!session) return undefined;

    const before = toPublicView(session.round);
    const decision = rule(session.round);
    const after = toPublicView(decision.round);
    const code = decision.accepted ? null : decision.code;

    // A round that just finished is written to the history database *before*
    // the session is saved. If that write fails, the DatabaseError propagates,
    // the session keeps its previous state, and the player can simply retry the
    // guess. If the session save fails after a successful history write, the
    // retry is harmless because the history insert ignores duplicate game IDs.
    if (session.round.status === 'playing' && decision.round.status !== 'playing') {
      this.recordFinishedRound(session, decision.round);
    }

    // Rejected decisions return the original round object, so storing it is a no-op for game state.
    this.record(session, decision.round, action, raw, decision.accepted, code, before, after, undefined, requestId);

    return { accepted: decision.accepted, code, message: decision.message, sessionId: id, view: after };
  }

  private recordFinishedRound(session: StoredSession, round: Round): void {
    if (!this.history || !session.playerId) return; // rounds created without a player are not recorded
    if (!this.history.getPlayer(session.playerId)) {
      // The history database no longer has this player (it was replaced while the round was open). The game
      // cannot be recorded and trying again cannot change that, so the answer is "enter your name again",
      // not "try again".
      throw new PlayerError('PLAYER_NOT_FOUND', 'That player could not be found. Enter your name again.');
    }
    this.history.recordCompletedGame({
      gameId: session.id,
      playerId: session.playerId,
      startedAt: session.createdAt,
      finishedAt: this.clock().toISOString(),
      result: round.status === 'won' ? 'win' : 'loss',
      secret: round.secret,
      guesses: round.guesses.map((g) => g.value),
      hintsUsed: round.hints.length,
    });
  }

  /** Persists the new state first, then emits telemetry, so collectors cannot affect the outcome. */
  private record(
    session: StoredSession,
    round: Round,
    action: GameAction,
    raw: unknown,
    accepted: boolean,
    code: RejectionCode | null,
    before: PublicView | null,
    after: PublicView,
    nextRunId?: string,
    requestId?: string,
  ): StoredSession {
    const sequence = session.sequence + 1;
    const updated: StoredSession = { ...session, round, sequence };
    this.repository.save(updated);

    const event: GameEvent = {
      runId: session.id,
      sequence,
      timestamp: this.clock().toISOString(),
      action,
      input: sanitiseInput(raw),
      accepted,
      code,
      before,
      after,
      ...(nextRunId ? { nextRunId } : {}),
      ...(requestId ? { requestId } : {}),
    };
    this.telemetry.emit(event);
    return updated;
  }
}
