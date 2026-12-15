import { describe, expect, it } from 'vitest';
import type { FinishedView, GameResult, PublicView } from '../../src/shared/models.js';
import {
  computeStreaks,
  countMissedClues,
  POINTS,
  scoreFinishedView,
  scoreGame,
  scoreRound,
} from '../../src/shared/points.js';
import { applyGuess, applyHint, createRound, toPublicView } from '../../src/shared/rules.js';
import { cases } from './cases.js';

// Expected totals below are worked out by hand from the rule:
//   win  = 50 + 20 x lives left + 10 x unused hints - 10 x missed clues, never below 10
//   loss = 5

describe('scoreRound', () => {
  cases<[string, number, number, number, number]>(
    [
      ['a win on the first guess with no hints', 1, 0, 0, 160], // 50 + 4x20 + 3x10
      ['a win on the second guess with no hints', 2, 0, 0, 140], // 50 + 3x20 + 3x10
      ['a win on the third guess with two hints', 3, 2, 0, 100], // 50 + 2x20 + 1x10
      ['a win on the fourth guess with all three hints', 4, 3, 0, 70], // 50 + 1x20 + 0
      ['a win on the fifth guess with no hints', 5, 0, 0, 80], // 50 + 0 + 3x10
      ['a win on the fifth guess with all hints', 5, 3, 0, 50], // 50
      ['a win on the fifth guess with two missed clues', 5, 3, 2, 30], // 50 - 20
      ['a win with four missed clues lands exactly on the floor', 5, 3, 4, 10], // 50 - 40
      ['a win on the third guess with one missed clue', 3, 2, 1, 90], // 100 - 10
    ],
    (title) => title,
    (_title, attemptsUsed, hintsUsed, missedClues, total) => {
      expect(scoreRound({ result: 'win', attemptsUsed, hintsUsed, missedClues }).total).toBe(total);
    },
  );

  it('never pays a win less than 10, even for an impossible pile of missed clues', () => {
    const score = scoreRound({ result: 'win', attemptsUsed: 5, hintsUsed: 3, missedClues: 9 });
    expect(score.total).toBe(10);
    expect(score.raisedToMinimum).toBe(true);
    expect(scoreRound({ result: 'win', attemptsUsed: 5, hintsUsed: 3, missedClues: 4 }).raisedToMinimum).toBe(false);
  });

  it('pays a flat 5 for a loss whatever happened during the round', () => {
    for (const hintsUsed of [0, 3]) {
      for (const missedClues of [0, 4]) {
        const score = scoreRound({ result: 'loss', attemptsUsed: 5, hintsUsed, missedClues });
        expect(score.total).toBe(5);
        expect(score.livesBonus + score.hintsBonus + score.missedCluePenalty).toBe(0);
      }
    }
  });

  it('breaks a win down into the lines shown on the result screen', () => {
    expect(scoreRound({ result: 'win', attemptsUsed: 3, hintsUsed: 1, missedClues: 1 })).toEqual({
      result: 'win',
      base: 50,
      livesLeft: 2,
      livesBonus: 40,
      hintsUnused: 2,
      hintsBonus: 20,
      missedClues: 1,
      missedCluePenalty: 10,
      total: 100,
      raisedToMinimum: false,
    });
  });

  it('keeps the lines consistent with the total', () => {
    for (let attempts = 1; attempts <= 5; attempts++) {
      for (let hints = 0; hints <= 3; hints++) {
        for (let missed = 0; missed < attempts; missed++) {
          const s = scoreRound({ result: 'win', attemptsUsed: attempts, hintsUsed: hints, missedClues: missed });
          const sum = s.base + s.livesBonus + s.hintsBonus - s.missedCluePenalty;
          expect(s.total, `${attempts}/${hints}/${missed}`).toBe(Math.max(POINTS.winMinimum, sum));
          expect(s.total).toBeGreaterThanOrEqual(10);
        }
      }
    }
  });

  it('clamps nonsense counts instead of paying negative bonuses', () => {
    const s = scoreRound({ result: 'win', attemptsUsed: 9, hintsUsed: 7, missedClues: 0 });
    expect(s.livesLeft).toBe(0);
    expect(s.hintsUnused).toBe(0);
    expect(s.total).toBe(50);
  });

  it('follows the configuration it is given', () => {
    const config = { ...createRound(5).config, maxAttempts: 8 };
    // 50 + 7 lives x 20 + 3 unused hints x 10
    expect(scoreRound({ result: 'win', attemptsUsed: 1, hintsUsed: 0, missedClues: 0 }, config).total).toBe(220);
  });
});

describe('countMissedClues', () => {
  cases<[string, number[], number, number]>(
    [
      ['no guesses', [], 12, 0],
      ['a plain game', [10, 16, 14], 14, 0],
      ['one guess that repeats an old clue', [10, 4], 12, 1],
      ['a guess above the range', [20, 25, 5, 3, 14], 14, 2],
      ['a run of wasted guesses', [15, 8, 23, 4, 27], 12, 3],
      ['an edge of the range is not wasted', [10, 11, 20, 19], 14, 0],
    ],
    (title) => title,
    (_title, guesses, secret, expected) => {
      expect(countMissedClues(guesses, secret)).toBe(expected);
    },
  );
});

describe('scoreGame', () => {
  it('replays the stored guesses to find the missed clues', () => {
    // Secret 14: 20 leaves 1-19 (25 is wasted), 5 leaves 6-19 (3 is wasted), 14 wins on attempt 5.
    const game = { result: 'win', secret: 14, guesses: [20, 25, 5, 3, 14], attemptsUsed: 5, hintsUsed: 0 } as const;
    const score = scoreGame(game);
    expect(score.missedClues).toBe(2);
    expect(score.total).toBe(60); // 50 + 0 lives + 3 hints x 10 - 2 x 10
  });

  it('scores a loss as 5', () => {
    const game = { result: 'loss', secret: 7, guesses: [1, 30, 2, 29, 8], attemptsUsed: 5, hintsUsed: 1 } as const;
    expect(scoreGame(game).total).toBe(5);
  });
});

describe('scoreFinishedView', () => {
  function finish(secret: number, guesses: number[], hints: ('parity' | 'prime' | 'divisibility')[] = []): FinishedView {
    let round = createRound(secret);
    for (const hint of hints) round = applyHint(round, hint).round;
    for (const guess of guesses) round = applyGuess(round, guess).round;
    const view: PublicView = toPublicView(round);
    if (view.status === 'playing') throw new Error('the round should be over');
    return view;
  }

  it('matches the stored-game score for a win', () => {
    const view = finish(14, [20, 25, 5, 3, 14], ['parity']);
    const stored = {
      result: 'win',
      secret: 14,
      guesses: [20, 25, 5, 3, 14],
      attemptsUsed: 5,
      hintsUsed: 1,
    } as const;
    expect(scoreFinishedView(view)).toEqual(scoreGame(stored));
    expect(scoreFinishedView(view).total).toBe(50 + 0 + 20 - 20);
  });

  it('matches the stored-game score for a loss', () => {
    const view = finish(7, [1, 30, 2, 29, 8]);
    expect(view.status).toBe('lost');
    expect(scoreFinishedView(view).total).toBe(5);
  });
});

describe('computeStreaks', () => {
  const W: GameResult = 'win';
  const L: GameResult = 'loss';
  cases<[string, GameResult[], number, number]>(
    [
      ['no games', [], 0, 0],
      ['one win', [W], 1, 1],
      ['one loss', [L], 0, 0],
      ['a newest loss ends the current streak', [L, W, W, W], 0, 3],
      ['the newest wins make the current streak', [W, W, L, W], 2, 2],
      ['an older run can be the best one', [W, L, W, W, W, L, W], 1, 3],
      ['all wins', [W, W, W, W], 4, 4],
      ['all losses', [L, L, L], 0, 0],
    ],
    (title) => title,
    (_title, results, current, best) => {
      expect(computeStreaks(results)).toEqual({ current, best });
    },
  );

  it('never reports a current streak longer than the best one', () => {
    for (let mask = 0; mask < 1 << 8; mask++) {
      const results: GameResult[] = Array.from({ length: 8 }, (_, i) => (mask & (1 << i) ? W : L));
      const { current, best } = computeStreaks(results);
      expect(current).toBeLessThanOrEqual(best);
    }
  });
});
