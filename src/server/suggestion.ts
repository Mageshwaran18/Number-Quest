// "Suggest Next Guess" on the server. The suggestion service sees only the
// public view of a game (never the secret). Whatever it answers is checked, and
// a simple fallback is used if it fails, takes too long or gives a bad number.
// Nothing here saves anything or changes a game.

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

export interface Suggestion {
  readonly value: number;
  /** "service" came from the service; "fallback" is the simple backup. */
  readonly source: 'service' | 'fallback';
}

export const DEFAULT_SUGGESTION_TIMEOUT_MS = 2000;

/** Rejects after `ms` milliseconds. The returned `stop` clears the timer. */
function timeoutAfter(ms: number): { promise: Promise<never>; stop: () => void } {
  let timer: NodeJS.Timeout | undefined;
  const promise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('The suggestion service took too long.')), ms);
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
  try {
    // A throw (even a synchronous one) or a late answer both end up in the catch below.
    const value = await Promise.race([Promise.resolve().then(() => service.suggest(view)), timeout.promise]);
    if (suggestionFits(view, value)) return { value, source: 'service' };
  } catch {
    // Failed or timed out: use the fallback.
  } finally {
    timeout.stop();
  }

  const fallback = lowestSuggestion(view);
  return fallback === undefined ? undefined : { value: fallback, source: 'fallback' };
}
