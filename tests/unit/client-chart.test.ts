// Unit tests for the two Home charts (src/client/game/chart.ts): the geometry that places the bars and
// the win/loss ring, and the sentences read out to people who cannot see the pictures. It is all
// arithmetic on numbers, so no browser is needed. The last section covers the wording of the status line
// under the "Suggest next guess" button (components/hints.ts), which had one example per state.
//
// Expected values are worked out by hand from the intended behaviour (the arithmetic is in the
// comments), not copied from what the code returns. The rules they come from:
//   - the chart shows the newest 15 games, oldest on the left and newest on the right;
//   - the top of the axis is the next multiple of 50 above the best game, and never less than 50;
//   - a bar is as tall as its points are a fraction of the axis top, but a game that scored anything is
//     at least minBarHeight tall, so a 5-point loss can still be seen;
//   - the ring is shared between wins and losses in proportion to their counts, with a small gap where
//     the two arcs meet (and no gap when only one kind of game was played).

import { describe, expect, it } from 'vitest';
import { suggestionStatusText } from '../../src/client/components/hints.js';
import type { SuggestionState } from '../../src/client/core/controller.js';
import {
  type BarBox,
  barLayout,
  type BarLayout,
  type BarOptions,
  chartGames,
  DEFAULT_BAR_OPTIONS,
  niceMax,
  percentOf,
  POINTS_CHART_GAMES,
  pointsChartSummary,
  type RingArc,
  ringLayout,
  ringSummary,
} from '../../src/client/game/chart.js';
import type { GameRecord, GameResult } from '../../src/shared/models.js';
import { cases, show } from './cases.js';

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

/** Room for floating point error when comparing positions that are worked out by division. */
const EPS = 1e-9;

/** A finished game with only the fields the charts read; the rest are plain values. */
function game(gameId: string, result: GameResult, points: number): GameRecord {
  return {
    gameId,
    startedAt: '2026-03-01T10:00:00.000Z',
    finishedAt: '2026-03-01T10:04:00.000Z',
    result,
    secret: 14,
    attemptsUsed: result === 'win' ? 3 : 5,
    guesses: [],
    hintsUsed: 0,
    points,
  };
}

const win = (points: number, gameId = 'win'): GameRecord => game(gameId, 'win', points);
const loss = (points: number, gameId = 'loss'): GameRecord => game(gameId, 'loss', points);

/** `count` games listed newest first, as the server sends them: g1 is the newest and g<count> the oldest. */
function history(count: number): GameRecord[] {
  return Array.from({ length: count }, (_, i) => game(`g${i + 1}`, i % 2 === 0 ? 'win' : 'loss', 100));
}

const ids = (games: readonly GameRecord[]): string[] => games.map((g) => g.gameId);

/** The ids from g<from> down to g1, which is how a drawn chart reads from the oldest game to the newest. */
const idsDown = (from: number): string[] => Array.from({ length: from }, (_, i) => `g${from - i}`);

/** The item at a position, failing loudly if there is none (the array indexes are unchecked in strict mode). */
function at<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) throw new Error(`setup: nothing at position ${index}`);
  return item;
}

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

/** Every number found anywhere inside a value (arrays and objects are searched). */
function allNumbers(value: unknown): number[] {
  if (typeof value === 'number') return [value];
  if (Array.isArray(value)) return value.flatMap((item) => allNumbers(item));
  if (typeof value === 'object' && value !== null) return Object.values(value).flatMap((item) => allNumbers(item));
  return [];
}

/** The numbers inside a value that are NaN or Infinity (an empty list when all is well). */
const notFinite = (value: unknown): number[] => allNumbers(value).filter((n) => !Number.isFinite(n));

// A picture 400 wide and 200 tall with margins of 40 (left), 10 (right), 10 (top) and 40 (bottom). The plot
// area is then 350 wide (x from 40 to 390) and 150 tall (y from 10 to 160). The round numbers keep the hand
// arithmetic in the tests easy to follow.
const PICTURE: BarOptions = {
  width: 400,
  height: 200,
  left: 40,
  right: 10,
  top: 10,
  bottom: 40,
  maxBarWidth: 30,
  minBarHeight: 6,
};

/** The options the Home screen builds for a points chart that is `width` pixels wide. */
function homeOptions(width: number): BarOptions {
  return { ...DEFAULT_BAR_OPTIONS, width, height: 220, left: width < 420 ? 34 : 44, maxBarWidth: width < 420 ? 20 : 30 };
}

const heightsOf = (layout: BarLayout): number[] => layout.bars.map((bar) => bar.height);
const plotHeightOf = (layout: BarLayout): number => layout.plot.bottom - layout.plot.top;

/** Compares a list of numbers with the values worked out by hand, allowing for floating point error. */
function expectClose(actual: readonly number[], expected: readonly number[]): void {
  expect(actual).toHaveLength(expected.length);
  expected.forEach((value, index) => expect(actual[index]).toBeCloseTo(value, 6));
}

/** Compares a bar with the box worked out by hand, allowing for floating point error. */
function expectBox(actual: BarBox, expected: BarBox): void {
  expect(actual.x).toBeCloseTo(expected.x, 6);
  expect(actual.y).toBeCloseTo(expected.y, 6);
  expect(actual.width).toBeCloseTo(expected.width, 6);
  expect(actual.height).toBeCloseTo(expected.height, 6);
}

function expectArc(actual: RingArc, length: number, start: number): void {
  expect(actual.length).toBeCloseTo(length, 6);
  expect(actual.start).toBeCloseTo(start, 6);
}

/** A ring whose circumference is exactly 100 (2 x pi x 50/pi), so every arc length reads as a share of the circle. */
const R100 = 50 / Math.PI;

/** The radius of the ring on the Home screen. */
const HOME_RADIUS = 46;

// Lists of points and picture sizes that every layout rule is checked against.
const POINT_LISTS: readonly (readonly [string, readonly number[]])[] = [
  ['no games', []],
  ['one game with no points', [0]],
  ['one lost game', [5]],
  ['one best-possible win', [160]],
  ['a loss next to a win', [5, 160]],
  ['five games with no points', [0, 0, 0, 0, 0]],
  ['15 best-possible wins', Array.from({ length: 15 }, () => 160)],
  ['15 lost games', Array.from({ length: 15 }, () => 5)],
  ['15 mixed games', [5, 100, 5, 160, 140, 5, 5, 120, 100, 80, 5, 60, 5, 150, 90]],
  ['games either side of the axis steps', [49, 50, 51, 99, 100, 101, 149, 150, 151]],
  ['30 games, more than the chart shows', Array.from({ length: 30 }, (_, i) => (i * 37) % 161)],
  ['a huge total next to small ones', [1_000_000, 3, 0, 999_999]],
];

const PICTURES: readonly (readonly [string, BarOptions])[] = [
  ['the default picture', DEFAULT_BAR_OPTIONS],
  ['the 400 by 200 test picture', PICTURE],
  ...[260, 320, 419, 420, 640, 1000, 1400].map((width): [string, BarOptions] => [
    `a ${width} px wide Home chart`,
    homeOptions(width),
  ]),
];

interface Scenario {
  readonly name: string;
  readonly points: readonly number[];
  readonly options: BarOptions;
  readonly layout: BarLayout;
}

const SCENARIOS: readonly Scenario[] = POINT_LISTS.flatMap(([listName, points]) =>
  PICTURES.map(([pictureName, options]) => ({
    name: `${listName} in ${pictureName}`,
    points,
    options,
    layout: barLayout(points, options),
  })),
);

/** The names of the scenarios that break a rule, so a failure says which input broke it. */
const failing = (isBad: (scenario: Scenario) => boolean): string[] => SCENARIOS.filter(isBad).map((s) => s.name);

/** Splits a ring summary into the words for the counts and the whole-number win rate (the word before the rate is not read here). */
function ringParts(text: string): { counts: string; rate: number } {
  const match = /^(.+): an? (\d+)% win rate\.$/.exec(text);
  const counts = match?.[1];
  const rate = match?.[2];
  if (counts === undefined || rate === undefined) throw new Error(`setup: unexpected wording ${show(text)}`);
  return { counts, rate: Number(rate) };
}

/** Wording that must never reach a screen reader. */
const JUNK = /NaN|Infinity|undefined|null|\[object|\{|\}/;

// ---------------------------------------------------------------------------
// The settings
// ---------------------------------------------------------------------------

describe('the chart settings', () => {
  it('shows the newest 15 games', () => {
    expect(POINTS_CHART_GAMES).toBe(15);
  });

  it('leaves a plot area with a positive width and height inside the default picture', () => {
    const { plot } = barLayout([]);
    expect(plot.left).toBeGreaterThanOrEqual(0);
    expect(plot.top).toBeGreaterThanOrEqual(0);
    expect(plot.right).toBeLessThanOrEqual(DEFAULT_BAR_OPTIONS.width);
    expect(plot.bottom).toBeLessThanOrEqual(DEFAULT_BAR_OPTIONS.height);
    expect(plot.right).toBeGreaterThan(plot.left);
    expect(plot.bottom).toBeGreaterThan(plot.top);
  });

  it('keeps a smallest bar that is visible and that fits in the plot', () => {
    const { plot } = barLayout([]);
    expect(DEFAULT_BAR_OPTIONS.minBarHeight).toBeGreaterThan(0);
    expect(DEFAULT_BAR_OPTIONS.minBarHeight).toBeLessThan(plot.bottom - plot.top);
  });

  it('allows a widest bar that is above zero', () => {
    expect(DEFAULT_BAR_OPTIONS.maxBarWidth).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// chartGames
// ---------------------------------------------------------------------------

describe('chartGames', () => {
  it('returns an empty list when there are no games', () => {
    expect(chartGames([])).toEqual([]);
  });

  it('returns the game itself when there is only one', () => {
    const only = win(160, 'only');
    expect(chartGames([only])).toEqual([only]);
  });

  it('turns a newest-first list into oldest-first, so the newest game is the last one drawn', () => {
    expect(ids(chartGames(history(2)))).toEqual(['g2', 'g1']);
    expect(ids(chartGames(history(5)))).toEqual(['g5', 'g4', 'g3', 'g2', 'g1']);
  });

  cases<[number, number]>(
    [
      [1, 1],
      [2, 2],
      [14, 14], // fewer than 15 games are not padded
      [15, 15],
      [16, 15],
      [17, 15],
      [30, 15],
      [100, 15],
    ],
    (played, drawn) => `${played} games played: ${drawn} are drawn`,
    (played, drawn) => {
      expect(chartGames(history(played))).toHaveLength(drawn);
    },
  );

  it('with exactly 15 games draws all 15, from the oldest (g15) to the newest (g1)', () => {
    expect(ids(chartGames(history(15)))).toEqual(idsDown(15));
  });

  it('with 16 games leaves out only the oldest one', () => {
    const drawn = ids(chartGames(history(16)));
    expect(drawn).toEqual(idsDown(15));
    expect(drawn).not.toContain('g16');
  });

  it('with 40 games draws the newest 15 and none of the 25 older ones', () => {
    const drawn = ids(chartGames(history(40)));
    expect(drawn).toEqual(idsDown(15));
    expect(drawn.filter((id) => Number(id.slice(1)) > 15)).toEqual([]);
  });

  it('always ends with the newest game and starts with the 15th newest (or the oldest there is)', () => {
    const wrong: number[] = [];
    for (let played = 1; played <= 40; played++) {
      const drawn = ids(chartGames(history(played)));
      if (drawn[0] !== `g${Math.min(played, 15)}` || drawn[drawn.length - 1] !== 'g1') wrong.push(played);
    }
    expect(wrong).toEqual([]);
  });

  cases<[number, number, string[]]>(
    [
      [10, 3, ['g3', 'g2', 'g1']],
      [10, 1, ['g1']],
      [10, 0, []],
      [3, 10, ['g3', 'g2', 'g1']], // a limit above the number of games draws them all
      [3, 3, ['g3', 'g2', 'g1']],
      [10, -1, []], // a negative limit must not count from the other end of the list
      [10, -20, []],
      [10, 2.9, ['g2', 'g1']], // a fraction of a game is not drawn
      [10, 0.5, []],
    ],
    (played, limit, expected) => `${played} games with a limit of ${limit} draw ${show(expected)}`,
    (played, limit, expected) => {
      expect(ids(chartGames(history(played), limit))).toEqual(expected);
    },
  );

  it('falls back to the usual 15 games when the limit is not a number', () => {
    const list = history(40);
    for (const limit of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(ids(chartGames(list, limit))).toEqual(idsDown(15));
    }
  });

  it('uses POINTS_CHART_GAMES as the limit when none is given', () => {
    const list = history(40);
    expect(ids(chartGames(list))).toEqual(ids(chartGames(list, POINTS_CHART_GAMES)));
  });

  it('hands back the very same game objects, not copies', () => {
    const list = history(4);
    const drawn = chartGames(list);
    expect(drawn[0]).toBe(list[3]);
    expect(drawn[3]).toBe(list[0]);
  });

  it('does not change the list it is given', () => {
    const list = deepFreeze(history(20));
    const before = JSON.stringify(list);
    chartGames(list);
    expect(JSON.stringify(list)).toBe(before);
  });

  it('returns a new list each time, so drawing code can change it freely', () => {
    const list = history(3);
    expect(chartGames(list)).not.toBe(chartGames(list));
    expect(chartGames(list)).toEqual(chartGames(list));
  });
});

// ---------------------------------------------------------------------------
// niceMax
// ---------------------------------------------------------------------------

describe('niceMax', () => {
  // The top of the axis: the next multiple of 50 at or above the best game, and never under 50.
  cases<[number, number]>(
    [
      [0, 50], // no points at all still gets an axis from 0 to 50
      [1, 50],
      [5, 50], // a lost game
      [10, 50], // the smallest win
      [49, 50],
      [50, 50], // already a multiple of 50, so it stays
      [51, 100], // 51 / 50 = 1.02 rounds up to 2, and 2 x 50 = 100
      [99, 100],
      [100, 100],
      [101, 150],
      [149, 150],
      [150, 150],
      [151, 200],
      [160, 200], // the best win possible (50 + 4 lives x 20 + 3 hints x 10): 3.2 rounds up to 4
      [200, 200],
      [201, 250],
      [1000, 1000],
      [1234, 1250], // 24.68 rounds up to 25
      [1_000_000, 1_000_000],
      [1_234_567, 1_234_600], // 24691.34 rounds up to 24692
      [999_999_999, 1_000_000_000], // 19999999.98 rounds up to 20000000
    ],
    (value, expected) => `${value} gives ${expected}`,
    (value, expected) => {
      expect(niceMax(value)).toBe(expected);
    },
  );

  describe('a value that is not a whole number', () => {
    cases<[number, number]>(
      [
        [0.5, 50],
        [49.99, 50],
        [50.01, 100],
        [99.99, 100],
        [100.01, 150],
      ],
      (value, expected) => `${value} gives ${expected}`,
      (value, expected) => {
        expect(niceMax(value)).toBe(expected);
      },
    );
  });

  describe('a value below zero (which cannot happen) still gets the smallest axis', () => {
    cases<[number]>(
      [[-1], [-50], [-1000]],
      (value) => `${value} gives 50`,
      (value) => {
        expect(niceMax(value)).toBe(50);
      },
    );
  });

  it('is always a multiple of 50 that is at least 50 and at least the value, for every whole number from 0 to 2000', () => {
    const wrong: number[] = [];
    for (let value = 0; value <= 2000; value++) {
      const result = niceMax(value);
      if (result % 50 !== 0 || result < 50 || result < value) wrong.push(value);
    }
    expect(wrong).toEqual([]);
  });

  it('is the smallest such multiple: the step below it would be too small, unless it is the minimum of 50', () => {
    const wrong: number[] = [];
    for (let value = 0; value <= 2000; value++) {
      const result = niceMax(value);
      if (result !== 50 && result - 50 >= value) wrong.push(value);
    }
    expect(wrong).toEqual([]);
  });

  it('never goes down as the value goes up', () => {
    const wrong: number[] = [];
    for (let value = 0; value < 2000; value++) {
      if (niceMax(value + 1) < niceMax(value)) wrong.push(value);
    }
    expect(wrong).toEqual([]);
  });

  it('stays a real number that covers the value for very large totals', () => {
    for (const value of [1e9, 1e12, 1e15, Number.MAX_SAFE_INTEGER]) {
      const result = niceMax(value);
      expect(Number.isFinite(result)).toBe(true);
      expect(result).toBeGreaterThanOrEqual(value);
      expect(result % 50).toBe(0);
    }
  });
});

// ---------------------------------------------------------------------------
// barLayout
// ---------------------------------------------------------------------------

describe('barLayout', () => {
  describe('the plot area', () => {
    it('is the picture minus its margins: x from 40 to 390 and y from 10 to 160', () => {
      // 400 - 10 = 390 across and 200 - 40 = 160 down
      expect(barLayout([], PICTURE).plot).toEqual({ left: 40, right: 390, top: 10, bottom: 160 });
    });

    it('does not depend on the games', () => {
      expect(barLayout([160, 5, 0], PICTURE).plot).toEqual(barLayout([], PICTURE).plot);
    });

    it('works out the default plot area as the default picture minus its margins', () => {
      const o = DEFAULT_BAR_OPTIONS;
      expect(barLayout([]).plot).toEqual({ left: o.left, right: o.width - o.right, top: o.top, bottom: o.height - o.bottom });
    });

    it('uses DEFAULT_BAR_OPTIONS when no options are given', () => {
      expect(barLayout([5, 100, 160])).toEqual(barLayout([5, 100, 160], DEFAULT_BAR_OPTIONS));
    });
  });

  describe('with no games', () => {
    const layout = barLayout([], PICTURE);

    it('draws no bars', () => {
      expect(layout.bars).toEqual([]);
    });

    it('still has an axis from 0 to 50 with a gridline halfway', () => {
      expect(layout.max).toBe(50);
      expect(layout.ticks).toEqual([0, 25, 50]);
    });

    it('has no NaN or Infinity anywhere', () => {
      expect(notFinite(layout)).toEqual([]);
    });
  });

  describe('with one game', () => {
    // points, axis top, bar height, top of the bar (the baseline is y 160, so the top is 160 - height)
    cases<[number, number, number, number]>(
      [
        [0, 50, 0, 160], // nothing scored: no bar, only a position on the baseline
        [1, 50, 6, 154], // 1/50 x 150 = 3, lifted to the smallest bar, 6
        [2, 50, 6, 154], // 2/50 x 150 = 6 exactly
        [3, 50, 9, 151], // 3/50 x 150 = 9
        [5, 50, 15, 145], // a lost game: 5/50 x 150 = 15
        [10, 50, 30, 130], // 10/50 x 150 = 30
        [25, 50, 75, 85], // half of the axis
        [50, 50, 150, 10], // exactly the top of the axis fills the plot
        [51, 100, 76.5, 83.5], // 51/100 x 150
        [100, 100, 150, 10],
        [160, 200, 120, 40], // the best win possible: 160/200 x 150
        [200, 200, 150, 10],
        [201, 250, 120.6, 39.4], // 201/250 x 150
      ],
      (points, max, height, y) => `a game worth ${points} points: axis top ${max}, bar ${height} tall from y ${y}`,
      (points, max, height, y) => {
        const layout = barLayout([points], PICTURE);
        expect(layout.max).toBe(max);
        expect(layout.bars).toHaveLength(1);
        // The lone bar is 30 wide and centred: it starts at 40 + (350 - 30) / 2 = 200, so its middle (215)
        // is the middle of the plot (40 to 390).
        expectBox(at(layout.bars, 0), { x: 200, y, width: 30, height });
      },
    );

    it('takes the widest bar from the options: a limit of 12 gives one 12-wide bar starting at 209', () => {
      // 40 + (350 - 12) / 2 = 209
      const layout = barLayout([100], { ...PICTURE, maxBarWidth: 12 });
      expectBox(at(layout.bars, 0), { x: 209, y: 10, width: 12, height: 150 });
    });
  });

  describe('bar heights', () => {
    it('are one pixel per point when the axis top is 150 and the plot is 150 tall', () => {
      const layout = barLayout([30, 60, 90, 120, 150], PICTURE);
      expect(layout.max).toBe(150);
      expectClose(heightsOf(layout), [30, 60, 90, 120, 150]);
    });

    it('are in proportion to the points: 20, 40 and 80 points are drawn 1 : 2 : 4', () => {
      // The best game is 80, so the axis top is 100 and the bars are 20/100, 40/100 and 80/100 of 150.
      const layout = barLayout([20, 40, 80], PICTURE);
      expect(layout.max).toBe(100);
      expectClose(heightsOf(layout), [30, 60, 120]);
    });

    it('shrink when a better game arrives, because the axis grows: 50 fills the plot alone but not beside 160', () => {
      expectClose(heightsOf(barLayout([50], PICTURE)), [150]); // axis top 50
      expectClose(heightsOf(barLayout([50, 160], PICTURE)), [37.5, 120]); // axis top 200: 50/200 x 150 = 37.5
    });

    it('are the same for the same points', () => {
      const heights = heightsOf(barLayout([80, 120, 80], PICTURE));
      expect(at(heights, 0)).toBe(at(heights, 2));
      expect(at(heights, 1)).toBeGreaterThan(at(heights, 0));
    });

    it('are drawn for a lost game too: a 5-point loss beside a 160-point win is 6 tall, not 3.75', () => {
      // The axis top is 200, so 5/200 x 150 = 3.75, which is below the smallest bar (6).
      const layout = barLayout([5, 160], PICTURE);
      expectClose(heightsOf(layout), [6, 120]);
      // It sits on the baseline: 160 - 6 = 154.
      expectBox(at(layout.bars, 0), { x: 112.5, y: 154, width: 30, height: 6 });
    });

    it('leave a score above the smallest bar alone: 10 beside 160 is 10/200 x 150 = 7.5', () => {
      expectClose(heightsOf(barLayout([10, 160], PICTURE)), [7.5, 120]);
    });

    it('take the smallest bar from the options', () => {
      // 1/50 x 150 = 3 on its own
      expectClose(heightsOf(barLayout([1], { ...PICTURE, minBarHeight: 10 })), [10]);
      expectClose(heightsOf(barLayout([1], { ...PICTURE, minBarHeight: 0 })), [3]);
    });

    it('are never lifted above the plot, even if the smallest bar is set taller than the plot', () => {
      const layout = barLayout([1, 0], { ...PICTURE, minBarHeight: 500 });
      expectClose(heightsOf(layout), [150, 0]);
      expect(at(layout.bars, 0).y).toBeCloseTo(10, 6); // the top of the plot, and no higher
    });

    it('are zero for a game with no points, not even the smallest bar', () => {
      const layout = barLayout([0, 0, 0], PICTURE);
      expect(heightsOf(layout)).toEqual([0, 0, 0]);
      expect(layout.bars.map((bar) => bar.y)).toEqual([160, 160, 160]);
    });

    it('leave an empty bar, not a negative one, for a score below zero (which cannot happen)', () => {
      const layout = barLayout([-10, 50], PICTURE);
      expectClose(heightsOf(layout), [0, 150]);
      expect(layout.max).toBe(50); // the negative score does not move the axis
    });

    it('fill the plot for every game when all of them have the same big score', () => {
      const layout = barLayout(Array.from({ length: 15 }, () => 1_000_000), PICTURE);
      expect(layout.max).toBe(1_000_000);
      expectClose(heightsOf(layout), Array.from({ length: 15 }, () => 150));
    });
  });

  describe('bar positions', () => {
    it('put two bars in two slots of 175: at 112.5 and 287.5', () => {
      // slot = 350 / 2 = 175; the bar is 30 wide, so x = 40 + (175 - 30) / 2 = 112.5 and 40 + 175 + 72.5 = 287.5
      const layout = barLayout([50, 100], PICTURE);
      expect(layout.max).toBe(100);
      expectBox(at(layout.bars, 0), { x: 112.5, y: 85, width: 30, height: 75 });
      expectBox(at(layout.bars, 1), { x: 287.5, y: 10, width: 30, height: 150 });
    });

    it('put five bars 70 apart, starting at 60, each centred in its slot of 70', () => {
      // slot = 350 / 5 = 70; the bar is 30 wide (62% of 70 would be 43.4, over the limit);
      // x = 40 + 70 i + (70 - 30) / 2 = 60 + 70 i. The axis top is 50, so each point is 3 pixels tall.
      const layout = barLayout([10, 20, 30, 40, 50], PICTURE);
      expectBox(at(layout.bars, 0), { x: 60, y: 130, width: 30, height: 30 });
      expectBox(at(layout.bars, 1), { x: 130, y: 100, width: 30, height: 60 });
      expectBox(at(layout.bars, 2), { x: 200, y: 70, width: 30, height: 90 });
      expectBox(at(layout.bars, 3), { x: 270, y: 40, width: 30, height: 120 });
      expectBox(at(layout.bars, 4), { x: 340, y: 10, width: 30, height: 150 });
    });

    it('put the first game on the left and the last game on the right', () => {
      const xs = barLayout([10, 20, 30, 40], PICTURE).bars.map((bar) => bar.x);
      expect([...xs].sort((a, b) => a - b)).toEqual(xs);
      expect(new Set(xs).size).toBe(4);
    });

    // A bar fills at most 62% of its slot and never more than the widest allowed, so neighbours never touch.
    cases<[number, number]>(
      [
        [1, 30], // slot 350, capped at the widest bar
        [2, 30], // slot 175
        [5, 30], // slot 70 (62% is 43.4)
        [7, 30], // slot 50 (62% is 31, still over the cap)
        [8, 27.125], // slot 43.75 x 0.62
        [10, 21.7], // slot 35 x 0.62
        [20, 10.85], // slot 17.5 x 0.62
        [50, 4.34], // slot 7 x 0.62
      ],
      (count, width) => `${count} bars are each ${width} wide`,
      (count, width) => {
        const layout = barLayout(Array.from({ length: count }, () => 10), PICTURE);
        expect(layout.bars).toHaveLength(count);
        for (const bar of layout.bars) expect(bar.width).toBeCloseTo(width, 6);
      },
    );

    it('centre a group of 10 bars in the plot, with the same space at both ends', () => {
      // slot 35, bar 21.7: the first bar starts at 40 + (35 - 21.7) / 2 = 46.65 and the last at
      // 40 + 9 x 35 + 6.65 = 361.65, ending at 383.35, which is 6.65 short of the right edge (390).
      const layout = barLayout(Array.from({ length: 10 }, () => 25), PICTURE);
      expectBox(at(layout.bars, 0), { x: 46.65, y: 85, width: 21.7, height: 75 });
      expectBox(at(layout.bars, 9), { x: 361.65, y: 85, width: 21.7, height: 75 });
    });
  });

  describe('the axis', () => {
    cases<[string, number[], number[]]>(
      [
        ['no games', [], [0, 25, 50]],
        ['a game with no points', [0], [0, 25, 50]],
        ['a lost game', [5], [0, 25, 50]],
        ['a best of exactly 50', [50], [0, 25, 50]],
        ['a best of 51', [51], [0, 50, 100]],
        ['a best of 100', [100], [0, 50, 100]],
        ['a best of 101', [101], [0, 75, 150]],
        ['the best win possible, 160', [160], [0, 100, 200]],
        ['a best of 201', [201], [0, 125, 250]],
        ['a best of 1000', [1000], [0, 500, 1000]],
      ],
      (name, _points, ticks) => `${name}: gridlines at ${ticks.join(', ')}`,
      (_name, points, ticks) => {
        const layout = barLayout(points, PICTURE);
        expect(layout.ticks).toEqual(ticks);
        expect(layout.max).toBe(at(ticks, 2));
      },
    );

    it('is set by the best game wherever it is in the list', () => {
      expect(barLayout([160, 5, 5], PICTURE).max).toBe(200);
      expect(barLayout([5, 160, 5], PICTURE).max).toBe(200);
      expect(barLayout([5, 5, 160], PICTURE).max).toBe(200);
    });

    it('does not depend on the size of the picture', () => {
      expect(barLayout([160], homeOptions(260)).max).toBe(200);
      expect(barLayout([160], homeOptions(1400)).max).toBe(200);
    });

    it('has a middle gridline that is a whole number', () => {
      const wrong: number[] = [];
      for (let best = 0; best <= 600; best++) {
        if (!Number.isInteger(at(barLayout([best], PICTURE).ticks, 1))) wrong.push(best);
      }
      expect(wrong).toEqual([]);
    });
  });

  // Every rule below is checked against 12 lists of points drawn in 9 different pictures, from a phone to a wide screen.
  describe('any layout, for any number of games and any size of picture', () => {
    it('has a real number everywhere, never NaN or Infinity', () => {
      expect(failing((s) => notFinite(s.layout).length > 0)).toEqual([]);
    });

    it('has one bar for every game', () => {
      expect(failing((s) => s.layout.bars.length !== s.points.length)).toEqual([]);
    });

    it('never draws a bar with a negative height, or one taller than the plot', () => {
      expect(
        failing((s) => s.layout.bars.some((bar) => bar.height < 0 || bar.height > plotHeightOf(s.layout) + EPS)),
      ).toEqual([]);
    });

    it('keeps every bar inside the plot area', () => {
      expect(
        failing(({ layout }) =>
          layout.bars.some(
            (bar) =>
              bar.x < layout.plot.left - EPS ||
              bar.x + bar.width > layout.plot.right + EPS ||
              bar.y < layout.plot.top - EPS ||
              bar.y + bar.height > layout.plot.bottom + EPS,
          ),
        ),
      ).toEqual([]);
    });

    it('stands every bar on the baseline: its top plus its height is the bottom of the plot', () => {
      expect(
        failing(({ layout }) => layout.bars.some((bar) => Math.abs(bar.y + bar.height - layout.plot.bottom) > 1e-6)),
      ).toEqual([]);
    });

    it('draws the bars in order from left to right with a visible gap between neighbours', () => {
      expect(
        failing(({ layout }) =>
          layout.bars.some((bar, i) => {
            const next = layout.bars[i + 1];
            return next !== undefined && next.x <= bar.x + bar.width;
          }),
        ),
      ).toEqual([]);
    });

    it('spaces the bars evenly and gives them all the same width', () => {
      expect(
        failing(({ layout }) => {
          const steps = layout.bars.slice(1).map((bar, i) => bar.x - at(layout.bars, i).x);
          const widths = layout.bars.map((bar) => bar.width);
          return (
            steps.some((step) => Math.abs(step - at(steps, 0)) > 1e-6) ||
            widths.some((width) => Math.abs(width - at(widths, 0)) > 1e-6)
          );
        }),
      ).toEqual([]);
    });

    it('never makes a bar wider than the widest allowed, or zero wide', () => {
      expect(
        failing(({ layout, options }) =>
          layout.bars.some((bar) => bar.width <= 0 || bar.width > options.maxBarWidth + EPS),
        ),
      ).toEqual([]);
    });

    it('centres the bars in the plot, with the same space at both ends', () => {
      expect(
        failing(({ layout }) => {
          const first = layout.bars[0];
          const last = layout.bars[layout.bars.length - 1];
          if (!first || !last) return false;
          const spaceOnLeft = first.x - layout.plot.left;
          const spaceOnRight = layout.plot.right - (last.x + last.width);
          return Math.abs(spaceOnLeft - spaceOnRight) > 1e-6;
        }),
      ).toEqual([]);
    });

    it('draws an empty bar for exactly the games with no points, and a visible bar for every other game', () => {
      expect(
        failing(({ points, layout, options }) =>
          layout.bars.some((bar, i) =>
            at(points, i) === 0
              ? bar.height !== 0
              : bar.height < Math.min(options.minBarHeight, plotHeightOf(layout)) - EPS,
          ),
        ),
      ).toEqual([]);
    });

    it('never draws a bigger score shorter than a smaller one', () => {
      expect(
        failing(({ points, layout }) =>
          points.some((a, i) =>
            points.some((b, j) => a < b && at(layout.bars, i).height > at(layout.bars, j).height + EPS),
          ),
        ),
      ).toEqual([]);
    });

    it('draws bars in proportion to their points, apart from the smallest-bar lift and the top of the plot', () => {
      // For two bars that are neither lifted nor cut off, height_a x points_b must equal height_b x points_a
      // (written as a product so that nothing is divided by zero).
      expect(
        failing(({ points, layout, options }) => {
          const free = layout.bars
            .map((bar, i) => ({ height: bar.height, value: at(points, i) }))
            .filter((b) => b.height > options.minBarHeight + EPS && b.height < plotHeightOf(layout) - EPS);
          return free.some((a) =>
            free.some((b) => Math.abs(a.height * b.value - b.height * a.value) > 1e-6 * Math.max(1, a.height * b.value)),
          );
        }),
      ).toEqual([]);
    });

    it('puts the top of the axis on a multiple of 50 that is at least 50 and just covers the best game', () => {
      expect(
        failing(({ points, layout }) => {
          const best = Math.max(0, ...points);
          return (
            layout.max < 50 ||
            layout.max % 50 !== 0 ||
            layout.max < best ||
            (layout.max > 50 && layout.max - 50 >= best)
          );
        }),
      ).toEqual([]);
    });

    it('has gridlines at 0, halfway and at the top of the axis', () => {
      expect(
        failing(({ layout }) => {
          const [bottom, middle, top] = layout.ticks;
          return layout.ticks.length !== 3 || bottom !== 0 || middle !== layout.max / 2 || top !== layout.max;
        }),
      ).toEqual([]);
    });
  });

  describe('as the Home screen uses it (chartGames, then barLayout)', () => {
    it('draws the newest game on the right: 20 games where only the newest scored 160', () => {
      const games = [win(160, 'g1'), ...Array.from({ length: 19 }, (_, i) => loss(5, `g${i + 2}`))];
      const layout = barLayout(chartGames(games).map((g) => g.points));
      expect(layout.bars).toHaveLength(15);
      const heights = heightsOf(layout);
      // The 14 older games are the smallest bar (5 points is too small to show any taller) and the newest,
      // on the right, is much taller.
      expect(heights.slice(0, 14)).toEqual(Array.from({ length: 14 }, () => DEFAULT_BAR_OPTIONS.minBarHeight));
      expect(at(heights, 14)).toBeGreaterThan(at(heights, 0) * 10);
      expect(at(layout.bars, 14).x).toBeGreaterThan(at(layout.bars, 0).x);
    });

    it('draws only an empty axis for a player with no games yet', () => {
      const layout = barLayout(chartGames([]).map((g) => g.points));
      expect(layout.bars).toEqual([]);
      expect(layout.ticks).toEqual([0, 25, 50]);
    });
  });

  describe('purity', () => {
    it('gives the same layout every time for the same input', () => {
      expect(barLayout([5, 100, 160], PICTURE)).toEqual(barLayout([5, 100, 160], PICTURE));
    });

    it('does not change the points or the options it is given', () => {
      const points = deepFreeze([5, 100, 160]);
      const options = deepFreeze({ ...PICTURE });
      const before = JSON.stringify([points, options]);
      barLayout(points, options);
      expect(JSON.stringify([points, options])).toBe(before);
    });

    it('leaves DEFAULT_BAR_OPTIONS as it was after using it', () => {
      const before = JSON.stringify(DEFAULT_BAR_OPTIONS);
      barLayout([5, 100, 160]);
      expect(JSON.stringify(DEFAULT_BAR_OPTIONS)).toBe(before);
    });

    it('copes with a thousand games', () => {
      const points = Array.from({ length: 1000 }, (_, i) => i % 161); // 0 to 160, so the best is 160
      const layout = barLayout(points);
      expect(layout.bars).toHaveLength(1000);
      expect(layout.max).toBe(200);
      expect(notFinite(layout)).toEqual([]);
    });
  });
});

// ---------------------------------------------------------------------------
// ringLayout
// ---------------------------------------------------------------------------

describe('ringLayout', () => {
  describe('the circle', () => {
    cases<[number, number]>(
      [
        [1, 6.283185307], // 2 x pi x 1
        [10, 62.83185307],
        [46, 289.0265241], // 2 x pi x 46, the ring on the Home screen
        [R100, 100],
      ],
      (radius, circumference) => `a radius of ${radius.toFixed(3)} has a circumference of ${circumference}`,
      (radius, circumference) => {
        expect(ringLayout(3, 1, radius).circumference).toBeCloseTo(circumference, 6);
      },
    );

    it('does not depend on the games', () => {
      const lengths = [ringLayout(0, 0, 46), ringLayout(3, 1, 46), ringLayout(5, 0, 46), ringLayout(0, 5, 46)].map(
        (layout) => layout.circumference,
      );
      expect(new Set(lengths).size).toBe(1);
    });
  });

  describe('with no games', () => {
    it('has two empty arcs', () => {
      const layout = ringLayout(0, 0, HOME_RADIUS);
      expect(layout.wins.length).toBe(0);
      expect(layout.losses.length).toBe(0);
    });

    it('still reports the circumference, so the ring can be drawn empty', () => {
      expect(ringLayout(0, 0, R100).circumference).toBeCloseTo(100, 9);
    });

    it('has no NaN or Infinity anywhere', () => {
      expect(notFinite(ringLayout(0, 0, HOME_RADIUS))).toEqual([]);
    });
  });

  describe('with both wins and losses (a gap of 4 at each of the two meeting points)', () => {
    // With a circumference of 100 and two gaps of 4, 92 is shared between wins and losses by their counts.
    // Wins start at 0; losses start after the wins and one gap; the second gap is left at the end.
    // wins, losses, length of the wins arc, length of the losses arc, where the losses arc starts
    cases<[number, number, number, number, number]>(
      [
        [1, 1, 46, 46, 50], // 92 / 2 each; 46 + 4 = 50
        [3, 1, 69, 23, 73], // 92 x 3/4 and 92 x 1/4; 69 + 4 = 73
        [1, 3, 23, 69, 27], // 23 + 4 = 27
        [2, 1, 61.3333333, 30.6666667, 65.3333333], // 92 x 2/3 and 92 x 1/3; 61.33 + 4
        [1, 2, 30.6666667, 61.3333333, 34.6666667],
        [7, 3, 64.4, 27.6, 68.4], // 92 x 0.7 and 92 x 0.3
        [9, 1, 82.8, 9.2, 86.8],
        [1, 9, 9.2, 82.8, 13.2],
        [1, 99, 0.92, 91.08, 4.92], // a lone win among 99 losses is still a thin arc
        [10, 10, 46, 46, 50], // only the shares matter, not the counts
      ],
      (wins, losses, winLength, lossLength, lossStart) =>
        `${wins} wins and ${losses} losses: arcs of ${winLength} and ${lossLength}, the second starting at ${lossStart}`,
      (wins, losses, winLength, lossLength, lossStart) => {
        const layout = ringLayout(wins, losses, R100);
        expect(layout.circumference).toBeCloseTo(100, 9);
        expectArc(layout.wins, winLength, 0);
        expectArc(layout.losses, lossLength, lossStart);
      },
    );

    it('ends the losses arc one gap (4) before the circle closes, so the two arcs never touch at either end', () => {
      const layout = ringLayout(3, 1, R100);
      expect(layout.losses.start + layout.losses.length).toBeCloseTo(96, 9);
    });

    // wins, losses, gap, length of the wins arc, length of the losses arc, where the losses arc starts
    cases<[number, number, number, number, number, number]>(
      [
        [1, 1, 0, 50, 50, 50], // no gap: the arcs touch
        [1, 1, 10, 40, 40, 50], // 100 - 2 x 10 = 80 is shared; 40 + 10 = 50
        [3, 1, 0, 75, 25, 75],
        [3, 1, 8, 63, 21, 71], // 100 - 16 = 84; 84 x 3/4 = 63 and 84 x 1/4 = 21; 63 + 8 = 71
      ],
      (wins, losses, gap, winLength, lossLength, lossStart) =>
        `${wins} wins and ${losses} losses with a gap of ${gap}: arcs of ${winLength} and ${lossLength}, second at ${lossStart}`,
      (wins, losses, gap, winLength, lossLength, lossStart) => {
        const layout = ringLayout(wins, losses, R100, gap);
        expectArc(layout.wins, winLength, 0);
        expectArc(layout.losses, lossLength, lossStart);
      },
    );
  });

  describe('with only wins or only losses', () => {
    cases<[number]>(
      [[1], [5], [30], [1000]],
      (count) => `${count} wins and no losses is one full circle of wins`,
      (count) => {
        const layout = ringLayout(count, 0, R100);
        expectArc(layout.wins, 100, 0);
        expect(layout.losses.length).toBe(0);
      },
    );

    cases<[number]>(
      [[1], [5], [30], [1000]],
      (count) => `no wins and ${count} losses is one full circle of losses`,
      (count) => {
        const layout = ringLayout(0, count, R100);
        expectArc(layout.losses, 100, 0);
        expect(layout.wins.length).toBe(0);
      },
    );

    it('leaves no gap in a lone circle, however wide the gap setting is', () => {
      expectArc(ringLayout(4, 0, R100, 10).wins, 100, 0);
      expectArc(ringLayout(0, 4, R100, 10).losses, 100, 0);
    });

    it('makes the lone arc exactly as long as the circumference on the real ring (radius 46)', () => {
      const won = ringLayout(7, 0, HOME_RADIUS);
      expect(won.wins.length).toBeCloseTo(won.circumference, 9);
      const lost = ringLayout(0, 7, HOME_RADIUS);
      expect(lost.losses.length).toBeCloseTo(lost.circumference, 9);
    });
  });

  describe('every mix of wins and losses from 0 to 30 each (not both 0), on rings of different sizes', () => {
    const radii = [10, HOME_RADIUS, 100, R100];
    const mixes: [number, number][] = [];
    for (let wins = 0; wins <= 30; wins++) {
      for (let losses = 0; losses <= 30; losses++) {
        if (wins + losses > 0) mixes.push([wins, losses]);
      }
    }

    /** Which mixes and radii break a rule (an empty list when all is well). */
    function breaking(rule: (wins: number, losses: number, radius: number, layout: ReturnType<typeof ringLayout>) => boolean): string[] {
      const bad: string[] = [];
      for (const radius of radii) {
        for (const [wins, losses] of mixes) {
          if (rule(wins, losses, radius, ringLayout(wins, losses, radius))) bad.push(`${wins} wins, ${losses} losses, radius ${radius}`);
        }
      }
      return bad;
    }

    it('has no NaN or Infinity anywhere', () => {
      expect(breaking((_w, _l, _r, layout) => notFinite(layout).length > 0)).toEqual([]);
    });

    it('never has a negative arc length', () => {
      expect(breaking((_w, _l, _r, layout) => layout.wins.length < 0 || layout.losses.length < 0)).toEqual([]);
    });

    it('starts the wins arc at the start of the ring', () => {
      expect(breaking((_w, _l, _r, layout) => layout.wins.start !== 0)).toEqual([]);
    });

    it('adds up to the whole circle: the two arcs plus the two gaps (when both kinds were played) are the circumference', () => {
      expect(
        breaking((wins, losses, _r, layout) => {
          const gaps = wins > 0 && losses > 0 ? 8 : 0;
          const total = layout.wins.length + layout.losses.length + gaps;
          return Math.abs(total - layout.circumference) > 1e-9 * layout.circumference;
        }),
      ).toEqual([]);
    });

    it('puts the losses arc after the wins arc and one gap, and ends it one gap before the circle closes', () => {
      expect(
        breaking((wins, losses, _r, layout) => {
          if (wins === 0 || losses === 0) return false;
          const startsAfterWins = Math.abs(layout.losses.start - (layout.wins.length + 4)) > 1e-9;
          const endsBeforeClose = Math.abs(layout.losses.start + layout.losses.length - (layout.circumference - 4)) > 1e-9;
          return startsAfterWins || endsBeforeClose;
        }),
      ).toEqual([]);
    });

    it('shares the arc in proportion to the counts: wins x losses arc = losses x wins arc', () => {
      expect(
        breaking((wins, losses, _r, layout) => {
          if (wins === 0 || losses === 0) return false;
          const left = layout.wins.length * losses;
          const right = layout.losses.length * wins;
          return Math.abs(left - right) > 1e-9 * Math.max(1, left, right);
        }),
      ).toEqual([]);
    });

    it('gives an arc to each kind of game that was played and none to a kind that was not', () => {
      expect(
        breaking(
          (wins, losses, _r, layout) => wins > 0 !== layout.wins.length > 0 || losses > 0 !== layout.losses.length > 0,
        ),
      ).toEqual([]);
    });

    it('gives the bigger count the longer arc, and equal counts equal arcs', () => {
      expect(
        breaking((wins, losses, _r, layout) => {
          if (wins === 0 || losses === 0) return false;
          if (wins === losses) return Math.abs(layout.wins.length - layout.losses.length) > 1e-9;
          return wins > losses ? layout.wins.length <= layout.losses.length : layout.losses.length <= layout.wins.length;
        }),
      ).toEqual([]);
    });
  });

  describe('with large counts', () => {
    it('splits a million wins and three million losses 1 : 3', () => {
      const layout = ringLayout(1_000_000, 3_000_000, R100);
      expectArc(layout.wins, 23, 0);
      expectArc(layout.losses, 69, 27);
    });

    it('keeps a lone loss among a million wins as a thin arc that is above zero', () => {
      const layout = ringLayout(1_000_000, 1, R100);
      expect(layout.losses.length).toBeGreaterThan(0);
      expect(layout.losses.length).toBeLessThan(0.001);
      expect(notFinite(layout)).toEqual([]);
    });
  });

  describe('purity', () => {
    it('gives the same layout every time for the same input', () => {
      expect(ringLayout(3, 1, HOME_RADIUS)).toEqual(ringLayout(3, 1, HOME_RADIUS));
    });
  });
});

// ---------------------------------------------------------------------------
// pointsChartSummary
// ---------------------------------------------------------------------------

describe('pointsChartSummary', () => {
  it('says there are no games yet when the list is empty', () => {
    expect(pointsChartSummary([])).toBe('No games yet.');
  });

  cases<[string, GameRecord[], string]>(
    [
      ['one win', [win(160)], 'Your only game was a win, worth 160 points.'],
      ['one loss', [loss(5)], 'Your only game was a loss, worth 5 points.'],
      ['one game worth a single point', [win(1)], 'Your only game was a win, worth 1 point.'],
      ['one game that scored nothing', [loss(0)], 'Your only game was a loss, worth 0 points.'],
      [
        'two games worth a single point at best',
        [win(1), loss(0)],
        'Points for your last 2 games, oldest first: 1 won and 1 lost. Best game: 1 point.',
      ],
      [
        'two games, one of each',
        [win(100), loss(5)],
        'Points for your last 2 games, oldest first: 1 won and 1 lost. Best game: 100 points.',
      ],
      [
        'a mixed run',
        [win(100), loss(5), win(140)],
        'Points for your last 3 games, oldest first: 2 won and 1 lost. Best game: 140 points.',
      ],
      [
        'all wins',
        [win(100), win(120), win(160)],
        'Points for your last 3 games, oldest first: 3 won and 0 lost. Best game: 160 points.',
      ],
      [
        'all losses',
        [loss(5), loss(5), loss(5), loss(5)],
        'Points for your last 4 games, oldest first: 0 won and 4 lost. Best game: 5 points.',
      ],
      [
        'games that scored nothing',
        [loss(0), loss(0)],
        'Points for your last 2 games, oldest first: 0 won and 2 lost. Best game: 0 points.',
      ],
    ],
    (name, _games, expected) => `${name}: ${show(expected)}`,
    (_name, games, expected) => {
      expect(pointsChartSummary(games)).toBe(expected);
    },
  );

  it('says "only game" for one game (never "last 1 game") and "games" for any other number', () => {
    expect(pointsChartSummary([win(100)])).toContain('Your only game');
    expect(pointsChartSummary([win(100)])).not.toMatch(/last|games/);
    for (const count of [2, 3, 10, 15]) {
      const text = pointsChartSummary(Array.from({ length: count }, () => win(100)));
      expect(text).toContain(`last ${count} games,`);
    }
  });

  it('finds the best game wherever it is in the list', () => {
    expect(pointsChartSummary([win(160), loss(5), win(100)])).toContain('Best game: 160 points.');
    expect(pointsChartSummary([loss(5), win(160), win(100)])).toContain('Best game: 160 points.');
    expect(pointsChartSummary([loss(5), win(100), win(160)])).toContain('Best game: 160 points.');
  });

  it('counts the wins and the losses so that they add up to the games listed, for 2 to 15 games', () => {
    const wrong: string[] = [];
    for (let played = 2; played <= 15; played++) {
      for (let wins = 0; wins <= played; wins++) {
        const games = [...Array.from({ length: wins }, () => win(100)), ...Array.from({ length: played - wins }, () => loss(5))];
        const match = /last (\d+) games?, oldest first: (\d+) won and (\d+) lost\./.exec(pointsChartSummary(games));
        if (!match || Number(match[1]) !== played || Number(match[2]) !== wins || Number(match[3]) !== played - wins) {
          wrong.push(`${wins} wins in ${played} games`);
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  it('describes only the games it is given: the chart passes the newest 15, so older games are not mentioned', () => {
    // 20 games, newest first. The 15 newest are losses worth 5; the 5 oldest are wins worth 160 and are not drawn.
    const games = [
      ...Array.from({ length: 15 }, (_, i) => loss(5, `g${i + 1}`)),
      ...Array.from({ length: 5 }, (_, i) => win(160, `g${i + 16}`)),
    ];
    expect(pointsChartSummary(chartGames(games))).toBe(
      'Points for your last 15 games, oldest first: 0 won and 15 lost. Best game: 5 points.',
    );
  });

  it('does not change the list it is given', () => {
    const games = deepFreeze([win(100), loss(5), win(160)]);
    const before = JSON.stringify(games);
    pointsChartSummary(games);
    expect(JSON.stringify(games)).toBe(before);
  });

  it('is plain text for any run of games: no placeholders, no padding, no double spaces, ending with a full stop', () => {
    const messy: string[] = [];
    for (let count = 0; count <= 20; count++) {
      for (const [name, make] of [
        ['wins', (i: number) => win(10 + i)],
        ['losses', (_i: number) => loss(5)],
        ['mixed', (i: number) => (i % 2 === 0 ? win(160) : loss(0))],
      ] as const) {
        const text = pointsChartSummary(Array.from({ length: count }, (_, i) => make(i)));
        if (JUNK.test(text) || text !== text.trim() || text.includes('  ') || !text.endsWith('.')) {
          messy.push(`${count} ${name}: ${show(text)}`);
        }
      }
    }
    expect(messy).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// ringSummary
// ---------------------------------------------------------------------------

describe('ringSummary', () => {
  it('says no games have been played when there are no wins and no losses', () => {
    expect(ringSummary(0, 0)).toBe('No games played yet.');
  });

  // The table reads the win rate whichever word ("a" or "an") comes before it; that word is checked separately below.
  // wins, losses, the words for the counts, the win rate worked out by hand (a whole percentage, halves rounded up)
  cases<[number, number, string, number]>(
    [
      [1, 0, '1 win and 0 losses', 100],
      [0, 1, '0 wins and 1 loss', 0],
      [1, 1, '1 win and 1 loss', 50],
      [2, 1, '2 wins and 1 loss', 67], // 66.67 rounds up
      [1, 2, '1 win and 2 losses', 33], // 33.33 rounds down
      [3, 1, '3 wins and 1 loss', 75],
      [1, 3, '1 win and 3 losses', 25],
      [5, 0, '5 wins and 0 losses', 100],
      [0, 5, '0 wins and 5 losses', 0],
      [4, 1, '4 wins and 1 loss', 80],
      [1, 4, '1 win and 4 losses', 20],
      [3, 2, '3 wins and 2 losses', 60],
      [7, 3, '7 wins and 3 losses', 70],
      [9, 1, '9 wins and 1 loss', 90],
      [1, 6, '1 win and 6 losses', 14], // 14.29 rounds down
      [6, 1, '6 wins and 1 loss', 86], // 85.71 rounds up
      [1, 7, '1 win and 7 losses', 13], // exactly 12.5: a half rounds up
      [3, 5, '3 wins and 5 losses', 38], // exactly 37.5
      [5, 3, '5 wins and 3 losses', 63], // exactly 62.5
      [7, 1, '7 wins and 1 loss', 88], // exactly 87.5
      [1, 99, '1 win and 99 losses', 1],
      [99, 1, '99 wins and 1 loss', 99],
      [12, 8, '12 wins and 8 losses', 60],
    ],
    (_wins, _losses, counts, rate) => `${counts}: a win rate of ${rate}%`,
    (wins, losses, counts, rate) => {
      expect(ringParts(ringSummary(wins, losses))).toEqual({ counts, rate });
    },
  );

  describe('singular and plural', () => {
    cases<[number, string]>(
      [
        [0, '0 wins'],
        [1, '1 win'],
        [2, '2 wins'],
        [10, '10 wins'],
      ],
      (count, words) => `${count} wins are written "${words}"`,
      (count, words) => {
        expect(ringSummary(count, 5)).toMatch(new RegExp(`^${words} and `));
      },
    );

    cases<[number, string]>(
      [
        [0, '0 losses'],
        [1, '1 loss'],
        [2, '2 losses'],
        [10, '10 losses'],
      ],
      (count, words) => `${count} losses are written "${words}"`,
      (count, words) => {
        expect(ringSummary(5, count)).toMatch(new RegExp(` and ${words}:`));
      },
    );
  });

  it('says "a" before a win rate that is spoken with a consonant sound', () => {
    // 0 (zero), 1 (one), 14, 20, 25, 33, 50, 60, 67, 70, 75, 90, 99 and 100 (a hundred) all take "a".
    const pairs: [number, number][] = [
      [0, 1],
      [1, 99],
      [1, 6],
      [1, 4],
      [1, 3],
      [1, 2],
      [1, 1],
      [3, 2],
      [2, 1],
      [7, 3],
      [3, 1],
      [9, 1],
      [99, 1],
      [1, 0],
    ];
    const wrong = pairs.filter(([wins, losses]) => !/: a \d+% win rate\.$/.test(ringSummary(wins, losses)));
    expect(wrong).toEqual([]);
  });

  it('says "an" before a win rate that is spoken with a vowel sound: 8, 11, 18 and the eighties', () => {
    const vowelSound = (rate: number) => rate === 8 || rate === 11 || rate === 18 || (rate >= 80 && rate <= 89);
    const wrong: string[] = [];
    for (let total = 1; total <= 120; total++) {
      for (let wins = 0; wins <= total; wins++) {
        const text = ringSummary(wins, total - wins);
        const article = /: (an?) \d+% win rate\.$/.exec(text)?.[1];
        if (article !== (vowelSound(ringParts(text).rate) ? 'an' : 'a')) wrong.push(`${wins} of ${total}: ${text}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it('writes the cases people notice aloud correctly', () => {
    expect(ringSummary(4, 1)).toBe('4 wins and 1 loss: an 80% win rate.');
    expect(ringSummary(7, 1)).toBe('7 wins and 1 loss: an 88% win rate.');
    expect(ringSummary(1, 8)).toBe('1 win and 8 losses: an 11% win rate.');
    expect(ringSummary(2, 9)).toBe('2 wins and 9 losses: an 18% win rate.');
    expect(ringSummary(1, 11)).toBe('1 win and 11 losses: an 8% win rate.');
    expect(ringSummary(1, 1)).toBe('1 win and 1 loss: a 50% win rate.');
    expect(ringSummary(1, 0)).toBe('1 win and 0 losses: a 100% win rate.');
  });

  it('rounds the win rate from whole numbers, so 23 wins and 17 losses is 58% (and not 57% through a rounding slip)', () => {
    expect(ringParts(ringSummary(23, 17)).rate).toBe(58);
    expect(ringParts(ringSummary(29, 71)).rate).toBe(29);
    expect(ringParts(ringSummary(57, 43)).rate).toBe(57);
  });

  it('never gives a win rate below 0 or above 100, and never goes down as wins are added to the same number of games', () => {
    const wrong: string[] = [];
    for (let total = 1; total <= 60; total++) {
      let previous = -1;
      for (let wins = 0; wins <= total; wins++) {
        const { rate } = ringParts(ringSummary(wins, total - wins));
        if (rate < 0 || rate > 100 || rate < previous) wrong.push(`${wins} wins of ${total}`);
        previous = rate;
      }
    }
    expect(wrong).toEqual([]);
  });

  it('gives 0% for no wins and 100% for no losses, whatever the number of games', () => {
    for (const games of [1, 2, 7, 30, 500]) {
      expect(ringParts(ringSummary(0, games)).rate).toBe(0);
      expect(ringParts(ringSummary(games, 0)).rate).toBe(100);
    }
  });

  it('writes the counts it was given back into the sentence', () => {
    expect(ringSummary(12, 30)).toMatch(/^12 wins and 30 losses: /);
    expect(ringSummary(30, 12)).toMatch(/^30 wins and 12 losses: /);
  });

  it('is plain text for any counts: no placeholders, no padding, no double spaces, ending with a full stop', () => {
    const messy: string[] = [];
    for (let wins = 0; wins <= 40; wins++) {
      for (let losses = 0; losses <= 40; losses++) {
        const text = ringSummary(wins, losses);
        if (JUNK.test(text) || text !== text.trim() || text.includes('  ') || !text.endsWith('.')) {
          messy.push(`${wins} wins, ${losses} losses: ${show(text)}`);
        }
      }
    }
    expect(messy).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Large numbers
// ---------------------------------------------------------------------------

describe('very large totals', () => {
  it('give real numbers from niceMax, barLayout and ringLayout, never NaN or Infinity', () => {
    expect(notFinite([1e9, 1e12, 1e15].map((value) => niceMax(value)))).toEqual([]);
    expect(notFinite(barLayout([1e12, 5, 0, 1e9]))).toEqual([]);
    expect(notFinite(ringLayout(1e9, 3e9, HOME_RADIUS))).toEqual([]);
    expect(notFinite(ringLayout(1, 1e9, HOME_RADIUS))).toEqual([]);
  });

  it('are written into the sentences without placeholder text', () => {
    expect(ringSummary(1_000_000, 3_000_000)).toBe('1000000 wins and 3000000 losses: a 25% win rate.');
    expect(pointsChartSummary([win(1_000_000)])).not.toMatch(JUNK);
  });

  it('draw the biggest game as a full-height bar and a small one as the smallest bar', () => {
    const layout = barLayout([1e12, 5], PICTURE);
    expect(layout.max).toBe(1e12);
    expectClose(heightsOf(layout), [150, 6]);
  });
});

// ---------------------------------------------------------------------------
// Whole percentages and input that makes no sense
// ---------------------------------------------------------------------------

describe('percentOf', () => {
  cases<[number, number, number]>(
    [
      [0, 1, 0],
      [1, 1, 100],
      [1, 2, 50],
      [1, 3, 33], // 33.33 rounds down
      [2, 3, 67], // 66.67 rounds up
      [1, 8, 13], // exactly 12.5: a half rounds up
      [3, 8, 38], // exactly 37.5
      [23, 40, 58], // 57.5 as a whole-number sum; a floating point division first would give 57.49999999999999
      [1, 200, 1], // exactly 0.5
      [199, 200, 100], // 99.5
      [1_000_000, 3_000_000, 33],
    ],
    (part, total, percent) => `${part} of ${total} is ${percent}%`,
    (part, total, percent) => {
      expect(percentOf(part, total)).toBe(percent);
    },
  );

  it('gives 0 when there is nothing to take a share of (no games, a negative total, or not a number)', () => {
    expect(percentOf(0, 0)).toBe(0);
    expect(percentOf(5, 0)).toBe(0);
    expect(percentOf(5, -3)).toBe(0);
    expect(percentOf(5, Number.NaN)).toBe(0);
  });
});

describe('inputs that make no sense are drawn as nothing, never as NaN', () => {
  it('niceMax gives the smallest axis for a value that is not a number or is infinite', () => {
    expect(niceMax(Number.NaN)).toBe(50);
    expect(niceMax(Number.POSITIVE_INFINITY)).toBe(50);
    expect(niceMax(Number.NEGATIVE_INFINITY)).toBe(50);
  });

  it('barLayout draws no bar for a game whose points are not a number, and lets it set nothing about the axis', () => {
    const layout = barLayout([Number.NaN, 100, Number.POSITIVE_INFINITY], PICTURE);
    expect(layout.max).toBe(100);
    expect(notFinite(layout)).toEqual([]);
    expect(layout.bars.map((bar) => bar.height)).toEqual([0, 150, 0]); // 100 of 100 fills the 150 px plot
  });

  it('barLayout copes with a picture too small for its margins (no negative sizes)', () => {
    const layout = barLayout([100, 5], { ...PICTURE, width: 30, height: 20 });
    expect(notFinite(layout)).toEqual([]);
    expect(layout.plot.right).toBeGreaterThanOrEqual(layout.plot.left);
    expect(layout.plot.bottom).toBeGreaterThanOrEqual(layout.plot.top);
    expect(layout.bars.every((bar) => bar.height >= 0 && bar.width >= 0)).toBe(true);
  });

  it('ringLayout gives an empty ring for counts that are not a number or are infinite', () => {
    for (const [wins, losses] of [[Number.NaN, 3], [Number.POSITIVE_INFINITY, 1], [0, 0]] as const) {
      const ring = ringLayout(wins, losses, HOME_RADIUS);
      expect(notFinite(ring)).toEqual([]);
      expect(ring.wins.length).toBe(0);
      expect(ring.losses.length).toBe(0);
    }
  });

  it('ringLayout never gives an arc a negative length, even on a ring too small for its gap', () => {
    const ring = ringLayout(1, 1, 0.5); // a circumference of about 3.1, less than the two gaps of 4
    expect(ring.wins.length).toBeGreaterThanOrEqual(0);
    expect(ring.losses.length).toBeGreaterThanOrEqual(0);
  });

  it('pointsChartSummary copes with a very long list (no call stack overflow)', () => {
    const games = Array.from({ length: 200_000 }, () => win(100));
    expect(pointsChartSummary(games)).toBe('Points for your last 200000 games, oldest first: 200000 won and 0 lost. Best game: 100 points.');
  });
});

// ---------------------------------------------------------------------------
// suggestionStatusText (components/hints.ts)
// ---------------------------------------------------------------------------

describe('suggestionStatusText', () => {
  const ready = (value: number, source: 'service' | 'fallback'): SuggestionState => ({ status: 'ready', value, source });
  const PENDING: SuggestionState = { status: 'pending' };
  const UNAVAILABLE: SuggestionState = { status: 'unavailable' };

  it('names the suggested number for every number on the board, from 1 to 30', () => {
    const wrong: string[] = [];
    for (let value = 1; value <= 30; value++) {
      if (suggestionStatusText(ready(value, 'service')) !== `Suggested guess: ${value}`) wrong.push(`service ${value}`);
      if (suggestionStatusText(ready(value, 'fallback')) !== `Suggested guess: ${value} (basic suggestion)`) {
        wrong.push(`fallback ${value}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it('adds the words "(basic suggestion)" only when the suggestion came from the built-in fallback', () => {
    expect(suggestionStatusText(ready(15, 'service'))).not.toContain('basic');
    expect(suggestionStatusText(ready(15, 'fallback'))).toContain('(basic suggestion)');
  });

  it('reads the same number either way: the fallback text is the service text plus " (basic suggestion)"', () => {
    expect(suggestionStatusText(ready(22, 'fallback'))).toBe(`${suggestionStatusText(ready(22, 'service'))} (basic suggestion)`);
  });

  it('says nothing for the "none" state, so the line stays empty until there is something to say', () => {
    expect(suggestionStatusText({ status: 'none' })).toBe('');
  });

  it('has a different sentence for each state that has something to say', () => {
    const texts = [PENDING, ready(15, 'service'), ready(15, 'fallback'), UNAVAILABLE].map(suggestionStatusText);
    expect(texts.filter((text) => text.trim() === '')).toEqual([]);
    expect(new Set(texts).size).toBe(4);
  });

  it('does not show a number while it is still thinking, or when suggestions are not available', () => {
    expect(suggestionStatusText(PENDING)).not.toMatch(/\d/);
    expect(suggestionStatusText(UNAVAILABLE)).not.toMatch(/\d/);
  });

  it('uses the single ellipsis character, not three dots, while it is thinking', () => {
    const text = suggestionStatusText(PENDING);
    expect(text.endsWith('…')).toBe(true);
    expect(text).not.toContain('...');
  });

  it('shows nothing, rather than breaking, for a status it does not know', () => {
    expect(suggestionStatusText({ status: 'sleeping' } as unknown as SuggestionState)).toBe('');
  });

  it('ignores a leftover number on a state that is not ready', () => {
    const stalePending = { status: 'pending', value: 7, source: 'service' } as unknown as SuggestionState;
    const staleUnavailable = { status: 'unavailable', value: 7 } as unknown as SuggestionState;
    expect(suggestionStatusText(stalePending)).toBe('Thinking of a number…');
    expect(suggestionStatusText(staleUnavailable)).toBe('Suggestions are not available right now.');
  });

  it('leaves no placeholder words in any state', () => {
    const states: SuggestionState[] = [{ status: 'none' }, PENDING, ready(1, 'service'), ready(30, 'fallback'), UNAVAILABLE];
    expect(states.map(suggestionStatusText).filter((text) => JUNK.test(text))).toEqual([]);
  });

  it('reads the same every time and does not change the state it is given', () => {
    const state = deepFreeze(ready(18, 'fallback'));
    const before = JSON.stringify(state);
    expect(suggestionStatusText(state)).toBe(suggestionStatusText(state));
    expect(JSON.stringify(state)).toBe(before);
  });
});
