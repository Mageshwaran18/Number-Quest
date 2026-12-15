// Players and completed-game history, stored in SQLite.
//
// Every query uses `?` placeholders; no user input is ever concatenated into
// SQL. Any database failure is rethrown as DatabaseError so the HTTP layer can
// answer 503 without leaking driver details.

import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { GameRecord, GameResult, HistoryStats, Player, PlayerHistory } from '../shared/models.js';
import { computeStreaks, scoreGame } from '../shared/points.js';
import { usernameKey, validateUsername } from '../shared/username.js';
import { DatabaseError, transaction } from './database.js';

export const HISTORY_LIMIT = 50;

/** Everything needed to store one finished game. */
export interface CompletedGame {
  readonly gameId: string;
  readonly playerId: string;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly result: GameResult;
  readonly secret: number;
  readonly guesses: readonly number[];
  readonly hintsUsed: number;
}

/** What GameService needs from the history store; lets tests swap in a failing double. */
export interface GameRecorder {
  getPlayer(id: string): Player | undefined;
  recordCompletedGame(game: CompletedGame): { inserted: boolean };
}

export class InvalidUsernameError extends Error {}

interface PlayerRow {
  id: string;
  username: string;
  created_at: string;
}

interface GameRow {
  id: string;
  started_at: string;
  finished_at: string;
  result: GameResult;
  secret: number;
  attempts_used: number;
  guesses: string;
  hints_used: number;
}

export class HistoryStore implements GameRecorder {
  constructor(
    private readonly db: DatabaseSync,
    private readonly clock: () => Date = () => new Date(),
    private readonly idGenerator: () => string = randomUUID,
  ) {}

  /**
   * Returns the player with this name, creating one if needed. Names match
   * case-insensitively; the first spelling used is the one displayed.
   */
  findOrCreatePlayer(rawUsername: unknown): { player: Player; created: boolean } {
    const checked = validateUsername(rawUsername);
    if (!checked.ok) throw new InvalidUsernameError(checked.message);

    return this.guard(() =>
      transaction(this.db, () => {
        const inserted = this.db
          .prepare(
            `INSERT INTO players (id, username, username_key, created_at)
             VALUES (?, ?, ?, ?)
             ON CONFLICT (username_key) DO NOTHING`,
          )
          .run(this.idGenerator(), checked.username, checked.key, this.clock().toISOString());
        const row = this.db
          .prepare('SELECT id, username, created_at FROM players WHERE username_key = ?')
          .get(checked.key) as PlayerRow | undefined;
        if (!row) throw new DatabaseError('Player row missing after insert.');
        return { player: toPlayer(row), created: inserted.changes === 1 };
      }),
    );
  }

  findPlayerByUsername(rawUsername: unknown): Player | undefined {
    const checked = validateUsername(rawUsername);
    if (!checked.ok) throw new InvalidUsernameError(checked.message);
    return this.guard(() => {
      const row = this.db
        .prepare('SELECT id, username, created_at FROM players WHERE username_key = ?')
        .get(usernameKey(checked.username)) as PlayerRow | undefined;
      return row ? toPlayer(row) : undefined;
    });
  }

  getPlayer(id: string): Player | undefined {
    return this.guard(() => {
      const row = this.db.prepare('SELECT id, username, created_at FROM players WHERE id = ?').get(id) as
        | PlayerRow
        | undefined;
      return row ? toPlayer(row) : undefined;
    });
  }

  /**
   * Stores a finished game once. The game ID is the primary key, so a
   * repeated call (for example a retried request) is ignored and reports
   * `inserted: false` instead of creating a duplicate row.
   */
  recordCompletedGame(game: CompletedGame): { inserted: boolean } {
    assertValidGame(game);
    return this.guard(() =>
      transaction(this.db, () => {
        const result = this.db
          .prepare(
            `INSERT INTO games
               (id, player_id, started_at, finished_at, result, secret, attempts_used, guesses, hints_used)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT (id) DO NOTHING`,
          )
          .run(
            game.gameId,
            game.playerId,
            game.startedAt,
            game.finishedAt,
            game.result,
            game.secret,
            game.guesses.length,
            JSON.stringify(game.guesses),
            game.hintsUsed,
          );
        return { inserted: result.changes === 1 };
      }),
    );
  }

  getHistory(playerId: string, limit = HISTORY_LIMIT): PlayerHistory | undefined {
    return this.guard(() => {
      const player = this.getPlayer(playerId);
      if (!player) return undefined;

      // Every game is read (newest first) because points and streaks are worked
      // out from the stored rows rather than kept in a column. Only the latest
      // `limit` games are sent back as a list. Two games can finish in the same
      // millisecond; the one stored later (the higher rowid) is the newer one.
      const rows = this.db
        .prepare(
          `SELECT id, started_at, finished_at, result, secret, attempts_used, guesses, hints_used
           FROM games WHERE player_id = ?
           ORDER BY finished_at DESC, rowid DESC`,
        )
        .all(playerId) as unknown as GameRow[];

      const games = rows.map(toGameRecord);
      const wins = games.filter((g) => g.result === 'win').length;
      const streaks = computeStreaks(games.map((g) => g.result));
      const stats: HistoryStats = {
        gamesPlayed: games.length,
        wins,
        losses: games.length - wins,
        winPercentage: games.length === 0 ? null : Math.round((wins / games.length) * 1000) / 10,
        totalPoints: games.reduce((sum, g) => sum + g.points, 0),
        currentStreak: streaks.current,
        bestStreak: streaks.best,
      };
      return { player, stats, games: games.slice(0, limit) };
    });
  }

  /** Runs a database operation, turning driver errors into DatabaseError. */
  private guard<T>(work: () => T): T {
    try {
      return work();
    } catch (error) {
      if (error instanceof DatabaseError || error instanceof InvalidUsernameError) throw error;
      throw new DatabaseError('The game history database is unavailable.', { cause: error });
    }
  }
}

function toPlayer(row: PlayerRow): Player {
  return { id: row.id, username: row.username, createdAt: row.created_at };
}

function toGameRecord(row: GameRow): GameRecord {
  const facts = {
    result: row.result,
    secret: row.secret,
    attemptsUsed: row.attempts_used,
    guesses: JSON.parse(row.guesses) as number[],
    hintsUsed: row.hints_used,
  };
  return {
    gameId: row.id,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    ...facts,
    points: scoreGame(facts).total,
  };
}

/** Second line of defence behind the table CHECK constraints. */
function assertValidGame(game: CompletedGame): void {
  const ints = [game.secret, game.hintsUsed, ...game.guesses];
  const problems = [
    !ints.every(Number.isInteger) && 'non-integer value',
    game.result !== 'win' && game.result !== 'loss' && 'unknown result',
    game.guesses.length === 0 && 'no guesses',
    (game.hintsUsed < 0 || game.hintsUsed > 3) && 'hint count out of range',
    !game.gameId && 'missing game ID',
    !game.playerId && 'missing player ID',
  ].filter(Boolean);
  if (problems.length > 0) {
    throw new DatabaseError(`Refusing to store an invalid game record: ${problems.join(', ')}.`);
  }
}
