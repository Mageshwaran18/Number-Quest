import { afterEach, describe, expect, it, vi } from 'vitest';
import { bufferValue, type DigitAction, reduceDigits } from '../../src/client/game/digits.js';
import {
  duplicateReaction,
  guessReaction,
  invalidReaction,
  lossReaction,
  neededLine,
  neededRange,
  pick,
  type Random,
  type Reaction,
  resumeReaction,
  startReaction,
  winReaction,
} from '../../src/client/game/reactions.js';
import {
  livesText,
  markerFor,
  possibleCount,
  rangeText,
  type TileState,
  tileStates,
} from '../../src/client/game/tiles.js';
import type { FinishedView, GameConfig, GuessRecord, PublicView, Round } from '../../src/shared/models.js';
import { applyGuess, createRound, DEFAULT_CONFIG, toPublicView } from '../../src/shared/rules.js';
import { cases, show } from './cases.js';

// Every expected value below is worked out by hand from the intended behaviour:
//   - the board is 1-30, a round has 5 lives, a guess within 3 of the secret is "close";
//   - a guess outside the range earlier clues allow is a "missed clue": it costs a life
//     and leaves the range where it was.
// Views are built with the real rules (createRound / applyGuess / toPublicView) so they
// have exactly the shape the browser receives.

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

const UP = '↑'; // the marker for a guess that was too low
const DOWN = '↓'; // the marker for a guess that was too high
const CHECK = '✓'; // the marker for the correct guess
const STAR = '★'; // the marker for the number a lost round was looking for
const EM_DASH = '—';

/** rng values from 0 to 0.99. With at most four wordings, every wording gets picked at least once. */
const SWEEP: readonly number[] = [...Array.from({ length: 20 }, (_, i) => i * 0.05), 0.99];

/** A smaller game than the real one, to show the text follows the round and not fixed numbers. */
const SMALL: GameConfig = { ...DEFAULT_CONFIG, max: 10, maxAttempts: 3 };

const numbers = (from: number, to: number): number[] => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const occurrences = (text: string, part: string): number => text.split(part).length - 1;

/** Plays the guesses in order on a round with this secret; fails loudly if one is refused. */
function playRound(secret: number, guesses: readonly number[], config: GameConfig = DEFAULT_CONFIG): Round {
  let round = createRound(secret, config);
  for (const guess of guesses) {
    const decision = applyGuess(round, guess);
    if (!decision.accepted) throw new Error(`setup: guess ${guess} was refused with ${decision.code}`);
    round = decision.round;
  }
  return round;
}

function viewAfter(secret: number, ...guesses: number[]): PublicView {
  return toPublicView(playRound(secret, guesses));
}

function finishedAfter(secret: number, ...guesses: number[]): FinishedView {
  const view = viewAfter(secret, ...guesses);
  if (view.status === 'playing') throw new Error('setup: the round is still being played');
  return view;
}

function lastGuess(view: PublicView): GuessRecord {
  const record = view.guesses[view.guesses.length - 1];
  if (!record) throw new Error('setup: the view has no guesses');
  return record;
}

function tileOf(tiles: readonly TileState[], value: number): TileState {
  const found = tiles.find((tile) => tile.value === value);
  if (!found) throw new Error(`setup: no tile for ${value}`);
  return found;
}

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

// Playing views (the secret is 14 unless said otherwise).
const fresh = viewAfter(14); // 5 lives, range 1-30
const afterLow = viewAfter(14, 10); // 4 lives, range 11-30, last guess too low
const afterHigh = viewAfter(14, 20); // 4 lives, range 1-19, last guess too high
const afterMissedBelow = viewAfter(14, 4, 3); // 3 lives; 3 contradicts the earlier guess 4
const afterMissedAbove = viewAfter(14, 20, 25); // 3 lives; 25 contradicts the earlier guess 20
const oneLifeLeft = viewAfter(14, 1, 2, 3, 4); // 1 life
const smallFresh = toPublicView(createRound(7, SMALL)); // numbers 1-10, 3 lives

// Finished views.
const wonIn1 = finishedAfter(14, 14);
const wonIn3 = finishedAfter(14, 10, 12, 14);
const lostClose = finishedAfter(14, 1, 2, 3, 4, 12); // last guess is 2 away from 14
const lostFar = finishedAfter(14, 1, 2, 3, 4, 5); // last guess is 9 away

// Guess records for guessReaction, written out by hand.
const tooLow: GuessRecord = { value: 10, feedback: 'higher' };
const tooHigh: GuessRecord = { value: 20, feedback: 'lower' };
const closeTooLow: GuessRecord = { value: 12, feedback: 'higher', close: true };
const missedBelow: GuessRecord = { value: 3, feedback: 'higher', missedClue: { contradicts: 4 } };
const missedAbove: GuessRecord = { value: 25, feedback: 'lower', missedClue: { contradicts: 20 } };

afterEach(() => {
  vi.restoreAllMocks();
});

describe('test setup', () => {
  it('builds the views and records the tests rely on', () => {
    expect(afterLow.attemptsRemaining).toBe(4);
    expect(afterLow.interval).toEqual({ low: 11, high: 30 });
    expect(lastGuess(afterLow)).toEqual(tooLow);
    expect(lastGuess(afterHigh)).toEqual(tooHigh);
    expect(lastGuess(viewAfter(14, 12))).toEqual(closeTooLow);
    expect(lastGuess(afterMissedBelow)).toEqual(missedBelow);
    expect(lastGuess(afterMissedAbove)).toEqual(missedAbove);
    expect(oneLifeLeft.status).toBe('playing');
    expect(oneLifeLeft.attemptsRemaining).toBe(1);
    expect(smallFresh.max).toBe(10);
    expect(smallFresh.attemptsRemaining).toBe(3);
  });
});

// ---------------------------------------------------------------------------
// digits.ts
// ---------------------------------------------------------------------------

describe('reduceDigits', () => {
  const press = (buffer: string, key: string): string => reduceDigits(buffer, { type: 'digit', digit: key });
  const typeKeys = (keys: string, start = ''): string => [...keys].reduce((buffer, key) => press(buffer, key), start);
  const everyGuess = numbers(1, 30).map(String);

  describe('a digit that still makes a valid guess is added', () => {
    cases<[string, string, string]>(
      [
        ['', '1', '1'],
        ['', '7', '7'],
        ['', '9', '9'],
        ['1', '2', '12'],
        ['1', '0', '10'],
        ['1', '9', '19'],
        ['2', '0', '20'],
        ['2', '9', '29'],
        ['3', '0', '30'],
      ],
      (buffer, key, expected) => `${show(buffer)} then ${show(key)} gives ${show(expected)}`,
      (buffer, key, expected) => {
        expect(press(buffer, key)).toBe(expected);
      },
    );
  });

  describe('a digit that would make the number too big starts over with that digit', () => {
    cases<[string, string, string]>(
      [
        ['3', '1', '1'],
        ['3', '5', '5'],
        ['3', '9', '9'],
        ['4', '2', '2'],
        ['9', '9', '9'],
      ],
      (buffer, key, expected) => `${show(buffer)} then ${show(key)} gives ${show(expected)}`,
      (buffer, key, expected) => {
        expect(press(buffer, key)).toBe(expected);
      },
    );
  });

  describe('a third digit starts over with that digit', () => {
    cases<[string, string, string]>(
      [
        ['12', '5', '5'],
        ['12', '3', '3'],
        ['30', '1', '1'],
        ['29', '9', '9'],
      ],
      (buffer, key, expected) => `${show(buffer)} then ${show(key)} gives ${show(expected)}`,
      (buffer, key, expected) => {
        expect(press(buffer, key)).toBe(expected);
      },
    );
  });

  describe('zero is never a guess', () => {
    cases<[string, string, string]>(
      [
        ['', '0', ''], // a lone 0 is ignored
        ['12', '0', ''], // 120 is too long, so it starts over with 0, which is not a guess
        ['10', '0', ''],
        ['30', '0', ''],
        ['4', '0', ''], // 40 is too big, so it starts over with 0
      ],
      (buffer, key, expected) => `${show(buffer)} then ${show(key)} gives ${show(expected)}`,
      (buffer, key, expected) => {
        expect(press(buffer, key)).toBe(expected);
      },
    );
  });

  describe('keys that are not a single digit are ignored', () => {
    cases<[string, string]>(
      [
        ['', 'a'],
        ['12', 'a'],
        ['1', ' '],
        ['1', '-'],
        ['1', '+'],
        ['1', '.'],
        ['1', 'e'],
        ['12', ''],
        ['1', '12'], // two characters are not one digit
        ['1', '1\n'],
        ['1', '٣'], // an Arabic-Indic three
        ['1', '２'], // a full-width two
      ],
      (buffer, key) => `${show(key)} leaves ${show(buffer)} as it is`,
      (buffer, key) => {
        expect(press(buffer, key)).toBe(buffer);
      },
    );
  });

  describe('backspace', () => {
    cases<[string, string]>(
      [
        ['12', '1'],
        ['30', '3'],
        ['10', '1'],
        ['7', ''],
        ['', ''], // safe on an empty buffer
      ],
      (buffer, expected) => `turns ${show(buffer)} into ${show(expected)}`,
      (buffer, expected) => {
        expect(reduceDigits(buffer, { type: 'backspace' })).toBe(expected);
      },
    );

    it('can be pressed again and again on an empty buffer', () => {
      let buffer = '';
      for (let i = 0; i < 5; i++) buffer = reduceDigits(buffer, { type: 'backspace' });
      expect(buffer).toBe('');
    });
  });

  describe('clear', () => {
    cases<[string]>(
      [[''], ['7'], ['12'], ['30']],
      (buffer) => `empties ${show(buffer)}`,
      (buffer) => {
        expect(reduceDigits(buffer, { type: 'clear' })).toBe('');
      },
    );
  });

  describe('set', () => {
    cases<[string, number | null, string]>(
      [
        ['', null, ''],
        ['12', null, ''],
        ['', 7, '7'],
        ['12', 7, '7'], // replaces what was typed
        ['5', 1, '1'],
        ['', 30, '30'],
      ],
      (buffer, value, expected) => `set(${value}) on ${show(buffer)} gives ${show(expected)}`,
      (buffer, value, expected) => {
        expect(reduceDigits(buffer, { type: 'set', value })).toBe(expected);
      },
    );

    it('lets the player keep typing after a tile was chosen: 2 then 5 gives 25', () => {
      const chosen = reduceDigits('', { type: 'set', value: 2 });
      expect(press(chosen, '5')).toBe('25');
    });

    it('starts over when typing makes a chosen number too big: 7 then 5 gives 5', () => {
      const chosen = reduceDigits('', { type: 'set', value: 7 });
      expect(press(chosen, '5')).toBe('5');
    });
  });

  describe('typing a whole sequence of keys', () => {
    cases<[string, string]>(
      [
        ['12', '12'],
        ['35', '5'],
        ['31', '1'],
        ['30', '30'],
        ['3512', '12'], // 3, then 35 -> 5, then 51 -> 1, then 12
        ['305', '5'], // 30, then 305 is too long
        ['1230', '30'], // 12, then 123 -> 3, then 30
        ['2929', '29'], // 29, then 292 -> 2, then 29
        ['999', '9'],
        ['100', ''], // 10, then 100 is too long and starts over with 0
        ['07', '7'], // the 0 is ignored, so there is never a leading zero
        ['0', ''],
        ['00', ''],
      ],
      (keys, expected) => `typing ${show(keys)} gives ${show(expected)}`,
      (keys, expected) => {
        expect(typeKeys(keys)).toBe(expected);
      },
    );
  });

  describe('what the buffer can hold', () => {
    it('is only ever empty or a whole number from 1 to 30, whatever digits are typed', () => {
      const seen = new Set<string>(['']);
      const queue: string[] = [''];
      while (queue.length > 0) {
        const buffer = queue.shift() as string;
        for (const key of '0123456789') {
          const next = press(buffer, key);
          if (!seen.has(next)) {
            seen.add(next);
            queue.push(next);
          }
        }
      }
      expect([...seen].sort()).toEqual(['', ...everyGuess].sort());
    });

    it('stays valid when backspace is pressed on any of those buffers', () => {
      const valid = new Set(['', ...everyGuess]);
      const broken = [...valid].filter((buffer) => !valid.has(reduceDigits(buffer, { type: 'backspace' })));
      expect(broken).toEqual([]);
    });

    it('never starts with a zero', () => {
      const leadingZero: string[] = [];
      for (const start of ['', ...everyGuess]) {
        for (const key of '0123456789') {
          const next = press(start, key);
          if (next.startsWith('0')) leadingZero.push(`${start}+${key}`);
        }
      }
      expect(leadingZero).toEqual([]);
    });
  });

  describe('a different range', () => {
    cases<[string, string, number, number, string]>(
      [
        ['', '5', 1, 9, '5'],
        ['5', '5', 1, 9, '5'], // 55 is too big for 1-9
        ['1', '0', 1, 9, ''], // 10 is too big for 1-9, and 0 is not a guess
        ['1', '0', 1, 100, '10'],
        ['10', '0', 1, 100, '100'], // 100 is allowed when the top is 100
        ['10', '1', 1, 100, '1'], // 101 is too big
        ['100', '5', 1, 100, '5'], // a fourth digit is too long
        ['1', '2', 1, 12, '12'],
        ['1', '3', 1, 12, '3'], // 13 is too big for 1-12
        ['', '3', 5, 30, ''], // a lone digit below the lowest guess is ignored, like a lone 0
        ['', '5', 5, 30, '5'],
      ],
      (buffer, key, min, max, expected) =>
        `${show(buffer)} then ${show(key)} in ${min}-${max} gives ${show(expected)}`,
      (buffer, key, min, max, expected) => {
        expect(reduceDigits(buffer, { type: 'digit', digit: key }, min, max)).toBe(expected);
      },
    );
  });

  it('does not change anything for an action it was given twice in a row (clear then clear)', () => {
    const clear: DigitAction = { type: 'clear' };
    expect(reduceDigits(reduceDigits('12', clear), clear)).toBe('');
  });
});

describe('bufferValue', () => {
  cases<[string, number | null]>(
    [
      ['', null],
      ['1', 1],
      ['7', 7],
      ['12', 12],
      ['30', 30],
    ],
    (buffer, expected) => `${show(buffer)} stands for ${expected}`,
    (buffer, expected) => {
      expect(bufferValue(buffer)).toBe(expected);
    },
  );

  it('reads a typed 0 then 7 as 7, because the leading zero can never be stored', () => {
    const buffer = [...'07'].reduce((b, key) => reduceDigits(b, { type: 'digit', digit: key }), '');
    expect(buffer).toBe('7');
    expect(bufferValue(buffer)).toBe(7);
  });

  it('reads back every number from 1 to 30 after typing its digits', () => {
    const wrong = numbers(1, 30).filter((n) => {
      const typed = [...String(n)].reduce((b, key) => reduceDigits(b, { type: 'digit', digit: key }), '');
      return bufferValue(typed) !== n;
    });
    expect(wrong).toEqual([]);
  });

  it('reads back every number from 1 to 30 after choosing its tile', () => {
    const wrong = numbers(1, 30).filter((n) => bufferValue(reduceDigits('', { type: 'set', value: n })) !== n);
    expect(wrong).toEqual([]);
  });

  it('reads an emptied buffer as no guess', () => {
    expect(bufferValue(reduceDigits('12', { type: 'clear' }))).toBeNull();
    expect(bufferValue(reduceDigits('5', { type: 'backspace' }))).toBeNull();
    expect(bufferValue(reduceDigits('5', { type: 'set', value: null }))).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// tiles.ts
// ---------------------------------------------------------------------------

describe('markerFor', () => {
  cases<[Parameters<typeof markerFor>[0], string]>(
    [
      ['higher', UP],
      ['lower', DOWN],
      ['correct', CHECK],
      [null, ''],
    ],
    (feedback, expected) => `${show(feedback)} gives ${show(expected)}`,
    (feedback, expected) => {
      expect(markerFor(feedback)).toBe(expected);
    },
  );
});

describe('tileStates', () => {
  describe('a fresh round', () => {
    const tiles = tileStates(fresh, null, null);

    it('has 30 tiles numbered 1 to 30 in order', () => {
      expect(tiles).toHaveLength(30);
      expect(tiles.map((tile) => tile.value)).toEqual(numbers(1, 30));
    });

    it('has nothing ruled out', () => {
      expect(tiles.filter((tile) => tile.ruledOut).map((tile) => tile.value)).toEqual([]);
    });

    it('has nothing guessed, marked, selected, suggested or pointed at', () => {
      const touched = tiles.filter(
        (tile) =>
          tile.guessed !== null ||
          tile.missedClue ||
          tile.selected ||
          tile.suggested ||
          tile.onlyChoice ||
          tile.answer ||
          tile.marker !== '',
      );
      expect(touched.map((tile) => tile.value)).toEqual([]);
    });
  });

  it('follows the range of the round: a 1-10 round has ten tiles', () => {
    const tiles = tileStates(smallFresh, null, null);
    expect(tiles.map((tile) => tile.value)).toEqual(numbers(1, 10));
  });

  describe('after guessing 10 when the secret is 14 (range 11-30)', () => {
    const tiles = tileStates(afterLow, null, null);

    it('rules out 1 to 9 and nothing else', () => {
      expect(tiles.filter((tile) => tile.ruledOut).map((tile) => tile.value)).toEqual(numbers(1, 9));
    });

    it('shows 10 as guessed "higher" with an up arrow, and not ruled out', () => {
      const tile = tileOf(tiles, 10);
      expect(tile.guessed).toBe('higher');
      expect(tile.marker).toBe(UP);
      expect(tile.ruledOut).toBe(false);
      expect(tile.missedClue).toBe(false);
    });

    it('leaves 11 to 30 plain', () => {
      const notPlain = numbers(11, 30).filter((n) => {
        const tile = tileOf(tiles, n);
        return tile.guessed !== null || tile.ruledOut || tile.marker !== '' || tile.missedClue;
      });
      expect(notPlain).toEqual([]);
    });

    it('marks only the guessed tile with an arrow', () => {
      expect(tiles.filter((tile) => tile.marker !== '').map((tile) => tile.value)).toEqual([10]);
    });
  });

  describe('after guessing 20 when the secret is 14 (range 1-19)', () => {
    const tiles = tileStates(afterHigh, null, null);

    it('rules out 21 to 30 and nothing else', () => {
      expect(tiles.filter((tile) => tile.ruledOut).map((tile) => tile.value)).toEqual(numbers(21, 30));
    });

    it('shows 20 as guessed "lower" with a down arrow, and not ruled out', () => {
      const tile = tileOf(tiles, 20);
      expect(tile.guessed).toBe('lower');
      expect(tile.marker).toBe(DOWN);
      expect(tile.ruledOut).toBe(false);
    });
  });

  it('rules out both ends once the range has been narrowed from both sides (guesses 10 and 20)', () => {
    const tiles = tileStates(viewAfter(14, 10, 20), null, null);
    expect(tiles.filter((tile) => tile.ruledOut).map((tile) => tile.value)).toEqual([...numbers(1, 9), ...numbers(21, 30)]);
    expect(tileOf(tiles, 10).marker).toBe(UP);
    expect(tileOf(tiles, 20).marker).toBe(DOWN);
  });

  describe('selected and suggested', () => {
    it('marks only the selected number as selected', () => {
      const tiles = tileStates(fresh, 5, null);
      expect(tiles.filter((tile) => tile.selected).map((tile) => tile.value)).toEqual([5]);
      expect(tiles.filter((tile) => tile.suggested)).toEqual([]);
    });

    it('marks only the suggested number as suggested', () => {
      const tiles = tileStates(fresh, null, 8);
      expect(tiles.filter((tile) => tile.suggested).map((tile) => tile.value)).toEqual([8]);
      expect(tiles.filter((tile) => tile.selected)).toEqual([]);
    });

    it('can mark one number as both selected and suggested', () => {
      const tile = tileOf(tileStates(fresh, 8, 8), 8);
      expect(tile.selected).toBe(true);
      expect(tile.suggested).toBe(true);
    });

    it('can mark two different numbers, one selected and one suggested', () => {
      const tiles = tileStates(fresh, 5, 8);
      expect(tiles.filter((tile) => tile.selected).map((tile) => tile.value)).toEqual([5]);
      expect(tiles.filter((tile) => tile.suggested).map((tile) => tile.value)).toEqual([8]);
    });

    it('marks nothing when both are null', () => {
      const tiles = tileStates(afterLow, null, null);
      expect(tiles.filter((tile) => tile.selected || tile.suggested)).toEqual([]);
    });

    it('does not mark a suggestion that was already guessed', () => {
      const tile = tileOf(tileStates(afterLow, null, 10), 10);
      expect(tile.suggested).toBe(false);
    });

    it('still marks a suggestion that has not been guessed', () => {
      const tile = tileOf(tileStates(afterLow, null, 12), 12);
      expect(tile.suggested).toBe(true);
    });

    it('follows the selected argument even for a number that was guessed', () => {
      const tile = tileOf(tileStates(afterLow, 10, null), 10);
      expect(tile.selected).toBe(true);
    });

    it('marks no tile when the selected or suggested number is not on the board', () => {
      const tiles = tileStates(fresh, 99, 0);
      expect(tiles).toHaveLength(30);
      expect(tiles.filter((tile) => tile.selected || tile.suggested)).toEqual([]);
    });
  });

  describe('missed clues', () => {
    it('flags a guess below the range (5 after 10 when the secret is 14)', () => {
      const tiles = tileStates(viewAfter(14, 10, 5), null, null);
      expect(tiles.filter((tile) => tile.missedClue).map((tile) => tile.value)).toEqual([5]);
      const tile = tileOf(tiles, 5);
      expect(tile.guessed).toBe('higher');
      expect(tile.marker).toBe(UP);
      expect(tile.ruledOut).toBe(false);
    });

    it('flags a guess above the range (25 after 20 when the secret is 14)', () => {
      const tiles = tileStates(afterMissedAbove, null, null);
      expect(tiles.filter((tile) => tile.missedClue).map((tile) => tile.value)).toEqual([25]);
      const tile = tileOf(tiles, 25);
      expect(tile.guessed).toBe('lower');
      expect(tile.marker).toBe(DOWN);
    });

    it('does not flag the guess that set the clue', () => {
      const tiles = tileStates(viewAfter(14, 10, 5), null, null);
      expect(tileOf(tiles, 10).missedClue).toBe(false);
    });

    it('does not flag a guess that was useful', () => {
      const tiles = tileStates(afterLow, null, null);
      expect(tiles.filter((tile) => tile.missedClue)).toEqual([]);
    });

    it('still rules out the other numbers the clues exclude (not the guessed 5 or 10)', () => {
      const tiles = tileStates(viewAfter(14, 10, 5), null, null);
      expect(tiles.filter((tile) => tile.ruledOut).map((tile) => tile.value)).toEqual([1, 2, 3, 4, 6, 7, 8, 9]);
    });
  });

  describe('the only choice left', () => {
    const collapsed = viewAfter(14, 13, 15); // the number must be 14, and the round is still on

    it('is pointed at once the range has collapsed to one number', () => {
      expect(collapsed.status).toBe('playing');
      const tiles = tileStates(collapsed, null, null);
      expect(tiles.filter((tile) => tile.onlyChoice).map((tile) => tile.value)).toEqual([14]);
      expect(tileOf(tiles, 14).ruledOut).toBe(false);
    });

    it('rules out the other 27 numbers, but not the guessed 13 and 15', () => {
      // 30 numbers: 14 is open, 13 and 15 are guessed, so the other 27 are ruled out.
      const tiles = tileStates(collapsed, null, null);
      expect(tiles.filter((tile) => tile.ruledOut)).toHaveLength(27);
      expect(tileOf(tiles, 13).ruledOut).toBe(false);
      expect(tileOf(tiles, 15).ruledOut).toBe(false);
    });

    cases<[number, number, number]>(
      [
        [30, 29, 30], // secret 30, guess 29: it must be 30
        [1, 2, 1], // secret 1, guess 2: it must be 1
      ],
      (secret, guess, only) => `is tile ${only} when the secret is ${secret} and ${guess} was guessed`,
      (secret, guess, only) => {
        const tiles = tileStates(viewAfter(secret, guess), null, null);
        expect(tiles.filter((tile) => tile.onlyChoice).map((tile) => tile.value)).toEqual([only]);
      },
    );

    it('is not pointed at while two or more numbers are possible', () => {
      expect(tileStates(afterLow, null, null).filter((tile) => tile.onlyChoice)).toEqual([]);
      expect(tileStates(viewAfter(14, 13), null, null).filter((tile) => tile.onlyChoice)).toEqual([]);
    });

    it('is not pointed at after the round has been lost, even though the range is one number', () => {
      const lost = viewAfter(14, 13, 15, 1, 2, 3);
      expect(lost.status).toBe('lost');
      expect(lost.interval).toEqual({ low: 14, high: 14 });
      expect(tileStates(lost, null, null).filter((tile) => tile.onlyChoice)).toEqual([]);
    });

    it('is not pointed at after the round has been won', () => {
      const won = viewAfter(14, 13, 15, 14);
      expect(won.status).toBe('won');
      expect(tileStates(won, null, null).filter((tile) => tile.onlyChoice)).toEqual([]);
    });
  });

  describe('a finished round', () => {
    it('puts a check mark on the correct tile of a won round', () => {
      const tiles = tileStates(viewAfter(14, 10, 14), null, null);
      const tile = tileOf(tiles, 14);
      expect(tile.guessed).toBe('correct');
      expect(tile.marker).toBe(CHECK);
      expect(tiles.filter((t) => t.marker === CHECK).map((t) => t.value)).toEqual([14]);
    });

    it('keeps the arrow on the earlier guesses of a won round', () => {
      const tiles = tileStates(viewAfter(14, 10, 20, 14), null, null);
      expect(tileOf(tiles, 10).marker).toBe(UP);
      expect(tileOf(tiles, 20).marker).toBe(DOWN);
    });

    it('shows every guess of a lost round with its arrow and no check mark', () => {
      const tiles = tileStates(viewAfter(14, 1, 2, 3, 4, 20), null, null);
      expect(tiles.filter((t) => t.marker === UP).map((t) => t.value)).toEqual([1, 2, 3, 4]);
      expect(tiles.filter((t) => t.marker === DOWN).map((t) => t.value)).toEqual([20]);
      expect(tiles.filter((t) => t.marker === CHECK)).toEqual([]);
    });

    it('still makes 30 tiles', () => {
      expect(tileStates(wonIn3, null, null)).toHaveLength(30);
      expect(tileStates(lostFar, null, null)).toHaveLength(30);
    });

    it('shows the number a lost round was looking for, and spells it out for screen readers', () => {
      // Five guesses, none of them 14: the round is lost, and 14 was never guessed.
      const lost = viewAfter(14, 1, 2, 3, 4, 20);
      expect(lost.status).toBe('lost');
      const tiles = tileStates(lost, null, null);
      expect(tiles.filter((t) => t.answer).map((t) => t.value)).toEqual([14]);
      const answer = tileOf(tiles, 14);
      expect(answer.marker).toBe(STAR);
      expect(answer.guessed).toBeNull();
      expect(answer.label).toBe('14, the number it was');
    });

    it('shows no answer while the round is on, and none after a win (the correct guess already says it)', () => {
      for (const view of [fresh, afterLow, afterHigh, viewAfter(14, 10, 14), wonIn1, wonIn3]) {
        expect(tileStates(view, null, null).filter((t) => t.answer)).toEqual([]);
      }
    });

    it('leaves the other tiles of a lost round as they were', () => {
      const lost = viewAfter(14, 1, 2, 3, 4, 20);
      const tiles = tileStates(lost, null, null);
      expect(tiles.filter((t) => t.marker === STAR)).toHaveLength(1);
      expect(tiles.filter((t) => t.marker === UP).map((t) => t.value)).toEqual([1, 2, 3, 4]);
      expect(tiles.filter((t) => t.marker === DOWN).map((t) => t.value)).toEqual([20]);
    });
  });

  describe('labels for screen readers', () => {
    // 10 and 20 narrowed the range to 11-19; 5 and 25 were missed clues. 12 is selected, 15 suggested.
    const mixed = viewAfter(14, 10, 20, 5, 25);
    const tiles = tileStates(mixed, 12, 15);
    const label = (value: number): string => tileOf(tiles, value).label;

    it('sets up the mixed round as described', () => {
      expect(mixed.status).toBe('playing');
      expect(mixed.interval).toEqual({ low: 11, high: 19 });
    });

    it('contains its own number, as a whole number, on every tile', () => {
      const missing = tiles.filter((tile) => !new RegExp(`\\b${tile.value}\\b`).test(tile.label));
      expect(missing.map((tile) => tile.value)).toEqual([]);
    });

    it('is just about the number for a tile with nothing to say', () => {
      expect(label(13)).toMatch(/\b13\b/);
      expect(label(13)).not.toMatch(/ruled out|too low|too high|selected|suggested|missed|only/);
    });

    it('says "ruled out" for a number the clues exclude', () => {
      expect(label(3)).toMatch(/\b3\b/);
      expect(label(3)).toContain('ruled out');
      expect(label(28)).toContain('ruled out');
    });

    it('says "too low" for a guess that was too low', () => {
      expect(label(10)).toMatch(/\b10\b/);
      expect(label(10)).toContain('too low');
      expect(label(10)).not.toContain('too high');
    });

    it('says "too high" for a guess that was too high', () => {
      expect(label(20)).toMatch(/\b20\b/);
      expect(label(20)).toContain('too high');
      expect(label(20)).not.toContain('too low');
    });

    it('does not call a guessed number "ruled out"', () => {
      expect(label(10)).not.toContain('ruled out');
      expect(label(20)).not.toContain('ruled out');
    });

    it('says "selected" for the selected tile', () => {
      expect(label(12)).toMatch(/\b12\b/);
      expect(label(12)).toContain('selected');
    });

    it('says "suggested" for the suggested tile', () => {
      expect(label(15)).toMatch(/\b15\b/);
      expect(label(15)).toContain('suggested');
    });

    it('says a missed clue was a missed clue, as well as which way it pointed', () => {
      expect(label(5)).toMatch(/missed clue/i);
      expect(label(5)).toContain('too low');
      expect(label(25)).toMatch(/missed clue/i);
      expect(label(25)).toContain('too high');
      expect(label(10)).not.toMatch(/missed clue/i);
    });

    it('says the number is the only one left', () => {
      const only = tileOf(tileStates(viewAfter(14, 13, 15), null, null), 14);
      expect(only.label).toMatch(/\b14\b/);
      expect(only.label).toMatch(/only/i);
    });

    it('calls the right answer of a won round correct', () => {
      const won = tileOf(tileStates(viewAfter(14, 10, 14), null, null), 14);
      expect(won.label).toMatch(/\b14\b/);
      expect(won.label).toMatch(/correct/i);
    });

    it('mentions "ruled out", "selected", "suggested", "too low" and "too high" exactly when the tile is in that state', () => {
      const wrong = tiles.filter(
        (tile) =>
          tile.label.includes('ruled out') !== tile.ruledOut ||
          tile.label.includes('selected') !== tile.selected ||
          tile.label.includes('suggested') !== tile.suggested ||
          tile.label.includes('too low') !== (tile.guessed === 'higher') ||
          tile.label.includes('too high') !== (tile.guessed === 'lower'),
      );
      expect(wrong.map((tile) => `${tile.value}: ${tile.label}`)).toEqual([]);
    });

    it('is tidy: no placeholder words, stray commas or padding', () => {
      const messy = tiles.filter(
        (tile) =>
          /undefined|null|NaN|\[object/.test(tile.label) ||
          /,\s*,/.test(tile.label) ||
          tile.label.startsWith(',') ||
          tile.label.endsWith(',') ||
          tile.label !== tile.label.trim() ||
          tile.label === '',
      );
      expect(messy.map((tile) => `${tile.value}: ${JSON.stringify(tile.label)}`)).toEqual([]);
    });

    it('can say several things about one tile: a suggested and selected tile', () => {
      const both = tileOf(tileStates(fresh, 8, 8), 8);
      expect(both.label).toContain('selected');
      expect(both.label).toContain('suggested');
    });
  });
});

describe('rangeText', () => {
  it('says "Anywhere from 1 to 30" for a fresh round', () => {
    expect(rangeText(fresh)).toBe('Anywhere from 1 to 30');
  });

  it('says "Anywhere from 1 to 10" for a fresh round of a smaller game', () => {
    expect(rangeText(smallFresh)).toBe('Anywhere from 1 to 10');
  });

  it('says "Between 11 and 30" after a guess of 10 when the secret is 14', () => {
    expect(rangeText(afterLow)).toBe('Between 11 and 30');
  });

  it('says "Between 1 and 19" after a guess of 20 when the secret is 14', () => {
    expect(rangeText(afterHigh)).toBe('Between 1 and 19');
  });

  it('says "Between 11 and 19" after guesses of 10 and 20', () => {
    expect(rangeText(viewAfter(14, 10, 20))).toBe('Between 11 and 19');
  });

  it('does not change after a missed clue', () => {
    expect(rangeText(viewAfter(14, 10, 5))).toBe('Between 11 and 30');
  });

  it('says "It must be 14!" once only 14 is left', () => {
    expect(rangeText(viewAfter(14, 13, 15))).toBe('It must be 14!');
  });

  cases<[number, number, string]>(
    [
      [30, 29, 'It must be 30!'],
      [1, 2, 'It must be 1!'],
    ],
    (secret, guess, expected) => `says ${show(expected)} when the secret is ${secret} and ${guess} was guessed`,
    (secret, guess, expected) => {
      expect(rangeText(viewAfter(secret, guess))).toBe(expected);
    },
  );

  it('reveals the number of a won round: "The number was 14"', () => {
    expect(rangeText(wonIn3)).toBe('The number was 14');
    expect(rangeText(wonIn1)).toBe('The number was 14');
  });

  it('reveals the number of a lost round: "The number was 14"', () => {
    expect(rangeText(lostFar)).toBe('The number was 14');
    expect(rangeText(lostClose)).toBe('The number was 14');
  });

  it('reveals a different secret too', () => {
    expect(rangeText(finishedAfter(27, 1, 2, 3, 4, 5))).toBe('The number was 27');
  });
});

describe('possibleCount', () => {
  it('is 30 for a fresh round', () => {
    expect(possibleCount(fresh)).toBe(30);
  });

  it('is 10 for a fresh round of a smaller game', () => {
    expect(possibleCount(smallFresh)).toBe(10);
  });

  it('counts the numbers from 11 to 30 after a guess of 10: 20', () => {
    expect(possibleCount(afterLow)).toBe(20);
  });

  it('counts the numbers from 1 to 19 after a guess of 20: 19', () => {
    expect(possibleCount(afterHigh)).toBe(19);
  });

  it('counts the numbers from 11 to 19 after guesses of 10 and 20: 9', () => {
    expect(possibleCount(viewAfter(14, 10, 20))).toBe(9);
  });

  it('is 1 once the range has collapsed', () => {
    expect(possibleCount(viewAfter(14, 13, 15))).toBe(1);
  });

  it('is not changed by a missed clue', () => {
    expect(possibleCount(viewAfter(14, 10, 5))).toBe(20);
  });

  it('leaves out numbers that were already tried (a hand-built view with two guesses inside the range)', () => {
    const tried: PublicView = {
      ...fresh,
      guesses: [
        { value: 5, feedback: 'higher' },
        { value: 6, feedback: 'higher' },
      ],
    };
    expect(possibleCount(tried)).toBe(28);
  });

  it('does not take away a tried number that is outside the range anyway', () => {
    // 10 was tried but 11-30 are the only numbers left: 20, not 19.
    expect(possibleCount(afterLow)).toBe(20);
  });

  it('is 0 for a won round', () => {
    expect(possibleCount(wonIn1)).toBe(0);
    expect(possibleCount(wonIn3)).toBe(0);
  });

  it('is 0 for a lost round', () => {
    expect(possibleCount(lostFar)).toBe(0);
    expect(possibleCount(viewAfter(14, 13, 15, 1, 2, 3))).toBe(0);
  });
});

describe('livesText', () => {
  cases<[number, string]>(
    [
      [0, 'No lives left'],
      [1, '1 life left'],
      [2, '2 lives left'],
      [3, '3 lives left'],
      [4, '4 lives left'],
      [5, '5 lives left'],
      [-1, 'No lives left'],
    ],
    (left, expected) => `livesText(${left}) is ${show(expected)}`,
    (left, expected) => {
      expect(livesText(left)).toBe(expected);
    },
  );

  // "No lives left" beside "You won!" reads as a mistake, so a win on the last life is worded as a win.
  cases<[number, boolean, string]>(
    [
      [0, true, 'Won on the last life'],
      [-1, true, 'Won on the last life'],
      [0, false, 'No lives left'],
      [1, true, '1 life left'],
      [4, true, '4 lives left'],
    ],
    (left, won, expected) => `livesText(${left}, ${won}) is ${show(expected)}`,
    (left, won, expected) => {
      expect(livesText(left, won)).toBe(expected);
    },
  );
});

// ---------------------------------------------------------------------------
// reactions.ts
// ---------------------------------------------------------------------------

describe('pick', () => {
  const four = ['a', 'b', 'c', 'd'] as const;

  // Every item is equally likely: an rng value r picks item number floor(r x 4).
  cases<[number, string]>(
    [
      [0, 'a'],
      [0.2, 'a'], // 0.8 rounds up to 1, but the item is 0
      [0.25, 'b'],
      [0.3, 'b'],
      [0.5, 'c'],
      [0.6, 'c'],
      [0.75, 'd'],
      [0.9, 'd'],
      [0.99, 'd'],
    ],
    (value, expected) => `an rng of ${value} picks ${show(expected)} out of four`,
    (value, expected) => {
      expect(pick(four, () => value)).toBe(expected);
    },
  );

  // With the previous item taken out, three are left and each is equally likely: item number floor(r x 3).
  cases<[number, string, string]>(
    [
      [0, 'a', 'b'], // left: b c d
      [0.5, 'a', 'c'], // 1.5 -> item 1
      [0.99, 'a', 'd'],
      [0, 'b', 'a'], // left: a c d
      [0.4, 'b', 'c'], // 1.2 -> item 1
      [0.99, 'b', 'd'],
      [0.5, 'c', 'b'], // left: a b d
      [0.2, 'd', 'a'], // left: a b c; 0.6 -> item 0
      [0.99, 'd', 'c'],
    ],
    (value, previous, expected) =>
      `an rng of ${value} picks ${show(expected)} out of four when ${show(previous)} came last`,
    (value, previous, expected) => {
      expect(pick(four, () => value, previous)).toBe(expected);
    },
  );

  it('never reads past the end, even if rng returns exactly 1', () => {
    expect(pick(four, () => 1)).toBe('d');
  });

  it('works with a single item, whatever the rng', () => {
    expect(pick(['only'], () => 0)).toBe('only');
    expect(pick(['only'], () => 0.99)).toBe('only');
  });

  it('works with a single item even when it is the previous headline', () => {
    expect(pick(['only'], () => 0, 'only')).toBe('only');
  });

  it('avoids the previous headline: with rng 0 it moves on to the next one', () => {
    expect(pick(four, () => 0, 'a')).toBe('b');
  });

  it('avoids the previous headline at the other end: with rng 0.99 it picks the last that is not the previous', () => {
    expect(pick(four, () => 0.99, 'd')).toBe('c');
  });

  it('never returns the previous headline when asked again and again with rng 0', () => {
    let previous: string | undefined;
    const sequence: string[] = [];
    for (let i = 0; i < 10; i++) {
      const next = pick(four, () => 0, previous);
      sequence.push(next);
      previous = next;
    }
    const repeats = sequence.filter((item, i) => i > 0 && item === sequence[i - 1]);
    expect(repeats).toEqual([]);
  });

  it('never returns the previous headline for any rng value, from any list of two to four', () => {
    const lists: (readonly string[])[] = [['x', 'y'], ['x', 'y', 'z'], four];
    const repeats: string[] = [];
    for (const list of lists) {
      for (const previous of list) {
        for (const value of SWEEP) {
          if (pick(list, () => value, previous) === previous) repeats.push(`${list.join('')} previous ${previous} rng ${value}`);
        }
      }
    }
    expect(repeats).toEqual([]);
  });

  it('swaps between two items', () => {
    expect(pick(['x', 'y'], () => 0, 'x')).toBe('y');
    expect(pick(['x', 'y'], () => 0.99, 'y')).toBe('x');
  });

  it('ignores a previous headline that is not in the list', () => {
    expect(pick(four, () => 0, 'z')).toBe('a');
  });

  it('treats a missing or empty previous headline as no previous headline', () => {
    expect(pick(four, () => 0, undefined)).toBe('a');
    expect(pick(four, () => 0, '')).toBe('a');
  });

  it('works with wording objects, matching the previous headline on their headline', () => {
    const items = [
      { headline: 'A', line: 'one' },
      { headline: 'B', line: 'two' },
    ];
    expect(pick(items, () => 0)).toBe(items[0]);
    expect(pick(items, () => 0, 'A')).toBe(items[1]);
    expect(pick(items, () => 0.99, 'B')).toBe(items[0]);
  });
});

describe('startReaction', () => {
  it('is a start reaction that invites the player to pick', () => {
    const reaction = startReaction(fresh);
    expect(reaction.kind).toBe('start');
    expect(reaction.warm).toBe(false);
  });

  it('mentions the range, 1 to 30', () => {
    const reaction = startReaction(fresh);
    expect(`${reaction.headline} ${reaction.line}`).toMatch(/\b1 to 30\b/);
  });

  it('mentions the number of lives, 5', () => {
    const reaction = startReaction(fresh);
    expect(`${reaction.headline} ${reaction.line}`).toMatch(/\b5 lives\b/);
  });

  it('takes the range and the lives from the round: 1 to 10 with 3 lives', () => {
    const text = startReaction(smallFresh);
    const all = `${text.headline} ${text.line}`;
    expect(all).toMatch(/\b1 to 10\b/);
    expect(all).toMatch(/\b3 lives\b/);
    expect(all).not.toMatch(/\b30\b/);
    expect(all).not.toMatch(/\b5 lives\b/);
  });

  it('announces the lives left', () => {
    expect(startReaction(fresh).announcement).toContain('5 lives left');
  });

  it('reads the same every time', () => {
    expect(startReaction(fresh)).toEqual(startReaction(fresh));
  });
});

describe('resumeReaction', () => {
  it('is a resume reaction', () => {
    expect(resumeReaction(afterLow).kind).toBe('resume');
  });

  it('describes a last guess of 10 that pointed "higher" as too low', () => {
    const { line } = resumeReaction(afterLow);
    expect(line).toMatch(/\b10\b/);
    expect(line).toContain('too low');
    expect(line).not.toContain('too high');
  });

  it('describes a last guess of 20 that pointed "lower" as too high', () => {
    const { line } = resumeReaction(afterHigh);
    expect(line).toMatch(/\b20\b/);
    expect(line).toContain('too high');
    expect(line).not.toContain('too low');
  });

  it('talks about the most recent guess only (10 then 20)', () => {
    const { line } = resumeReaction(viewAfter(14, 10, 20));
    expect(line).toMatch(/\b20\b/);
    expect(line).toContain('too high');
    expect(line).not.toMatch(/\b10\b/);
  });

  it('describes a missed clue by the way it pointed (5 after 10 is too low)', () => {
    const { line } = resumeReaction(viewAfter(14, 10, 5));
    expect(line).toMatch(/\b5\b/);
    expect(line).toContain('too low');
  });

  it('mentions the lives left', () => {
    expect(resumeReaction(afterLow).announcement).toContain('4 lives left');
    expect(resumeReaction(oneLifeLeft).announcement).toContain('1 life left');
    expect(resumeReaction(oneLifeLeft).announcement).not.toContain('1 lives left');
  });

  it('falls back to the start reaction when nothing has been guessed', () => {
    expect(resumeReaction(fresh)).toEqual(startReaction(fresh));
    expect(resumeReaction(fresh).kind).toBe('start');
  });

  it('reads the same every time, with no random wording', () => {
    expect(resumeReaction(afterLow)).toEqual(resumeReaction(afterLow));
  });

  it('is not warm', () => {
    expect(resumeReaction(afterLow).warm).toBe(false);
  });
});

describe('guessReaction', () => {
  describe('a guess that was too low ("higher")', () => {
    it('is a cool, upward reaction whichever wording is picked', () => {
      const wrong = SWEEP.map((value) => {
        const r = guessReaction(afterLow, tooLow, () => value);
        return { value, kind: r.kind, tone: r.tone, icon: r.icon, motion: r.motion };
      }).filter((r) => r.kind !== 'higher' || r.tone !== 'cool' || r.icon !== 'arrow-up' || r.motion !== 'up');
      expect(wrong).toEqual([]);
    });

    it('mentions the guessed number in every wording', () => {
      const missing = SWEEP.filter((value) => {
        const r = guessReaction(afterLow, tooLow, () => value);
        return !/\b10\b/.test(`${r.headline} ${r.line}`);
      });
      expect(missing).toEqual([]);
    });

    it('says the number is higher, never lower, in every wording', () => {
      const bad = SWEEP.filter((value) => {
        const r = guessReaction(afterLow, tooLow, () => value);
        const text = `${r.headline} ${r.line}`;
        return /\b(too high|lower|smaller|down)\b/i.test(text) || !/\b(too low|higher|bigger|above|below|climb|up)\b/i.test(text);
      });
      expect(bad).toEqual([]);
    });

    it('picks a different wording for the first and the last rng value', () => {
      const first = guessReaction(afterLow, tooLow, () => 0);
      const last = guessReaction(afterLow, tooLow, () => 0.99);
      expect(first.headline).not.toBe(last.headline);
    });

    it('is not warm when the guess was not close', () => {
      expect(guessReaction(afterLow, tooLow, () => 0).warm).toBe(false);
    });

    it('keeps the tone of the direction when the guess was close (still cool)', () => {
      const r = guessReaction(viewAfter(14, 12), closeTooLow, () => 0);
      expect(r.tone).toBe('cool');
      expect(r.warm).toBe(true);
    });
  });

  describe('a guess that was too high ("lower")', () => {
    it('is a warm, downward reaction whichever wording is picked', () => {
      const wrong = SWEEP.map((value) => {
        const r = guessReaction(afterHigh, tooHigh, () => value);
        return { value, kind: r.kind, tone: r.tone, icon: r.icon, motion: r.motion };
      }).filter((r) => r.kind !== 'lower' || r.tone !== 'warm' || r.icon !== 'arrow-down' || r.motion !== 'down');
      expect(wrong).toEqual([]);
    });

    it('mentions the guessed number in every wording', () => {
      const missing = SWEEP.filter((value) => {
        const r = guessReaction(afterHigh, tooHigh, () => value);
        return !/\b20\b/.test(`${r.headline} ${r.line}`);
      });
      expect(missing).toEqual([]);
    });

    it('says the number is lower, never higher, in every wording', () => {
      const bad = SWEEP.filter((value) => {
        const r = guessReaction(afterHigh, tooHigh, () => value);
        const text = `${r.headline} ${r.line}`;
        return /\b(too low|higher|bigger|climb|up)\b/i.test(text) || !/\b(too high|lower|smaller|above|below|down)\b/i.test(text);
      });
      expect(bad).toEqual([]);
    });

    it('picks a different wording for the first and the last rng value', () => {
      const first = guessReaction(afterHigh, tooHigh, () => 0);
      const last = guessReaction(afterHigh, tooHigh, () => 0.99);
      expect(first.headline).not.toBe(last.headline);
    });

    it('is not warm just because the tone is warm: warm needs a close guess', () => {
      const r = guessReaction(afterHigh, tooHigh, () => 0);
      expect(r.tone).toBe('warm');
      expect(r.warm).toBe(false);
    });
  });

  describe('a missed clue', () => {
    it('is its own kind of reaction with a warning tone, an alert icon and a shake', () => {
      const wrong = SWEEP.map((value) => {
        const r = guessReaction(afterMissedBelow, missedBelow, () => value);
        return { value, kind: r.kind, tone: r.tone, icon: r.icon, motion: r.motion };
      }).filter((r) => r.kind !== 'missed_clue' || r.tone !== 'warning' || r.icon !== 'alert' || r.motion !== 'shake');
      expect(wrong).toEqual([]);
    });

    it('says exactly what the player already knew when the guess was too low', () => {
      const expected = `You already learned it's higher than 4 ${EM_DASH} 3 can't be it. That one cost a heart.`;
      const wrong = SWEEP.filter((value) => guessReaction(afterMissedBelow, missedBelow, () => value).line !== expected);
      expect(wrong).toEqual([]);
    });

    it('uses an em dash, not a hyphen or an en dash', () => {
      const { line } = guessReaction(afterMissedBelow, missedBelow, () => 0);
      expect(line).toContain('—');
      expect(line).not.toContain('–');
      expect(line).not.toContain(' - ');
    });

    it('says "lower than 20" when the guess was above the range', () => {
      const { line } = guessReaction(afterMissedAbove, missedAbove, () => 0);
      expect(line).toContain('lower than 20');
      expect(line).not.toContain('higher than');
    });

    it('says exactly what the player already knew when the guess was too high', () => {
      const expected = `You already learned it's lower than 20 ${EM_DASH} 25 can't be it. That one cost a heart.`;
      const wrong = SWEEP.filter((value) => guessReaction(afterMissedAbove, missedAbove, () => value).line !== expected);
      expect(wrong).toEqual([]);
    });

    it('names the guess that set the clue and the wasted guess', () => {
      const { line } = guessReaction(afterMissedBelow, missedBelow, () => 0);
      expect(line).toMatch(/\b4\b/);
      expect(line).toMatch(/\b3\b/);
    });

    it('says the guess cost a heart', () => {
      expect(guessReaction(afterMissedBelow, missedBelow, () => 0).line).toContain('cost a heart');
    });

    it('takes its kind from the missed clue even though the feedback was "higher"', () => {
      expect(missedBelow.feedback).toBe('higher');
      expect(guessReaction(afterMissedBelow, missedBelow, () => 0).kind).toBe('missed_clue');
    });

    it('varies its headline, and the headline is not the explanation line', () => {
      const headlines = new Set(SWEEP.map((value) => guessReaction(afterMissedBelow, missedBelow, () => value).headline));
      expect(headlines.size).toBeGreaterThanOrEqual(2);
      for (const headline of headlines) {
        expect(headline.length).toBeGreaterThan(0);
        expect(headline).not.toContain("You already learned");
      }
    });

    it('is warm only when the missed guess was also close', () => {
      expect(guessReaction(afterMissedBelow, missedBelow, () => 0).warm).toBe(false);
      // Secret 14: 13 is close and points higher, so 12 is below the range 14-30 and also close.
      const view = viewAfter(14, 13, 12);
      const record = lastGuess(view);
      expect(record.missedClue).toEqual({ contradicts: 13 });
      expect(record.close).toBe(true);
      const reaction = guessReaction(view, record, () => 0);
      expect(reaction.kind).toBe('missed_clue');
      expect(reaction.warm).toBe(true);
      expect(reaction.announcement).toContain('within 3');
    });
  });

  describe('warm', () => {
    it('is true when the record is close, and the announcement says within 3', () => {
      const r = guessReaction(viewAfter(14, 12), closeTooLow, () => 0);
      expect(r.warm).toBe(true);
      expect(r.announcement).toContain('within 3');
    });

    it('is true for a close guess that was too high, too', () => {
      const closeHigh: GuessRecord = { value: 16, feedback: 'lower', close: true };
      const r = guessReaction(viewAfter(14, 16), closeHigh, () => 0);
      expect(r.warm).toBe(true);
      expect(r.announcement).toContain('within 3');
    });

    it('is false when the record is not close, and nothing is said about being within a distance', () => {
      const r = guessReaction(afterLow, tooLow, () => 0);
      expect(r.warm).toBe(false);
      expect(r.announcement).not.toContain('within');
    });

    it('is only true when close is true: the rules mark 11 (3 away) but not 10 (4 away) when the secret is 14', () => {
      const threeAway = viewAfter(14, 11);
      const fourAway = viewAfter(14, 10);
      expect(guessReaction(threeAway, lastGuess(threeAway), () => 0).warm).toBe(true);
      expect(guessReaction(fourAway, lastGuess(fourAway), () => 0).warm).toBe(false);
    });
  });

  describe('not repeating the previous headline', () => {
    const makers: [string, (rng: Random, previous?: string) => Reaction][] = [
      ['too low', (rng, previous) => guessReaction(afterLow, tooLow, rng, previous)],
      ['too high', (rng, previous) => guessReaction(afterHigh, tooHigh, rng, previous)],
      ['a missed clue', (rng, previous) => guessReaction(afterMissedBelow, missedBelow, rng, previous)],
    ];

    cases<[string, (rng: Random, previous?: string) => Reaction]>(
      makers,
      (name) => `never repeats the headline of the last reaction when the answer is ${name}`,
      (_name, make) => {
        const known = [...new Set(SWEEP.map((value) => make(() => value).headline))];
        expect(known.length).toBeGreaterThanOrEqual(2);
        const repeats: string[] = [];
        const unknown: string[] = [];
        for (const previous of known) {
          for (const value of SWEEP) {
            const next = make(() => value, previous).headline;
            if (next === previous) repeats.push(`${previous} / rng ${value}`);
            if (!known.includes(next)) unknown.push(next);
          }
        }
        expect(repeats).toEqual([]);
        expect(unknown).toEqual([]);
      },
    );

    cases<[string, (rng: Random, previous?: string) => Reaction]>(
      makers,
      (name) => `never repeats itself when called back to back with rng 0 and the answer is ${name}`,
      (_name, make) => {
        const headlines: string[] = [];
        let previous: string | undefined;
        for (let i = 0; i < 8; i++) {
          const next = make(() => 0, previous);
          headlines.push(next.headline);
          previous = next.headline;
        }
        const repeats = headlines.filter((headline, i) => i > 0 && headline === headlines[i - 1]);
        expect(repeats).toEqual([]);
      },
    );

    cases<[string, (rng: Random, previous?: string) => Reaction]>(
      makers,
      (name) => `ignores a previous headline from a different situation when the answer is ${name}`,
      (_name, make) => {
        expect(make(() => 0, 'Welcome back!')).toEqual(make(() => 0));
        expect(make(() => 0.99, 'Welcome back!')).toEqual(make(() => 0.99));
      },
    );
  });

  describe('the announcement for the screen reader', () => {
    it('contains the headline, then the line, then the lives left', () => {
      const r = guessReaction(afterLow, tooLow, () => 0);
      const text = r.announcement;
      expect(text).toContain(r.headline);
      expect(text).toContain(r.line);
      expect(text).toContain('4 lives left');
      expect(text.indexOf(r.line)).toBeGreaterThan(text.indexOf(r.headline));
      expect(text.indexOf('4 lives left')).toBeGreaterThan(text.indexOf(r.line));
    });

    it('contains the headline, the line and the lives left for a missed clue (3 lives)', () => {
      const r = guessReaction(afterMissedBelow, missedBelow, () => 0);
      expect(r.announcement).toContain(r.headline);
      expect(r.announcement).toContain(r.line);
      expect(r.announcement).toContain('3 lives left');
    });

    it('says "1 life left", not "1 lives left", on the last life', () => {
      const r = guessReaction(oneLifeLeft, lastGuess(oneLifeLeft), () => 0);
      expect(r.announcement).toContain('1 life left');
      expect(r.announcement).not.toContain('1 lives left');
    });

    it('contains the headline and the line for every wording', () => {
      const missing = SWEEP.filter((value) => {
        const r = guessReaction(afterLow, tooLow, () => value);
        return !r.announcement.includes(r.headline) || !r.announcement.includes(r.line);
      });
      expect(missing).toEqual([]);
    });

    it('has no lives text once the round is no longer being played (a reaction built on a finished view)', () => {
      const r = guessReaction(wonIn1, tooLow, () => 0);
      expect(r.announcement).not.toMatch(/lives? left/);
      expect(r.announcement).toContain(r.headline);
      expect(r.announcement).toContain(r.line);
    });
  });
});

describe('duplicateReaction', () => {
  it('says what an earlier guess of 7 that was too low was: "You tried 7 already. It was too low. No heart lost."', () => {
    const view = viewAfter(14, 7);
    expect(duplicateReaction(view, 7).line).toBe('You tried 7 already. It was too low. No heart lost.');
  });

  it('says what an earlier guess that was too high was', () => {
    const view = viewAfter(14, 20);
    expect(duplicateReaction(view, 20).line).toBe('You tried 20 already. It was too high. No heart lost.');
  });

  it('is a duplicate reaction', () => {
    expect(duplicateReaction(viewAfter(14, 7), 7).kind).toBe('duplicate');
  });

  it('looks up the right earlier guess when there are several', () => {
    const view = viewAfter(14, 7, 20);
    expect(duplicateReaction(view, 7).line).toContain('too low');
    expect(duplicateReaction(view, 20).line).toContain('too high');
    expect(duplicateReaction(view, 7).line).toMatch(/\b7\b/);
    expect(duplicateReaction(view, 20).line).toMatch(/\b20\b/);
  });

  it('describes an earlier missed clue by the way it pointed too (5 after 10 was too low)', () => {
    expect(duplicateReaction(viewAfter(14, 10, 5), 5).line).toBe('You tried 5 already. It was too low. No heart lost.');
  });

  it('still says the number was tried, without a direction, if the number was not found in the guesses', () => {
    const { line } = duplicateReaction(afterLow, 9);
    expect(line).toMatch(/You tried 9 already/);
    expect(line).toContain('No heart lost');
    expect(line).not.toMatch(/too low|too high/);
  });

  it('is not warm and shakes, like any refused input', () => {
    const r = duplicateReaction(viewAfter(14, 7), 7);
    expect(r.warm).toBe(false);
    expect(r.motion).toBe('shake');
  });

  it('keeps the same number of lives in the announcement: nothing was lost', () => {
    const r = duplicateReaction(viewAfter(14, 7), 7);
    expect(r.announcement).toContain('4 lives left');
    expect(r.announcement).toContain(r.headline);
    expect(r.announcement).toContain(r.line);
  });
});

describe('invalidReaction', () => {
  const known = ['EMPTY_GUESS', 'NOT_A_NUMBER', 'NOT_INTEGER', 'OUT_OF_RANGE', 'GAME_OVER'];

  cases<[string]>(
    known.map((code): [string] => [code]),
    (code) => `${code} gets friendly wording of its own, not the server's`,
    (code) => {
      const r = invalidReaction(afterLow, code, 'SERVER WORDING');
      expect(r.kind).toBe('invalid');
      expect(r.headline.length).toBeGreaterThan(0);
      expect(r.line.length).toBeGreaterThan(0);
      expect(r.headline).not.toContain('SERVER WORDING');
      expect(r.line).not.toContain('SERVER WORDING');
    },
  );

  cases<[string]>(
    known.map((code): [string] => [code]),
    (code) => `${code} shakes and is not warm`,
    (code) => {
      const r = invalidReaction(afterLow, code, '');
      expect(r.motion).toBe('shake');
      expect(r.warm).toBe(false);
    },
  );

  cases<[string]>(
    known.map((code): [string] => [code]),
    (code) => `${code} never claims it cost a heart`,
    (code) => {
      const r = invalidReaction(afterLow, code, '');
      expect(`${r.headline} ${r.line}`).not.toMatch(/cost a heart/i);
    },
  );

  it('gives different problems different headlines', () => {
    const headlines = ['EMPTY_GUESS', 'NOT_A_NUMBER', 'OUT_OF_RANGE', 'GAME_OVER', 'SOMETHING_ELSE'].map(
      (code) => invalidReaction(afterLow, code, 'x').headline,
    );
    expect(new Set(headlines).size).toBe(headlines.length);
  });

  it('gives the number-format problem a different headline from the other kinds of problem', () => {
    const others = ['EMPTY_GUESS', 'OUT_OF_RANGE', 'GAME_OVER'].map((code) => invalidReaction(afterLow, code, '').headline);
    expect(others).not.toContain(invalidReaction(afterLow, 'NOT_INTEGER', '').headline);
    expect(others).not.toContain(invalidReaction(afterLow, 'NOT_A_NUMBER', '').headline);
  });

  cases<[string]>(
    [['EMPTY_GUESS'], ['NOT_A_NUMBER'], ['NOT_INTEGER'], ['OUT_OF_RANGE']],
    (code) => `${code} tells the player the range to use`,
    (code) => {
      expect(invalidReaction(afterLow, code, '').line).toContain('1 to 30');
      expect(invalidReaction(null, code, '').line).toContain('1 to 30'); // with no round, the usual range
      const small = invalidReaction(smallFresh, code, '').line;
      expect(small).toContain('1 to 10');
      expect(small).not.toContain('30');
    },
  );

  it('tells the player to play again when the round is over', () => {
    const r = invalidReaction(wonIn3, 'GAME_OVER', 'This round is over.');
    expect(r.line).toMatch(/play again/i);
  });

  describe('a code it does not know', () => {
    cases<[string, string]>(
      [
        ['UNKNOWN_HINT', 'That hint does not exist.'],
        ['HINT_ALREADY_USED', 'You have already used that hint this round.'],
        ['SESSION_NOT_FOUND', 'Your game could not be found.'],
        ['', 'Something odd happened.'],
        ['SOMETHING_NEW', 'A message from a newer server.'],
      ],
      (code, message) => `${show(code)} shows the server's own message`,
      (code, message) => {
        const r = invalidReaction(afterLow, code, message);
        expect(r.kind).toBe('invalid');
        expect(r.line).toBe(message);
        expect(r.headline.length).toBeGreaterThan(0);
      },
    );

    it('uses a friendly sentence when the server sent no message', () => {
      const r = invalidReaction(afterLow, 'SOMETHING_NEW', '');
      expect(r.line.length).toBeGreaterThan(0);
      expect(r.line).not.toMatch(/undefined|null/);
    });

    it('has its own headline, different from the known ones', () => {
      const unknown = invalidReaction(afterLow, 'SOMETHING_NEW', 'x').headline;
      const knownHeadlines = known.map((code) => invalidReaction(afterLow, code, '').headline);
      expect(knownHeadlines).not.toContain(unknown);
    });
  });

  describe('the announcement', () => {
    it('contains the headline, the line and the lives left while playing', () => {
      const r = invalidReaction(afterLow, 'OUT_OF_RANGE', '');
      expect(r.announcement).toContain(r.headline);
      expect(r.announcement).toContain(r.line);
      expect(r.announcement).toContain('4 lives left');
    });

    it('has no lives text when there is no round', () => {
      const r = invalidReaction(null, 'EMPTY_GUESS', '');
      expect(r.announcement).toContain(r.headline);
      expect(r.announcement).toContain(r.line);
      expect(r.announcement).not.toMatch(/lives? left/);
    });

    it('has no lives text once the round is over', () => {
      const r = invalidReaction(wonIn3, 'GAME_OVER', '');
      expect(r.announcement).not.toMatch(/lives? left/);
    });
  });
});

describe('winReaction', () => {
  cases<[string, FinishedView, string, RegExp, RegExp | null]>(
    [
      ['1 guess', wonIn1, '14', /\bfirst guess\b/, /guesses/],
      ['3 guesses', wonIn3, '14', /\b3 guesses\b/, null],
      ['2 guesses', finishedAfter(21, 5, 21), '21', /\b2 guesses\b/, null],
      ['5 guesses', finishedAfter(14, 1, 2, 3, 4, 14), '14', /\b5 guesses\b/, null],
      ['1 guess on another secret', finishedAfter(27, 27), '27', /\bfirst guess\b/, /guesses/],
    ],
    (name) => `a win in ${name} counts the guesses and leaves the secret to the result panel`,
    (_name, view, secret, count, forbidden) => {
      const { line } = winReaction(view, () => 0);
      expect(line).toMatch(count);
      expect(line).not.toMatch(new RegExp(`\\b${secret}\\b`)); // the panel already shows the number in large type
      if (forbidden) expect(line).not.toMatch(forbidden);
    },
  );

  it('is a win with a success tone', () => {
    const r = winReaction(wonIn3, () => 0);
    expect(r.kind).toBe('win');
    expect(r.tone).toBe('success');
    expect(r.warm).toBe(false);
  });

  it('counts missed clues as guesses too (a win on the 5th guess after missed clues is 5 guesses)', () => {
    const view = finishedAfter(14, 10, 1, 2, 3, 14);
    expect(winReaction(view, () => 0).line).toMatch(/\b5 guesses\b/);
  });

  it('picks a different headline for the first and the last rng value', () => {
    const first = winReaction(wonIn3, () => 0).headline;
    const last = winReaction(wonIn3, () => 0.99).headline;
    expect(first.length).toBeGreaterThan(0);
    expect(last.length).toBeGreaterThan(0);
    expect(first).not.toBe(last);
  });

  it('announces the headline and the line, and no lives', () => {
    const r = winReaction(wonIn3, () => 0);
    expect(r.announcement).toContain(r.headline);
    expect(r.announcement).toContain(r.line);
    expect(r.announcement).not.toMatch(/lives? left/);
  });
});

describe('lossReaction', () => {
  it('is a loss with a danger tone', () => {
    const r = lossReaction(lostFar);
    expect(r.kind).toBe('loss');
    expect(r.tone).toBe('danger');
    expect(r.warm).toBe(false);
  });

  it('says "So close!" when the last guess was close', () => {
    expect(lossReaction(lostClose).headline).toBe('So close!');
  });

  it('says "Out of lives" when the last guess was not close', () => {
    expect(lossReaction(lostFar).headline).toBe('Out of lives');
  });

  it('counts a last guess 3 away as close and 4 away as not close (secret 14, guesses below)', () => {
    expect(lossReaction(finishedAfter(14, 1, 2, 3, 4, 11)).headline).toBe('So close!');
    expect(lossReaction(finishedAfter(14, 1, 2, 3, 4, 10)).headline).toBe('Out of lives');
    expect(lossReaction(finishedAfter(14, 30, 29, 28, 27, 17)).headline).toBe('So close!');
    expect(lossReaction(finishedAfter(14, 30, 29, 28, 27, 18)).headline).toBe('Out of lives');
  });

  it('looks at the last guess only: an earlier close guess does not count', () => {
    // 13 is close, but the last guess, 4, is not.
    expect(lossReaction(finishedAfter(14, 13, 1, 2, 3, 4)).headline).toBe('Out of lives');
  });

  it('says "So close!" for a last guess that was both close and a missed clue', () => {
    // 13 gives range 14-30; 12 is below it (a missed clue) but only 2 away from 14.
    const view = finishedAfter(14, 13, 1, 2, 3, 12);
    expect(lastGuess(view).missedClue).toBeDefined();
    expect(lossReaction(view).headline).toBe('So close!');
  });

  it('says "Out of lives" if there are no guesses to be close with (a hand-built view)', () => {
    const noGuesses: FinishedView = { ...lostFar, guesses: [] };
    expect(lossReaction(noGuesses).headline).toBe('Out of lives');
  });

  it('stays encouraging and leaves the secret to the result panel, which shows it in large type', () => {
    for (const view of [lostFar, lostClose, finishedAfter(27, 1, 2, 3, 4, 5)]) {
      const { line } = lossReaction(view);
      expect(line).toMatch(/Every round teaches you something\./);
      expect(line).not.toMatch(new RegExp(`\\b${view.secret}\\b`));
    }
  });

  it('says so when the last guess was within a few numbers', () => {
    expect(lossReaction(lostClose).line).toMatch(/within a few numbers/);
    expect(lossReaction(lostFar).line).not.toMatch(/within a few numbers/);
  });

  it('announces the headline and the line, and no lives', () => {
    const r = lossReaction(lostClose);
    expect(r.announcement).toContain(r.headline);
    expect(r.announcement).toContain(r.line);
    expect(r.announcement).not.toMatch(/lives? left/);
  });
});

describe('neededRange', () => {
  // Secret 13: 16 gives 1-15, then 1, 2 and 3 give 2-15, 3-15 and 4-15, and 10 gives 11-15.
  const between = finishedAfter(13, 16, 1, 2, 3, 10);
  // Secret 13: 10 gives 11-30, 16 gives 11-15, then 1, 2 and 3 are missed clues.
  const betweenAfterMissed = finishedAfter(13, 10, 16, 1, 2, 3);
  // Secret 14: 13 gives 14-30, 15 gives 14-14, then 1, 2 and 3 are missed clues.
  const exactlyAfterMissed = finishedAfter(14, 13, 15, 1, 2, 3);
  // Secret 14: 1, 2 and 3 give 4-30, 15 gives 4-14, and 13 gives 14-14. The last guess was a useful one.
  const exactly = finishedAfter(14, 1, 2, 3, 15, 13);

  it('sets up the lost rounds as described', () => {
    expect(between.status).toBe('lost');
    expect(between.interval).toEqual({ low: 11, high: 15 });
    expect(lastGuess(between).missedClue).toBeUndefined();
    expect(betweenAfterMissed.status).toBe('lost');
    expect(betweenAfterMissed.interval).toEqual({ low: 11, high: 15 });
    expect(lastGuess(betweenAfterMissed).missedClue).toBeDefined();
    expect(exactlyAfterMissed.interval).toEqual({ low: 14, high: 14 });
    expect(exactly.status).toBe('lost');
    expect(exactly.interval).toEqual({ low: 14, high: 14 });
    expect(lastGuess(exactly).missedClue).toBeUndefined();
  });

  it('says "between 11 and 15" for a range of several numbers', () => {
    expect(neededRange(between)).toEqual({ low: 11, high: 15, text: 'between 11 and 15' });
  });

  it('gives the same range when the last guess was a missed clue', () => {
    expect(neededRange(betweenAfterMissed)).toEqual({ low: 11, high: 15, text: 'between 11 and 15' });
  });

  it('says "exactly 14" when the clues pointed to one number', () => {
    expect(neededRange(exactlyAfterMissed)).toEqual({ low: 14, high: 14, text: 'exactly 14' });
    expect(neededRange(exactly)).toEqual({ low: 14, high: 14, text: 'exactly 14' });
  });

  it('says "between 1 and 30" if the clues narrowed nothing down', () => {
    // A hand-built finished view: the interval was never narrowed.
    const untouched: FinishedView = { ...lostFar, interval: { low: 1, high: 30 } };
    expect(neededRange(untouched)).toEqual({ low: 1, high: 30, text: 'between 1 and 30' });
  });

  it('points at the secret on a won round', () => {
    expect(neededRange(wonIn3)).toEqual({ low: 14, high: 14, text: 'exactly 14' });
  });

  describe('neededLine', () => {
    it('says the clues pointed to "between 11 and 15"', () => {
      expect(neededLine(between)).toContain('between 11 and 15');
    });

    it('says the clues pointed to "exactly 14"', () => {
      expect(neededLine(exactly)).toContain('exactly 14');
      expect(neededLine(exactlyAfterMissed)).toContain('exactly 14');
    });

    it('names the guess that would have won, or "one more guess" when only one number was left', () => {
      expect(neededLine(between)).toContain("This is what you'd have needed: 13. ");
      expect(neededLine(exactly)).toContain("This is what you'd have needed: one more guess. ");
    });

    it('says nothing about the last guess when it was a useful one', () => {
      expect(neededLine(between)).not.toMatch(/last guess/i);
      expect(neededLine(exactly)).not.toMatch(/last guess/i);
    });

    it('adds a sentence about the last guess when it was a missed clue', () => {
      const line = neededLine(betweenAfterMissed);
      expect(line).toMatch(/last guess/i);
      expect(line).toMatch(/outside/i);
    });

    it('is the plain line plus that extra sentence, for the same range', () => {
      const plain = neededLine(between);
      const extended = neededLine(betweenAfterMissed);
      expect(extended.startsWith(plain)).toBe(true);
      expect(extended.length).toBeGreaterThan(plain.length);
    });

    it('adds the sentence for the "exactly" wording too', () => {
      const line = neededLine(exactlyAfterMissed);
      expect(line).toContain('exactly 14');
      expect(line).toMatch(/last guess/i);
    });

    it('has no extra sentence when there are no guesses (a hand-built view)', () => {
      const noGuesses: FinishedView = { ...between, guesses: [] };
      expect(neededLine(noGuesses)).not.toMatch(/last guess/i);
      expect(neededLine(noGuesses)).toContain('between 11 and 15');
    });

    it('looks at the last guess only: an earlier missed clue does not add the sentence', () => {
      // 10 gives 11-30; 5 is a missed clue; then 11 gives 12-30; 12 gives 13-30; and 13 gives 14-30.
      const view = finishedAfter(14, 10, 5, 11, 12, 13);
      expect(view.status).toBe('lost');
      expect(view.guesses.some((g) => g.missedClue !== undefined)).toBe(true);
      expect(lastGuess(view).missedClue).toBeUndefined();
      expect(neededLine(view)).not.toMatch(/last guess/i);
    });
  });
});

describe('every reaction', () => {
  const KINDS = ['start', 'resume', 'higher', 'lower', 'missed_clue', 'duplicate', 'invalid', 'win', 'loss'];
  const TONES = ['cool', 'warm', 'warning', 'neutral', 'success', 'danger'];
  const ICONS = ['arrow-up', 'arrow-down', 'alert', 'repeat', 'sparkle', 'trophy', 'heart-broken', 'info'];
  const MOTIONS = ['up', 'down', 'shake', 'pop', 'none'];

  // [name, reaction, lives text that must appear once in the announcement, or null if the round is over]
  const sample: [string, Reaction, string | null][] = [
    ['start', startReaction(fresh), '5 lives left'],
    ['resume', resumeReaction(afterLow), '4 lives left'],
    ['too low', guessReaction(afterLow, tooLow, () => 0), '4 lives left'],
    ['too high', guessReaction(afterHigh, tooHigh, () => 0), '4 lives left'],
    ['close', guessReaction(viewAfter(14, 12), closeTooLow, () => 0), '4 lives left'],
    ['missed clue', guessReaction(afterMissedBelow, missedBelow, () => 0), '3 lives left'],
    ['duplicate', duplicateReaction(afterLow, 10), '4 lives left'],
    ['invalid', invalidReaction(afterLow, 'OUT_OF_RANGE', ''), '4 lives left'],
    ['invalid, unknown code', invalidReaction(afterLow, 'SOMETHING_NEW', 'Try later.'), '4 lives left'],
    ['on the last life', guessReaction(oneLifeLeft, lastGuess(oneLifeLeft), () => 0), '1 life left'],
    ['resume on the last life', resumeReaction(oneLifeLeft), '1 life left'],
    ['win', winReaction(wonIn3, () => 0), null],
    ['loss', lossReaction(lostClose), null],
  ];

  cases<[string, Reaction, string | null]>(
    sample,
    (name) => `${name}: has a kind, tone, icon, motion and a non-empty headline, line and announcement`,
    (_name, r) => {
      expect(KINDS).toContain(r.kind);
      expect(TONES).toContain(r.tone);
      expect(ICONS).toContain(r.icon);
      expect(MOTIONS).toContain(r.motion);
      expect(typeof r.warm).toBe('boolean');
      expect(r.headline.trim()).not.toBe('');
      expect(r.line.trim()).not.toBe('');
      expect(r.announcement.trim()).not.toBe('');
    },
  );

  cases<[string, Reaction, string | null]>(
    sample,
    (name) => `${name}: the announcement contains the headline and then the line`,
    (_name, r) => {
      expect(r.announcement).toContain(r.headline);
      expect(r.announcement).toContain(r.line);
      expect(r.announcement.indexOf(r.line)).toBeGreaterThan(r.announcement.indexOf(r.headline));
    },
  );

  cases<[string, Reaction, string | null]>(
    sample,
    (name) => `${name}: the announcement has the lives left while playing, and not otherwise`,
    (_name, r, lives) => {
      if (lives === null) expect(r.announcement).not.toMatch(/lives? left/);
      else expect(r.announcement).toContain(lives);
    },
  );

  // The screen reader should not hear the lives twice.
  // The two "resume" rows fail today: resumeReaction() puts "4 lives left." into its own line, and
  // reaction() then adds the lives text to the announcement again, so it reads "... 4 lives left. 4 lives left."
  cases<[string, Reaction, string | null]>(
    sample.filter(([, , lives]) => lives !== null),
    (name) => `${name}: the announcement mentions the lives left once`,
    (_name, r, lives) => {
      expect(occurrences(r.announcement, lives as string)).toBe(1);
    },
  );

  cases<[string, Reaction, string | null]>(
    sample,
    (name) => `${name}: is tidy, with no placeholders, double spaces or padding`,
    (_name, r) => {
      for (const text of [r.headline, r.line, r.announcement]) {
        expect(text).not.toMatch(/[{}]|undefined|null|NaN/);
        expect(text).not.toMatch(/ {2}/);
        expect(text).toBe(text.trim());
      }
    },
  );

  it('is not warm unless the guess was close', () => {
    const warm = sample.filter(([, r]) => r.warm).map(([name]) => name);
    expect(warm).toEqual(['close']);
  });

  it('shakes for every mistake: a missed clue, a repeat and a refusal', () => {
    for (const [name, r] of sample) {
      if (['missed clue', 'duplicate', 'invalid', 'invalid, unknown code'].includes(name)) {
        expect([name, r.motion]).toEqual([name, 'shake']);
      }
    }
  });
});

describe('the wording is never sarcastic', () => {
  const BANNED = /\b(obviously|duh|seriously|stupid|dumb|idiot)\b/i;

  /** Every reaction the game can give, for every rng value in the sweep. */
  function everyReaction(): Reaction[] {
    const all: Reaction[] = [];
    for (const value of SWEEP) {
      const rng = () => value;
      all.push(
        guessReaction(afterLow, tooLow, rng),
        guessReaction(afterHigh, tooHigh, rng),
        guessReaction(viewAfter(14, 12), closeTooLow, rng),
        guessReaction(afterMissedBelow, missedBelow, rng),
        guessReaction(afterMissedAbove, missedAbove, rng),
        winReaction(wonIn1, rng),
        winReaction(wonIn3, rng),
      );
    }
    all.push(
      startReaction(fresh),
      resumeReaction(afterLow),
      resumeReaction(afterHigh),
      duplicateReaction(viewAfter(14, 7), 7),
      duplicateReaction(viewAfter(14, 20), 20),
      lossReaction(lostClose),
      lossReaction(lostFar),
    );
    for (const code of ['EMPTY_GUESS', 'NOT_A_NUMBER', 'NOT_INTEGER', 'OUT_OF_RANGE', 'GAME_OVER', 'SOMETHING_ELSE']) {
      all.push(invalidReaction(afterLow, code, ''), invalidReaction(null, code, ''));
    }
    return all;
  }

  it('uses none of the sarcastic words in any headline, line or announcement', () => {
    const offenders = everyReaction().flatMap((r) => [r.headline, r.line, r.announcement]).filter((text) => BANNED.test(text));
    expect(offenders).toEqual([]);
  });

  it('uses none of them in the sentence about what was needed either', () => {
    const lines = [
      neededLine(finishedAfter(13, 16, 1, 2, 3, 10)),
      neededLine(finishedAfter(13, 10, 16, 1, 2, 3)),
      neededLine(finishedAfter(14, 13, 15, 1, 2, 3)),
    ];
    expect(lines.filter((text) => BANNED.test(text))).toEqual([]);
  });

  cases<[string, (value: number) => Reaction, number]>(
    [
      ['a guess that was too low', (value) => guessReaction(afterLow, tooLow, () => value), 2],
      ['a guess that was too high', (value) => guessReaction(afterHigh, tooHigh, () => value), 2],
      ['a missed clue', (value) => guessReaction(afterMissedBelow, missedBelow, () => value), 2],
      ['a win', (value) => winReaction(wonIn3, () => value), 2],
    ],
    (name) => `has more than one wording for ${name}, so the game feels fresh`,
    (_name, make, atLeast) => {
      const headlines = new Set(SWEEP.map((value) => make(value).headline));
      expect(headlines.size).toBeGreaterThanOrEqual(atLeast);
    },
  );

  it('keeps the banned-word check honest: it does catch a sarcastic sentence', () => {
    expect(BANNED.test('Obviously that was too low.')).toBe(true);
    expect(BANNED.test('Duh!')).toBe(true);
    expect(BANNED.test('Seriously?')).toBe(true);
    expect(BANNED.test('Too low! Aim higher.')).toBe(false);
  });
});

describe('purity', () => {
  it('draws its randomness only from the rng it is given, never from Math.random', () => {
    const random = vi.spyOn(Math, 'random');
    guessReaction(afterLow, tooLow, () => 0);
    guessReaction(afterHigh, tooHigh, () => 0.5);
    guessReaction(afterMissedBelow, missedBelow, () => 0.99);
    winReaction(wonIn3, () => 0.3);
    pick(['a', 'b', 'c'], () => 0.1, 'a');
    expect(random).not.toHaveBeenCalled();
  });

  it('gives the same reaction for the same rng value', () => {
    expect(guessReaction(afterLow, tooLow, () => 0.4)).toEqual(guessReaction(afterLow, tooLow, () => 0.4));
    expect(winReaction(wonIn3, () => 0.4)).toEqual(winReaction(wonIn3, () => 0.4));
  });

  it('reads the same every time when there is no choice of wording', () => {
    expect(duplicateReaction(afterLow, 10)).toEqual(duplicateReaction(afterLow, 10));
    expect(invalidReaction(afterLow, 'OUT_OF_RANGE', '')).toEqual(invalidReaction(afterLow, 'OUT_OF_RANGE', ''));
    expect(lossReaction(lostClose)).toEqual(lossReaction(lostClose));
  });

  it('does not change the views and records it is given', () => {
    const playing = deepFreeze(viewAfter(14, 10, 5));
    const lost = deepFreeze(finishedAfter(13, 10, 16, 1, 2, 3));
    const won = deepFreeze(finishedAfter(14, 10, 14));
    const record = deepFreeze<GuessRecord>({ value: 3, feedback: 'higher', missedClue: { contradicts: 4 } });
    const before = JSON.stringify([playing, lost, won, record]);

    tileStates(playing, 12, 15);
    tileStates(won, null, null);
    rangeText(playing);
    rangeText(lost);
    possibleCount(playing);
    startReaction(playing);
    resumeReaction(playing);
    guessReaction(playing, record, () => 0.5, 'Hold on!');
    duplicateReaction(playing, 10);
    invalidReaction(playing, 'OUT_OF_RANGE', '');
    winReaction(won, () => 0.5);
    lossReaction(lost);
    neededRange(lost);
    neededLine(lost);

    expect(JSON.stringify([playing, lost, won, record])).toBe(before);
  });
});
