// The 1-30 tile board. Tap a tile to select it, tap it again (or press the
// Guess button) to confirm. Tiles ruled out by earlier clues fade and get a
// faint strike-through but stay tappable, because a missed clue is a legal
// (if wasteful) guess. All 30 tiles are one tab stop; arrow keys move between
// them.

import { h } from '../core/dom.js';
import type { TileState } from '../game/tiles.js';

export interface Board {
  readonly el: HTMLElement;
  update(tiles: readonly TileState[], disabled: boolean): void;
  /** Moves keyboard focus onto a tile. */
  focusTile(value: number, options?: FocusOptions): void;
}

export function createBoard(min: number, max: number, onTap: (value: number) => void): Board {
  const buttons = new Map<number, HTMLButtonElement>();
  const previousGuessed = new Map<number, string | null>();
  const el = h('div', {
    class: 'board',
    attrs: { role: 'group', 'aria-label': `Number board, ${min} to ${max}` },
    data: { testid: 'board' },
  });

  for (let value = min; value <= max; value++) {
    const number = h('span', { class: 'tile-number', text: String(value) });
    const marker = h('span', { class: 'tile-marker', attrs: { 'aria-hidden': 'true' } });
    const tile = h('button', {
      class: 'tile',
      attrs: { type: 'button', tabindex: -1 },
      data: { value, testid: `tile-${value}` },
      on: { click: () => onTap(value) },
    }, number, marker);
    buttons.set(value, tile);
    el.append(tile);
  }

  /** Columns in the grid as laid out right now (5 on phones, 6 on wider screens). */
  const columns = () => {
    const template = getComputedStyle(el).gridTemplateColumns;
    return Math.max(1, template.split(' ').filter(Boolean).length);
  };

  el.addEventListener('keydown', (event) => {
    // Alt+Left is the browser's Back, Ctrl+End scrolls, and so on: only the bare keys move between tiles.
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const target = event.target;
    if (!(target instanceof HTMLButtonElement) || !target.dataset.value) return;
    const current = Number(target.dataset.value);
    const step: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns(), ArrowDown: columns() };
    let next: number | undefined;
    if (event.key in step) next = current + (step[event.key] ?? 0);
    else if (event.key === 'Home') next = min;
    else if (event.key === 'End') next = max;
    if (next === undefined) return;
    event.preventDefault();
    const clamped = Math.min(max, Math.max(min, next));
    focusTile(clamped);
  });

  function setRoving(value: number): void {
    for (const [n, button] of buttons) button.tabIndex = n === value ? 0 : -1;
  }

  function focusTile(value: number, options?: FocusOptions): void {
    const button = buttons.get(value);
    if (!button) return;
    setRoving(value);
    button.focus(options);
  }

  el.addEventListener('focusin', (event) => {
    const target = event.target;
    if (target instanceof HTMLButtonElement && target.dataset.value) setRoving(Number(target.dataset.value));
  });

  setRoving(min);

  return {
    el,
    focusTile,
    update(tiles, disabled) {
      let roving: number | null = null;
      for (const state of tiles) {
        const button = buttons.get(state.value);
        if (!button) continue;
        const wasGuessed = previousGuessed.get(state.value) ?? null;
        button.disabled = disabled; // the round is over: the board only shows how it went
        button.classList.toggle('is-selected', state.selected);
        button.classList.toggle('is-ruled-out', state.ruledOut);
        button.classList.toggle('is-guessed', state.guessed !== null);
        button.classList.toggle('is-suggested', state.suggested);
        button.classList.toggle('is-only', state.onlyChoice);
        button.classList.toggle('is-answer', state.answer);
        button.classList.toggle('is-missed', state.missedClue);
        if (state.guessed !== null && wasGuessed === null) {
          button.classList.remove('is-new');
          void button.offsetWidth;
          button.classList.add('is-new');
        }
        previousGuessed.set(state.value, state.guessed);
        if (state.guessed) button.dataset.guess = state.guessed;
        else delete button.dataset.guess;
        button.setAttribute('aria-label', state.label);
        const marker = button.querySelector('.tile-marker');
        if (marker) marker.textContent = state.marker;
        if (state.selected) roving = state.value;
      }
      // The tab stop follows the selection (or the first tile) unless a tile has the focus right now.
      if (!el.contains(document.activeElement)) setRoving(roving ?? min);
      el.dataset.disabled = String(disabled);
    },
  };
}
