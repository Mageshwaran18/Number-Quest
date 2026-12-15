// The six stat tiles on Home: total points, games played, wins, win rate,
// current streak and best streak. The numbers count up when Home appears (or
// show at once under "reduce motion").

import type { HistoryStats } from '../../shared/models.js';
import { h } from '../core/dom.js';
import { countUp } from '../core/motion.js';
import { formatPoints, streakText } from '../game/format.js';
import { icon, type IconName } from './icons.js';

export interface StatTiles {
  readonly el: HTMLElement;
  update(stats: HistoryStats | null, animateIn: boolean): void;
}

interface Tile {
  readonly id: string;
  readonly label: string;
  readonly icon: IconName;
  readonly tone: 'primary' | 'accent' | 'success' | 'info' | 'warm';
}

const TILES: readonly Tile[] = [
  { id: 'points', label: 'Total points', icon: 'star', tone: 'accent' },
  { id: 'games', label: 'Games played', icon: 'list', tone: 'primary' },
  { id: 'wins', label: 'Wins', icon: 'trophy', tone: 'success' },
  { id: 'rate', label: 'Win rate', icon: 'target', tone: 'info' },
  { id: 'streak', label: 'Current streak', icon: 'flame', tone: 'warm' },
  { id: 'best', label: 'Best streak', icon: 'flame', tone: 'warm' },
];

export function createStatTiles(): StatTiles {
  const values = new Map<string, HTMLElement>();
  const notes = new Map<string, HTMLElement>();
  const stops = new Map<string, () => void>();
  const shown = new Map<string, number>();

  const el = h(
    'dl',
    { class: 'stats', data: { testid: 'stats' } },
    ...TILES.map((tile) => {
      const value = h('dd', { class: 'stat-value', text: '–', data: { testid: `stat-${tile.id}` } });
      const note = h('span', { class: 'stat-note' });
      values.set(tile.id, value);
      notes.set(tile.id, note);
      return h('div', { class: 'stat', data: { tone: tile.tone } },
        h('dt', { class: 'stat-label' }, icon(tile.icon, { size: 16 }), h('span', { text: tile.label })),
        value,
        note,
      );
    }),
  );

  function set(id: string, target: number | null, format: (n: number) => string, animateIn: boolean): void {
    const node = values.get(id);
    if (!node) return;
    // The same number again (the screen is told about every change while the history reloads): let a count-up
    // that is still running finish instead of cutting it short.
    if (!animateIn && target !== null && shown.get(id) === target) return;
    stops.get(id)?.();
    if (target === null) {
      node.textContent = '–';
      shown.delete(id);
      return;
    }
    const from = animateIn ? 0 : (shown.get(id) ?? target);
    stops.set(id, countUp(node, target, { from: animateIn ? 0 : from, duration: 900, format }));
    shown.set(id, target);
  }

  return {
    el,
    update(stats, animateIn) {
      const rate = stats?.winPercentage ?? null;
      const whole = rate === null || Number.isInteger(rate);
      set('points', stats?.totalPoints ?? null, formatPoints, animateIn);
      set('games', stats?.gamesPlayed ?? null, String, animateIn);
      set('wins', stats?.wins ?? null, String, animateIn);
      // A rate such as 66.7 counts up in tenths so the decimal arrives with the number.
      set('rate', rate === null ? null : whole ? rate : Math.round(rate * 10), whole ? (n) => `${n}%` : (n) => `${(n / 10).toFixed(1)}%`, animateIn);
      set('streak', stats?.currentStreak ?? null, String, animateIn);
      set('best', stats?.bestStreak ?? null, String, animateIn);
      notes.get('points')!.textContent = stats && stats.gamesPlayed > 0 ? `${formatPoints(Math.round(stats.totalPoints / stats.gamesPlayed))} per game` : 'Win to earn some';
      notes.get('games')!.textContent = stats ? `${stats.losses} ${stats.losses === 1 ? 'loss' : 'losses'}` : '';
      notes.get('wins')!.textContent = stats && stats.gamesPlayed > 0 ? 'Well played' : 'None yet';
      notes.get('rate')!.textContent = stats && stats.gamesPlayed > 0 ? 'of all games' : 'No games yet';
      notes.get('streak')!.textContent = stats ? streakText(stats.currentStreak) : '';
      notes.get('best')!.textContent = stats && stats.bestStreak > 0 ? 'Your record' : 'Not set yet';
    },
  };
}
