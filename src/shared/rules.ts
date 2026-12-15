// Pure game rules. Nothing here generates randomness, reads the clock, or
// mutates its inputs: every function takes state and returns new state, so the
// same inputs always produce the same decision.

import {
  type Decision,
  type Feedback,
  type FinishedView,
  type GameConfig,
  type GuessKind,
  type GuessRecord,
  type GuessRejectionCode,
  type HintResult,
  type HintType,
  HINT_TYPES,
  type Interval,
  isHintType,
  type MissedClue,
  type PublicView,
  type Round,
} from './models.js';

export const DEFAULT_CONFIG: GameConfig = Object.freeze({
  min: 1,
  max: 30,
  maxAttempts: 5,
  hints: Object.freeze([
    Object.freeze({
      type: 'parity' as const,
      label: 'Even or odd',
      description: 'Tells you whether the number is even or odd.',
    }),
    Object.freeze({
      type: 'prime' as const,
      label: 'Prime check',
      description: 'Tells you whether the number is prime.',
    }),
    Object.freeze({
      type: 'divisibility' as const,
      label: 'Divisibility',
      description: 'Tells you whether the number is divisible by 3 and by 5.',
    }),
  ]),
});

// ---------------------------------------------------------------------------
// Hint mathematics
// ---------------------------------------------------------------------------

export function isPrime(n: number): boolean {
  if (!Number.isInteger(n) || n < 2) return false;
  for (let d = 2; d * d <= n; d++) {
    if (n % d === 0) return false;
  }
  return true;
}

export function computeHint(secret: number, type: HintType): HintResult {
  switch (type) {
    case 'parity': {
      const parity = secret % 2 === 0 ? 'even' : 'odd';
      return { type, parity, text: parity === 'even' ? 'Even' : 'Odd' };
    }
    case 'prime': {
      // 1 is a unit: by definition it is neither prime nor composite.
      if (secret === 1) {
        return { type, primality: 'neither', text: 'Neither prime nor composite' };
      }
      return isPrime(secret)
        ? { type, primality: 'prime', text: 'Prime' }
        : { type, primality: 'not-prime', text: 'Not prime' };
    }
    case 'divisibility': {
      const divisibleBy3 = secret % 3 === 0;
      const divisibleBy5 = secret % 5 === 0;
      const text =
        `${divisibleBy3 ? 'Divisible' : 'Not divisible'} by 3; ` +
        `${divisibleBy5 ? 'divisible' : 'not divisible'} by 5`;
      return { type, divisibleBy3, divisibleBy5, text };
    }
  }
}

// ---------------------------------------------------------------------------
// Guess parsing
// ---------------------------------------------------------------------------

export type ParseResult =
  | { readonly ok: true; readonly value: number }
  | { readonly ok: false; readonly code: GuessRejectionCode; readonly message: string };

const INTEGER_PATTERN = /^[+-]?\d+$/;
const DECIMAL_PATTERN = /^[+-]?(\d+\.\d*|\.\d+)$/;

/**
 * Accepts a JSON number or a string. Strings are trimmed, then must be a
 * plain integer: "10abc", "1e1" and "0x10" are rejected rather than coerced.
 */
export function parseGuess(raw: unknown, config: GameConfig = DEFAULT_CONFIG): ParseResult {
  let value: number;

  if (raw === null || raw === undefined) {
    return reject('EMPTY_GUESS', 'Enter a number before submitting.');
  }

  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return reject('NOT_A_NUMBER', 'That is not a number.');
    if (!Number.isInteger(raw)) return reject('NOT_INTEGER', 'Use a whole number, not a decimal.');
    value = raw;
  } else if (typeof raw === 'string') {
    const text = raw.trim();
    if (text === '') return reject('EMPTY_GUESS', 'Enter a number before submitting.');
    if (DECIMAL_PATTERN.test(text)) {
      return reject('NOT_INTEGER', 'Use a whole number, not a decimal.');
    }
    if (!INTEGER_PATTERN.test(text)) {
      return reject('NOT_A_NUMBER', `"${truncate(text)}" is not a whole number.`);
    }
    value = Number.parseInt(text, 10);
  } else {
    return reject('NOT_A_NUMBER', 'That is not a number.');
  }

  if (value < config.min || value > config.max) {
    return reject('OUT_OF_RANGE', `Choose a number from ${config.min} to ${config.max}.`);
  }
  return { ok: true, value };
}

function reject(code: GuessRejectionCode, message: string): ParseResult {
  return { ok: false, code, message };
}

function truncate(text: string): string {
  return text.length > 12 ? `${text.slice(0, 12)}…` : text;
}

// ---------------------------------------------------------------------------
// Round lifecycle
// ---------------------------------------------------------------------------

export function createRound(secret: number, config: GameConfig = DEFAULT_CONFIG): Round {
  if (!Number.isInteger(secret) || secret < config.min || secret > config.max) {
    throw new RangeError(`Secret must be an integer from ${config.min} to ${config.max}.`);
  }
  return {
    status: 'playing',
    config,
    secret,
    attemptsRemaining: config.maxAttempts,
    guesses: [],
    hints: [],
    interval: { low: config.min, high: config.max },
  };
}

export function compareGuess(guess: number, secret: number): Feedback {
  if (guess === secret) return 'correct';
  return guess < secret ? 'higher' : 'lower';
}

/**
 * Narrows the interval using one piece of feedback. Uses max/min so that a
 * guess outside the current interval (which is legal) can never widen it.
 */
export function narrowInterval(interval: Interval, guess: number, feedback: Feedback): Interval {
  switch (feedback) {
    case 'correct':
      return { low: guess, high: guess };
    case 'higher':
      return { low: Math.max(interval.low, guess + 1), high: interval.high };
    case 'lower':
      return { low: interval.low, high: Math.min(interval.high, guess - 1) };
  }
}

/** A wrong guess this close (inclusive) to the secret is flagged as `close`. */
export const WARM_DISTANCE = 3;

/**
 * Detects a guess that the earlier clues had already ruled out. The guess is
 * still legal (it costs an attempt) but the interval never moves for it.
 * `contradicts` is the earlier guess that set the nearest boundary: the
 * interval's edge is always one past that guess.
 */
export function findMissedClue(interval: Interval, guess: number): MissedClue | undefined {
  if (guess < interval.low) return { contradicts: interval.low - 1 };
  if (guess > interval.high) return { contradicts: interval.high + 1 };
  return undefined;
}

/** `missed_clue` when the guess contradicted an earlier clue, otherwise its direction. */
export function guessKind(record: GuessRecord): GuessKind {
  return record.missedClue ? 'missed_clue' : record.feedback;
}

function missedClueMessage(guess: number, feedback: Feedback, clue: MissedClue): string {
  const known = feedback === 'higher' ? 'higher' : 'lower';
  return `Missed clue: you already knew it is ${known} than ${clue.contradicts}, so ${guess} can't be it.`;
}

export function applyGuess(round: Round, raw: unknown): Decision {
  if (round.status !== 'playing') {
    return {
      accepted: false,
      round,
      code: 'GAME_OVER',
      message: 'This round is over. Choose Play Again to start a new one.',
    };
  }

  const parsed = parseGuess(raw, round.config);
  if (!parsed.ok) {
    return { accepted: false, round, code: parsed.code, message: parsed.message };
  }

  const guess = parsed.value;
  if (round.guesses.some((g) => g.value === guess)) {
    return {
      accepted: false,
      round,
      code: 'DUPLICATE_GUESS',
      message: `You already guessed ${guess}. Try a different number.`,
    };
  }

  const feedback = compareGuess(guess, round.secret);
  const missedClue = findMissedClue(round.interval, guess);
  const close = feedback !== 'correct' && Math.abs(guess - round.secret) <= WARM_DISTANCE;
  const record: GuessRecord = {
    value: guess,
    feedback,
    ...(missedClue ? { missedClue } : {}),
    ...(close ? { close: true as const } : {}),
  };
  const attemptsRemaining = round.attemptsRemaining - 1;
  const base = {
    config: round.config,
    secret: round.secret,
    attemptsRemaining,
    guesses: [...round.guesses, record],
    hints: round.hints,
    interval: narrowInterval(round.interval, guess, feedback),
  };

  // A correct guess wins even when it used the last attempt.
  if (feedback === 'correct') {
    const used = round.config.maxAttempts - attemptsRemaining;
    return {
      accepted: true,
      round: { ...base, status: 'won' },
      message: `Correct! The number was ${round.secret}. You found it in ${used} ${used === 1 ? 'guess' : 'guesses'}.`,
    };
  }

  if (missedClue) {
    const sentence = missedClueMessage(guess, feedback, missedClue);
    if (attemptsRemaining === 0) {
      return {
        accepted: true,
        round: { ...base, status: 'lost' },
        message: `${sentence} That was your last attempt. The number was ${round.secret}.`,
      };
    }
    return {
      accepted: true,
      round: { ...base, status: 'playing' },
      message: `${sentence} That cost an attempt.`,
    };
  }

  const direction = feedback === 'higher' ? 'Try higher' : 'Try lower';
  if (attemptsRemaining === 0) {
    return {
      accepted: true,
      round: { ...base, status: 'lost' },
      message: `${direction}, but that was your last attempt. The number was ${round.secret}.`,
    };
  }

  return { accepted: true, round: { ...base, status: 'playing' }, message: direction };
}

export function applyHint(round: Round, rawType: unknown): Decision {
  if (round.status !== 'playing') {
    return {
      accepted: false,
      round,
      code: 'GAME_OVER',
      message: 'Hints are unavailable because this round is over.',
    };
  }
  if (!isHintType(rawType) || !round.config.hints.some((h) => h.type === rawType)) {
    return {
      accepted: false,
      round,
      code: 'UNKNOWN_HINT',
      message: `Unknown hint. Choose one of: ${HINT_TYPES.join(', ')}.`,
    };
  }
  if (round.hints.some((h) => h.type === rawType)) {
    return {
      accepted: false,
      round,
      code: 'HINT_ALREADY_USED',
      message: 'You have already used that hint this round.',
    };
  }

  const result = computeHint(round.secret, rawType);
  return {
    accepted: true,
    round: { ...round, hints: [...round.hints, result] },
    message: `Hint: ${result.text}.`,
  };
}

// ---------------------------------------------------------------------------
// Public projection
// ---------------------------------------------------------------------------

/** The only shape that leaves the server. The secret is included only after the round ends. */
export function toPublicView(round: Round): PublicView {
  const used = new Set(round.hints.map((h) => h.type));
  const availableHints =
    round.status === 'playing'
      ? round.config.hints.map((h) => h.type).filter((t) => !used.has(t))
      : [];
  const fields = {
    min: round.config.min,
    max: round.config.max,
    maxAttempts: round.config.maxAttempts,
    attemptsRemaining: round.attemptsRemaining,
    hintsRemaining: availableHints.length,
    availableHints,
    interval: { ...round.interval },
    guesses: round.guesses.map((g) => ({ ...g })),
    hints: round.hints.map((h) => ({ ...h })),
  };
  if (round.status === 'playing') {
    return { status: 'playing', ...fields };
  }
  const finished: FinishedView = { status: round.status, secret: round.secret, ...fields };
  return finished;
}
