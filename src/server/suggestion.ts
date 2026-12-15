// "Suggest Next Guess" on the server. The suggestion service sees only the
// public view of a game (never the secret). Whatever it answers is checked, and
// a simple fallback is used if it fails, takes too long or gives a bad number.
// Nothing here saves anything or changes a game.
//
// Hint modes (docs/observability.md, section 2) make the service misbehave on purpose,
// so that the validation and timeout paths can be shown on demand.

import type { PublicView } from '../shared/models.js';
import { lowestSuggestion, middleSuggestion, suggestionFits } from '../shared/suggestion.js';

/** Works out an idea for the next guess. Tests swap in services that fail or are slow. */
export interface SuggestionService {
  suggest(view: PublicView): Promise<number>;
}

/** The built-in service: it runs inside this server and needs nothing else. */
export const localSuggestionService: SuggestionService = {
  async suggest(view) {
    const value = middleSuggestion(view);
    if (value === undefined) throw new Error('No number is left to suggest.');
    return value;
  },
};

/** Why the fallback was used: the advice was refused, it came too late, or the service failed. */
export type FallbackReason = 'invalid' | 'timeout' | 'error';

export interface Suggestion {
  readonly value: number;
  /** "service" came from the service; "fallback" is the simple backup. */
  readonly source: 'service' | 'fallback';
  /** Present only for a fallback. */
  readonly reason?: FallbackReason;
}

export const DEFAULT_SUGGESTION_TIMEOUT_MS = 2000;

class SuggestionTimeout extends Error {}

/** Rejects after `ms` milliseconds. The returned `stop` clears the timer. */
function timeoutAfter(ms: number): { promise: Promise<never>; stop: () => void } {
  let timer: NodeJS.Timeout | undefined;
  const promise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new SuggestionTimeout('The suggestion service took too long.')), ms);
  });
  return { promise, stop: () => clearTimeout(timer) };
}

/**
 * Asks the service for a number and checks it. Returns undefined only when the
 * round is over (there is nothing to suggest).
 */
export async function getSuggestion(
  view: PublicView,
  service: SuggestionService = localSuggestionService,
  timeoutMs = DEFAULT_SUGGESTION_TIMEOUT_MS,
): Promise<Suggestion | undefined> {
  if (view.status !== 'playing') return undefined;

  const timeout = timeoutAfter(timeoutMs);
  let reason: FallbackReason = 'error';
  try {
    // A throw (even a synchronous one) or a late answer both end up in the catch below.
    const value = await Promise.race([Promise.resolve().then(() => service.suggest(view)), timeout.promise]);
    if (suggestionFits(view, value)) return { value, source: 'service' };
    reason = 'invalid'; // the service answered, but not with a possible next guess
  } catch (error) {
    reason = error instanceof SuggestionTimeout ? 'timeout' : 'error';
  } finally {
    timeout.stop();
  }

  const fallback = lowestSuggestion(view);
  return fallback === undefined ? undefined : { value: fallback, source: 'fallback', reason };
}

// ---------------------------------------------------------------------------
// Hint modes
// ---------------------------------------------------------------------------

export const HINT_MODES = ['success', 'validation', 'timeout'] as const;
export type HintMode = (typeof HINT_MODES)[number];

/** Reads NQ_HINT_MODE: not case sensitive, spaces ignored, empty means success. Anything else stops the start-up. */
export function parseHintMode(value: string | undefined): HintMode {
  const text = (value ?? '').trim().toLowerCase();
  if (text === '') return 'success';
  if ((HINT_MODES as readonly string[]).includes(text)) return text as HintMode;
  throw new Error(`NQ_HINT_MODE must be one of: ${HINT_MODES.join(', ')}.`);
}

/**
 * The advice service for a mode. "validation" gives advice the server has to refuse (the last guess again, or one
 * past the top of the game when there is none). "timeout" answers only after the timeout plus one second.
 */
export function simulatedSuggestionService(mode: HintMode, timeoutMs: number): SuggestionService {
  switch (mode) {
    case 'success':
      return localSuggestionService;
    case 'validation':
      return {
        async suggest(view) {
          return view.guesses.at(-1)?.value ?? view.max + 1;
        },
      };
    case 'timeout':
      return {
        suggest: () =>
          new Promise<number>((resolve) => {
            // unref: a pending simulated answer must not keep the process alive.
            setTimeout(() => resolve(1), timeoutMs + 1000).unref();
          }),
      };
  }
}
