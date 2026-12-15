import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameEvent } from '../../src/shared/models.js';
import { FileRepository, MemoryRepository } from '../../src/server/repository.js';
import {
  fixedSecretProvider,
  GameService,
  randomSecretProvider,
  sequenceSecretProvider,
} from '../../src/server/session.js';
import { type EventCollector, MemoryCollector, Telemetry } from '../../src/server/telemetry.js';
import { cases } from './cases.js';

function makeService(secrets: number[] | number, extra: EventCollector[] = []) {
  const events = new MemoryCollector();
  const errors: string[] = [];
  const service = new GameService({
    repository: new MemoryRepository(),
    telemetry: new Telemetry([events, ...extra], (name) => errors.push(name)),
    secretProvider: Array.isArray(secrets) ? sequenceSecretProvider(secrets) : fixedSecretProvider(secrets),
  });
  return { service, events, errors };
}

describe('secret provider', () => {
  it('random provider always returns an integer from 1 to 30 and reaches both ends', () => {
    const seen = new Set<number>();
    for (let i = 0; i < 5000; i++) {
      const n = randomSecretProvider(1, 30);
      expect(Number.isInteger(n)).toBe(true);
      expect(n).toBeGreaterThanOrEqual(1);
      expect(n).toBeLessThanOrEqual(30);
      seen.add(n);
    }
    // 5000 draws over 30 values: the chance of missing any value is negligible (~30 * (29/30)^5000).
    expect(seen.size).toBe(30);
  });

  it('the service draws secrets from the configured range 1–30', () => {
    const calls: [number, number][] = [];
    const service = new GameService({
      repository: new MemoryRepository(),
      telemetry: new Telemetry([]),
      secretProvider: (min, max) => {
        calls.push([min, max]);
        return 30;
      },
    });
    service.start();
    expect(calls).toEqual([[1, 30]]);
  });

  cases([[1], [30]] as const, (secret) => `boundary provider ${secret} produces a playable round`, (secret) => {
    const { service } = makeService(secret);
    const started = service.start();
    const win = service.guess(started.sessionId, secret)!;
    expect(win.view.status).toBe('won');
    expect(win.view.status !== 'playing' && win.view.secret).toBe(secret);
  });

  cases([[0], [31], [3.5]] as const, (bad) => `refuses a provider that returns ${bad}`, (bad) => {
    const { service } = makeService(bad);
    expect(() => service.start()).toThrow(RangeError);
  });
});

describe('GameService', () => {
  it('runs the example playthrough (secret 14)', () => {
    const { service } = makeService(14);
    const start = service.start();
    expect(start.view).toMatchObject({ status: 'playing', attemptsRemaining: 5, hintsRemaining: 3 });

    const id = start.sessionId;
    expect(service.guess(id, 10)).toMatchObject({ accepted: true, message: 'Try higher' });
    expect(service.view(id)?.interval).toEqual({ low: 11, high: 30 });

    const parity = service.hint(id, 'parity')!;
    expect(parity.view.hints.at(-1)?.text).toBe('Even');
    expect(parity.view.attemptsRemaining).toBe(4);

    expect(service.guess(id, 16)).toMatchObject({ accepted: true, message: 'Try lower' });
    expect(service.view(id)?.interval).toEqual({ low: 11, high: 15 });

    const prime = service.hint(id, 'prime')!;
    expect(prime.view.hints.at(-1)?.text).toBe('Not prime');
    expect(prime.view.attemptsRemaining).toBe(3);

    const win = service.guess(id, 14)!;
    expect(win.view).toMatchObject({ status: 'won', attemptsRemaining: 2, secret: 14 });

    const after = service.guess(id, 15)!;
    expect(after).toMatchObject({ accepted: false, code: 'GAME_OVER' });
    expect(after.view).toEqual(win.view);
  });

  it('returns undefined for unknown sessions', () => {
    const { service } = makeService(5);
    expect(service.view('nope')).toBeUndefined();
    expect(service.guess('nope', 3)).toBeUndefined();
    expect(service.hint('nope', 'parity')).toBeUndefined();
    expect(service.restart('nope')).toBeUndefined();
  });

  it('restart issues a new session with fresh state and a new secret', () => {
    const { service } = makeService([4, 17]);
    const first = service.start();
    service.hint(first.sessionId, 'parity');
    service.guess(first.sessionId, 4);

    const next = service.restart(first.sessionId)!;
    expect(next.sessionId).not.toBe(first.sessionId);
    expect(next.view).toEqual({
      status: 'playing',
      min: 1,
      max: 30,
      maxAttempts: 5,
      attemptsRemaining: 5,
      hintsRemaining: 3,
      availableHints: ['parity', 'prime', 'divisibility'],
      interval: { low: 1, high: 30 },
      guesses: [],
      hints: [],
    });
    // The second secret (17) is in use: guessing 4 now says "try higher".
    expect(service.guess(next.sessionId, 4)?.message).toBe('Try higher');
    expect(service.guess(next.sessionId, 17)?.view.status).toBe('won');
  });

  it('a repeated restart of the same old session returns the same replacement', () => {
    const { service } = makeService([4, 17, 9]);
    const first = service.start();
    const a = service.restart(first.sessionId)!;
    const b = service.restart(first.sessionId)!;
    expect(b.sessionId).toBe(a.sessionId);
  });
});

describe('telemetry', () => {
  it('records run ID, sequence, action, acceptance and safe before/after state', () => {
    const { service, events } = makeService(14);
    const { sessionId } = service.start();
    service.guess(sessionId, 10);
    service.guess(sessionId, 'abc');
    service.hint(sessionId, 'parity');
    service.guess(sessionId, 14);

    const log = events.list(sessionId);
    expect(log.map((e) => [e.sequence, e.action, e.input, e.accepted, e.code])).toEqual([
      [1, 'start', null, true, null],
      [2, 'guess', '10', true, null],
      [3, 'guess', 'abc', false, 'NOT_A_NUMBER'],
      [4, 'hint', 'parity', true, null],
      [5, 'guess', '14', true, null],
    ]);
    for (const e of log) expect(e.runId).toBe(sessionId);

    // Before/after views of a rejected event are identical.
    expect(log[2]!.after).toEqual(log[2]!.before);
    // While playing, no event payload mentions the secret.
    for (const e of log.slice(0, 4)) {
      expect(JSON.stringify(e)).not.toMatch(/"secret"/);
    }
    // After the win the secret is public, so it may appear in the final after-state.
    expect(log[4]!.after).toMatchObject({ status: 'won', secret: 14 });
  });

  it('a throwing collector does not undo an accepted guess', () => {
    const broken: EventCollector = {
      name: 'broken',
      record() {
        throw new Error('collector down');
      },
    };
    const { service, errors } = makeService(14, [broken]);
    const { sessionId } = service.start();
    const result = service.guess(sessionId, 10)!;
    expect(result.accepted).toBe(true);
    expect(service.view(sessionId)?.attemptsRemaining).toBe(4);
    expect(errors).toEqual(['broken', 'broken']);
  });

  it('a rejecting async collector does not undo an accepted guess', async () => {
    const asyncBroken: EventCollector = { name: 'async', record: () => Promise.reject(new Error('timeout')) };
    const { service, errors } = makeService(14, [asyncBroken]);
    const { sessionId } = service.start();
    expect(service.guess(sessionId, 10)?.accepted).toBe(true);
    await vi.waitFor(() => expect(errors).toEqual(['async', 'async']));
    expect(service.view(sessionId)?.guesses).toEqual([{ value: 10, feedback: 'higher' }]);
  });

  it('the in-memory log keeps the rounds that were active most recently and lets the idlest go', () => {
    const event = (runId: string, sequence: number): GameEvent => ({
      runId,
      sequence,
      timestamp: 't',
      action: 'guess',
      input: '10',
      accepted: true,
      code: null,
      before: null,
      after: { status: 'playing' } as never,
    });
    const log = new MemoryCollector(200, 3);
    for (const run of ['a', 'b', 'c']) log.record(event(run, 1));
    log.record(event('a', 2)); // a is active again, so b is now the one that has been idle longest
    log.record(event('d', 1)); // a fourth run: over the limit of three

    expect(log.list('b')).toEqual([]);
    expect(log.list('a').map((e) => e.sequence)).toEqual([1, 2]);
    expect(log.list('c')).toHaveLength(1);
    expect(log.list('d')).toHaveLength(1);
  });

  it('the default error handler does not log the event payload', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const telemetry = new Telemetry([{ name: 'x', record: () => { throw new Error('boom'); } }]);
    const event: GameEvent = {
      runId: 'r',
      sequence: 1,
      timestamp: 't',
      action: 'guess',
      input: '10',
      accepted: true,
      code: null,
      before: null,
      after: { status: 'won', secret: 14 } as never,
    };
    telemetry.emit(event);
    expect(spy).toHaveBeenCalledOnce();
    expect(String(spy.mock.calls[0]![0])).not.toContain('14');
    spy.mockRestore();
  });
});

describe('FileRepository persistence', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  function tempFile() {
    const dir = mkdtempSync(join(tmpdir(), 'nq-'));
    dirs.push(dir);
    return join(dir, 'sessions.json');
  }

  it('a new process sees exactly the stored state', () => {
    const file = tempFile();
    const telemetry = new Telemetry([]);
    const first = new GameService({ repository: new FileRepository(file), telemetry, secretProvider: fixedSecretProvider(14) });
    const { sessionId } = first.start();
    first.guess(sessionId, 10);
    first.hint(sessionId, 'prime');
    const before = first.view(sessionId);

    // Simulate a restart: a brand-new repository and service reading the same file.
    const second = new GameService({ repository: new FileRepository(file), telemetry, secretProvider: fixedSecretProvider(3) });
    expect(second.view(sessionId)).toEqual(before);
    // The original secret survives the restart.
    expect(second.guess(sessionId, 14)?.view.status).toBe('won');
  });

  it('a rejected request leaves the stored round unchanged', () => {
    const file = tempFile();
    const service = new GameService({ repository: new FileRepository(file), telemetry: new Telemetry([]), secretProvider: fixedSecretProvider(14) });
    const { sessionId } = service.start();
    service.guess(sessionId, 10);
    const storedRound = () => JSON.parse(readFileSync(file, 'utf8')).sessions[0].round;
    const before = storedRound();
    service.guess(sessionId, 10); // duplicate
    service.guess(sessionId, 'x');
    expect(storedRound()).toEqual(before);
  });
});
