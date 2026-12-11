// SQLite layer: migrations, players, completed-game records, statistics,
// persistence across reopen, and database failures.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { DatabaseError, MIGRATIONS, migrate, openDatabase } from '../../src/server/database.js';
import { type CompletedGame, HistoryStore, InvalidUsernameError } from '../../src/server/history.js';
import { validateUsername } from '../../src/shared/username.js';
import { cases, show } from './cases.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const open: DatabaseSync[] = [];
const dirs: string[] = [];
afterEach(() => {
  for (const db of open.splice(0)) {
    try {
      db.close();
    } catch {
      /* already closed by the test */
    }
  }
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function memoryDb() {
  const db = openDatabase(':memory:');
  open.push(db);
  return db;
}

function tempDbFile() {
  const dir = mkdtempSync(join(tmpdir(), 'nq-db-'));
  dirs.push(dir);
  return join(dir, 'number-quest.db');
}

/** A clock that advances one minute per call, so ordering is deterministic. */
function steppingClock(start = '2026-12-11T09:00:00.000Z') {
  let t = Date.parse(start);
  return () => {
    const d = new Date(t);
    t += 60_000;
    return d;
  };
}

function game(overrides: Partial<CompletedGame> & Pick<CompletedGame, 'gameId' | 'playerId'>): CompletedGame {
  return {
    startedAt: '2026-12-11T10:00:00.000Z',
    finishedAt: '2026-12-11T10:05:00.000Z',
    result: 'win',
    secret: 14,
    guesses: [10, 16, 14],
    hintsUsed: 2,
    ...overrides,
  };
}

const tableNames = (db: DatabaseSync) =>
  (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[]).map(
    (r) => r.name,
  );

describe('migrations', () => {
  it('create the schema on a fresh database and record the version', () => {
    const db = memoryDb();
    expect(tableNames(db)).toEqual(['games', 'players', 'schema_migrations']);
    expect(db.prepare('SELECT version, name FROM schema_migrations').all()).toEqual([
      { version: 1, name: 'create players and games' },
    ]);
  });

  it('are not applied twice', () => {
    const db = memoryDb();
    expect(migrate(db)).toEqual([]);
    expect((db.prepare('SELECT COUNT(*) AS n FROM schema_migrations').get() as { n: number }).n).toBe(1);
  });

  it('roll back completely when a migration fails', () => {
    const db = memoryDb();
    const broken = [
      ...MIGRATIONS,
      { version: 2, name: 'broken', sql: 'CREATE TABLE half_done (x INTEGER); THIS IS NOT SQL;' },
    ];
    expect(() => migrate(db, broken)).toThrow();
    expect(tableNames(db)).not.toContain('half_done');
    expect((db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get() as { v: number }).v).toBe(1);
  });

  it('refuse a database created by a newer build', () => {
    const file = tempDbFile();
    const db = openDatabase(file, [...MIGRATIONS, { version: 2, name: 'future', sql: 'CREATE TABLE future (x)' }]);
    db.close();
    expect(() => openDatabase(file)).toThrow(/schema is version 2/);
  });

  it('enforce foreign keys and CHECK constraints', () => {
    const db = memoryDb();
    const insert = db.prepare(
      `INSERT INTO games (id, player_id, started_at, finished_at, result, secret, attempts_used, guesses, hints_used)
       VALUES (?, ?, 'a', 'b', ?, 1, 1, ?, 0)`,
    );
    expect(() => insert.run('g1', 'no-such-player', 'win', '[1]')).toThrow(/FOREIGN KEY/);
    db.prepare("INSERT INTO players VALUES ('p1', 'Alice', 'alice', 'now')").run();
    expect(() => insert.run('g2', 'p1', 'draw', '[1]')).toThrow(/CHECK/);
    expect(() => insert.run('g3', 'p1', 'win', 'not json')).toThrow(/CHECK/);
    expect(() => insert.run('g4', 'p1', 'win', '{"a":1}')).toThrow(/CHECK/);
  });
});

describe('validateUsername', () => {
  cases<[unknown, string]>(
    [
      ['Alice', 'Alice'],
      ['  Alice  ', 'Alice'],
      ['Ana   Maria', 'Ana Maria'],
      ['José', 'José'],
      ['José', 'José'], // combining accent normalises to the composed form
      ["O'Brien", "O'Brien"],
      ['player_1', 'player_1'],
      ['Mary-Jane', 'Mary-Jane'],
      ['李雷', '李雷'],
      ['ab', 'ab'],
      ['a'.repeat(20), 'a'.repeat(20)],
    ],
    (raw, expected) => `accepts ${show(raw)} as ${show(expected)}`,
    (raw, expected) => {
      expect(validateUsername(raw)).toMatchObject({ ok: true, username: expected });
    },
  );

  cases<[unknown]>(
    [[''], ['   '], ['a'], ['a'.repeat(21)], ['Bob!'], ['<script>'], ['-bob'], ['bob-'], ['bad\u0000name'], ["Robert'); DROP TABLE players;--"], [42], [null], [{ name: 'x' }]],
    (raw) => `rejects ${show(raw)}`,
    (raw) => {
      const result = validateUsername(raw);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.message.length).toBeGreaterThan(0);
    },
  );

  it('matches names case-insensitively through the key', () => {
    const a = validateUsername('Alice');
    const b = validateUsername('ALICE');
    expect(a.ok && b.ok && a.key === b.key).toBe(true);
  });
});

describe('HistoryStore players', () => {
  it('creates a player once and returns the same player for the same name in any case', () => {
    const store = new HistoryStore(memoryDb());
    const first = store.findOrCreatePlayer('Alice');
    expect(first.created).toBe(true);
    expect(first.player.id).toMatch(UUID);
    expect(first.player.username).toBe('Alice');

    const again = store.findOrCreatePlayer('  alice ');
    expect(again.created).toBe(false);
    expect(again.player).toEqual(first.player); // first spelling is kept for display

    const other = store.findOrCreatePlayer('Bob');
    expect(other.player.id).not.toBe(first.player.id);
  });

  it('stores names containing quotes exactly (parameterised queries)', () => {
    const store = new HistoryStore(memoryDb());
    const { player } = store.findOrCreatePlayer("O'Brien");
    expect(store.getPlayer(player.id)?.username).toBe("O'Brien");
    expect(store.findPlayerByUsername("o'brien")?.id).toBe(player.id);
  });

  it('rejects invalid names before touching the database', () => {
    const store = new HistoryStore(memoryDb());
    expect(() => store.findOrCreatePlayer("Robert'); DROP TABLE players;--")).toThrow(InvalidUsernameError);
    expect(() => store.findPlayerByUsername('')).toThrow(InvalidUsernameError);
  });

  it('returns undefined for unknown players', () => {
    const store = new HistoryStore(memoryDb());
    expect(store.getPlayer('00000000-0000-4000-8000-000000000000')).toBeUndefined();
    expect(store.findPlayerByUsername('Nobody')).toBeUndefined();
    expect(store.getHistory('00000000-0000-4000-8000-000000000000')).toBeUndefined();
  });
});

describe('HistoryStore games', () => {
  it('stores and returns every field of a completed game', () => {
    const store = new HistoryStore(memoryDb());
    const { player } = store.findOrCreatePlayer('Alice');
    expect(store.recordCompletedGame(game({ gameId: 'g1', playerId: player.id }))).toEqual({ inserted: true });

    expect(store.getHistory(player.id)).toEqual({
      player,
      stats: { gamesPlayed: 1, wins: 1, losses: 0, winPercentage: 100 },
      games: [
        {
          gameId: 'g1',
          startedAt: '2026-12-11T10:00:00.000Z',
          finishedAt: '2026-12-11T10:05:00.000Z',
          result: 'win',
          secret: 14,
          attemptsUsed: 3,
          guesses: [10, 16, 14],
          hintsUsed: 2,
        },
      ],
    });
  });

  it('ignores a duplicate submission of the same game', () => {
    const db = memoryDb();
    const store = new HistoryStore(db);
    const { player } = store.findOrCreatePlayer('Alice');
    const record = game({ gameId: 'g1', playerId: player.id });
    expect(store.recordCompletedGame(record).inserted).toBe(true);
    expect(store.recordCompletedGame(record).inserted).toBe(false);
    expect(store.recordCompletedGame({ ...record, result: 'loss' }).inserted).toBe(false); // first write wins
    expect((db.prepare('SELECT COUNT(*) AS n FROM games').get() as { n: number }).n).toBe(1);
    expect(store.getHistory(player.id)?.games[0]?.result).toBe('win');
  });

  it('computes totals and win percentage, newest first', () => {
    const store = new HistoryStore(memoryDb());
    const { player } = store.findOrCreatePlayer('Alice');
    store.recordCompletedGame(game({ gameId: 'a', playerId: player.id, finishedAt: '2026-12-11T10:00:00.000Z' }));
    store.recordCompletedGame(game({ gameId: 'b', playerId: player.id, finishedAt: '2026-12-11T11:00:00.000Z', result: 'loss', guesses: [1, 2, 3, 4, 5], secret: 9 }));
    store.recordCompletedGame(game({ gameId: 'c', playerId: player.id, finishedAt: '2026-12-11T12:00:00.000Z' }));

    const history = store.getHistory(player.id)!;
    expect(history.stats).toEqual({ gamesPlayed: 3, wins: 2, losses: 1, winPercentage: 66.7 });
    expect(history.games.map((g) => g.gameId)).toEqual(['c', 'b', 'a']);
    expect(history.games[1]).toMatchObject({ result: 'loss', attemptsUsed: 5, secret: 9 });
  });

  it('reports a null win percentage before any games and keeps players separate', () => {
    const store = new HistoryStore(memoryDb());
    const alice = store.findOrCreatePlayer('Alice').player;
    const bob = store.findOrCreatePlayer('Bob').player;
    store.recordCompletedGame(game({ gameId: 'g1', playerId: alice.id }));
    expect(store.getHistory(bob.id)?.stats).toEqual({ gamesPlayed: 0, wins: 0, losses: 0, winPercentage: null });
    expect(store.getHistory(bob.id)?.games).toEqual([]);
  });

  it('limits the listed games but not the totals', () => {
    const store = new HistoryStore(memoryDb());
    const { player } = store.findOrCreatePlayer('Alice');
    for (let i = 0; i < 5; i++) {
      store.recordCompletedGame(game({ gameId: `g${i}`, playerId: player.id, finishedAt: `2026-12-11T1${i}:00:00.000Z` }));
    }
    const history = store.getHistory(player.id, 2)!;
    expect(history.stats.gamesPlayed).toBe(5);
    expect(history.games.map((g) => g.gameId)).toEqual(['g4', 'g3']);
  });

  it('refuses invalid records and games for unknown players', () => {
    const store = new HistoryStore(memoryDb());
    const { player } = store.findOrCreatePlayer('Alice');
    expect(() => store.recordCompletedGame(game({ gameId: 'x', playerId: player.id, guesses: [] }))).toThrow(DatabaseError);
    expect(() => store.recordCompletedGame(game({ gameId: 'x', playerId: player.id, hintsUsed: 4 }))).toThrow(DatabaseError);
    expect(() => store.recordCompletedGame(game({ gameId: 'x', playerId: player.id, guesses: [1.5] }))).toThrow(DatabaseError);
    expect(() => store.recordCompletedGame(game({ gameId: 'x', playerId: 'missing' }))).toThrow(DatabaseError);
    expect(store.getHistory(player.id)?.stats.gamesPlayed).toBe(0);
  });

  it('turns driver failures into DatabaseError', () => {
    const db = memoryDb();
    const store = new HistoryStore(db);
    db.close();
    expect(() => store.findOrCreatePlayer('Alice')).toThrow(DatabaseError);
    expect(() => store.getHistory('p')).toThrow(DatabaseError);
    expect(() => store.recordCompletedGame(game({ gameId: 'g', playerId: 'p' }))).toThrow(DatabaseError);
  });
});

describe('persistence', () => {
  it('players and history survive closing and reopening the database file', () => {
    const file = tempDbFile();
    const first = openDatabase(file);
    const store = new HistoryStore(first, steppingClock());
    const { player } = store.findOrCreatePlayer('Alice');
    store.recordCompletedGame(game({ gameId: 'g1', playerId: player.id }));
    store.recordCompletedGame(game({ gameId: 'g2', playerId: player.id, result: 'loss', finishedAt: '2026-12-11T11:00:00.000Z' }));
    const before = store.getHistory(player.id);
    first.close();

    const second = openDatabase(file);
    open.push(second);
    const reopened = new HistoryStore(second);
    expect(reopened.getHistory(player.id)).toEqual(before);
    expect(reopened.findOrCreatePlayer('ALICE')).toEqual({ player, created: false });
  });
});
