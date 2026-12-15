// Small wording helpers shared by the screens: the one-line description of the
// round (derived from the game settings, never hard-coded), the range of
// numbers still possible, and one line per recorded event. Free of DOM access,
// so the wording is unit-tested.

import type { GameConfig, GameEvent, PublicView } from '../shared/models.js';

/** "11–30", or just "14" once only one number is left. */
export function formatInterval(view: PublicView): string {
  const { low, high } = view.interval;
  return low === high ? String(low) : `${low}–${high}`;
}

const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];

/** "five" for 5; digits above ten. Used so the description follows the game config. */
export function numberWord(n: number): string {
  return NUMBER_WORDS[n] ?? String(n);
}

/** One-line description of the round, derived from the config rather than hard-coded. */
export function describeGame(config: Pick<GameConfig, 'min' | 'max' | 'maxAttempts'>): string {
  const attempts = config.maxAttempts === 1 ? 'one attempt' : `${numberWord(config.maxAttempts)} attempts`;
  return `Find the hidden number between ${config.min} and ${config.max} within ${attempts}.`;
}

/** One line for the round log: what was done, whether it was accepted and where the round stands. */
export function describeEvent(event: GameEvent): string {
  const input = event.input === null ? '' : ` "${event.input}"`;
  const outcome = event.accepted ? 'accepted' : `rejected (${event.code ?? 'unknown'})`;
  const after = event.after;
  return (
    `#${event.sequence} ${event.action}${input}: ${outcome} → ${after.status}, ` +
    `${after.attemptsRemaining} attempts, ${after.hintsRemaining} hints, range ${formatInterval(after)}`
  );
}
