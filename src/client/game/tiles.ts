// What each tile on the 1-30 board should look like, worked out from the
// public view of the round. Pure: no DOM, so the rules are unit-tested.

import type { Feedback, PublicView } from '../../shared/models.js';

export interface TileState {
  readonly value: number;
  /** The direction the earlier guess on this number pointed: `higher` shows an up arrow. */
  readonly guessed: Feedback | null;
  /** The earlier guess on this number was a missed clue. */
  readonly missedClue: boolean;
  /** Earlier clues have ruled this number out and it has not been guessed. */
  readonly ruledOut: boolean;
  readonly selected: boolean;
  readonly suggested: boolean;
  /** The one number left, so it is worth pointing at. */
  readonly onlyChoice: boolean;
  /** The round was lost and this was the number, so the board ends by showing it. */
  readonly answer: boolean;
  /** ↑ ↓ ✓ ★ or empty. */
  readonly marker: string;
  /** Full spoken description for screen readers. */
  readonly label: string;
}

/** Marks the number a lost round was looking for. */
export const ANSWER_MARKER = '★';

export function markerFor(feedback: Feedback | null): string {
  switch (feedback) {
    case 'higher':
      return '↑';
    case 'lower':
      return '↓';
    case 'correct':
      return '✓';
    default:
      return '';
  }
}

function describe(value: number, state: Omit<TileState, 'label' | 'marker'>): string {
  const parts = [String(value)];
  if (state.guessed === 'correct') parts.push('your correct guess');
  else if (state.guessed === 'higher') parts.push('guessed, too low, the number is higher');
  else if (state.guessed === 'lower') parts.push('guessed, too high, the number is lower');
  else if (state.ruledOut) parts.push('ruled out by your clues');
  if (state.missedClue) parts.push('this guess was a missed clue');
  if (state.onlyChoice) parts.push('the only number left');
  if (state.answer) parts.push('the number it was');
  if (state.suggested) parts.push('suggested');
  if (state.selected) parts.push('selected');
  return parts.join(', ');
}

export function tileStates(view: PublicView, selected: number | null, suggested: number | null): TileState[] {
  const guesses = new Map(view.guesses.map((g) => [g.value, g]));
  const onlyChoice = view.status === 'playing' && view.interval.low === view.interval.high ? view.interval.low : null;
  const tiles: TileState[] = [];
  for (let value = view.min; value <= view.max; value++) {
    const guess = guesses.get(value);
    const base = {
      value,
      guessed: guess ? guess.feedback : null,
      missedClue: guess?.missedClue !== undefined,
      ruledOut: !guess && (value < view.interval.low || value > view.interval.high),
      selected: selected === value,
      suggested: suggested === value && !guess,
      onlyChoice: onlyChoice === value && !guess,
      answer: view.status === 'lost' && view.secret === value,
    };
    tiles.push({ ...base, marker: base.answer ? ANSWER_MARKER : markerFor(base.guessed), label: describe(value, base) });
  }
  return tiles;
}

/** "Between 11 and 15", or the nudge once only one number is left. */
export function rangeText(view: PublicView): string {
  const { low, high } = view.interval;
  if (view.status !== 'playing') return `The number was ${view.secret}`;
  if (low === high) return `It must be ${low}!`;
  if (low === view.min && high === view.max) return `Anywhere from ${low} to ${high}`;
  return `Between ${low} and ${high}`;
}

/** How many numbers could still be right, ignoring ones already tried. */
export function possibleCount(view: PublicView): number {
  if (view.status !== 'playing') return 0;
  const guessed = new Set(view.guesses.map((g) => g.value));
  let count = 0;
  for (let n = view.interval.low; n <= view.interval.high; n++) if (!guessed.has(n)) count++;
  return count;
}

export function livesText(left: number, won = false): string {
  if (left <= 0) return won ? 'Won on the last life' : 'No lives left'; // "No lives left" beside "You won!" reads as a mistake
  return left === 1 ? '1 life left' : `${left} lives left`;
}
