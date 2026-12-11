// Username rules, shared so the server and tests agree on one definition.
//
// A username is a display name only. Normalising it (Unicode NFC, trimmed,
// inner whitespace collapsed) means "Alice", " Alice " and "Alice" written
// with a combining accent all reach the same player. Matching is
// case-insensitive, so "alice" and "ALICE" are the same player too.

export const USERNAME_MIN = 2;
export const USERNAME_MAX = 20;

// Letters and digits from any script, with single inner spaces or - _ . '
// Must start and end with a letter or digit.
const USERNAME_PATTERN = /^[\p{L}\p{N}](?:[\p{L}\p{N}\p{M} _.'-]*[\p{L}\p{N}\p{M}])?$/u;

export type UsernameResult =
  | { readonly ok: true; readonly username: string; readonly key: string }
  | { readonly ok: false; readonly message: string };

export function validateUsername(raw: unknown): UsernameResult {
  if (typeof raw !== 'string') return { ok: false, message: 'Enter a name to play.' };

  const username = raw.normalize('NFC').trim().replace(/\s+/gu, ' ');
  if (username === '') return { ok: false, message: 'Enter a name to play.' };

  const length = [...username].length;
  if (length < USERNAME_MIN || length > USERNAME_MAX) {
    return { ok: false, message: `Names must be ${USERNAME_MIN} to ${USERNAME_MAX} characters long.` };
  }
  if (!USERNAME_PATTERN.test(username)) {
    return {
      ok: false,
      message: "Use letters, numbers, spaces and - _ . ' only, starting and ending with a letter or number.",
    };
  }
  return { ok: true, username, key: usernameKey(username) };
}

/** The value the database uses to decide whether two names are the same player. */
export function usernameKey(username: string): string {
  return username.normalize('NFC').toLowerCase();
}
