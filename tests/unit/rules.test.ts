import { describe, expect, it } from 'vitest';
import type { Round } from '../../src/shared/models.js';
import {
  applyGuess,
  applyHint,
  computeHint,
  createRound,
  DEFAULT_CONFIG,
  findMissedClue,
  guessKind,
  isPrime,
  narrowInterval,
  parseGuess,
  toPublicView,
  WARM_DISTANCE,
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
    expect(d.round.guesses).toEqual([{ value: 16, feedback: 'lower', close: true }]); // 2 away from 14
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

describe('missed clues', () => {
  it('accepts a guess below the range, spends an attempt and leaves the range alone', () => {
    const round = play(createRound(14), 10); // the secret is now known to be above 10
    const d = applyGuess(round, 4);
    expect(d.accepted).toBe(true);
    expect(d.round.status).toBe('playing');
    expect(d.round.attemptsRemaining).toBe(3);
    expect(d.round.interval).toEqual({ low: 11, high: 30 });
    expect(d.round.guesses.at(-1)).toEqual({ value: 4, feedback: 'higher', missedClue: { contradicts: 10 } });
    expect(d.message).toBe("Missed clue: you already knew it is higher than 10, so 4 can't be it. That cost an attempt.");
  });

  it('accepts a guess above the range and names the earlier guess it contradicts', () => {
    const round = play(createRound(14), 20); // the secret is now known to be below 20
    const d = applyGuess(round, 25);
    expect(d.accepted).toBe(true);
    expect(d.round.attemptsRemaining).toBe(3);
    expect(d.round.interval).toEqual({ low: 1, high: 19 });
    expect(d.round.guesses.at(-1)).toEqual({ value: 25, feedback: 'lower', missedClue: { contradicts: 20 } });
    expect(d.message).toBe("Missed clue: you already knew it is lower than 20, so 25 can't be it. That cost an attempt.");
  });

  it('points at the nearest boundary when several clues are known', () => {
    const round = play(createRound(14), 10, 20, 12, 16); // the secret is in 13 to 15
    expect(round.interval).toEqual({ low: 13, high: 15 });
    expect(findMissedClue(round.interval, 1)).toEqual({ contradicts: 12 });
    expect(findMissedClue(round.interval, 30)).toEqual({ contradicts: 16 });
  });

  it('on the last attempt it loses the round and reveals the secret', () => {
    const fourGuesses = play(createRound(14), 10, 20, 12, 16);
    expect(fourGuesses.attemptsRemaining).toBe(1);
    const d = applyGuess(fourGuesses, 25);
    expect(d.accepted).toBe(true);
    expect(d.round.status).toBe('lost');
    expect(d.round.attemptsRemaining).toBe(0);
    expect(d.message).toBe(
      "Missed clue: you already knew it is lower than 16, so 25 can't be it. That was your last attempt. The number was 14.",
    );
    const view = toPublicView(d.round);
    expect(view.status !== 'playing' && view.secret).toBe(14);
  });

  it('still rejects a repeat of a missed clue without spending anything', () => {
    const round = play(createRound(14), 10, 4);
    const d = applyGuess(round, 4);
    expect(d.accepted).toBe(false);
    expect(!d.accepted && d.code).toBe('DUPLICATE_GUESS');
    expect(d.round).toBe(round);
    expect(d.round.attemptsRemaining).toBe(3);
  });

  it('does not flag a guess that sits exactly on the edge of the range', () => {
    const round = play(createRound(14), 10, 20); // range 11 to 19
    for (const edge of [11, 19]) {
      const d = applyGuess(round, edge);
      expect(d.accepted).toBe(true);
      expect(d.round.guesses.at(-1)).not.toHaveProperty('missedClue');
    }
  });

  it('never flags the first guess, whatever it is', () => {
    for (let guess = 1; guess <= 30; guess++) {
      const d = applyGuess(createRound(14), guess);
      expect(d.round.guesses[0]).not.toHaveProperty('missedClue');
    }
  });

  it('classifies a missed clue as its own kind and everything else by direction', () => {
    expect(guessKind({ value: 4, feedback: 'higher', missedClue: { contradicts: 10 } })).toBe('missed_clue');
    expect(guessKind({ value: 25, feedback: 'lower', missedClue: { contradicts: 20 } })).toBe('missed_clue');
    expect(guessKind({ value: 10, feedback: 'higher' })).toBe('higher');
    expect(guessKind({ value: 16, feedback: 'lower' })).toBe('lower');
    expect(guessKind({ value: 14, feedback: 'correct' })).toBe('correct');
  });

  it('holds for every secret and every pair of guesses: flagged exactly when outside the range', () => {
    for (let secret = 1; secret <= 30; secret++) {
      for (let first = 1; first <= 30; first++) {
        for (let second = 1; second <= 30; second++) {
          if (first === second || first === secret) continue;
          const afterFirst = play(createRound(secret), first);
          const d = applyGuess(afterFirst, second);
          if (!d.accepted) throw new Error('unexpected rejection');
          const { low, high } = afterFirst.interval;
          const outside = second < low || second > high;
          const record = d.round.guesses[1]!;
          const label = `secret ${secret}, guesses ${first} then ${second}`;
          expect(record.missedClue !== undefined, label).toBe(outside);
          if (outside) {
            expect(d.round.interval, label).toEqual(afterFirst.interval);
            expect(record.missedClue?.contradicts, label).toBe(first);
            expect(record.feedback, label).not.toBe('correct');
          }
          expect(d.round.interval.low, label).toBeLessThanOrEqual(secret);
          expect(d.round.interval.high, label).toBeGreaterThanOrEqual(secret);
        }
      }
    }
  });
});

describe('closeness', () => {
  it(`flags a wrong guess within ${WARM_DISTANCE} of the secret and nothing else`, () => {
    const flagged = (guess: number) => applyGuess(createRound(14), guess).round.guesses[0]?.close;
    expect(WARM_DISTANCE).toBe(3);
    expect([11, 12, 13, 15, 16, 17].map(flagged)).toEqual([true, true, true, true, true, true]);
    expect([10, 18, 1, 30].map(flagged)).toEqual([undefined, undefined, undefined, undefined]);
  });

  it('never flags the correct guess', () => {
    expect(applyGuess(createRound(14), 14).round.guesses[0]).toEqual({ value: 14, feedback: 'correct' });
  });

  it('reaches the browser through the public view, but the secret does not', () => {
    const view = toPublicView(applyGuess(createRound(14), 16).round);
    expect(view.guesses[0]).toEqual({ value: 16, feedback: 'lower', close: true });
    expect(view).not.toHaveProperty('secret');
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
