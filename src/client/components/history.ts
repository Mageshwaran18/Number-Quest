// "Recent games": one row per finished game (result, the number, tries, hints,
// points and how long ago), five to a page with Newer / Older buttons. The most
// recent games are on the first page. The list is a real list, so screen
// readers can step through it.

import type { GameRecord } from '../../shared/models.js';
import { h, passFocusOn } from '../core/dom.js';
import { attemptsText, hintsText, relativeTime, signedPoints } from '../game/format.js';
import { icon } from './icons.js';

export const GAMES_PER_PAGE = 5;

export interface HistoryList {
  readonly el: HTMLElement;
  update(games: readonly GameRecord[], maxAttempts: number, now?: Date): void;
  /** The text under the heading while history loads or fails. */
  setStatus(text: string, tone?: 'info' | 'error'): void;
}

export function pageCount(total: number, perPage = GAMES_PER_PAGE): number {
  return Math.max(1, Math.ceil(total / perPage));
}

export function createHistoryList(): HistoryList {
  const status = h('p', { class: 'history-status', attrs: { role: 'status' }, data: { testid: 'history-status' } });
  const list = h('ol', { class: 'games', data: { testid: 'recent-games' } });
  const newer = h('button', { class: 'button button-small button-secondary', attrs: { type: 'button' }, data: { testid: 'history-newer' } }, icon('chevron-left', { size: 16 }), h('span', { text: 'Newer' }));
  const older = h('button', { class: 'button button-small button-secondary', attrs: { type: 'button' }, data: { testid: 'history-older' } }, h('span', { text: 'Older' }), icon('chevron-right', { size: 16 }));
  const pageText = h('p', { class: 'pager-text', data: { testid: 'history-page' } });
  const pager = h('nav', { class: 'pager', attrs: { 'aria-label': 'Recent games pages' } }, newer, pageText, older);
  const el = h('div', { class: 'history' }, status, list, pager);

  let all: readonly GameRecord[] = [];
  let attempts = 5;
  let page = 0;
  let clock: Date | undefined;

  function render(): void {
    const pages = pageCount(all.length);
    page = Math.min(page, pages - 1);
    const first = page * GAMES_PER_PAGE;
    const shown = all.slice(first, first + GAMES_PER_PAGE);
    list.replaceChildren(
      ...shown.map((game) => {
        const win = game.result === 'win';
        const when = new Date(game.finishedAt);
        return h('li', { class: 'game', data: { result: game.result, testid: 'game-row' } },
          h('span', { class: 'game-result' }, icon(win ? 'check' : 'x', { size: 16, strokeWidth: 3 }), h('span', { text: win ? 'Win' : 'Loss' })),
          h('div', { class: 'game-main' },
            h('p', { class: 'game-number' }, h('span', { class: 'game-number-label', text: 'Number ' }), h('strong', { text: String(game.secret) })),
            h('p', { class: 'game-detail', text: `${attemptsText(game.attemptsUsed, attempts)} · ${hintsText(game.hintsUsed)}` }),
          ),
          h('div', { class: 'game-side' },
            h('p', { class: 'game-points', text: `${signedPoints(game.points)} pts`, data: { testid: 'game-points' } }),
            h('time', { class: 'game-time', text: relativeTime(game.finishedAt, clock), attrs: { datetime: game.finishedAt, title: Number.isNaN(when.getTime()) ? game.finishedAt : when.toLocaleString() } }),
          ),
        );
      }),
    );
    pager.hidden = pages <= 1;
    newer.disabled = page === 0;
    older.disabled = page >= pages - 1;
    pageText.textContent = shown.length > 0 ? `${first + 1}–${first + shown.length} of ${all.length}` : '';
  }

  newer.addEventListener('click', () => {
    page = Math.max(0, page - 1);
    render();
    passFocusOn(newer, older);
  });
  older.addEventListener('click', () => {
    page = Math.min(pageCount(all.length) - 1, page + 1);
    render();
    passFocusOn(older, newer);
  });

  return {
    el,
    update(games, maxAttempts, now) {
      all = games;
      attempts = maxAttempts;
      clock = now;
      page = 0;
      render();
    },
    setStatus(text, tone = 'info') {
      status.textContent = text;
      status.dataset.tone = tone;
      status.hidden = text === '';
    },
  };
}
