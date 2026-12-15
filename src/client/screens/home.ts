// #/home : the dashboard. A big Play button first, then the player's numbers:
// six stat tiles, two animated charts and a paged list of recent games. A new
// player sees a friendly empty state instead, with Play highlighted.

import type { PlayerHistory } from '../../shared/models.js';
import type { AppState } from '../core/controller.js';
import { h, svg } from '../core/dom.js';
import { avatar } from '../components/avatars.js';
import { createPointsChart, createRingChart } from '../components/charts.js';
import { createHistoryList } from '../components/history.js';
import { icon } from '../components/icons.js';
import { createStatTiles } from '../components/stats.js';
import { winRateText } from '../game/format.js';
import { describeGame } from '../present.js';
import type { Screen, ScreenContext } from './types.js';

/** A small picture for the empty state: three tiles climbing towards a trophy. */
function questArt(): SVGSVGElement {
  const tile = (x: number, y: number, size: number, cls: string) =>
    svg('rect', { x, y, width: size, height: size, rx: 14, class: `art-tile ${cls}` });
  return svg(
    'svg',
    { viewBox: '0 0 260 170', class: 'quest-art', 'aria-hidden': 'true', focusable: 'false' },
    svg('ellipse', { cx: 130, cy: 156, rx: 110, ry: 8, class: 'art-shadow' }),
    svg('path', { d: 'M50 120 C 80 90, 100 100, 130 80 S 190 50, 210 40', class: 'art-trail', fill: 'none', 'stroke-width': 3, 'stroke-dasharray': '2 9', 'stroke-linecap': 'round' }),
    tile(22, 102, 56, 'art-tile-a'),
    svg('path', { d: 'M42 122a8 8 0 0 1 16 0c0 5-6 6-8 10v3', class: 'art-glyph', fill: 'none', 'stroke-width': 4.500, 'stroke-linecap': 'round' }),
    svg('circle', { cx: 50, cy: 146, r: 2.800, class: 'art-dot' }),
    tile(100, 68, 56, 'art-tile-b'),
    svg('path', { d: 'M128 84l4.400 9 9.800 1.400-7.100 6.900 1.700 9.800-8.800-4.600-8.800 4.600 1.700-9.800-7.100-6.900 9.800-1.400z', class: 'art-star' }),
    tile(180, 22, 56, 'art-tile-c'),
    svg('path', { d: 'M198 36h20v14a10 10 0 0 1-20 0zM198 40h-5a5 5 0 0 0 5 9M218 40h5a5 5 0 0 1-5 9M208 60v6m-6 0h12', class: 'art-glyph', fill: 'none', 'stroke-width': 3.500, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
    svg('path', { d: 'M236 12l2.200 5.800L244 20l-5.800 2.200L236 28l-2.200-5.800L228 20l5.800-2.200z', class: 'art-spark' }),
    svg('path', { d: 'M20 40l1.600 4.200L26 46l-4.400 1.800L20 52l-1.600-4.200L14 46l4.400-1.800z', class: 'art-spark' }),
  );
}

export function createHomeScreen(ctx: ScreenContext): Screen {
  const { controller } = ctx;

  const greeting = h('h1', { class: 'home-title', attrs: { tabindex: -1 }, data: { testid: 'home-greeting' } });
  const sub = h('p', { class: 'hero-sub', data: { testid: 'hero-sub' } });
  const playLabel = h('span', { text: 'Play' });
  const play = h('button', { class: 'button button-accent button-xl play-cta', attrs: { type: 'button' }, data: { testid: 'play-button' } }, icon('play', { size: 24 }), playLabel);
  const heroAvatar = h('div', { class: 'hero-avatar' });
  const hero = h('section', { class: 'card hero', data: { testid: 'hero' } },
    h('div', { class: 'hero-text' }, h('p', { class: 'eyebrow', text: 'Ready for a new round?' }), greeting, sub, play),
    heroAvatar,
  );

  const stats = createStatTiles();
  const points = createPointsChart();
  const ring = createRingChart();
  const history = createHistoryList();
  const retry = h('button', { class: 'button button-small button-secondary', text: 'Try again', attrs: { type: 'button', hidden: true }, data: { testid: 'history-retry' } });
  const recent = h('section', { class: 'card recent', attrs: { 'aria-labelledby': 'recent-title' }, data: { testid: 'recent-section' } },
    h('div', { class: 'card-head' }, h('h2', { id: 'recent-title', class: 'card-title', text: 'Recent games' }), retry),
    history.el,
  );
  const chartsRow = h('div', { class: 'charts' },
    h('div', { class: 'card chart-card' }, points.el),
    h('div', { class: 'card chart-card chart-card-ring' }, ring.el),
  );
  const dashboard = h('div', { class: 'dashboard', data: { testid: 'dashboard' } },
    h('section', { class: 'stats-wrap', attrs: { 'aria-label': 'Your numbers' } }, stats.el),
    chartsRow,
  );

  const empty = h('section', { class: 'card empty', attrs: { hidden: true }, data: { testid: 'empty-state' } },
    questArt(),
    h('h2', { class: 'empty-title', text: 'Your story starts with one guess' }),
    h('p', { class: 'empty-text', text: 'Play your first round and your points, streaks and charts will show up here.' }),
  );
  const loading = h('div', { class: 'dashboard-loading', attrs: { hidden: true, role: 'status' }, data: { testid: 'history-loading' } }, h('span', { class: 'spinner', attrs: { 'aria-hidden': 'true' } }), h('span', { text: 'Loading your game history…' }));

  const el = h('section', { class: 'screen home', data: { testid: 'home-screen' } }, hero, loading, empty, dashboard, recent);

  let shownKey = '';

  play.addEventListener('click', () => void begin());
  retry.addEventListener('click', () => void controller.loadHistory());

  let destroyed = false;

  async function begin(): Promise<void> {
    if (controller.getState().busy) return;
    // The same follow-up runs when the banner's Retry repeats a start that failed.
    const goToBoard = (started: boolean) => {
      if (started && !destroyed) void ctx.navigate('play');
    };
    // Play switches itself off while the round starts, and a switched-off button cannot keep the focus.
    const hadFocus = document.activeElement === play;
    const started = await controller.startRound({ afterRetry: goToBoard });
    goToBoard(started);
    if (!started && hadFocus && !destroyed && !play.disabled) play.focus({ preventScroll: true });
  }

  /** A key that changes when the numbers do, so the charts replay their grow-in only for new data. */
  const keyOf = (data: PlayerHistory) => `${data.stats.gamesPlayed}:${data.stats.totalPoints}:${data.games[0]?.gameId ?? ''}`;

  function update(state: AppState): void {
    const { player, history: loaded, busy, config } = state;
    if (!player) return;
    const data = loaded.data;
    const played = data?.stats.gamesPlayed ?? 0;
    const returning = state.returning || played > 0;

    greeting.textContent = returning ? `Welcome back, ${player.username}!` : `Welcome, ${player.username}!`;
    sub.textContent = config ? `${describeGame(config)} Hints never cost a life.` : '';
    heroAvatar.replaceChildren(avatar(state.avatar, { size: 96 }));
    play.disabled = busy;
    playLabel.textContent = busy ? 'Starting…' : 'Play';
    play.dataset.highlight = String(loaded.status === 'ready' && played === 0);

    const waiting = loaded.status === 'idle' || (loaded.status === 'loading' && !data);
    const hasGames = data !== null && played > 0;
    loading.hidden = !waiting;
    el.setAttribute('aria-busy', String(waiting));
    empty.hidden = waiting || hasGames || (loaded.status === 'error' && !data);
    dashboard.hidden = waiting || !hasGames;
    recent.hidden = waiting || (!hasGames && loaded.status !== 'error');

    retry.hidden = loaded.status !== 'error';
    if (loaded.status === 'error') {
      history.setStatus(`${loaded.message} Your current game is not affected.`, 'error');
    } else if (data && data.stats.gamesPlayed > data.games.length) {
      history.setStatus(`Showing the ${data.games.length} most recent of ${data.stats.gamesPlayed} games.`);
    } else history.setStatus('');

    if (data && played > 0) {
      const key = keyOf(data);
      const animateIn = key !== shownKey;
      shownKey = key;
      const maxAttempts = config?.maxAttempts ?? 5;
      stats.update(data.stats, animateIn);
      points.update(data.games, maxAttempts, animateIn);
      ring.update(data.stats.wins, data.stats.losses, winRateText(data.stats), animateIn);
      if (animateIn) history.update(data.games, maxAttempts);
    }
  }

  return {
    el,
    update,
    focusTarget: () => greeting,
    destroy() {
      destroyed = true;
      points.destroy();
      ring.destroy();
    },
  };
}
