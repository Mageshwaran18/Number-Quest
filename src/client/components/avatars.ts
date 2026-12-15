// Friendly illustrated avatars, drawn as inline SVG (64 x 64). The colours are
// part of each picture, so they do not change with the light/dark theme; the
// ring around them does. There is a neutral default that asks nothing about the
// player.

import { svg } from '../core/dom.js';
import { type AvatarId, AVATAR_LABELS } from '../core/profile.js';

type Part = SVGElement;

const INK = '#2B2140';
const WHITE = '#FFFFFF';

const circle = (cx: number, cy: number, r: number, fill: string, extra: Record<string, string | number> = {}): Part =>
  svg('circle', { cx, cy, r, fill, ...extra });
const ellipse = (cx: number, cy: number, rx: number, ry: number, fill: string, extra: Record<string, string | number> = {}): Part =>
  svg('ellipse', { cx, cy, rx, ry, fill, ...extra });
const path = (d: string, fill: string, extra: Record<string, string | number> = {}): Part => svg('path', { d, fill, ...extra });
const line = (d: string, stroke: string, width = 1.6): Part =>
  svg('path', { d, fill: 'none', stroke, 'stroke-width': width, 'stroke-linecap': 'round' });
const eyes = (y: number, gap = 8, r = 2.6): Part[] => [
  circle(32 - gap, y, r, INK),
  circle(32 + gap, y, r, INK),
  circle(32 - gap + 0.9, y - 0.9, 0.9, WHITE),
  circle(32 + gap + 0.9, y - 0.9, 0.9, WHITE),
];

interface Drawing {
  readonly background: string;
  readonly parts: () => Part[];
}

const DRAWINGS: Record<AvatarId, Drawing> = {
  default: {
    background: '#EAE6FF',
    parts: () => [
      svg('rect', { x: 14, y: 14, width: 36, height: 36, rx: 11, fill: WHITE, stroke: '#9B8CFF', 'stroke-width': 2.5 }),
      circle(25.5, 29, 2.8, INK),
      circle(38.5, 29, 2.8, INK),
      line('M24.5 38c2 3.4 12.8 3.4 15 0', INK, 2.4),
    ],
  },
  fox: {
    background: '#FFE3C7',
    parts: () => [
      path('M13 26L17 8l13 11z', '#F08A33'),
      path('M51 26L47 8 34 19z', '#F08A33'),
      path('M18 21l1.6-8 7 6z', '#FFD9B8'),
      path('M46 21l-1.6-8-7 6z', '#FFD9B8'),
      path('M9 31C9 21 19 16 32 16s23 5 23 15c0 12-10 22-23 23C19 53 9 43 9 31z', '#F28C38'),
      path('M32 55C22 55 11 45 10.5 35c7 6 16 6 21.5 1.5C37.500 41 47 41 53.500 35 53 45 42 55 32 55z', '#FFF3E6'),
      ...eyes(31),
      ellipse(32, 41, 3.4, 2.6, INK),
    ],
  },
  owl: {
    background: '#E2D9FF',
    parts: () => [
      path('M13 16l9 6-5 7z', '#7A4E2E'),
      path('M51 16l-9 6 5 7z', '#7A4E2E'),
      circle(32, 35, 21, '#8B5E3C'),
      ellipse(32, 43, 12, 11, '#E8C9A0'),
      circle(23, 29, 8.5, '#FFF7E8'),
      circle(41, 29, 8.5, '#FFF7E8'),
      circle(23, 29, 4, INK),
      circle(41, 29, 4, INK),
      circle(24.2, 27.8, 1.3, WHITE),
      circle(42.2, 27.8, 1.3, WHITE),
      path('M32 33l-3.800 6h7.600z', '#F2A93B'),
    ],
  },
  cat: {
    background: '#D6ECFF',
    parts: () => [
      path('M12 28L14 8l15 11z', '#8E9BAA'),
      path('M52 28L50 8 35 19z', '#8E9BAA'),
      path('M16.5 23l1-9.500 7 5.500z', '#F6B8C8'),
      path('M47.500 23l-1-9.500-7 5.500z', '#F6B8C8'),
      ellipse(32, 37, 21, 18, '#9AA7B6'),
      ellipse(32, 44, 10, 8, '#E6ECF2'),
      ...eyes(33, 9, 2.8),
      path('M29 40h6l-3 3.200z', '#F27F9F'),
      line('M32 43.200v2.300M32 45.500c-1.600 1.800-3.600 1.800-4.800 0M32 45.500c1.600 1.800 3.600 1.800 4.800 0', INK, 1.4),
      line('M10 40l10 2M10 46l10-1.500M54 40l-10 2M54 46l-10-1.500', WHITE, 1.4),
    ],
  },
  bear: {
    background: '#FFE2D6',
    parts: () => [
      circle(15, 18, 8, '#7A4B2A'),
      circle(49, 18, 8, '#7A4B2A'),
      circle(15, 18, 4, '#D9A877'),
      circle(49, 18, 4, '#D9A877'),
      circle(32, 36, 21, '#8B5A33'),
      ellipse(32, 43, 10, 8, '#E7C79F'),
      ...eyes(31, 9, 2.6),
      ellipse(32, 39.500, 3.800, 2.800, INK),
      line('M32 42.300v2.700M32 45c-1.800 1.800-3.800 1.600-4.800 0M32 45c1.800 1.800 3.800 1.600 4.800 0', INK, 1.4),
    ],
  },
  robot: {
    background: '#D5F5EE',
    parts: () => [
      line('M32 6v8', '#5C6B94', 2.4),
      circle(32, 6, 3.200, '#FFB547'),
      circle(11, 33, 3.500, '#5C6B94'),
      circle(53, 33, 3.500, '#5C6B94'),
      svg('rect', { x: 12, y: 14, width: 40, height: 38, rx: 10, fill: '#8697C2' }),
      svg('rect', { x: 17, y: 20, width: 30, height: 22, rx: 7, fill: '#1E2A4A' }),
      svg('rect', { x: 21.500, y: 26, width: 8, height: 8, rx: 2.500, fill: '#5EEAD4' }),
      svg('rect', { x: 34.500, y: 26, width: 8, height: 8, rx: 2.500, fill: '#5EEAD4' }),
      line('M24 47h16', '#2F3D66', 2.600),
      line('M28 45v4M32 45v4M36 45v4', '#2F3D66', 1.400),
    ],
  },
  alien: {
    background: '#E6F7C9',
    parts: () => [
      line('M32 12V4', '#4E9A32', 2),
      circle(32, 4, 2.800, '#FFB547'),
      path('M32 10c15 0 23 12 21 24-2 12-12 21-21 21S13 46 11 34C9 22 17 10 32 10z', '#7ED957'),
      ellipse(22.500, 32, 6.500, 9.500, '#1B1B2F', { transform: 'rotate(-16 22.500 32)' }),
      ellipse(41.500, 32, 6.500, 9.500, '#1B1B2F', { transform: 'rotate(16 41.500 32)' }),
      circle(21, 28.500, 1.600, WHITE),
      circle(40, 28.500, 1.600, WHITE),
      line('M27 46c3 2.400 7 2.400 10 0', '#2D6B1C', 1.800),
    ],
  },
  astronaut: {
    background: '#D6DCFF',
    parts: () => [
      circle(32, 32, 23, '#F4F6FA', { stroke: '#BFC7E0', 'stroke-width': 2 }),
      ellipse(32, 33, 16, 14, '#26335A'),
      ellipse(32, 35, 9.500, 8.500, '#F2C4A0'),
      circle(28.500, 34, 1.500, INK),
      circle(35.500, 34, 1.500, INK),
      line('M29 38.500c1.800 1.800 4.200 1.800 6 0', INK, 1.400),
      path('M21 27c3-5 9-7 14-6', 'none', { stroke: WHITE, 'stroke-width': 2.600, 'stroke-linecap': 'round', opacity: 0.7 }),
      circle(13, 32, 2.400, '#FFB547'),
      circle(51, 32, 2.400, '#FF6B6B'),
    ],
  },
  dino: {
    background: '#D9F7E4',
    parts: () => [
      path('M19 21l4-11 6 10z', '#3E9F6B'),
      path('M28 18l4-12 4 12z', '#3E9F6B'),
      path('M35 20l6-10 4 11z', '#3E9F6B'),
      circle(32, 37, 20, '#5CC48C'),
      circle(24.500, 34, 4, WHITE),
      circle(39.500, 34, 4, WHITE),
      circle(25.200, 34.400, 2, INK),
      circle(40.200, 34.400, 2, INK),
      circle(19, 43, 3.200, '#FF9DB1', { opacity: 0.55 }),
      circle(45, 43, 3.200, '#FF9DB1', { opacity: 0.55 }),
      line('M25 45c4.500 4.500 9.500 4.500 14 0', INK, 2),
      circle(29, 40, 1, '#2F7C54'),
      circle(35, 40, 1, '#2F7C54'),
    ],
  },
};

export interface AvatarOptions {
  readonly size?: number;
  readonly class?: string;
  /** Give the picture a name for screen readers; omit it when the player's name is shown beside it. */
  readonly label?: string;
}

export function avatar(id: AvatarId, options: AvatarOptions = {}): SVGSVGElement {
  const { size = 40 } = options;
  const drawing = DRAWINGS[id];
  return svg(
    'svg',
    {
      viewBox: '0 0 64 64',
      width: size,
      height: size,
      class: `avatar avatar-${id}${options.class ? ` ${options.class}` : ''}`,
      focusable: 'false',
      ...(options.label ? { role: 'img', 'aria-label': options.label } : { 'aria-hidden': 'true' }),
    },
    circle(32, 32, 32, drawing.background),
    ...drawing.parts(),
  );
}

export function avatarName(id: AvatarId): string {
  return AVATAR_LABELS[id];
}
