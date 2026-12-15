// The lightbulb button and the hint sheet it opens: three cards (even or odd,
// divisibility, prime) that flip over to show their answer, and a "Suggest next
// guess" button at the bottom. A hint never costs a life. On wide screens the
// sheet is a popover that grows out of the lightbulb; on phones it is a bottom
// sheet. Used cards stay flipped.

import type { GameConfig, HintType, PublicView } from '../../shared/models.js';
import type { Banner, SuggestionState } from '../core/controller.js';
import { h } from '../core/dom.js';
import { closeModal, openModal, wireDismiss } from './dialog.js';
import { icon } from './icons.js';

export interface HintHandlers {
  onReveal(type: HintType): void;
  onSuggest(): void;
  /** The Retry inside the sheet: what the page banner's Retry would do. */
  onRetry(): void;
}

export interface HintSheet {
  readonly trigger: HTMLButtonElement;
  readonly dialog: HTMLDialogElement;
  /**
   * `banner` is the page's current problem, if any. The sheet is modal, so the page banner is out of reach while it is
   * open (and not announced); the sheet repeats the message where the player is looking.
   */
  update(view: PublicView, config: GameConfig, suggestion: SuggestionState, busy: boolean, banner: Banner | null): void;
  open(): void;
  close(): void;
  readonly isOpen: boolean;
}

/** The order the cards are shown in: the same as the server's configuration. */
const CTA = 'Tap to reveal';

export function suggestionStatusText(suggestion: SuggestionState): string {
  switch (suggestion.status) {
    case 'pending':
      return 'Thinking of a number…';
    case 'ready':
      return suggestion.source === 'service'
        ? `Suggested guess: ${suggestion.value}`
        : `Suggested guess: ${suggestion.value} (basic suggestion)`;
    case 'unavailable':
      return 'Suggestions are not available right now.';
    default:
      return '';
  }
}

export function createHintSheet(handlers: HintHandlers): HintSheet {
  const badge = h('span', { class: 'badge', attrs: { 'aria-hidden': 'true' }, data: { testid: 'hint-badge' } });
  const trigger = h(
    'button',
    {
      class: 'icon-button hint-trigger',
      attrs: { type: 'button', 'aria-haspopup': 'dialog', 'aria-expanded': 'false' },
      data: { testid: 'hint-button', tooltip: 'Hints' },
    },
    icon('bulb', { size: 22 }),
    badge,
  );

  const cards = new Map<HintType, { button: HTMLButtonElement; answer: HTMLElement; name: string; description: string; item: HTMLElement }>();
  const list = h('ul', { class: 'hint-cards', attrs: { role: 'list' } });
  const suggestStatus = h('p', { class: 'suggest-status', attrs: { role: 'status' }, data: { testid: 'suggest-status' } });
  // The sheet is modal, so the page's own live region is out of reach while it is open: a revealed hint is also
  // spoken from in here.
  const hintStatus = h('p', { class: 'sr-only', attrs: { role: 'status' }, data: { testid: 'hint-status' } });
  const suggestButton = h(
    'button',
    { class: 'button button-secondary suggest-button', attrs: { type: 'button' }, data: { testid: 'suggest-button' } },
    icon('sparkle', { size: 18 }),
    h('span', { text: 'Suggest next guess' }),
  );
  const closeButton = h(
    'button',
    { class: 'icon-button', attrs: { type: 'button', 'aria-label': 'Close hints' }, data: { testid: 'hint-close' } },
    icon('x', { size: 20 }),
  );
  const noticeText = h('span', { class: 'sheet-notice-text', data: { testid: 'hint-notice-text' } });
  const noticeRetry = h('button', { class: 'button button-small button-secondary', text: 'Retry', attrs: { type: 'button' }, data: { testid: 'hint-notice-retry' } });
  const notice = h('div', { class: 'sheet-notice', attrs: { hidden: true, role: 'alert' }, data: { testid: 'hint-notice' } }, noticeText, noticeRetry);
  const dialog = h(
    'dialog',
    { class: 'sheet hint-sheet', attrs: { 'aria-labelledby': 'hint-sheet-title' }, data: { testid: 'hint-sheet' } },
    h('div', { class: 'sheet-body' },
      h('div', { class: 'sheet-grab', attrs: { 'aria-hidden': 'true' } }),
      h('header', { class: 'sheet-head' },
        h('div', {},
          h('h2', { id: 'hint-sheet-title', class: 'sheet-title', text: 'Hints' }),
          h('p', { class: 'sheet-sub', text: 'Tap a card to reveal it. Hints never cost a life.' }),
        ),
        closeButton,
      ),
      list,
      h('div', { class: 'sheet-foot' }, notice, suggestButton, suggestStatus, hintStatus),
    ),
  );

  let built = false;
  let hintsShown = 0;
  function build(config: GameConfig): void {
    if (built) return;
    built = true;
    config.hints.forEach((hint, index) => {
      const answer = h('strong', { class: 'hint-answer', data: { testid: `hint-answer-${hint.type}` } });
      const button = h(
        'button',
        { class: 'hint-card', attrs: { type: 'button' }, data: { hint: hint.type, testid: `hint-card-${hint.type}`, state: 'available' } },
        h('span', { class: 'hint-flip' },
          h('span', { class: 'hint-face hint-front', attrs: { 'aria-hidden': 'true' } },
            h('span', { class: 'hint-name', text: hint.label }),
            h('span', { class: 'hint-desc', text: hint.description }),
            h('span', { class: 'hint-cta', text: CTA }),
          ),
          h('span', { class: 'hint-face hint-back', attrs: { 'aria-hidden': 'true' } },
            h('span', { class: 'hint-name', text: hint.label }),
            answer,
          ),
        ),
      );
      button.addEventListener('click', () => {
        if (button.dataset.state === 'available') handlers.onReveal(hint.type);
      });
      const item = h('li', { class: 'hint-item' }, button);
      item.style.setProperty('--i', String(index));
      list.append(item);
      cards.set(hint.type, { button, answer, name: hint.label, description: hint.description, item });
    });
  }

  suggestButton.addEventListener('click', handlers.onSuggest);
  noticeRetry.addEventListener('click', handlers.onRetry);
  closeButton.addEventListener('click', () => void close());
  wireDismiss(dialog, () => {
    trigger.setAttribute('aria-expanded', 'false');
    dialog.classList.remove('is-open');
  });
  trigger.addEventListener('click', () => (dialog.open ? void close() : open()));

  function open(): void {
    if (dialog.open) return;
    // Grow the popover out of the lightbulb (phones use a bottom sheet, set in CSS).
    const box = trigger.getBoundingClientRect();
    dialog.style.setProperty('--anchor-right', `${Math.max(8, window.innerWidth - box.right)}px`);
    dialog.style.setProperty('--anchor-top', `${box.bottom + 8}px`);
    dialog.style.setProperty('--origin-x', `${Math.max(0, box.left + box.width / 2)}px`);
    openModal(dialog);
    dialog.classList.add('is-open');
    trigger.setAttribute('aria-expanded', 'true');
    // First card gets the focus so keyboard players can flip it straight away.
    list.querySelector<HTMLButtonElement>('.hint-card:not([data-state="used"])')?.focus();
  }

  function close(): Promise<void> {
    return closeModal(dialog);
  }

  return {
    trigger,
    dialog,
    get isOpen() {
      return dialog.open;
    },
    open,
    close: () => void close(),
    update(view, config, suggestion, busy, banner) {
      build(config);
      notice.hidden = banner === null;
      notice.dataset.kind = banner?.kind ?? '';
      noticeText.textContent = banner?.message ?? '';
      noticeRetry.hidden = !banner?.retry;
      const playing = view.status === 'playing';
      for (const [type, card] of cards) {
        const used = view.hints.find((result) => result.type === type);
        const state = used ? 'used' : playing ? 'available' : 'locked';
        card.button.dataset.state = state;
        card.button.classList.toggle('is-flipped', state === 'used');
        card.button.setAttribute('aria-disabled', String(state !== 'available' || busy));
        card.answer.textContent = used ? used.text : '';
        card.button.setAttribute(
          'aria-label',
          used ? `${card.name}: ${used.text}` : playing ? `${card.name}. ${card.description} ${CTA}.` : `${card.name}. Not available, the round is over.`,
        );
      }
      const latest = view.hints[view.hints.length - 1];
      if (dialog.open && latest && view.hints.length > hintsShown) {
        hintStatus.textContent = '';
        window.setTimeout(() => {
          hintStatus.textContent = `Hint: ${latest.text}.`;
        }, 40);
      } else if (!dialog.open) hintStatus.textContent = '';
      hintsShown = view.hints.length;
      const left = view.hintsRemaining;
      badge.textContent = String(left);
      badge.hidden = !playing;
      trigger.dataset.empty = String(left === 0);
      trigger.disabled = !playing;
      trigger.setAttribute('aria-label', playing ? `Hints, ${left} left` : 'Hints, round over');
      suggestButton.disabled = !playing || busy || suggestion.status === 'pending';
      suggestStatus.textContent = suggestionStatusText(suggestion);
      suggestStatus.dataset.status = suggestion.status;
    },
  };
}
