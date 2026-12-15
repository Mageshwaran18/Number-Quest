// The two Home charts, drawn as inline SVG: points per game (bars) and a
// win/loss ring. Both grow in over about 800 ms, eased (skipped under reduced
// motion). Hover or tap a bar or arc for details. The pictures are hidden from
// screen readers, which get a one-sentence summary and a data table instead;
// wins and losses also differ by shape (solid bar and tick, hatched bar and
// cross), never by colour alone.

import type { GameRecord } from '../../shared/models.js';
import { h, svg } from '../core/dom.js';
import { animate, EASING } from '../core/motion.js';
import { attemptsText, hintsText, relativeTime } from '../game/format.js';
import {
  barLayout,
  chartGames,
  DEFAULT_BAR_OPTIONS,
  percentOf,
  POINTS_CHART_GAMES,
  pointsChartSummary,
  ringLayout,
  ringSummary,
} from '../game/chart.js';

export const CHART_MS = 800;

interface Tooltip {
  readonly el: HTMLElement;
  show(anchorX: number, anchorY: number, frameWidth: number, lines: readonly [string, string?, string?]): void;
  hide(): void;
}

function createTooltip(): Tooltip {
  const el = h('div', { class: 'chart-tooltip', attrs: { hidden: true, role: 'tooltip' }, data: { testid: 'chart-tooltip' } });
  return {
    el,
    show(anchorX, anchorY, frameWidth, lines) {
      el.replaceChildren(
        ...lines.filter((line): line is string => Boolean(line)).map((line, index) => h('span', { class: index === 0 ? 'tip-title' : 'tip-line', text: line })),
      );
      el.hidden = false;
      const half = el.offsetWidth / 2;
      const left = Math.min(Math.max(anchorX, half + 4), Math.max(half + 4, frameWidth - half - 4));
      el.style.left = `${left}px`;
      el.style.top = `${Math.max(anchorY, 0)}px`;
    },
    hide() {
      el.hidden = true;
    },
  };
}

// --- points per game -----------------------------------------------------------

export interface PointsChart {
  readonly el: HTMLElement;
  update(games: readonly GameRecord[], maxAttempts: number, animateIn: boolean): void;
  /** Stops listening to the page and to size changes. Call it when the screen goes away. */
  destroy(): void;
}

const tick = (x: number, y: number) => `M${x - 4} ${y} l3 3 l5-6`;
const cross = (x: number, y: number) => `M${x - 3.500} ${y - 3.500} l7 7 M${x + 3.500} ${y - 3.500} l-7 7`;

export function createPointsChart(): PointsChart {
  const frame = h('div', { class: 'chart-frame' });
  const tooltip = createTooltip();
  const summary = h('p', { class: 'sr-only', data: { testid: 'points-summary' } });
  const tableHost = h('div', { class: 'sr-only' });
  const legend = h('ul', { class: 'chart-legend', attrs: { role: 'list' } },
    h('li', {}, h('span', { class: 'swatch swatch-win', attrs: { 'aria-hidden': 'true' } }), 'Win'),
    h('li', {}, h('span', { class: 'swatch swatch-loss', attrs: { 'aria-hidden': 'true' } }), 'Loss'),
  );
  const el = h('figure', { class: 'chart chart-points', data: { testid: 'points-chart' } },
    h('figcaption', { class: 'chart-title' },
      h('span', { text: 'Points per game' }),
      h('span', { class: 'chart-sub', text: `Last ${POINTS_CHART_GAMES} games, oldest to newest` }),
    ),
    frame,
    legend,
    summary,
    tableHost,
  );
  frame.append(tooltip.el);

  let games: GameRecord[] = [];
  let maxAttempts = 5;
  let pinned: number | null = null;
  let pending = false; // grow-in wanted on the next draw
  let drawnFor = ''; // the numbers the chart on screen was drawn from

  function describe(game: GameRecord, index: number): [string, string, string] {
    return [
      `Game ${index + 1} · ${game.result === 'win' ? 'Win' : 'Loss'} · ${game.points} points`,
      `${attemptsText(game.attemptsUsed, maxAttempts)} · ${hintsText(game.hintsUsed)}`,
      relativeTime(game.finishedAt),
    ];
  }

  function draw(): void {
    const width = Math.max(260, Math.round(frame.clientWidth || 320));
    const options = { ...DEFAULT_BAR_OPTIONS, width, height: 220, left: width < 420 ? 34 : 44, maxBarWidth: width < 420 ? 20 : 30 };
    const layout = barLayout(games.map((g) => g.points), options);
    const slot = (layout.plot.right - layout.plot.left) / Math.max(1, games.length);
    const every = slot >= 30 ? 1 : slot >= 18 ? 2 : 3;

    const grid = layout.ticks.map((value) => {
      const y = layout.plot.bottom - (value / layout.max) * (layout.plot.bottom - layout.plot.top);
      return svg('g', { class: 'axis' },
        svg('line', { x1: layout.plot.left, x2: layout.plot.right, y1: y, y2: y, class: 'gridline' }),
        svg('text', { x: layout.plot.left - 8, y: y + 4, 'text-anchor': 'end', class: 'axis-label' }),
      );
    });
    grid.forEach((group, i) => {
      const label = group.querySelector('text');
      if (label) label.textContent = String(layout.ticks[i]);
    });

    const bars = games.map((game, index) => {
      const box = layout.bars[index]!;
      const centre = box.x + box.width / 2;
      const win = game.result === 'win';
      const bar = svg('g', { class: `bar ${win ? 'bar-win' : 'bar-loss'}`, 'data-index': index },
        // A wider invisible target keeps thin bars easy to hit with a finger.
        svg('rect', { x: box.x - 4, y: layout.plot.top, width: box.width + 8, height: layout.plot.bottom - layout.plot.top + 24, class: 'bar-hit', fill: 'transparent' }),
        box.height > 0 && svg('rect', { x: box.x, y: box.y, width: box.width, height: box.height, rx: 4, class: 'bar-shape', fill: win ? 'currentColor' : 'url(#loss-hatch)' }),
        svg('path', { d: win ? tick(centre, layout.plot.bottom + 14) : cross(centre, layout.plot.bottom + 14), class: 'bar-glyph', fill: 'none', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
        index % every === 0 && svg('text', { x: centre, y: layout.plot.bottom + 36, 'text-anchor': 'middle', class: 'axis-label' }),
      );
      const label = bar.querySelector('text');
      if (label) label.textContent = String(index + 1);

      const showTip = () => {
        const [a, b, c] = describe(game, index);
        tooltip.show(centre, box.y - 10, width, [a, b, c]);
        el.dataset.active = String(index);
      };
      bar.addEventListener('pointerenter', (event) => {
        if (event.pointerType === 'mouse' && pinned === null) showTip();
      });
      bar.addEventListener('pointerleave', (event) => {
        if (event.pointerType === 'mouse' && pinned === null) tooltip.hide();
      });
      bar.addEventListener('click', (event) => {
        event.stopPropagation();
        if (pinned === index) {
          pinned = null;
          tooltip.hide();
        } else {
          pinned = index;
          showTip();
        }
      });
      return bar;
    });

    const defs = svg('defs', {},
      svg('pattern', { id: 'loss-hatch', width: 6, height: 6, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' },
        svg('rect', { width: 6, height: 6, class: 'hatch-bg' }),
        svg('line', { x1: 0, y1: 0, x2: 0, y2: 6, class: 'hatch-line', 'stroke-width': 2.500 }),
      ),
    );
    const root = svg('svg', { viewBox: `0 0 ${width} ${options.height}`, width, height: options.height, class: 'chart-svg', 'aria-hidden': 'true', focusable: 'false' }, defs, ...grid, ...bars);
    frame.replaceChildren(root, tooltip.el);
    tooltip.hide();
    pinned = null;

    if (pending) {
      pending = false;
      bars.forEach((bar, index) => {
        const shape = bar.querySelector('.bar-shape');
        if (shape) animate(shape, [{ transform: 'scaleY(0)', opacity: 0.4 }, { transform: 'scaleY(1)', opacity: 1 }], { duration: CHART_MS - 240, delay: index * 16, easing: EASING, fill: 'backwards' });
      });
    }
  }

  const onDocumentClick = () => {
    if (pinned !== null) {
      pinned = null;
      tooltip.hide();
    }
  };
  document.addEventListener('click', onDocumentClick);

  let lastWidth = 0;
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
    const width = Math.round(frame.clientWidth);
    if (width > 0 && width !== lastWidth && games.length > 0) {
      lastWidth = width;
      draw();
    }
  }) : null;
  observer?.observe(frame);

  return {
    el,
    update(next, attempts, animateIn) {
      const nextGames = chartGames(next);
      const signature = JSON.stringify([nextGames, attempts]);
      // The same numbers again, because the screen is told about every change while the history reloads: keep the
      // chart on screen. Drawing it again would throw away the grow-in that is still playing.
      if (!animateIn && signature === drawnFor) return;
      drawnFor = signature;
      games = nextGames;
      maxAttempts = attempts;
      pending = animateIn;
      lastWidth = Math.round(frame.clientWidth);
      summary.textContent = pointsChartSummary(games);
      tableHost.replaceChildren(
        h('table', { data: { testid: 'points-table' } },
          h('caption', { text: 'Points per game, oldest first' }),
          h('thead', {}, h('tr', {}, h('th', { text: 'Game', attrs: { scope: 'col' } }), h('th', { text: 'Result', attrs: { scope: 'col' } }), h('th', { text: 'Points', attrs: { scope: 'col' } }))),
          h('tbody', {}, ...games.map((game, index) => h('tr', {}, h('td', { text: String(index + 1) }), h('td', { text: game.result === 'win' ? 'Win' : 'Loss' }), h('td', { text: String(game.points) })))),
        ),
      );
      draw();
    },
    destroy() {
      document.removeEventListener('click', onDocumentClick);
      observer?.disconnect();
    },
  };
}

// --- win / loss ring -------------------------------------------------------------

export interface RingChart {
  readonly el: HTMLElement;
  update(wins: number, losses: number, rateText: string, animateIn: boolean): void;
  /** Stops listening to the page. Call it when the screen goes away. */
  destroy(): void;
}

const RING_RADIUS = 46;

export function createRingChart(): RingChart {
  const track = svg('circle', { cx: 60, cy: 60, r: RING_RADIUS, class: 'ring-track', fill: 'none', 'stroke-width': 14 });
  const arc = (kind: 'wins' | 'losses') =>
    svg('circle', {
      cx: 60,
      cy: 60,
      r: RING_RADIUS,
      class: `ring-arc ring-${kind}`,
      fill: 'none',
      'stroke-width': 14,
      // Losses are hatched, as in the bar chart and the legend, so the colour is not the only difference.
      ...(kind === 'losses' ? { stroke: 'url(#ring-hatch)' } : {}),
      transform: 'rotate(-90 60 60)',
    });
  const winsArc = arc('wins');
  const lossesArc = arc('losses');
  const rate = h('strong', { class: 'ring-rate', data: { testid: 'ring-rate' } });
  const frame = h('div', { class: 'ring-frame' },
    svg('svg', { viewBox: '0 0 120 120', class: 'ring-svg', 'aria-hidden': 'true', focusable: 'false' },
      svg('defs', {},
        svg('pattern', { id: 'ring-hatch', width: 4, height: 4, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' },
          svg('rect', { width: 4, height: 4, class: 'hatch-bg' }),
          svg('line', { x1: 0, y1: 0, x2: 0, y2: 4, class: 'hatch-line', 'stroke-width': 1.700 }),
        ),
      ),
      track,
      lossesArc,
      winsArc,
    ),
    h('div', { class: 'ring-center' }, rate, h('span', { class: 'ring-caption', text: 'win rate' })),
  );
  const tooltip = createTooltip();
  frame.append(tooltip.el);
  const winsLegend = h('li', { data: { testid: 'ring-wins' } });
  const lossesLegend = h('li', { data: { testid: 'ring-losses' } });
  const summary = h('p', { class: 'sr-only', data: { testid: 'ring-summary' } });
  const el = h('figure', { class: 'chart chart-ring', data: { testid: 'ring-chart' } },
    h('figcaption', { class: 'chart-title' }, h('span', { text: 'Wins and losses' })),
    frame,
    h('ul', { class: 'chart-legend', attrs: { role: 'list' } },
      winsLegend,
      lossesLegend,
    ),
    summary,
  );

  let counts = { wins: 0, losses: 0 };
  const tip = (kind: 'wins' | 'losses') => {
    const total = counts.wins + counts.losses;
    const n = counts[kind];
    const percent = percentOf(n, total);
    const word = kind === 'wins' ? (n === 1 ? 'win' : 'wins') : n === 1 ? 'loss' : 'losses';
    tooltip.show(60 * (frame.clientWidth / 120), 6, frame.clientWidth, [`${n} ${word} · ${percent}%`]);
  };
  for (const [node, kind] of [[winsArc, 'wins'], [lossesArc, 'losses']] as const) {
    node.addEventListener('pointerenter', (event) => event.pointerType === 'mouse' && tip(kind));
    node.addEventListener('pointerleave', (event) => event.pointerType === 'mouse' && tooltip.hide());
    node.addEventListener('click', (event) => {
      event.stopPropagation();
      if (tooltip.el.hidden) tip(kind);
      else tooltip.hide();
    });
  }
  const onDocumentClick = () => tooltip.hide();
  document.addEventListener('click', onDocumentClick);

  return {
    el,
    update(wins, losses, rateText, animateIn) {
      counts = { wins, losses };
      const layout = ringLayout(wins, losses, RING_RADIUS);
      const dash = (length: number) => `${length.toFixed(2)} ${(layout.circumference - length).toFixed(2)}`;
      winsArc.setAttribute('stroke-dasharray', dash(layout.wins.length));
      winsArc.setAttribute('stroke-dashoffset', String(-layout.wins.start));
      lossesArc.setAttribute('stroke-dasharray', dash(layout.losses.length));
      lossesArc.setAttribute('stroke-dashoffset', String(-layout.losses.start));
      winsArc.toggleAttribute('hidden', layout.wins.length === 0);
      lossesArc.toggleAttribute('hidden', layout.losses.length === 0);
      rate.textContent = rateText;
      winsLegend.replaceChildren(h('span', { class: 'swatch swatch-win', attrs: { 'aria-hidden': 'true' } }), `${wins} ${wins === 1 ? 'win' : 'wins'}`);
      lossesLegend.replaceChildren(h('span', { class: 'swatch swatch-loss', attrs: { 'aria-hidden': 'true' } }), `${losses} ${losses === 1 ? 'loss' : 'losses'}`);
      summary.textContent = ringSummary(wins, losses);
      if (animateIn) {
        for (const [node, length] of [[winsArc, layout.wins.length], [lossesArc, layout.losses.length]] as const) {
          animate(node, [{ strokeDasharray: `0 ${layout.circumference}` }, { strokeDasharray: dash(length) }], { duration: CHART_MS, easing: EASING, fill: 'backwards' });
        }
      }
    },
    destroy() {
      document.removeEventListener('click', onDocumentClick);
    },
  };
}
