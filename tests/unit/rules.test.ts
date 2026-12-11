import { describe, expect, it } from 'vitest';
import type { Round } from '../../src/shared/models.js';
import {
  applyGuess,
  applyHint,
  computeHint,
  createRound,
  DEFAULT_CONFIG,
  isPrime,
  narrowInterval,
  parseGuess,
  toPublicView,
} from '../../src/shared/rules.js';
import { cases, show } from './cases.js';

/** Applies guesses in order and fails loudly if any is rejected. */
function play(round: Round, ...guesses: number[]): Round {
  return guesses.reduce((r, g) => {
    const d = applyGuess(r, g);
    if (!d.accepted) throw new Error(`guess ${g} unexpectedly rejected: ${d.code}`);
    return d.round;
  }, round);
}

describe('createRound', () => {
  it('starts with five attempts, three hints, empty history, full interval and playing status', () => {
    const view = toPublicView(createRound(9));
    expect(view).toEqual({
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
  });

  it('accepts the boundary secrets 1 and 30', () => {
    expect(createRound(1).secret).toBe(1);
    expect(createRound(30).secret).toBe(30);
  });

  cases(
    [[0], [31], [7.5], [Number.NaN], [-1]] as const,
    (secret) => `refuses an invalid secret ${secret}`,
    (secret) => {
      expect(() => createRound(secret)).toThrow(RangeError);
    },
  );
});

describe('parseGuess', () => {
  cases<[unknown, number]>([
    ['14', 14],
    ['  14  ', 14],
    ['\t7\n', 7],
    ['+3', 3],
    ['07', 7],
    [1, 1],
    [20, 20],
    ['21', 21],
    [30, 30],
  ], (raw, expected) => `accepts ${show(raw)} as ${expected}`, (raw, expected) => {
    expect(parseGuess(raw)).toEqual({ ok: true, value: expected });
  });

  cases<[unknown, string]>([
    ['', 'EMPTY_GUESS'],
    ['   ', 'EMPTY_GUESS'],
    [null, 'EMPTY_GUESS'],
    [undefined, 'EMPTY_GUESS'],
    ['7.5', 'NOT_INTEGER'],
    ['7.', 'NOT_INTEGER'],
    ['.5', 'NOT_INTEGER'],
    [7.5, 'NOT_INTEGER'],
    ['abc', 'NOT_A_NUMBER'],
    ['10abc', 'NOT_A_NUMBER'],
    ['1e1', 'NOT_A_NUMBER'],
    ['0x10', 'NOT_A_NUMBER'],
    ['1 2', 'NOT_A_NUMBER'],
    [Number.NaN, 'NOT_A_NUMBER'],
    [Number.POSITIVE_INFINITY, 'NOT_A_NUMBER'],
    [true, 'NOT_A_NUMBER'],
    [[5], 'NOT_A_NUMBER'],
    [{ value: 5 }, 'NOT_A_NUMBER'],
    [0, 'OUT_OF_RANGE'],
    [31, 'OUT_OF_RANGE'],
    ['-3', 'OUT_OF_RANGE'],
    ['100', 'OUT_OF_RANGE'],
  ], (raw, code) => `rejects ${show(raw)} with ${code}`, (raw, code) => {
    const result = parseGuess(raw);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe(code);
      expect(result.message.length).toBeGreaterThan(0);
    }
  });
});

describe('applyGuess', () => {
  it('a lower guess says try higher and raises the lower bound', () => {
    const d = applyGuess(createRound(14), 10);
    expect(d.accepted).toBe(true);
    expect(d.message).toBe('Try higher');
    expect(d.round.status).toBe('playing');
    expect(d.round.attemptsRemaining).toBe(4);
    expect(d.round.interval).toEqual({ low: 11, high: 30 });
    expect(d.round.guesses).toEqual([{ value: 10, feedback: 'higher' }]);
  });

  it('a higher guess says try lower and lowers the upper bound', () => {
    const d = applyGuess(createRound(14), 16);
    expect(d.accepted).toBe(true);
    expect(d.message).toBe('Try lower');
    expect(d.round.interval).toEqual({ low: 1, high: 15 });
    expect(d.round.guesses).toEqual([{ value: 16, feedback: 'lower' }]);
  });

  it('a correct guess wins and the view reveals the secret', () => {
    const d = applyGuess(createRound(14), 14);
    expect(d.accepted).toBe(true);
    expect(d.round.status).toBe('won');
    expect(d.round.attemptsRemaining).toBe(4);
    const view = toPublicView(d.round);
    expect(view.status).toBe('won');
    expect(view.status !== 'playing' && view.secret).toBe(14);
    expect(view.availableHints).toEqual([]);
    expect(view.hintsRemaining).toBe(0);
  });

  it('a correct fifth (last) guess wins instead of losing', () => {
    const fourMisses = play(createRound(7), 1, 30, 2, 29);
    expect(fourMisses.attemptsRemaining).toBe(1);
    const d = applyGuess(fourMisses, 7);
    expect(d.round.status).toBe('won');
    expect(d.round.attemptsRemaining).toBe(0);
  });

  it('a fifth incorrect guess loses and reveals the secret', () => {
    const fourMisses = play(createRound(7), 1, 30, 2, 29);
    const d = applyGuess(fourMisses, 8);
    expect(d.accepted).toBe(true);
    expect(d.round.status).toBe('lost');
    expect(d.message).toBe('Try lower, but that was your last attempt. The number was 7.');
    const view = toPublicView(d.round);
    expect(view.status !== 'playing' && view.secret).toBe(7);
  });

  cases<[unknown]>([[''], ['7.5'], ['ten'], ['10abc'], [0], [31]], (raw) => `rejects ${show(raw)} and returns the identical round`, (raw) => {
    const round = play(createRound(14), 10);
    const snapshot = structuredClone(round);
    const d = applyGuess(round, raw);
    expect(d.accepted).toBe(false);
    expect(d.round).toBe(round);
    expect(round).toEqual(snapshot);
  });

  it('rejects a repeated guess without spending an attempt', () => {
    const round = play(createRound(14), 10);
    const d = applyGuess(round, '10');
    expect(d.accepted).toBe(false);
    expect(!d.accepted && d.code).toBe('DUPLICATE_GUESS');
    expect(d.round.attemptsRemaining).toBe(4);
  });

  it('rejects guesses once the game is won or lost, leaving state unchanged', () => {
    const won = play(createRound(14), 14);
    const lost = play(createRound(7), 1, 30, 2, 29, 8);
    for (const round of [won, lost]) {
      const snapshot = structuredClone(round);
      const d = applyGuess(round, 5);
      expect(d.accepted).toBe(false);
      expect(!d.accepted && d.code).toBe('GAME_OVER');
      expect(d.round).toEqual(snapshot);
    }
  });

  it('never mutates its input', () => {
    const round = createRound(14);
    const snapshot = structuredClone(round);
    applyGuess(round, 10);
    applyHint(round, 'parity');
    expect(round).toEqual(snapshot);
  });

  it('keeps the interval consistent with every previous guess', () => {
    // Exhaustive over all secrets with a fixed guess sequence.
    for (let secret = 1; secret <= 30; secret++) {
      let round = createRound(secret);
      for (const g of [15, 8, 23, 4, 27]) {
        const d = applyGuess(round, g);
        if (!d.accepted) continue;
        round = d.round;
        const { low, high } = round.interval;
        expect(low).toBeLessThanOrEqual(secret);
        expect(high).toBeGreaterThanOrEqual(secret);
        for (const prev of round.guesses) {
          if (prev.feedback === 'higher') expect(low).toBeGreaterThan(prev.value);
          if (prev.feedback === 'lower') expect(high).toBeLessThan(prev.value);
        }
        if (round.status !== 'playing') break;
      }
    }
  });
});

describe('narrowInterval', () => {
  it('ignores feedback that would widen the interval', () => {
    expect(narrowInterval({ low: 11, high: 20 }, 4, 'higher')).toEqual({ low: 11, high: 20 });
    expect(narrowInterval({ low: 1, high: 9 }, 15, 'lower')).toEqual({ low: 1, high: 9 });
  });
});

describe('hint mathematics', () => {
  it('isPrime matches the primes up to 30', () => {
    const primes = Array.from({ length: 30 }, (_, i) => i + 1).filter(isPrime);
    expect(primes).toEqual([2, 3, 5, 7, 11, 13, 17, 19, 23, 29]);
  });

  cases<[number, string, string, string]>([
    [1, 'Odd', 'Neither prime nor composite', 'Not divisible by 3; not divisible by 5'],
    [2, 'Even', 'Prime', 'Not divisible by 3; not divisible by 5'],
    [3, 'Odd', 'Prime', 'Divisible by 3; not divisible by 5'],
    [5, 'Odd', 'Prime', 'Not divisible by 3; divisible by 5'],
    [14, 'Even', 'Not prime', 'Not divisible by 3; not divisible by 5'],
    [15, 'Odd', 'Not prime', 'Divisible by 3; divisible by 5'],
    [20, 'Even', 'Not prime', 'Not divisible by 3; divisible by 5'],
    [21, 'Odd', 'Not prime', 'Divisible by 3; not divisible by 5'],
    [25, 'Odd', 'Not prime', 'Not divisible by 3; divisible by 5'],
    [29, 'Odd', 'Prime', 'Not divisible by 3; not divisible by 5'],
    [30, 'Even', 'Not prime', 'Divisible by 3; divisible by 5'],
  ], (secret, parity, prime, divisibility) => `secret ${secret}: ${parity} / ${prime} / ${divisibility}`, (secret, parity, prime, divisibility) => {
    expect(computeHint(secret, 'parity').text).toBe(parity);
    expect(computeHint(secret, 'prime').text).toBe(prime);
    expect(computeHint(secret, 'divisibility').text).toBe(divisibility);
  });

  it('reports divisibility by 3 and 5 as separate facts', () => {
    expect(computeHint(15, 'divisibility')).toEqual({
      type: 'divisibility',
      divisibleBy3: true,
      divisibleBy5: true,
      text: 'Divisible by 3; divisible by 5',
    });
    expect(computeHint(14, 'divisibility')).toMatchObject({ divisibleBy3: false, divisibleBy5: false });
  });
});

describe('applyHint', () => {
  it('does not spend an attempt or change the secret or interval', () => {
    const round = play(createRound(14), 10);
    const d = applyHint(round, 'parity');
    expect(d.accepted).toBe(true);
    expect(d.message).toBe('Hint: Even.');
    expect(d.round.attemptsRemaining).toBe(4);
    expect(d.round.secret).toBe(14);
    expect(d.round.interval).toEqual(round.interval);
    expect(d.round.guesses).toEqual(round.guesses);
    expect(toPublicView(d.round).hintsRemaining).toBe(2);
  });

  it('allows the three hints in any order, once each', () => {
    let round = createRound(15);
    for (const type of ['divisibility', 'parity', 'prime'] as const) {
      const d = applyHint(round, type);
      expect(d.accepted).toBe(true);
      round = d.round;
    }
    expect(round.hints.map((h) => h.type)).toEqual(['divisibility', 'parity', 'prime']);
    expect(toPublicView(round).hintsRemaining).toBe(0);
  });

  it('rejects a repeated hint without changing state', () => {
    const round = applyHint(createRound(14), 'prime').round;
    const d = applyHint(round, 'prime');
    expect(d.accepted).toBe(false);
    expect(!d.accepted && d.code).toBe('HINT_ALREADY_USED');
    expect(d.round).toBe(round);
  });

  it('rejects unknown hint types', () => {
    for (const bad of ['colour', '', null, 3, { type: 'parity' }]) {
      const d = applyHint(createRound(14), bad);
      expect(!d.accepted && d.code).toBe('UNKNOWN_HINT');
    }
  });

  it('rejects hints after the round ends and marks unused hints unavailable', () => {
    const won = play(applyHint(createRound(14), 'parity').round, 14);
    const d = applyHint(won, 'prime');
    expect(!d.accepted && d.code).toBe('GAME_OVER');
    const view = toPublicView(won);
    expect(view.availableHints).toEqual([]);
    // The used hint's result is still shown.
    expect(view.hints).toEqual([{ type: 'parity', parity: 'even', text: 'Even' }]);
  });
});

describe('toPublicView', () => {
  it('never contains the secret while playing', () => {
    for (let secret = 1; secret <= 30; secret++) {
      const round = applyHint(createRound(secret), 'parity').round;
      const view = toPublicView(round);
      expect(view).not.toHaveProperty('secret');
      expect(JSON.stringify(view)).not.toMatch(/secret/);
    }
  });

  it('uses the default configuration of 1–30 and five attempts', () => {
    expect(DEFAULT_CONFIG.min).toBe(1);
    expect(DEFAULT_CONFIG.max).toBe(30);
    expect(DEFAULT_CONFIG.maxAttempts).toBe(5);
    expect(DEFAULT_CONFIG.hints.map((h) => h.type)).toEqual(['parity', 'prime', 'divisibility']);
  });
});
