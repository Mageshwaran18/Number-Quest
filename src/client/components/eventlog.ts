// The round log: a dialog that lists what the server recorded for the current
// round, a few events to a page. It is a developer-friendly view of the same
// facts the screen shows (every guess and hint, accepted or not).

import type { GameEvent } from '../../shared/models.js';
import { ApiError } from '../api.js';
import { h, passFocusOn } from '../core/dom.js';
import { describeEvent } from '../present.js';
import { closeModal, openModal, wireDismiss } from './dialog.js';
import { icon } from './icons.js';

export const EVENTS_PER_PAGE = 8;

export interface EventLog {
  readonly dialog: HTMLDialogElement;
  readonly trigger: HTMLButtonElement;
  /** Reload while open (the round changed). */
  refreshIfOpen(): void;
}

export function createEventLog(load: () => Promise<readonly GameEvent[]>): EventLog {
  const status = h('p', { class: 'event-status', attrs: { role: 'status' }, data: { testid: 'event-status' } });
  const list = h('ol', { class: 'event-list', data: { testid: 'event-list' } });
  const prev = h('button', { class: 'button button-small button-secondary', text: 'Previous', attrs: { type: 'button' }, data: { testid: 'event-prev' } });
  const next = h('button', { class: 'button button-small button-secondary', text: 'Next', attrs: { type: 'button' }, data: { testid: 'event-next' } });
  const page = h('p', { class: 'pager-text', data: { testid: 'event-page' } });
  const pager = h('nav', { class: 'pager', attrs: { 'aria-label': 'Round log pages' } }, prev, page, next);
  const refresh = h('button', { class: 'button button-small button-secondary', text: 'Refresh', attrs: { type: 'button' }, data: { testid: 'event-refresh' } });
  const close = h('button', { class: 'icon-button', attrs: { type: 'button', 'aria-label': 'Close round log' }, data: { testid: 'event-close' } }, icon('x', { size: 20 }));
  const dialog = h(
    'dialog',
    { class: 'modal event-dialog', attrs: { 'aria-labelledby': 'event-title' }, data: { testid: 'event-log' } },
    h('div', { class: 'modal-body' },
      h('header', { class: 'sheet-head' }, h('h2', { id: 'event-title', class: 'modal-title', text: 'Round log' }), close),
      h('p', { class: 'modal-text', text: 'Every guess and hint the server recorded for this round.' }),
      status,
      list,
      pager,
      h('div', { class: 'modal-actions' }, refresh),
    ),
  );
  const trigger = h('button', { class: 'icon-button log-trigger', attrs: { type: 'button', 'aria-label': 'Round log', 'aria-haspopup': 'dialog' }, data: { testid: 'round-log-button', tooltip: 'Round log' } }, icon('list', { size: 20 }));

  let events: readonly GameEvent[] = [];
  let index = 0;
  let loading = 0;

  function render(): void {
    const pages = Math.max(1, Math.ceil(events.length / EVENTS_PER_PAGE));
    index = Math.min(Math.max(0, index), pages - 1);
    const first = index * EVENTS_PER_PAGE;
    list.replaceChildren(...events.slice(first, first + EVENTS_PER_PAGE).map((event) => h('li', { text: describeEvent(event) })));
    pager.hidden = pages <= 1;
    prev.disabled = index === 0;
    next.disabled = index >= pages - 1;
    page.textContent = `Page ${index + 1} of ${pages}`;
  }

  async function reload(): Promise<void> {
    const token = ++loading;
    status.textContent = 'Loading…';
    try {
      const loaded = await load();
      if (token !== loading) return;
      events = loaded;
      index = Math.max(0, Math.ceil(events.length / EVENTS_PER_PAGE) - 1); // open on the newest page
      render();
      status.textContent = `${events.length} event${events.length === 1 ? '' : 's'} recorded.`;
    } catch (error) {
      if (token !== loading) return;
      status.textContent = error instanceof ApiError ? error.message : 'Could not load the round log.';
    }
  }

  wireDismiss(dialog);
  close.addEventListener('click', () => void closeModal(dialog));
  refresh.addEventListener('click', () => void reload());
  prev.addEventListener('click', () => {
    index--;
    render();
    passFocusOn(prev, next);
  });
  next.addEventListener('click', () => {
    index++;
    render();
    passFocusOn(next, prev);
  });
  trigger.addEventListener('click', () => {
    openModal(dialog);
    void reload();
  });

  return {
    dialog,
    trigger,
    refreshIfOpen() {
      if (dialog.open) void reload();
    },
  };
}
