// The row of hearts that shows how many lives are left. A lost heart cracks
// and shrinks to an outline; at one life left the row pulses. The count is
// always also written as text ("3 lives left"), so colour and motion are never
// the only signal.

import { h, svg } from '../core/dom.js';
import { livesText } from '../game/tiles.js';

export interface Hearts {
  readonly el: HTMLElement;
  /** Shows `left` of `max` lives. A heart that was full a moment ago plays the break animation. */
  update(left: number, max: number, won?: boolean): void;
}

const HEART_PATH =
  'M16 28.500C16 28.500 3 20.300 3 11.600 3 7.400 6.200 4.500 9.800 4.500c2.400 0 4.400 1.200 6.200 3.600 1.800-2.400 3.800-3.600 6.200-3.600C25.800 4.500 29 7.400 29 11.600c0 8.700-13 16.900-13 16.900z';

function heartIcon(): SVGSVGElement {
  return svg(
    'svg',
    { viewBox: '0 0 32 32', class: 'heart-svg', 'aria-hidden': 'true', focusable: 'false' },
    svg('path', { d: HEART_PATH, class: 'heart-fill' }),
    svg('path', { d: 'M17.500 6.800l-3.800 5.600 4.600 3-4.200 5.600 3.200 4.800', class: 'heart-crack', fill: 'none' }),
  );
}

export function createHearts(): Hearts {
  const row = h('div', { class: 'hearts', attrs: { 'aria-hidden': 'true' }, data: { testid: 'hearts' } });
  const text = h('p', { class: 'lives-text', data: { testid: 'lives-text' } });
  const el = h('div', { class: 'lives' }, row, text);
  let hearts: HTMLElement[] = [];
  let previousLeft: number | null = null;

  function update(left: number, max: number, won = false): void {
    if (hearts.length !== max) {
      hearts = Array.from({ length: max }, () => h('span', { class: 'heart' }, heartIcon()));
      row.replaceChildren(...hearts);
      previousLeft = null;
    }
    hearts.forEach((heart, index) => {
      const full = index < left;
      const wasFull = previousLeft !== null && index < previousLeft;
      heart.dataset.state = full ? 'full' : 'lost';
      // A heart keeps the class once it has broken. An answer redraws the row twice in a row (the new lives,
      // then the end of the request), so a class that went on and off again would never be seen by the browser.
      if (full) heart.classList.remove('is-breaking');
      else if (wasFull) heart.classList.add('is-breaking');
    });
    row.dataset.low = String(left === 1);
    row.dataset.empty = String(left === 0);
    text.textContent = livesText(left, won);
    el.dataset.left = String(left);
    previousLeft = left;
  }

  return { el, update };
}
