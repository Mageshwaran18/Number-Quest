// GameService + HistoryStore + HTTP together: the finished round is recorded
// once, never while it is still active, and database failures leave the
// game state untouched.

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/server/app.js';
import { DatabaseError, openDatabase } from '../../src/server/database.js';
import { type CompletedGame, type GameRecorder, HistoryStore } from '../../src/server/history.js';
import { MemoryRepository, type StoredSession } from '../../src/server/repository.js';
import { fixedSecretProvider, GameService, PlayerError } from '../../src/server/session.js';
import { MemoryCollector, Telemetry } from '../../src/server/telemetry.js';

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const fn of cleanup.splice(0).reverse()) fn();
});

function memoryDb() {
  const db = openDatabase(':memory:');
  cleanup.push(() => {
    try {
      db.close();
    } catch {
      /* closed by the test */
    }
  });
  return db;
}

function setup(options: { db?: DatabaseSync; recorder?: GameRecorder; repository?: MemoryRepository; secret?: number } = {}) {
  const db = options.db ?? memoryDb();
  const store = new HistoryStore(db);
  const events = new MemoryCollector();
  const service = new GameService({
    repository: options.repository ?? new MemoryRepository(),
    telemetry: new Telemetry([events]),
    secretProvider: fixedSecretProvider(options.secret ?? 14),
    history: options.recorder ?? store,
  });
  return { db, store, service, events };
}

describe('GameService with history', () => {
  it('requires a known player to start a round', () => {
    const { service } = setup();
    expect(() => service.start()).toThrow(PlayerError);
    try {
      service.start('00000000-0000-4000-8000-000000000000');
    } catch (error) {
      expect((error as PlayerError).code).toBe('PLAYER_NOT_FOUND');
    }
  });

  it('records a win with the right details, and nothing while the round is active', () => {
    const { service, store } = setup();
    const { player } = store.findOrCreatePlayer('Alice');
    const { sessionId } = service.start(player.id);

    service.guess(sessionId, 10);
    service.guess(sessionId, 'abc'); // rejected: not a guess, not stored
    service.hint(sessionId, 'parity');
    service.guess(sessionId, 16);
    service.hint(sessionId, 'prime');
    expect(store.getHistory(player.id)?.stats.gamesPlayed).toBe(0); // active round: no row, no secret stored

    service.guess(sessionId, 14);
    const history = store.getHistory(player.id)!;
    // 50 base + 2 lives left x 20 + 1 unused hint x 10 = 100 points.
    expect(history.stats).toEqual({
      gamesPlayed: 1,
      wins: 1,
      losses: 0,
      winPercentage: 100,
      totalPoints: 100,
      currentStreak: 1,
      bestStreak: 1,
    });
    expect(history.games[0]).toMatchObject({
      gameId: sessionId,
      result: 'win',
      secret: 14,
      attemptsUsed: 3,
      guesses: [10, 16, 14],
      hintsUsed: 2,
      points: 100,
    });
  });

  it('records a loss', () => {
    const { service, store } = setup({ secret: 7 });
    const { player } = store.findOrCreatePlayer('Bob');
    const { sessionId } = service.start(player.id);
    for (const g of [1, 30, 2, 29, 8]) service.guess(sessionId, g);
    expect(store.getHistory(player.id)?.games[0]).toMatchObject({
      result: 'loss',
      secret: 7,
      attemptsUsed: 5,
      guesses: [1, 30, 2, 29, 8],
      hintsUsed: 0,
    });
  });

  it('does not record a game twice when guesses arrive after it ended', () => {
    const { service, store, db } = setup();
    const { player } = store.findOrCreatePlayer('Alice');
    const { sessionId } = service.start(player.id);
    service.guess(sessionId, 14);
    expect(service.guess(sessionId, 14)).toMatchObject({ accepted: false, code: 'GAME_OVER' });
    expect(service.guess(sessionId, 3)).toMatchObject({ accepted: false, code: 'GAME_OVER' });
    expect((db.prepare('SELECT COUNT(*) AS n FROM games').get() as { n: number }).n).toBe(1);
  });

  it('restart keeps the same player', () => {
    const { service, store } = setup();
    const { player } = store.findOrCreatePlayer('Alice');
    const first = service.start(player.id);
    service.guess(first.sessionId, 14);
    const next = service.restart(first.sessionId)!;
    service.guess(next.sessionId, 14);
    expect(store.getHistory(player.id)?.games.map((g) => g.gameId)).toEqual(
      expect.arrayContaining([first.sessionId, next.sessionId]),
    );
  });

  it('a database failure on the finishing guess leaves the round unchanged, and a retry records it once', () => {
    const { store } = setup();
    const { player } = store.findOrCreatePlayer('Alice');
    let failNext = true;
    const flaky: GameRecorder = {
      getPlayer: (id) => store.getPlayer(id),
      recordCompletedGame(game: CompletedGame) {
        if (failNext) {
          failNext = false;
          throw new DatabaseError('disk full');
        }
        return store.recordCompletedGame(game);
      },
    };
    const { service, events } = setup({ recorder: flaky, db: memoryDb() });
    const { sessionId } = service.start(player.id);
    service.guess(sessionId, 10);
    const before = service.view(sessionId);
    const eventsBefore = events.list(sessionId).length;

    expect(() => service.guess(sessionId, 14)).toThrow(DatabaseError);
    expect(service.view(sessionId)).toEqual(before); // still playing, attempt not spent
    expect(events.list(sessionId)).toHaveLength(eventsBefore); // nothing claimed to have happened

    expect(service.guess(sessionId, 14)?.view.status).toBe('won');
    expect(store.getHistory(player.id)?.stats.gamesPlayed).toBe(1);
  });

  it('answers PLAYER_NOT_FOUND, not "try again", when the database no longer has the player of the finishing round', () => {
    const { service, store, db } = setup();
    const { player } = store.findOrCreatePlayer('Alice');
    const { sessionId } = service.start(player.id);
    service.guess(sessionId, 10);

    db.exec('DELETE FROM players'); // as if the database had been replaced while the round was open

    let thrown: unknown;
    try {
      service.guess(sessionId, 14);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(PlayerError);
    expect((thrown as PlayerError).code).toBe('PLAYER_NOT_FOUND');
    expect(service.view(sessionId)?.status).toBe('playing'); // the round is untouched
    expect(service.guess(sessionId, 15)?.view.attemptsRemaining).toBe(3); // guesses that do not end the round still work
  });

  it('if saving the session fails after the history insert, the retry does not duplicate the record', () => {
    class FailOnce extends MemoryRepository {
      armed = false;
      override save(session: StoredSession) {
        if (this.armed) {
          this.armed = false;
          throw new Error('sessions file not writable');
        }
        super.save(session);
      }
    }
    const repository = new FailOnce();
    const { service, store, db } = setup({ repository });
    const { player } = store.findOrCreatePlayer('Alice');
    const { sessionId } = service.start(player.id);

    repository.armed = true;
    expect(() => service.guess(sessionId, 14)).toThrow('sessions file not writable');
    expect(service.view(sessionId)?.status).toBe('playing');

    expect(service.guess(sessionId, 14)?.view.status).toBe('won');
    expect((db.prepare('SELECT COUNT(*) AS n FROM games').get() as { n: number }).n).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

async function serve(db: DatabaseSync, secret = 14) {
  const store = new HistoryStore(db);
  const events = new MemoryCollector();
  const service = new GameService({
    repository: new MemoryRepository(),
    telemetry: new Telemetry([events]),
    secretProvider: fixedSecretProvider(secret),
    history: store,
  });
  const handler = createApp({ service, events, history: store, publicDir: resolve('public'), distDir: resolve('dist') });
  const server: Server = createServer((req, res) => void handler(req, res));
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  cleanup.push(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  async function call(path: string, body?: unknown, method?: string) {
    const res = await fetch(`${base}${path}`, {
      method: method ?? (body === undefined ? 'GET' : 'POST'),
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, text, json: JSON.parse(text) };
  }
  return { call, store };
}

describe('players and history over HTTP', () => {
  it('creates a player, then recognises the returning player', async () => {
    const { call } = await serve(memoryDb());
    const created = await call('/api/players', { username: 'Alice' });
    expect(created.status).toBe(201);
    expect(created.json).toMatchObject({ returning: false, player: { username: 'Alice' } });

    const again = await call('/api/players', { username: 'alice' });
    expect(again.status).toBe(200);
    expect(again.json).toEqual({ returning: true, player: created.json.player });

    const found = await call(`/api/players?username=${encodeURIComponent('ALICE')}`);
    expect(found.json.player).toEqual(created.json.player);
    expect((await call('/api/players?username=Nobody')).json.code).toBe('PLAYER_NOT_FOUND');
  });

  it('validates usernames and request shapes', async () => {
    const { call } = await serve(memoryDb());
    for (const username of ['', 'a', 'Bob!', "x'); DROP TABLE players;--", 12]) {
      const r = await call('/api/players', { username });
      expect(r.status, String(username)).toBe(400);
      expect(r.json.code).toBe('INVALID_USERNAME');
    }
    expect((await call('/api/players', {})).json.code).toBe('MALFORMED_REQUEST');
    expect((await call('/api/players/not-a-uuid/history')).status).toBe(400);
    expect((await call('/api/players/00000000-0000-4000-8000-000000000000/history')).status).toBe(404);
  });

  it('requires a valid player to start a game', async () => {
    const { call } = await serve(memoryDb());
    const noPlayer = await call('/api/games', undefined, 'POST');
    expect(noPlayer).toMatchObject({ status: 400, json: { code: 'PLAYER_REQUIRED' } });
    expect((await call('/api/games', { playerId: 7 })).json.code).toBe('MALFORMED_REQUEST');
    expect((await call('/api/games', { playerId: '00000000-0000-4000-8000-000000000000' })).status).toBe(404);
  });

  it('a full game appears in history with its secret only after it ends', async () => {
    const { call } = await serve(memoryDb());
    const { player } = (await call('/api/players', { username: 'Alice' })).json;
    const { sessionId } = (await call('/api/games', { playerId: player.id })).json;
    await call(`/api/games/${sessionId}/guesses`, { guess: 10 });

    const during = await call(`/api/players/${player.id}/history`);
    expect(during.json.games).toEqual([]);
    expect(during.text).not.toContain('"secret"');

    await call(`/api/games/${sessionId}/guesses`, { guess: 14 });
    const after = await call(`/api/players/${player.id}/history`);
    // 50 base + 3 lives left x 20 + 3 unused hints x 10 = 140 points.
    expect(after.json.stats).toEqual({
      gamesPlayed: 1,
      wins: 1,
      losses: 0,
      winPercentage: 100,
      totalPoints: 140,
      currentStreak: 1,
      bestStreak: 1,
    });
    expect(after.json.games[0]).toMatchObject({
      gameId: sessionId,
      secret: 14,
      guesses: [10, 14],
      attemptsUsed: 2,
      points: 140,
    });
  });

  it('answers 503 when the database is down and keeps the round playable', async () => {
    const db = memoryDb();
    const { call } = await serve(db);
    const { player } = (await call('/api/players', { username: 'Alice' })).json;
    const { sessionId } = (await call('/api/games', { playerId: player.id })).json;
    db.close();

    const players = await call('/api/players', { username: 'Bob' });
    expect(players).toMatchObject({ status: 503, json: { code: 'DATABASE_UNAVAILABLE' } });

    // A non-finishing guess does not touch the database and still works.
    expect((await call(`/api/games/${sessionId}/guesses`, { guess: 10 })).status).toBe(200);
    // The finishing guess cannot be recorded, so it is refused and nothing changes.
    const finishing = await call(`/api/games/${sessionId}/guesses`, { guess: 14 });
    expect(finishing.status).toBe(503);
    const state = (await call(`/api/games/${sessionId}`)).json.state;
    expect(state).toMatchObject({ status: 'playing', attemptsRemaining: 4 });
    expect(JSON.stringify(state)).not.toContain('"secret"');
  });

  it('answers 404 PLAYER_NOT_FOUND to the finishing guess after the player was removed from the database', async () => {
    const db = memoryDb();
    const { call } = await serve(db);
    const { player } = (await call('/api/players', { username: 'Alice' })).json;
    const { sessionId } = (await call('/api/games', { playerId: player.id })).json;
    await call(`/api/games/${sessionId}/guesses`, { guess: 10 });
    db.exec('DELETE FROM players'); // the database was replaced while the round was open

    const finishing = await call(`/api/games/${sessionId}/guesses`, { guess: 14 });
    expect(finishing).toMatchObject({ status: 404, json: { accepted: false, code: 'PLAYER_NOT_FOUND' } });
    expect(finishing.json.message).toMatch(/Enter your name again/);
    expect((await call(`/api/games/${sessionId}`)).json.state).toMatchObject({ status: 'playing', attemptsRemaining: 4 });
  });

  it('history is still there after the server restarts on the same database file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'nq-http-db-'));
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, 'number-quest.db');

    const firstDb = openDatabase(file);
    const first = await serve(firstDb);
    const { player } = (await first.call('/api/players', { username: 'Alice' })).json;
    const { sessionId } = (await first.call('/api/games', { playerId: player.id })).json;
    await first.call(`/api/games/${sessionId}/guesses`, { guess: 14 });
    const before = (await first.call(`/api/players/${player.id}/history`)).json;
    firstDb.close();

    const secondDb = openDatabase(file);
    cleanup.push(() => secondDb.close());
    const second = await serve(secondDb);
    expect((await second.call(`/api/players/${player.id}/history`)).json).toEqual(before);
    expect((await second.call('/api/players', { username: 'Alice' })).json).toEqual({ player, returning: true });
  });
});
