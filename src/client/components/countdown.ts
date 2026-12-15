// The 3 - 2 - 1 - GO! lead-in after "Let's play". Each step is about 0.6
// seconds of scale-and-fade; a tap, Enter, Space or Escape skips straight
// ahead. With "reduce motion" on there is no countdown at all.

import { announce, h } from '../core/dom.js';
import { prefersReducedMotion } from '../core/motion.js';

export const COUNTDOWN_STEPS = ['3', '2', '1', 'GO!'] as const;
export const STEP_MS = 600;

export interface Countdown {
  /** Ends the countdown now and carries on to the next screen. */
  skip(): void;
}

export function runCountdown(greeting: string, onDone: () => void): Countdown {
  if (prefersReducedMotion()) {
    // No motion wanted: go straight on, but let the player know who they are.
    queueMicrotask(onDone);
    return { skip: () => {} };
  }

  const number = h('span', { class: 'countdown-number', data: { testid: 'countdown-step' } });
  const overlay = h(
    'div',
    { class: 'countdown', attrs: { role: 'presentation' }, data: { testid: 'countdown' } },
    h('p', { class: 'countdown-greeting', text: greeting, data: { testid: 'countdown-greeting' } }),
    h('div', { class: 'countdown-stage', attrs: { 'aria-hidden': 'true' } }, number),
    h('p', { class: 'countdown-skip', text: 'Tap or press Enter to skip' }),
  );
  document.body.append(overlay);
  announce(`${greeting} Get ready.`);

  let step = 0;
  let timer = 0;
  let finished = false;

  const show = () => {
    number.textContent = COUNTDOWN_STEPS[step] ?? '';
    number.dataset.step = String(step);
    number.classList.remove('is-ticking');
    void number.offsetWidth;
    number.classList.add('is-ticking');
  };

  const finish = () => {
    if (finished) return;
    finished = true;
    window.clearTimeout(timer);
    document.removeEventListener('keydown', onKey, true);
    overlay.remove();
    onDone();
  };

  const tick = () => {
    show();
    timer = window.setTimeout(() => {
      step++;
      if (step >= COUNTDOWN_STEPS.length) finish();
      else tick();
    }, STEP_MS);
  };

  function onKey(event: KeyboardEvent): void {
    if (event.key === 'Enter' || event.key === ' ' || event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      finish();
    }
  }

  overlay.addEventListener('click', finish);
  document.addEventListener('keydown', onKey, true);
  tick();
  return { skip: finish };
}
