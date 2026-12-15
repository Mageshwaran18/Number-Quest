// A banner for problems that should not stop the game: the server is down, the
// browser is offline, or a round could not be found. It sits at the top, never
// covers the board, and offers Retry when there is something to retry.

import type { Banner } from '../core/controller.js';
import { focusProgrammatically, h } from '../core/dom.js';
import { icon } from './icons.js';

export interface BannerView {
  readonly el: HTMLElement;
  update(banner: Banner | null): void;
}

export function createBanner(onDismiss: () => void): BannerView {
  const text = h('p', { class: 'banner-text', data: { testid: 'banner-text' } });
  const reference = h('p', { class: 'banner-reference', data: { testid: 'banner-reference' }, attrs: { hidden: true } });
  const retry = h('button', { class: 'button button-small button-secondary', text: 'Retry', attrs: { type: 'button' }, data: { testid: 'banner-retry' } });
  const close = h(
    'button',
    { class: 'icon-button banner-close', attrs: { type: 'button', 'aria-label': 'Dismiss message' }, data: { testid: 'banner-dismiss' } },
    icon('x', { size: 18 }),
  );
  const el = h('div', { class: 'banner', data: { testid: 'banner' }, attrs: { hidden: true } }, icon('alert', { size: 20, class: 'banner-icon' }), h('div', { class: 'banner-body' }, text, reference), retry, close);

  let retryAction: (() => void) | undefined;
  retry.addEventListener('click', () => {
    const action = retryAction;
    onDismiss();
    action?.();
  });
  close.addEventListener('click', onDismiss);

  return {
    el,
    update(banner) {
      if (!banner) {
        // A hidden element cannot keep the focus. If it was on Retry or the close button, it moves to the page's
        // main area, so a keyboard or screen-reader user is not left on the page itself.
        if (el.contains(document.activeElement)) focusProgrammatically(document.getElementById('main'));
        el.hidden = true;
        retryAction = undefined;
        return;
      }
      el.hidden = false;
      el.dataset.kind = banner.kind;
      el.setAttribute('role', banner.kind === 'error' ? 'alert' : 'status');
      text.textContent = banner.message;
      reference.hidden = !banner.reference;
      reference.textContent = banner.reference ? `Reference: ${banner.reference}` : '';
      retryAction = banner.retry;
      retry.hidden = !banner.retry;
    },
  };
}
