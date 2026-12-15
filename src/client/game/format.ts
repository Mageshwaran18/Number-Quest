// Small formatting helpers: relative times, points and percentages. Pure, and
// the clock is passed in, so the wording is unit-tested.

import type { HistoryStats } from '../../shared/models.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'} ago`;

/** "just now", "5 minutes ago", "yesterday", "3 days ago", then a date. */
export function relativeTime(iso: string, now: Date = new Date()): string {
  const then = new Date(iso);
  if (Number.isNaN(then.getTime())) return iso;
  const diff = now.getTime() - then.getTime();
  if (diff < 45_000) return 'just now'; // includes small clock differences into the future
  if (diff < 90_000) return 'a minute ago';
  if (diff < HOUR) return plural(Math.floor(diff / MINUTE), 'minute'); // rounding up would say "60 minutes ago"
  if (diff < DAY) return plural(Math.floor(diff / HOUR), 'hour');
  if (diff < 2 * DAY) return 'yesterday';
  if (diff < 7 * DAY) return plural(Math.floor(diff / DAY), 'day');
  const sameYear = then.getFullYear() === now.getFullYear();
  return then.toLocaleDateString(undefined, sameYear ? { month: 'short', day: 'numeric' } : { dateStyle: 'medium' });
}

export function formatPoints(points: number): string {
  return points.toLocaleString('en-US');
}

/** "+100" for a game's points; the sign makes the unit unnecessary in a list. */
export function signedPoints(points: number): string {
  return `${points >= 0 ? '+' : '−'}${formatPoints(Math.abs(points))}`;
}

export function winRateText(stats: Pick<HistoryStats, 'winPercentage'>): string {
  const rate = stats.winPercentage;
  if (rate === null) return '–';
  return `${Number.isInteger(rate) ? rate : rate.toFixed(1)}%`;
}

export function attemptsText(used: number, max: number): string {
  return `${used} of ${max} ${max === 1 ? 'try' : 'tries'}`;
}

export function hintsText(used: number): string {
  if (used === 0) return 'No hints';
  return used === 1 ? '1 hint' : `${used} hints`;
}

/** Streak wording: "No streak yet", "1 win", "3 wins in a row". */
export function streakText(streak: number): string {
  if (streak <= 0) return 'No streak yet';
  if (streak === 1) return '1 win';
  return `${streak} wins in a row`;
}
