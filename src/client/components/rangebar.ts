// The "Between 11 and 15" bar: a track for 1-30 with a lit section for the
// numbers that are still possible and a small mark for every guess so far. The
// lit section slides and resizes with a CSS transition, so each clue visibly
// narrows the search. The text says the same thing for people who cannot see it.

import type { PublicView } from '../../shared/models.js';
import { h } from '../core/dom.js';
import { rangeText } from '../game/tiles.js';

export interface RangeBar {
  readonly el: HTMLElement;
  update(view: PublicView): void;
}

export function createRangeBar(): RangeBar {
  const text = h('p', { class: 'range-text', data: { testid: 'range-text' } });
  const fill = h('div', { class: 'range-fill' });
  const marks = h('div', { class: 'range-marks' });
  const track = h('div', { class: 'range-track', attrs: { 'aria-hidden': 'true' } }, fill, marks);
  const low = h('span', { class: 'range-end' });
  const high = h('span', { class: 'range-end' });
  const scale = h('div', { class: 'range-scale', attrs: { 'aria-hidden': 'true' } }, low, high);
  const el = h('div', { class: 'range', data: { testid: 'range-bar' } }, text, track, scale);

  return {
    el,
    update(view) {
      const count = view.max - view.min + 1;
      const from = (view.interval.low - view.min) / count;
      const to = (view.interval.high - view.min + 1) / count;
      fill.style.setProperty('--from', String(from));
      fill.style.setProperty('--to', String(to));
      track.dataset.single = String(view.interval.low === view.interval.high);
      text.textContent = rangeText(view);
      text.dataset.state = view.status === 'playing' ? (view.interval.low === view.interval.high ? 'single' : 'range') : 'over';
      low.textContent = String(view.min);
      high.textContent = String(view.max);
      marks.replaceChildren(
        ...view.guesses.map((guess) => {
          const mark = h('span', { class: 'range-mark' });
          mark.style.setProperty('--at', String((guess.value - view.min + 0.5) / count));
          mark.dataset.kind = guess.missedClue ? 'missed' : guess.feedback;
          return mark;
        }),
      );
    },
  };
}
