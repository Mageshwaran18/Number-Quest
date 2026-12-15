// Geometry for the two Home charts (a bar chart of points per game and a
// win/loss ring). Pure functions of the data, so the layout is unit-tested and
// the drawing code only has to place what these return.

import type { GameRecord } from '../../shared/models.js';

export const POINTS_CHART_GAMES = 15;

/** The newest `limit` games, oldest first (the order they are drawn, left to right). */
export function chartGames(newestFirst: readonly GameRecord[], limit = POINTS_CHART_GAMES): GameRecord[] {
  // A negative or fractional limit would make slice() count from the other end, so tidy it first.
  const count = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : POINTS_CHART_GAMES;
  return newestFirst.slice(0, count).reverse();
}

/** A tidy top value for the axis: the next multiple of 50 above the best game, and never under 50. */
export function niceMax(value: number): number {
  if (!Number.isFinite(value)) return 50;
  return Math.max(50, Math.ceil(value / 50) * 50);
}

/** The largest finite, non-negative number in the list (0 when there is none). A loop, so a long list cannot overflow the call stack. */
function bestOf(values: readonly number[]): number {
  let best = 0;
  for (const value of values) if (Number.isFinite(value) && value > best) best = value;
  return best;
}

/** Whole percent of `part` in `total`, rounding halves up. Integer arithmetic first, so 23 of 40 is 58 and not 57. */
export function percentOf(part: number, total: number): number {
  if (!(total > 0)) return 0;
  return Math.round((part * 100) / total);
}

export interface BarBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface BarLayout {
  readonly max: number;
  readonly ticks: readonly number[];
  readonly bars: readonly BarBox[];
  /** Where the plot area starts and ends, for gridlines and labels. */
  readonly plot: { readonly left: number; readonly right: number; readonly top: number; readonly bottom: number };
}

export interface BarOptions {
  readonly width: number;
  readonly height: number;
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
  readonly maxBarWidth: number;
  /** Shortest bar drawn for a game that scored anything, so a 5-point loss is still visible. */
  readonly minBarHeight: number;
}

export const DEFAULT_BAR_OPTIONS: BarOptions = {
  width: 640,
  height: 230,
  left: 44,
  right: 12,
  top: 14,
  bottom: 44,
  maxBarWidth: 30,
  minBarHeight: 6,
};

export function barLayout(points: readonly number[], options: BarOptions = DEFAULT_BAR_OPTIONS): BarLayout {
  const { width, height, left, right, top, bottom, maxBarWidth, minBarHeight } = options;
  // A picture too small for its margins has no plot area; draw nothing rather than negative sizes.
  const plot = { left, right: Math.max(left, width - right), top, bottom: Math.max(top, height - bottom) };
  const plotWidth = plot.right - plot.left;
  const plotHeight = plot.bottom - plot.top;
  const max = niceMax(bestOf(points));
  const slots = Math.max(points.length, 1);
  const slot = plotWidth / slots;
  const barWidth = Math.min(maxBarWidth, slot * 0.62);

  const bars = points.map((entry, index) => {
    const value = Number.isFinite(entry) ? entry : 0;
    const raw = (value / max) * plotHeight;
    const barHeight = value > 0 ? Math.min(plotHeight, Math.max(minBarHeight, raw)) : 0;
    return {
      x: plot.left + slot * index + (slot - barWidth) / 2,
      y: plot.bottom - barHeight,
      width: barWidth,
      height: barHeight,
    };
  });
  return { max, ticks: [0, Math.round(max / 2), max], bars, plot };
}

export interface RingArc {
  /** Length of the coloured part of the circle. */
  readonly length: number;
  /** How far round the circle the arc starts. */
  readonly start: number;
}

export interface RingLayout {
  readonly circumference: number;
  readonly wins: RingArc;
  readonly losses: RingArc;
}

/**
 * Splits a circle between wins and losses, leaving a small gap between the two
 * arcs when both exist. With no games both arcs are empty.
 */
export function ringLayout(wins: number, losses: number, radius: number, gap = 4): RingLayout {
  const circumference = 2 * Math.PI * radius;
  const total = wins + losses;
  if (!(total > 0) || !Number.isFinite(total)) return { circumference, wins: { length: 0, start: 0 }, losses: { length: 0, start: 0 } };
  const gaps = wins > 0 && losses > 0 ? gap : 0;
  const usable = Math.max(0, circumference - gaps * 2);
  const winLength = (wins / total) * usable;
  const lossLength = (losses / total) * usable;
  return {
    circumference,
    wins: { length: winLength, start: 0 },
    losses: { length: lossLength, start: winLength + gaps },
  };
}

/** One sentence for people who cannot see the chart. */
export function pointsChartSummary(games: readonly GameRecord[]): string {
  if (games.length === 0) return 'No games yet.';
  const only = games.length === 1 ? games[0] : undefined;
  if (only) return `Your only game was a ${only.result === 'win' ? 'win' : 'loss'}, worth ${pointsWord(only.points)}.`;
  const wins = games.filter((g) => g.result === 'win').length;
  const best = bestOf(games.map((g) => g.points));
  return `Points for your last ${games.length} games, oldest first: ${wins} won and ${games.length - wins} lost. Best game: ${pointsWord(best)}.`;
}

/** "1 point", "5 points". */
function pointsWord(points: number): string {
  return `${points} ${points === 1 ? 'point' : 'points'}`;
}

/** "a 57% win rate", "an 80% win rate": eight, eleven, eighteen and the eighties start with a vowel sound. */
function withArticle(rate: number): string {
  return rate === 11 || rate === 18 || String(rate).startsWith('8') ? `an ${rate}%` : `a ${rate}%`;
}

export function ringSummary(wins: number, losses: number): string {
  const total = wins + losses;
  if (total === 0) return 'No games played yet.';
  const rate = percentOf(wins, total);
  return `${wins} ${wins === 1 ? 'win' : 'wins'} and ${losses} ${losses === 1 ? 'loss' : 'losses'}: ${withArticle(rate)} win rate.`;
}
