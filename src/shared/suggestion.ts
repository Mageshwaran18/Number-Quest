// Ideas for the next guess. They use only what the player can already see (the
// range that is left and the earlier guesses), so the secret is never needed.
// Pure functions: nothing here changes a game.

import type { PublicView } from './models.js';

/** Every number that is still possible and has not been guessed. Empty once the round is over. */
function candidates(view: PublicView): number[] {
  if (view.status !== 'playing') return [];
  const guessed = new Set(view.guesses.map((g) => g.value));
  const low = Math.max(view.interval.low, view.min);
  const high = Math.min(view.interval.high, view.max);
  const result: number[] = [];
  for (let n = low; n <= high; n++) {
    if (!guessed.has(n)) result.push(n);
  }
  return result;
}

/**
 * The unguessed number closest to the middle of the range that is left (the
 * lower one when two are equally close). Returns undefined if nothing is left.
 */
export function middleSuggestion(view: PublicView): number | undefined {
  const middle = (view.interval.low + view.interval.high) / 2;
  let best: number | undefined;
  for (const n of candidates(view)) {
    if (best === undefined || Math.abs(n - middle) < Math.abs(best - middle)) best = n;
  }
  return best;
}

/** A plain backup: the lowest number that is still possible and not guessed yet. */
export function lowestSuggestion(view: PublicView): number | undefined {
  return candidates(view)[0];
}

/**
 * True when `value` is a sensible next guess for this view: the round is still
 * on, the number is inside what is left, and it has not been guessed yet.
 */
export function suggestionFits(view: PublicView, value: unknown): value is number {
  return (
    view.status === 'playing' &&
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= view.min &&
    value <= view.max &&
    value >= view.interval.low &&
    value <= view.interval.high &&
    !view.guesses.some((g) => g.value === value)
  );
}
