// Points and streaks. Pure functions of a finished game, so the server can
// work them out from the rows it already stores and the browser can show the
// same breakdown for the round that just ended. Nothing here is persisted.
//
//   win  = 50 + 20 x lives left + 10 x unused hints - 10 x missed clues (at least 10)
//   loss = 5

import type { FinishedView, GameConfig, GameResult } from './models.js';
import { compareGuess, DEFAULT_CONFIG, findMissedClue, narrowInterval } from './rules.js';

export const POINTS = Object.freeze({
  winBase: 50,
  perLifeLeft: 20,
  perUnusedHint: 10,
  perMissedClue: 10,
  winMinimum: 10,
  loss: 5,
});

/** The facts a score depends on. */
export interface ScoreInput {
  readonly result: GameResult;
  readonly attemptsUsed: number;
  readonly hintsUsed: number;
  readonly missedClues: number;
}

/** Every line of a score, so the screen can show where the points came from. */
export interface ScoreBreakdown {
  readonly result: GameResult;
  /** 50 for a win, 5 for a loss. */
  readonly base: number;
  readonly livesLeft: number;
  readonly livesBonus: number;
  readonly hintsUnused: number;
  readonly hintsBonus: number;
  readonly missedClues: number;
  /** Points taken off for missed clues, as a positive number. */
  readonly missedCluePenalty: number;
  readonly total: number;
  /** True when the 10-point floor lifted a win. */
  readonly raisedToMinimum: boolean;
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

export function scoreRound(input: ScoreInput, config: GameConfig = DEFAULT_CONFIG): ScoreBreakdown {
  if (input.result === 'loss') {
    return {
      result: 'loss',
      base: POINTS.loss,
      livesLeft: 0,
      livesBonus: 0,
      hintsUnused: 0,
      hintsBonus: 0,
      missedClues: input.missedClues,
      missedCluePenalty: 0,
      total: POINTS.loss,
      raisedToMinimum: false,
    };
  }

  const livesLeft = clamp(config.maxAttempts - input.attemptsUsed, 0, config.maxAttempts);
  const hintsUnused = clamp(config.hints.length - input.hintsUsed, 0, config.hints.length);
  const missedClues = Math.max(0, input.missedClues);
  const livesBonus = POINTS.perLifeLeft * livesLeft;
  const hintsBonus = POINTS.perUnusedHint * hintsUnused;
  const missedCluePenalty = POINTS.perMissedClue * missedClues;
  const raw = POINTS.winBase + livesBonus + hintsBonus - missedCluePenalty;
  const total = Math.max(POINTS.winMinimum, raw);
  return {
    result: 'win',
    base: POINTS.winBase,
    livesLeft,
    livesBonus,
    hintsUnused,
    hintsBonus,
    missedClues,
    missedCluePenalty,
    total,
    raisedToMinimum: total !== raw,
  };
}

/**
 * Counts guesses that were already ruled out by an earlier clue. Stored games
 * keep only the guessed numbers, so this replays them against the secret.
 */
export function countMissedClues(
  guesses: readonly number[],
  secret: number,
  config: GameConfig = DEFAULT_CONFIG,
): number {
  let interval = { low: config.min, high: config.max };
  let missed = 0;
  for (const guess of guesses) {
    if (findMissedClue(interval, guess)) missed++;
    interval = narrowInterval(interval, guess, compareGuess(guess, secret));
  }
  return missed;
}

/** A finished game as stored in the history table. */
export interface StoredGameFacts {
  readonly result: GameResult;
  readonly secret: number;
  readonly guesses: readonly number[];
  readonly attemptsUsed: number;
  readonly hintsUsed: number;
}

export function scoreGame(game: StoredGameFacts, config: GameConfig = DEFAULT_CONFIG): ScoreBreakdown {
  return scoreRound(
    {
      result: game.result,
      attemptsUsed: game.attemptsUsed,
      hintsUsed: game.hintsUsed,
      missedClues: countMissedClues(game.guesses, game.secret, config),
    },
    config,
  );
}

/**
 * The same score for the round that just finished, read from what the browser holds. Missed clues are found by
 * replaying the guesses (as for a stored game) rather than read from the markers the server may have put on them,
 * so a server that sends no markers still gets the same total on the result panel as in the history.
 */
export function scoreFinishedView(view: FinishedView, config: GameConfig = DEFAULT_CONFIG): ScoreBreakdown {
  return scoreRound(
    {
      result: view.status === 'won' ? 'win' : 'loss',
      attemptsUsed: view.guesses.length,
      hintsUsed: view.hints.length,
      missedClues: countMissedClues(
        view.guesses.map((g) => g.value),
        view.secret,
        config,
      ),
    },
    config,
  );
}

export interface Streaks {
  readonly current: number;
  readonly best: number;
}

/** Streaks are runs of wins. The list is newest game first, so `current` is the run at the front. */
export function computeStreaks(resultsNewestFirst: readonly GameResult[]): Streaks {
  let current = 0;
  while (current < resultsNewestFirst.length && resultsNewestFirst[current] === 'win') current++;

  let best = 0;
  let run = 0;
  for (const result of resultsNewestFirst) {
    run = result === 'win' ? run + 1 : 0;
    if (run > best) best = run;
  }
  return { current, best };
}
