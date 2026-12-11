// Pure presentation helpers: turn a public view into display text. Kept free
// of DOM access so the wording can be unit-tested.

import { suggestionFits } from '../shared/suggestion.js';
import type { Feedback, GameConfig, GameEvent, GameRecord, HintType, HistoryStats, PublicView } from '../shared/models.js';

export type Tone = 'neutral' | 'info' | 'success' | 'danger';

export function formatInterval(view: PublicView): string {
  const { low, high } = view.interval;
  return low === high ? String(low) : `${low}–${high}`;
}

/** Arrows plus words, so direction never depends on colour alone. */
export function feedbackLabel(feedback: Feedback): string {
  switch (feedback) {
    case 'correct':
      return '✓ Correct';
    case 'higher':
      return '↑ Too low — try higher';
    case 'lower':
      return '↓ Too high — try lower';
  }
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

/** Headline for a direction hint. The arrow and the words carry the meaning, not the colour. */
function directionHeadline(feedback: Feedback): string {
  return feedback === 'higher' ? '↑ Too Low: Try a higher number.' : '↓ Too High: Try a lower number.';
}

const WIN_HEADLINE = '✓ Correct: Congratulations! You found the number.';
const lossHeadline = (secret: number) => `✗ Game Over: The number was ${secret}.`;

/** Headline shown after a reload, when no fresh server message is available. */
export function describeView(view: PublicView): { text: string; tone: Tone } {
  if (view.status === 'won') return { text: WIN_HEADLINE, tone: 'success' };
  if (view.status === 'lost') return { text: lossHeadline(view.secret), tone: 'danger' };
  const last = view.guesses[view.guesses.length - 1];
  if (!last) return { text: `Guess a number from ${view.min} to ${view.max}.`, tone: 'neutral' };
  return { text: directionHeadline(last.feedback), tone: 'info' };
}

/**
 * Headline after an accepted guess. The wording is the page's own (from the
 * UI brief); the server message is used only when there is no guess yet.
 */
export function describeAccepted(view: PublicView, message: string): { text: string; tone: Tone } {
  if (view.status === 'playing' && view.guesses.length === 0) return { text: message, tone: 'neutral' };
  return describeView(view);
}

export interface ResultSummary {
  title: string;
  text: string;
  details: { label: string; value: string }[];
}

export function resultSummary(view: PublicView): ResultSummary | null {
  if (view.status === 'playing') return null;
  const used = view.maxAttempts - view.attemptsRemaining;
  const attempts = { label: 'Attempts used', value: `${used} of ${view.maxAttempts}` };
  if (view.status === 'won') {
    return {
      title: 'Congratulations! You Won!',
      text: `The number was ${view.secret}. You found it in ${used} ${used === 1 ? 'guess' : 'guesses'}.`,
      details: [attempts, { label: 'Hints used', value: String(view.hints.length) }],
    };
  }
  return { title: 'Game Over', text: `The number was ${view.secret}. Have another go?`, details: [attempts] };
}

export function hintStateLabel(view: PublicView, type: HintType): string {
  if (view.hints.some((h) => h.type === type)) return 'Used';
  return view.availableHints.includes(type) ? 'Available' : 'Unavailable — round over';
}

export function describeEvent(event: GameEvent): string {
  const input = event.input === null ? '' : ` "${event.input}"`;
  const outcome = event.accepted ? 'accepted' : `rejected (${event.code ?? 'unknown'})`;
  const after = event.after;
  return (
    `#${event.sequence} ${event.action}${input}: ${outcome} → ${after.status}, ` +
    `${after.attemptsRemaining} attempts, ${after.hintsRemaining} hints, range ${formatInterval(after)}`
  );
}

// ---------------------------------------------------------------------------
// Game history
// ---------------------------------------------------------------------------

export function formatWinRate(stats: HistoryStats): string {
  if (stats.winPercentage === null) return '–';
  return `${Number.isInteger(stats.winPercentage) ? stats.winPercentage : stats.winPercentage.toFixed(1)}%`;
}

/** Table cells for one completed game, in column order. Results use words, not colour alone. */
export function historyRow(game: GameRecord, formatDate: (iso: string) => string = defaultDate): string[] {
  return [
    formatDate(game.finishedAt),
    game.result === 'win' ? '✓ Win' : '✗ Loss',
    String(game.secret),
    String(game.attemptsUsed),
    game.guesses.join(', '),
    String(game.hintsUsed),
  ];
}

function defaultDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/** Column headings for the history table; also used as labels when rows stack as cards. */
export const HISTORY_COLUMNS = ['Played', 'Result', 'Number', 'Attempts used', 'Guesses', 'Hints used'] as const;

// ---------------------------------------------------------------------------
// Suggest Next Guess
// ---------------------------------------------------------------------------

// The check itself is shared with the server (src/shared/suggestion.ts).
export { suggestionFits };

/**
 * A suggestion is only shown while it still fits the game on screen. After a
 * guess, a restart or a new round the same number may no longer be right.
 */
export function suggestionIsCurrent(view: PublicView | null, value: number, guessCount: number): boolean {
  return view !== null && view.guesses.length === guessCount && suggestionFits(view, value);
}

export function suggestionText(value: number, source: 'service' | 'fallback'): string {
  return source === 'service' ? `Suggested guess: ${value}` : `Suggested guess: ${value} (basic suggestion)`;
}

export const SUGGESTION_UNAVAILABLE = 'Suggestions are not available right now.';
