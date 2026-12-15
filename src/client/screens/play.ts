// #/play : one round. Tap a tile (or type digits) to pick a number, then press
// Guess or tap the same tile again. The screen is redrawn from the controller's
// state after every change; the pieces that animate compare the new state with
// the one before, so a retried request or a resync animates just like a tap.

import type { FinishedView, PublicView } from '../../shared/models.js';
import type { ScoreBreakdown } from '../../shared/points.js';
import type { AppState, RoundState } from '../core/controller.js';
import { announce, h, isTypingTarget } from '../core/dom.js';
import { countUp } from '../core/motion.js';
import { burstConfetti } from '../components/confetti.js';
import { createBoard } from '../components/board.js';
import { createEventLog } from '../components/eventlog.js';
import { createHearts } from '../components/hearts.js';
import { createHintSheet } from '../components/hints.js';
import { icon } from '../components/icons.js';
import { createRangeBar } from '../components/rangebar.js';
import { createReactionCard } from '../components/reaction.js';
import { bufferValue, reduceDigits } from '../game/digits.js';
import { signedPoints, streakText } from '../game/format.js';
import { invalidReaction, neededLine, type Reaction } from '../game/reactions.js';
import { tileStates } from '../game/tiles.js';
import type { Screen, ScreenContext } from './types.js';

export function createPlayScreen(ctx: ScreenContext): Screen {
  const { controller } = ctx;
  const config = controller.getState().config;
  const min = config?.min ?? 1;
  const max = config?.max ?? 30;

  // --- local (not server) state ---------------------------------------------------
  let buffer = '';
  let lastSessionId = '';
  let lastView: PublicView | null = null;
  let lastReaction: Reaction | null = null;
  let lastSuggestionStatus: RoundState['suggestion']['status'] = 'none';
  let resultFor: string | null = null;
  let selectionTimer = 0;
  let streakEl: HTMLElement | null = null;
  let streakShownFor = '';
  let destroyed = false;
  let focusWasInResult = false; // the button that had the focus was in the panel a new round has just replaced
  let nudged = false; // the card shows "Pick a number first" in place of the answer to the last guess

  // --- pieces -----------------------------------------------------------------------
  const heading = h('h1', { class: 'sr-only', text: 'Play', attrs: { tabindex: -1 } });
  const back = h('button', { class: 'button button-quiet back-button', attrs: { type: 'button', 'aria-label': 'Home' }, data: { testid: 'back-button', tooltip: 'Home' } }, icon('arrow-left', { size: 20 }), h('span', { class: 'back-label', text: 'Home' }));
  const hearts = createHearts();
  const hintSheet = createHintSheet({
    onReveal: (type) => void controller.useHint(type),
    onSuggest: () => void controller.suggest(),
    onRetry: () => {
      // The same as the page banner's Retry: clear the message, then send the request again.
      const retry = controller.getState().banner?.retry;
      controller.dismissBanner();
      retry?.();
    },
  });
  const eventLog = createEventLog(() => controller.loadEvents());
  const top = h('div', { class: 'play-top' }, back, hearts.el, eventLog.trigger, hintSheet.trigger);

  const range = createRangeBar();
  const reactionCard = createReactionCard();
  const suggestionLabel = h('span', {});
  const suggestionChip = h('button', { class: 'suggestion-chip', attrs: { type: 'button', hidden: true }, data: { testid: 'suggestion-chip' } }, icon('sparkle', { size: 16 }), suggestionLabel);

  const displayValue = h('span', { class: 'display-value', data: { testid: 'selection-display' } });
  const display = h('div', { class: 'display', data: { testid: 'display' } }, h('span', { class: 'display-label', text: 'Your guess' }), displayValue);

  const board = createBoard(min, max, (value) => onTap(value));
  const guessNumber = h('span', { class: 'guess-number' });
  const guessLabel = h('span', { text: 'Guess' });
  const guessButton = h('button', { class: 'button button-primary button-xl guess-button', attrs: { type: 'button' }, data: { testid: 'guess-button' } }, guessLabel, guessNumber);

  const resultSlot = h('div', { class: 'result-slot', attrs: { hidden: true } });

  const cellRange = h('div', { class: 'cell cell-range' }, range.el);
  const cellReaction = h('div', { class: 'cell cell-reaction' }, reactionCard.el);
  const cellDisplay = h('div', { class: 'cell cell-display' }, display, suggestionChip);
  const cellGuess = h('div', { class: 'cell cell-guess' }, guessButton);
  const grid = h('div', { class: 'play-grid' },
    cellRange,
    cellReaction,
    resultSlot,
    cellDisplay,
    h('div', { class: 'cell cell-board' }, board.el),
    cellGuess,
  );
  const el = h('section', { class: 'screen play', data: { testid: 'play-screen' } }, heading, top, grid, hintSheet.dialog, eventLog.dialog);

  // --- actions ----------------------------------------------------------------------
  const selected = () => bufferValue(buffer);

  /** Drops a "N selected" announcement that has not been spoken yet: the pick it describes is gone or sent. */
  function forgetSelection(): void {
    window.clearTimeout(selectionTimer);
  }

  /** The nudge was only for the moment with nothing picked: once something is, the card says what the last guess said. */
  function putBackAnswer(): void {
    nudged = false;
    reactionCard.show(controller.getState().round?.reaction ?? null, false, false);
  }

  function setBuffer(next: string): void {
    if (next === buffer) return;
    buffer = next;
    if (nudged) putBackAnswer();
    render(controller.getState());
    forgetSelection();
    const value = selected();
    if (value !== null) {
      selectionTimer = window.setTimeout(() => announce(`${value} selected. Press Guess to confirm.`), 350);
    }
  }

  function onTap(value: number): void {
    const state = controller.getState();
    if (!state.round || state.round.view.status !== 'playing') return;
    if (selected() === value) void submit(); // the same tile again confirms
    else setBuffer(String(value));
  }

  async function submit(): Promise<void> {
    const state = controller.getState();
    const round = state.round;
    if (!round || round.view.status !== 'playing' || state.busy) return;
    const value = selected();
    if (value === null) {
      reactionCard.show(invalidReaction(round.view, 'EMPTY_GUESS', ''), true);
      nudged = true;
      return;
    }
    forgetSelection();
    const refocus = document.activeElement === guessButton;
    await controller.submitGuess(value);
    if (refocus) restoreFocusAfterGuess(value);
  }

  /**
   * Guess is disabled while the request is out and again once the pick is spent, and a disabled button cannot
   * keep the focus: without this a keyboard user who pressed it would find the focus on the page itself.
   */
  function restoreFocusAfterGuess(guessed: number): void {
    if (destroyed) return;
    const active = document.activeElement;
    const lost = active === null || active === document.body || (active === guessButton && guessButton.disabled);
    if (!lost) return;
    const round = controller.getState().round;
    if (!round || round.view.status !== 'playing') return; // the result panel takes the focus itself
    if (!guessButton.disabled) guessButton.focus({ preventScroll: true }); // the request failed: the pick is still there
    else board.focusTile(guessed, { preventScroll: true });
  }

  guessButton.addEventListener('click', () => void submit());
  back.addEventListener('click', () => void ctx.navigate('home'));
  suggestionChip.addEventListener('click', () => {
    const round = controller.getState().round;
    if (round?.suggestion.status === 'ready') setBuffer(String(round.suggestion.value));
  });

  function onKeyDown(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    if (document.querySelector('dialog[open]')) return; // dialogs own the keyboard while they are open
    if (isTypingTarget(event.target)) return;
    const round = controller.getState().round;
    if (!round || round.view.status !== 'playing') return;

    if (/^[0-9]$/.test(event.key)) {
      event.preventDefault();
      // Typing means the focus should not sit on a button, so Enter confirms the typed number instead of pressing it.
      const focused = document.activeElement;
      if (focused instanceof HTMLButtonElement || focused instanceof HTMLAnchorElement) focused.blur();
      setBuffer(reduceDigits(buffer, { type: 'digit', digit: event.key }, min, max));
    } else if (event.key === 'Backspace') {
      if (buffer === '') return;
      event.preventDefault();
      setBuffer(reduceDigits(buffer, { type: 'backspace' }, min, max));
    } else if (event.key === 'Escape') {
      if (buffer === '') return;
      event.preventDefault();
      setBuffer('');
    } else if (event.key === 'Enter') {
      // A focused button handles Enter itself (a tile selects or confirms, Guess confirms).
      if (event.target instanceof HTMLButtonElement || event.target instanceof HTMLAnchorElement) return;
      event.preventDefault();
      void submit();
    }
  }
  document.addEventListener('keydown', onKeyDown);

  // --- rendering ----------------------------------------------------------------------

  function resetForNewRound(round: RoundState): void {
    buffer = '';
    forgetSelection();
    focusWasInResult = resultSlot.contains(document.activeElement); // "Play again" is about to disappear with the panel
    nudged = false;
    lastView = null;
    lastReaction = null;
    lastSuggestionStatus = 'none';
    resultFor = null;
    streakEl = null;
    resultSlot.replaceChildren();
    resultSlot.hidden = true;
    hintSheet.close();
    lastSessionId = round.sessionId;
  }

  function breakdownRows(score: ScoreBreakdown): HTMLElement[] {
    const row = (label: string, value: string, tone: 'plus' | 'minus' | 'plain' = 'plus') =>
      h('li', { class: 'score-row', data: { tone } }, h('span', { text: label }), h('strong', { text: value }));
    const rows = [row('Base for winning', `+${score.base}`)];
    rows.push(row(`Lives left (${score.livesLeft} × 20)`, `+${score.livesBonus}`, score.livesBonus > 0 ? 'plus' : 'plain'));
    rows.push(row(`Hints not used (${score.hintsUnused} × 10)`, `+${score.hintsBonus}`, score.hintsBonus > 0 ? 'plus' : 'plain'));
    if (score.missedClues > 0) rows.push(row(`Missed clues (${score.missedClues} × 10)`, `−${score.missedCluePenalty}`, 'minus'));
    if (score.raisedToMinimum) rows.push(row('Minimum win score', `${score.total}`, 'plain'));
    return rows;
  }

  function showResult(round: RoundState, view: FinishedView): void {
    resultFor = round.sessionId;
    hintSheet.close();
    const won = view.status === 'won';
    const result = round.result;
    const score = result?.score;
    const reaction = round.reaction;

    const total = h('span', { class: 'score-total-value', data: { testid: 'score-total' } });
    const streak = h('p', { class: 'streak', attrs: { hidden: true }, data: { testid: 'streak-text' } });
    streakEl = streak;
    streakShownFor = '';

    const secret = h('div', { class: 'secret' },
      h('span', { class: 'secret-label', text: 'The number was' }),
      h('strong', { class: 'secret-number', text: String(view.secret), data: { testid: 'result-secret' } }),
    );

    const playAgain = h('button', { class: 'button button-accent button-xl', attrs: { type: 'button' }, data: { testid: 'play-again-button' } }, icon('repeat', { size: 20 }), h('span', { text: 'Play again' }));
    const home = h('button', { class: 'button button-secondary', attrs: { type: 'button' }, data: { testid: 'back-home-button' } }, icon('home', { size: 20 }), h('span', { text: 'Back to home' }));
    playAgain.addEventListener('click', () => void controller.playAgain());
    home.addEventListener('click', () => void ctx.navigate('home'));

    const body = h('div', { class: 'result-body' },
      h('p', { class: 'result-kicker', text: reaction?.headline ?? (won ? 'You got it!' : 'Out of lives') }),
      h('h2', { class: 'result-title', text: won ? 'You won!' : 'Round over', data: { testid: 'result-title' }, attrs: { tabindex: -1 } }),
      secret,
      h('p', { class: 'result-line', text: reaction?.line ?? '', data: { testid: 'result-line' } }),
    );
    if (won && score) {
      body.append(
        h('div', { class: 'score', data: { testid: 'score' } },
          h('p', { class: 'score-total' }, total, h('span', { class: 'score-unit', text: ' points' })),
          h('ul', { class: 'score-breakdown', attrs: { role: 'list' }, data: { testid: 'score-breakdown' } }, ...breakdownRows(score)),
          streak,
        ),
      );
    } else if (score) {
      body.append(
        h('div', { class: 'score', data: { testid: 'score' } },
          h('p', { class: 'needed', text: neededLine(view), data: { testid: 'needed-line' } }),
          h('p', { class: 'score-total' }, total, h('span', { class: 'score-unit', text: ' points for playing' })),
          streak,
        ),
      );
    }
    body.append(h('div', { class: 'result-actions' }, playAgain, home));

    const panel = h('section', { class: 'result card', attrs: { 'aria-labelledby': 'result-heading' }, data: { outcome: view.status, testid: 'result-panel' } }, body);
    panel.querySelector('.result-title')?.setAttribute('id', 'result-heading');
    resultSlot.replaceChildren(panel);
    resultSlot.hidden = false;

    if (score) countUp(total, score.total, { duration: 1000, format: (n) => `+${n}`, from: 0 });
    announce(`${won ? 'You won!' : 'Round over.'} The number was ${view.secret}.${score ? ` ${score.total} points.` : ''}`, 'assertive');
    if (won && result?.fresh) void burstConfetti();
    window.requestAnimationFrame(() => panel.querySelector<HTMLElement>('.result-title')?.focus({ preventScroll: true }));
  }

  function updateStreak(round: RoundState): void {
    if (!streakEl || !round.result || round.result.streak === null) return;
    const streak = round.result.streak;
    // A loss ends the run; saying "no streak yet" would sound as if nothing had happened.
    const text = streak === 0 ? 'Streak reset. Next win starts a new one.' : `Streak: ${streakText(streak)}`;
    if (streakShownFor === text) return;
    streakShownFor = text;
    streakEl.hidden = false;
    streakEl.replaceChildren(icon('flame', { size: 18 }), h('span', { text }));
    streakEl.dataset.streak = String(streak);
  }

  function render(state: AppState): void {
    const round = state.round;
    if (!round) return;
    const cfg = state.config;
    const view = round.view;
    const finished = view.status !== 'playing';

    if (round.sessionId !== lastSessionId) resetForNewRound(round);

    // What changed since the last draw?
    const previous = lastView;
    const guessAdded = previous !== null && view.guesses.length > previous.guesses.length;
    const hintAdded = previous !== null && view.hints.length > previous.hints.length;
    if (guessAdded || (round.reaction !== lastReaction && round.reaction?.kind === 'duplicate')) {
      buffer = '';
      forgetSelection();
    }

    hearts.update(view.attemptsRemaining, view.maxAttempts, view.status === 'won');
    range.update(view);
    if (round.reaction !== lastReaction) {
      nudged = false; // a new answer replaces the nudge
      const quiet = round.reaction?.kind === 'start' || round.reaction?.kind === 'resume' || round.reaction?.kind === 'win' || round.reaction?.kind === 'loss';
      reactionCard.show(round.reaction, previous !== null || round.reaction?.kind !== 'start', !quiet);
      lastReaction = round.reaction;
      if (round.reaction?.kind === 'start' && previous === null) announce(round.reaction.announcement);
    }
    reactionCard.el.hidden = round.reaction === null;
    cellReaction.hidden = finished;
    cellRange.hidden = finished; // the result panel says where the number was

    const suggestionValue = round.suggestion.status === 'ready' ? round.suggestion.value : null;
    const value = selected();
    board.update(tileStates(view, value, suggestionValue), finished);

    displayValue.textContent = buffer === '' ? '–' : buffer;
    display.dataset.empty = String(buffer === '');
    cellDisplay.hidden = finished;
    guessButton.disabled = finished || value === null || state.busy;
    cellGuess.hidden = finished;
    guessNumber.textContent = value === null ? '' : String(value);
    guessLabel.textContent = state.busy ? 'Checking…' : 'Guess';
    guessButton.dataset.busy = String(state.busy);

    if (cfg) hintSheet.update(view, cfg, round.suggestion, state.busy, state.banner);
    if (hintAdded) {
      const latest = view.hints[view.hints.length - 1];
      if (latest) announce(`Hint: ${latest.text}.`);
    }

    suggestionChip.hidden = suggestionValue === null || finished;
    if (suggestionValue !== null) suggestionLabel.textContent = `Try ${suggestionValue}`;
    if (previous && round.suggestion.status === 'ready' && lastSuggestionStatus !== 'ready') {
      hintSheet.close();
      announce(`Suggested guess: ${round.suggestion.value}.`);
    }
    lastSuggestionStatus = round.suggestion.status;

    if (finished) {
      if (resultFor !== round.sessionId) showResult(round, view);
      updateStreak(round);
    }
    if (guessAdded || hintAdded || (previous && previous.status !== view.status)) eventLog.refreshIfOpen();

    el.dataset.status = view.status;
    lastView = view;

    if (focusWasInResult) {
      focusWasInResult = false;
      heading.focus({ preventScroll: true }); // a new round starts the screen over, like arriving on it
    }
  }

  return {
    el,
    update: render,
    focusTarget: () => heading,
    destroy() {
      destroyed = true;
      document.removeEventListener('keydown', onKeyDown);
      forgetSelection();
    },
  };
}
