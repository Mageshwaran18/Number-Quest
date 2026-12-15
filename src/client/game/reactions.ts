// The words (and mood) the game answers each guess with. Several wordings per
// situation keep it fresh; none of them is sarcastic. Pure: the random number
// generator is passed in so tests can pick any wording.

import type { FinishedView, GuessRecord, PublicView, RejectionCode } from '../../shared/models.js';
import { WARM_DISTANCE } from '../../shared/rules.js';
import { livesText } from './tiles.js';

export type ReactionKind =
  | 'start'
  | 'resume'
  | 'higher'
  | 'lower'
  | 'missed_clue'
  | 'duplicate'
  | 'invalid'
  | 'win'
  | 'loss';

/** `cool` = too low (colder, moving up); `warm` = too high (hotter, moving down). */
export type ReactionTone = 'cool' | 'warm' | 'warning' | 'neutral' | 'success' | 'danger';

export type ReactionIcon = 'arrow-up' | 'arrow-down' | 'alert' | 'repeat' | 'sparkle' | 'trophy' | 'heart-broken' | 'info';

export interface Reaction {
  readonly kind: ReactionKind;
  readonly tone: ReactionTone;
  readonly icon: ReactionIcon;
  readonly headline: string;
  readonly line: string;
  /** The guess landed within a few numbers of the secret. */
  readonly warm: boolean;
  /** How the reaction moves in: up for too low, down for too high, a shake for a mistake. */
  readonly motion: 'up' | 'down' | 'shake' | 'pop' | 'none';
  /** Full text for the screen-reader announcement. */
  readonly announcement: string;
}

export type Random = () => number;

interface Wording {
  readonly headline: string;
  /** `{n}` is the guess, `{c}` the earlier guess a missed clue contradicts. */
  readonly line: string;
}

const TOO_LOW: readonly Wording[] = [
  { headline: 'Too low!', line: '{n} is below the number. Try a bigger one.' },
  { headline: 'Aim higher!', line: 'The number is above {n}.' },
  { headline: 'Climb a little!', line: "{n} wasn't it. The number is higher." },
  { headline: 'Up we go!', line: 'Something bigger than {n} is hiding here.' },
];

const TOO_HIGH: readonly Wording[] = [
  { headline: 'Too high!', line: '{n} is above the number. Try a smaller one.' },
  { headline: 'Come down a bit!', line: 'The number is below {n}.' },
  { headline: 'Aim lower!', line: "{n} wasn't it. The number is lower." },
  { headline: 'Down we go!', line: 'Something smaller than {n} is hiding here.' },
];

const MISSED_HEADLINES = ['Hold on!', 'Wait a moment!', 'Oops, you knew that one!'] as const;

const WIN_WORDS: readonly string[] = ['You got it!', 'Nailed it!', "That's the one!", 'Brilliant!'];

const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key] ?? ''));

/** Picks an item, avoiding `previous` when there is a choice, so the same words never repeat back to back. */
export function pick<T extends string | Wording>(items: readonly T[], rng: Random, previous?: string): T {
  const text = (item: T) => (typeof item === 'string' ? item : item.headline);
  const pool = items.length > 1 && previous ? items.filter((item) => text(item) !== previous) : items;
  const index = Math.min(pool.length - 1, Math.floor(rng() * pool.length));
  return pool[index] as T;
}

function reaction(
  base: Omit<Reaction, 'announcement' | 'warm'> & { warm?: boolean },
  view: PublicView | null,
): Reaction {
  const warm = base.warm === true;
  const parts = [base.headline, base.line];
  if (warm) parts.push(`You are within ${WARM_DISTANCE} of the number.`);
  if (view && view.status === 'playing') parts.push(`${livesText(view.attemptsRemaining)}.`);
  return { ...base, warm, announcement: parts.join(' ') };
}

export function startReaction(view: PublicView): Reaction {
  return reaction(
    {
      kind: 'start',
      tone: 'neutral',
      icon: 'sparkle',
      headline: `Pick a number from ${view.min} to ${view.max}`,
      line: `You have ${view.maxAttempts} lives. Tap a tile or type a number.`,
      motion: 'none',
    },
    view,
  );
}

/** Shown after a refresh, from the last guess; no random wording, so it reads the same every time. */
export function resumeReaction(view: PublicView): Reaction {
  const last = view.guesses[view.guesses.length - 1];
  if (!last) return startReaction(view);
  const side = last.feedback === 'higher' ? 'low' : 'high';
  return reaction(
    {
      kind: 'resume',
      tone: last.feedback === 'higher' ? 'cool' : 'warm',
      icon: last.feedback === 'higher' ? 'arrow-up' : 'arrow-down',
      headline: 'Welcome back!',
      line: `Your last guess, ${last.value}, was too ${side}.`, // the announcement adds the lives left
      motion: 'none',
    },
    view,
  );
}

/** The answer to a guess the server accepted while the round carries on. */
export function guessReaction(view: PublicView, record: GuessRecord, rng: Random, previousHeadline?: string): Reaction {
  const warm = record.close === true;
  if (record.missedClue) {
    const direction = record.feedback === 'higher' ? 'higher' : 'lower';
    const headline = pick(MISSED_HEADLINES, rng, previousHeadline);
    return reaction(
      {
        kind: 'missed_clue',
        tone: 'warning',
        icon: 'alert',
        headline,
        line: fill("You already learned it's {d} than {c} — {n} can't be it. That one cost a heart.", {
          d: direction,
          c: record.missedClue.contradicts,
          n: record.value,
        }),
        warm,
        motion: 'shake',
      },
      view,
    );
  }
  const wording = pick(record.feedback === 'higher' ? TOO_LOW : TOO_HIGH, rng, previousHeadline);
  return reaction(
    {
      kind: record.feedback === 'higher' ? 'higher' : 'lower',
      tone: record.feedback === 'higher' ? 'cool' : 'warm',
      icon: record.feedback === 'higher' ? 'arrow-up' : 'arrow-down',
      headline: wording.headline,
      line: fill(wording.line, { n: record.value }),
      warm,
      motion: record.feedback === 'higher' ? 'up' : 'down',
    },
    view,
  );
}

/** A repeat of an earlier guess: refused, and it costs nothing. */
export function duplicateReaction(view: PublicView, attempted: number): Reaction {
  const earlier = view.guesses.find((g) => g.value === attempted);
  const how = earlier?.feedback === 'higher' ? ' It was too low.' : earlier?.feedback === 'lower' ? ' It was too high.' : '';
  return reaction(
    {
      kind: 'duplicate',
      tone: 'neutral',
      icon: 'repeat',
      headline: 'Already tried!',
      line: `You tried ${attempted} already.${how} No heart lost.`,
      motion: 'shake',
    },
    view,
  );
}

/** Input the server refused. The page only sends 1-30, so this is a safety net with friendly words. */
export function invalidReaction(view: PublicView | null, code: RejectionCode | string, serverMessage: string): Reaction {
  const range = view ? `${view.min} to ${view.max}` : '1 to 30';
  const copy = ((): { headline: string; line: string } => {
    switch (code) {
      case 'EMPTY_GUESS':
        return { headline: 'Pick a number first', line: `Tap a tile or type a number from ${range}.` };
      case 'NOT_A_NUMBER':
      case 'NOT_INTEGER':
        return { headline: 'Whole numbers only', line: `Use a number from ${range}. No heart lost.` };
      case 'OUT_OF_RANGE':
        return { headline: 'Out of range', line: `Choose a number from ${range}. No heart lost.` };
      case 'GAME_OVER':
        return { headline: 'This round is over', line: 'Play again to start a new one.' };
      default:
        return { headline: "That didn't work", line: serverMessage || 'Please try again. No heart lost.' };
    }
  })();
  return reaction({ kind: 'invalid', tone: 'neutral', icon: 'info', motion: 'shake', ...copy }, view);
}

export function winReaction(view: FinishedView, rng: Random): Reaction {
  const used = view.guesses.length;
  return reaction(
    {
      kind: 'win',
      tone: 'success',
      icon: 'trophy',
      headline: pick(WIN_WORDS, rng),
      line: used === 1 ? 'You found it with your very first guess!' : `You found it in ${used} guesses.`,
      motion: 'pop',
    },
    null,
  );
}

/** What the clues had narrowed the number down to when the lives ran out. */
export function neededRange(view: FinishedView): { low: number; high: number; text: string } {
  const { low, high } = view.interval;
  const text = low === high ? `exactly ${low}` : `between ${low} and ${high}`;
  return { low, high, text };
}

export function lossReaction(view: FinishedView): Reaction {
  const lastGuess = view.guesses[view.guesses.length - 1];
  const close = lastGuess?.close === true;
  return reaction(
    {
      kind: 'loss',
      tone: 'danger',
      icon: 'heart-broken',
      headline: close ? 'So close!' : 'Out of lives',
      line: close ? 'You were within a few numbers. Every round teaches you something.' : 'Every round teaches you something.',
      motion: 'none',
    },
    null,
  );
}

/**
 * "This is what you'd have needed": the guess that would have won, and how far the clues had already
 * narrowed things down. A last guess that fell outside that range is called out kindly.
 */
export function neededLine(view: FinishedView): string {
  const needed = neededRange(view);
  const lastGuess = view.guesses[view.guesses.length - 1];
  const missed = lastGuess?.missedClue !== undefined;
  const what = needed.low === needed.high ? 'one more guess' : String(view.secret);
  const base = `This is what you'd have needed: ${what}. Your clues had narrowed it down to ${needed.text}.`;
  return missed ? `${base} Your last guess fell outside that range.` : base;
}
