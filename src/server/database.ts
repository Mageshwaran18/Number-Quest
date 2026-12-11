// SQLite connection and schema migrations, using Node's built-in node:sqlite
// module (no npm dependency, no native build step).
//
// Migrations are plain SQL, applied in order at startup. Each one runs in its
// own transaction together with the row that records it in schema_migrations,
// so a failed migration leaves the database exactly as it was.

import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export interface Migration {
  readonly version: number;
  readonly name: string;
  readonly sql: string;
}

export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: 'create players and games',
    sql: `
      CREATE TABLE players (
        id           TEXT PRIMARY KEY,
        username     TEXT NOT NULL,
        username_key TEXT NOT NULL UNIQUE,
        created_at   TEXT NOT NULL
      );

      CREATE TABLE games (
        id            TEXT PRIMARY KEY,
        player_id     TEXT NOT NULL REFERENCES players(id) ON DELETE RESTRICT,
        started_at    TEXT NOT NULL,
        finished_at   TEXT NOT NULL,
        result        TEXT NOT NULL CHECK (result IN ('win', 'loss')),
        secret        INTEGER NOT NULL,
        attempts_used INTEGER NOT NULL CHECK (attempts_used >= 1),
        guesses       TEXT NOT NULL CHECK (json_valid(guesses) AND json_type(guesses) = 'array'),
        hints_used    INTEGER NOT NULL CHECK (hints_used BETWEEN 0 AND 3)
      );

      CREATE INDEX games_by_player ON games (player_id, finished_at DESC);
    `,
  },
];

/** Raised for any failure talking to the database; the HTTP layer maps it to 503. */
export class DatabaseError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'DatabaseError';
  }
}

/** Opens (creating if needed) the database file and brings its schema up to date. */
export function openDatabase(file: string, migrations: readonly Migration[] = MIGRATIONS): DatabaseSync {
  const inMemory = file === ':memory:';
  if (!inMemory) mkdirSync(dirname(file), { recursive: true });

  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA foreign_keys = ON');
    db.exec('PRAGMA busy_timeout = 5000');
    // WAL keeps readers working during writes and survives crashes well.
    if (!inMemory) db.exec('PRAGMA journal_mode = WAL');
    migrate(db, migrations);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

export function migrate(db: DatabaseSync, migrations: readonly Migration[] = MIGRATIONS): number[] {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version    INTEGER PRIMARY KEY,
      name       TEXT NOT NULL,
      applied_at TEXT NOT NULL
    )
  `);

  const row = db.prepare('SELECT MAX(version) AS version FROM schema_migrations').get() as { version: number | null };
  const current = row.version ?? 0;
  const latest = Math.max(0, ...migrations.map((m) => m.version));
  if (current > latest) {
    throw new DatabaseError(
      `Database schema is version ${current}, but this build only knows up to ${latest}. Use a newer build.`,
    );
  }

  const applied: number[] = [];
  for (const migration of [...migrations].sort((a, b) => a.version - b.version)) {
    if (migration.version <= current) continue;
    transaction(db, () => {
      db.exec(migration.sql);
      db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
        migration.version,
        migration.name,
        new Date().toISOString(),
      );
    });
    applied.push(migration.version);
  }
  return applied;
}

/**
 * Runs `work` inside BEGIN IMMEDIATE ... COMMIT, rolling back on any error.
 * IMMEDIATE takes the write lock up front, so check-then-write sequences
 * (such as "find or create a player") cannot interleave with another writer.
 */
export function transaction<T>(db: DatabaseSync, work: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // The original error matters more than a failed rollback.
    }
    throw error;
  }
}
