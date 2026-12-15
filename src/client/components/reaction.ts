// The card that answers each guess: an icon, a headline and one line, in a
// colour and motion that match what happened (cool and rising for "too low",
// warm and falling for "too high", a shake for a mistake). The card is
// decorative to screen readers; the same words go out through a live region.
//
// The "Warm" chip sits beside the headline, not under the line, so a guess that
// lands close never makes the card taller (and never pushes the board down).
// On a phone only "Warm" shows; the "within 3" part is in the spoken
// announcement and shows from 560px up.

import { WARM_DISTANCE } from '../../shared/rules.js';
import { announce, h, replayClass } from '../core/dom.js';
import type { Reaction } from '../game/reactions.js';
import { icon } from './icons.js';

export interface ReactionCard {
  readonly el: HTMLElement;
  /** Shows a reaction. `animate` is false when the card is just being redrawn with the same words. */
  show(reaction: Reaction | null, animate: boolean, speak?: boolean): void;
}

export function createReactionCard(): ReactionCard {
  const iconSlot = h('span', { class: 'reaction-icon', attrs: { 'aria-hidden': 'true' } });
  const headline = h('p', { class: 'reaction-headline', data: { testid: 'reaction-headline' } });
  const line = h('p', { class: 'reaction-line', data: { testid: 'reaction-line' } });
  const warm = h(
    'p',
    { class: 'warm-chip', attrs: { hidden: true }, data: { testid: 'warm-chip' } },
    icon('flame', { size: 16 }),
    // One text box, so "Warm" and ": within 3!" stay together (the chip's own children are laid out as flex items).
    h('span', {}, 'Warm', h('span', { class: 'warm-detail', text: `: within ${WARM_DISTANCE}!` })),
  );
  const body = h('div', { class: 'reaction-body' }, h('div', { class: 'reaction-head' }, headline, warm), line);
  const el = h('section', { class: 'reaction', attrs: { 'aria-label': 'Latest result' }, data: { testid: 'reaction', tone: 'neutral' } }, iconSlot, body);

  return {
    el,
    show(reaction, animate, speak = true) {
      if (!reaction) {
        el.hidden = true;
        return;
      }
      el.hidden = false;
      el.dataset.tone = reaction.tone;
      el.dataset.kind = reaction.kind;
      el.dataset.motion = reaction.motion;
      iconSlot.replaceChildren(icon(reaction.icon, { size: 28 }));
      headline.textContent = reaction.headline;
      line.textContent = reaction.line;
      warm.hidden = !reaction.warm;
      if (animate) replayClass(el, 'is-animating');
      if (animate && speak) announce(reaction.announcement);
    },
  };
}
