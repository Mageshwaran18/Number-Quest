// Inline SVG icons (24 x 24, drawn with strokes in the current text colour).
// No icon font and no image files, so the same-origin content policy holds.

import { svg } from '../core/dom.js';

export type IconName =
  | 'sun'
  | 'moon'
  | 'logout'
  | 'home'
  | 'arrow-left'
  | 'arrow-up'
  | 'arrow-down'
  | 'bulb'
  | 'alert'
  | 'repeat'
  | 'sparkle'
  | 'trophy'
  | 'info'
  | 'check'
  | 'x'
  | 'refresh'
  | 'flame'
  | 'star'
  | 'clock'
  | 'chevron-left'
  | 'chevron-right'
  | 'play'
  | 'list'
  | 'target'
  | 'heart-broken';

/** Each icon is a list of path data strings, plus optional circles `[cx, cy, r]`. */
const SHAPES: Record<IconName, { paths: string[]; circles?: [number, number, number][] }> = {
  sun: {
    circles: [[12, 12, 4]],
    paths: ['M12 2v2', 'M12 20v2', 'M4.93 4.93l1.41 1.41', 'M17.66 17.66l1.41 1.41', 'M2 12h2', 'M20 12h2', 'M6.34 17.66l-1.41 1.41', 'M19.07 4.93l-1.41 1.41'],
  },
  moon: { paths: ['M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z'] },
  logout: { paths: ['M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4', 'M16 17l5-5-5-5', 'M21 12H9'] },
  home: { paths: ['M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z', 'M9 22V12h6v10'] },
  'arrow-left': { paths: ['M19 12H5', 'M12 19l-7-7 7-7'] },
  'arrow-up': { paths: ['M12 19V5', 'M5 12l7-7 7 7'] },
  'arrow-down': { paths: ['M12 5v14', 'M19 12l-7 7-7-7'] },
  bulb: {
    paths: [
      'M9 18h6',
      'M10 22h4',
      'M15.09 14c.18-.98.65-1.74 1.41-2.5A4.65 4.65 0 0 0 18 8 6 6 0 0 0 6 8c0 1 .23 2.23 1.5 3.5A4.61 4.61 0 0 1 8.91 14',
    ],
  },
  alert: {
    paths: ['M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z', 'M12 9v4', 'M12 17h.01'],
  },
  repeat: { paths: ['M17 1l4 4-4 4', 'M3 11V9a4 4 0 0 1 4-4h14', 'M7 23l-4-4 4-4', 'M21 13v2a4 4 0 0 1-4 4H3'] },
  sparkle: { paths: ['M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z', 'M19 3v4', 'M17 5h4', 'M5 17v4', 'M3 19h4'] },
  trophy: {
    paths: [
      'M6 9H4.5a2.5 2.5 0 0 1 0-5H6',
      'M18 9h1.5a2.5 2.5 0 0 0 0-5H18',
      'M4 22h16',
      'M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22',
      'M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22',
      'M18 2H6v7a6 6 0 0 0 12 0V2z',
    ],
  },
  info: { circles: [[12, 12, 10]], paths: ['M12 16v-4', 'M12 8h.01'] },
  check: { paths: ['M20 6L9 17l-5-5'] },
  x: { paths: ['M18 6L6 18', 'M6 6l12 12'] },
  refresh: { paths: ['M23 4v6h-6', 'M1 20v-6h6', 'M3.51 9a9 9 0 0 1 14.85-3.36L23 10', 'M1 14l4.64 4.36A9 9 0 0 0 20.49 15'] },
  flame: {
    paths: ['M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.07-2.14-.22-4.05 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.15.43-2.29 1-3a2.5 2.5 0 0 0 2.5 2.5z'],
  },
  star: { paths: ['M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z'] },
  clock: { circles: [[12, 12, 10]], paths: ['M12 6v6l4 2'] },
  'chevron-left': { paths: ['M15 18l-6-6 6-6'] },
  'chevron-right': { paths: ['M9 18l6-6-6-6'] },
  play: { paths: ['M6 3l14 9-14 9V3z'] },
  list: { paths: ['M8 6h13', 'M8 12h13', 'M8 18h13', 'M3 6h.01', 'M3 12h.01', 'M3 18h.01'] },
  target: { circles: [[12, 12, 10], [12, 12, 6], [12, 12, 2]], paths: [] },
  'heart-broken': {
    paths: ['M12 21s-8-5-9.6-10C1.2 7.4 3.5 4 7 4c2 0 3.6 1 5 3l-2 4 3 2-2 5', 'M12 7c1.4-2 3-3 5-3 3.5 0 5.8 3.4 4.6 7-.9 2.8-3.4 5.2-5.6 7'],
  },
};

export interface IconOptions {
  readonly size?: number;
  readonly class?: string;
  /** When set the icon is exposed to screen readers with this name; otherwise it is decorative. */
  readonly label?: string;
  readonly strokeWidth?: number;
}

export function icon(name: IconName, options: IconOptions = {}): SVGSVGElement {
  const { size = 20, strokeWidth = 2 } = options;
  const shape = SHAPES[name];
  const root = svg(
    'svg',
    {
      viewBox: '0 0 24 24',
      width: size,
      height: size,
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': strokeWidth,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      class: `icon icon-${name}${options.class ? ` ${options.class}` : ''}`,
      focusable: 'false',
      ...(options.label ? { role: 'img', 'aria-label': options.label } : { 'aria-hidden': 'true' }),
    },
    ...shape.paths.map((d) => svg('path', { d })),
    ...(shape.circles ?? []).map(([cx, cy, r]) => svg('circle', { cx, cy, r })),
  );
  return root;
}
