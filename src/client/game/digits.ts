// The number being typed on the keyboard. It holds one or two digits and is
// never anything but a valid guess (or empty), so what is on screen is always
// what Enter would send.

export type DigitAction =
  | { readonly type: 'digit'; readonly digit: string }
  | { readonly type: 'backspace' }
  | { readonly type: 'clear' }
  | { readonly type: 'set'; readonly value: number | null };

/**
 * Typing rules:
 *  - "1" then "2" gives 12.
 *  - A digit that would make the number too big (31, 35) or too long (a third
 *    digit) starts over with that digit: "3" then "5" shows 5.
 *  - A lone 0 is ignored, because 0 is not a guess.
 */
export function reduceDigits(buffer: string, action: DigitAction, min = 1, max = 30): string {
  switch (action.type) {
    case 'clear':
      return '';
    case 'backspace':
      return buffer.slice(0, -1);
    case 'set':
      return action.value === null ? '' : String(action.value);
    case 'digit': {
      if (!/^[0-9]$/.test(action.digit)) return buffer;
      const candidate = buffer + action.digit;
      const value = Number(candidate);
      if (candidate.length <= String(max).length && value >= min && value <= max) return candidate;
      const alone = Number(action.digit);
      return alone >= min && alone <= max ? action.digit : '';
    }
  }
}

/** The guess the buffer stands for, or null while it is empty. */
export function bufferValue(buffer: string): number | null {
  return buffer === '' ? null : Number(buffer);
}
