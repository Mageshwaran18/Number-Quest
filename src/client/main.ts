// Browser controller: binds controls, calls the API, and renders whatever
// public state the server returns. It never computes game outcomes itself.

import type { ApiEnvelope, GameConfig, GameEvent, GameRecord, HintType, Player, PlayerHistory, PublicView } from '../shared/models.js';
import { validateUsername } from '../shared/username.js';
import { ApiError, type ApiClient, createApiClient, type EnvelopeResult, parsePlayer, parseView, type PlayerResult } from './api.js';
import {
  describeAccepted,
  describeEvent,
  describeGame,
  describeView,
  feedbackLabel,
  formatInterval,
  formatWinRate,
  hintStateLabel,
  HISTORY_COLUMNS,
  historyRow,
  resultSummary,
  SUGGESTION_UNAVAILABLE,
  suggestionIsCurrent,
  suggestionText,
  type Tone,
} from './present.js';

const STORAGE_SESSION = 'numberQuest.sessionId';
const STORAGE_STATE = 'numberQuest.lastState';
const STORAGE_PLAYER = 'numberQuest.player';
/** Set just before the Play Again reload so the fresh page asks for the next player's name. */
const STORAGE_ASK_NAME = 'numberQuest.askName';

function $(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el;
}

const els = {
  banner: $('banner'),
  bannerText: $('banner-text'),
  bannerRetry: $('banner-retry') as HTMLButtonElement,
  loading: $('loading'),
  welcome: $('welcome'),
  playerForm: $('player-form') as HTMLFormElement,
  username: $('username') as HTMLInputElement,
  playerNotice: $('player-notice'),
  playerPrompt: $('player-prompt'),
  start: $('start') as HTMLButtonElement,
  viewHistory: $('view-history') as HTMLButtonElement,
  game: $('game'),
  playingAs: $('playing-as'),
  historyLink: $('history-link'),
  newGame: $('new-game') as HTMLButtonElement,
  welcomeDescription: $('welcome-description'),
  gameDescription: $('game-description'),
  attemptsOf: $('attempts-of'),
  attemptDots: $('attempt-dots'),
  resultDetails: $('result-details'),
  myHistory: $('my-history'),
  myHistoryPlayer: $('my-history-player'),
  myHistoryStatus: $('my-history-status'),
  myHistoryTable: $('my-history-table'),
  myHistoryRows: $('my-history-rows'),
  statPlayed: $('stat-played'),
  statWins: $('stat-wins'),
  statLosses: $('stat-losses'),
  statRate: $('stat-rate'),
  attempts: $('attempts'),
  hintsLeft: $('hints-left'),
  range: $('range'),
  feedback: $('feedback'),
  notice: $('notice'),
  form: $('guess-form') as HTMLFormElement,
  input: $('guess-input') as HTMLInputElement,
  submit: $('guess-submit') as HTMLButtonElement,
  result: $('result'),
  resultTitle: $('result-title'),
  resultText: $('result-text'),
  playAgain: $('play-again') as HTMLButtonElement,
  hintList: $('hint-list'),
  suggest: $('suggest') as HTMLButtonElement,
  suggestStatus: $('suggest-status'),
  history: $('history'),
  historyEmpty: $('history-empty'),
  eventLog: $('event-log') as HTMLDialogElement,
  eventOpen: $('event-open') as HTMLButtonElement,
  eventClose: $('event-close') as HTMLButtonElement,
  eventRefresh: $('event-refresh') as HTMLButtonElement,
  eventStatus: $('event-status'),
  eventList: $('event-list'),
  eventPager: $('event-pager'),
  eventPrev: $('event-prev') as HTMLButtonElement,
  eventNext: $('event-next') as HTMLButtonElement,
  eventPage: $('event-page'),
  historyPlaceholder: $('history-placeholder'),
  historyPanel: $('panel-history'),
  historyPager: $('history-pager'),
  historyNewer: $('history-newer') as HTMLButtonElement,
  historyOlder: $('history-older') as HTMLButtonElement,
  historyPage: $('history-page'),
  panelTabs: $('panel-tabs'),
};

const api: ApiClient = createApiClient();

let config: GameConfig | null = null;
let sessionId: string | null = null;
let view: PublicView | null = null;
let player: Player | null = null;
let busy = false;
/** Incremented on every request; responses for an older token are ignored as stale. */
let requestToken = 0;
/** Incremented whenever the game on screen changes, so an old suggestion is ignored. */
let suggestionToken = 0;
let suggestionPending = false;

// ---------------------------------------------------------------------------
// Storage (sessionStorage may be unavailable, e.g. in some privacy modes)
// ---------------------------------------------------------------------------

function store(id: string | null, state: PublicView | null) {
  try {
    if (id && state) {
      sessionStorage.setItem(STORAGE_SESSION, id);
      sessionStorage.setItem(STORAGE_STATE, JSON.stringify(state));
    } else {
      sessionStorage.removeItem(STORAGE_SESSION);
      sessionStorage.removeItem(STORAGE_STATE);
    }
  } catch {
    /* ignore: resume after reload simply won't be available */
  }
}

function storePlayer(p: Player | null) {
  try {
    if (p) sessionStorage.setItem(STORAGE_PLAYER, JSON.stringify(p));
    else sessionStorage.removeItem(STORAGE_PLAYER);
  } catch {
    /* ignore */
  }
}

function restorePlayer(): Player | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_PLAYER);
    return raw ? parsePlayer(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

function restoreStored(): { id: string; state: PublicView | null } | null {
  try {
    const id = sessionStorage.getItem(STORAGE_SESSION);
    if (!id) return null;
    const raw = sessionStorage.getItem(STORAGE_STATE);
    return { id, state: raw ? parseView(JSON.parse(raw)) : null };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

function showBanner(message: string, retry?: () => void) {
  els.bannerText.textContent = message;
  els.banner.hidden = false;
  els.bannerRetry.hidden = !retry;
  els.bannerRetry.onclick = retry
    ? () => {
        hideBanner();
        retry();
      }
    : null;
}

function hideBanner() {
  els.banner.hidden = true;
  els.bannerText.textContent = '';
}

function setFeedback(text: string, tone: Tone) {
  els.feedback.textContent = text;
  els.feedback.dataset.tone = tone;
  replayAnimation(els.feedback);
}

/** Restarts an element's CSS entry animation (skipped by the reduced-motion rules in CSS). */
function replayAnimation(el: HTMLElement) {
  el.classList.remove('animate-in');
  void el.offsetWidth; // force a style flush so re-adding the class restarts the animation
  el.classList.add('animate-in');
}

function setNotice(text: string) {
  els.notice.textContent = text;
  els.input.setAttribute('aria-invalid', text ? 'true' : 'false');
}

function setPlayerNotice(text: string) {
  els.playerNotice.textContent = text;
  els.username.setAttribute('aria-invalid', text ? 'true' : 'false');
}

function setPlayer(next: Player | null) {
  player = next;
  storePlayer(next);
  if (next) els.username.value = next.username;
  // "Playing as" is visually hidden on small screens (still read out) so the name fits.
  if (next) {
    const prefix = document.createElement('span');
    prefix.className = 'chip-prefix';
    prefix.textContent = 'Playing as ';
    const name = document.createElement('strong');
    name.textContent = next.username;
    els.playingAs.replaceChildren(prefix, name);
  } else {
    els.playingAs.replaceChildren();
  }
  els.playingAs.title = els.playingAs.textContent ?? '';
  if (!next) els.myHistory.hidden = true;
  updateHeader();
}

/** Header links follow what is on screen: history once it is shown, New Game once a round exists. */
function updateHeader() {
  els.historyLink.hidden = els.myHistory.hidden;
  els.newGame.hidden = els.game.hidden;
  els.historyPlaceholder.hidden = !els.myHistory.hidden;
}

function setBusy(value: boolean) {
  busy = value;
  document.body.setAttribute('aria-busy', String(value));
  updateControls();
}

function updateControls() {
  const playing = view?.status === 'playing';
  els.start.disabled = busy || !config;
  els.viewHistory.disabled = busy || !config;
  els.username.disabled = busy;
  els.input.disabled = busy || !playing;
  els.submit.disabled = busy || !playing;
  els.playAgain.disabled = busy;
  els.newGame.disabled = busy;
  for (const button of els.hintList.querySelectorAll<HTMLButtonElement>('button[data-hint]')) {
    const type = button.dataset.hint as HintType;
    button.disabled = busy || !view || !view.availableHints.includes(type);
  }
  els.suggest.disabled = busy || !playing || suggestionPending;
}

/** Forgets any suggestion on screen. Called whenever the game changes. */
function clearSuggestion() {
  suggestionToken++;
  suggestionPending = false;
  els.suggestStatus.textContent = '';
}

/** One card per hint: name and state, short description, result, then the "Use Hint" button. */
function buildHintButtons(cfg: GameConfig) {
  els.hintList.replaceChildren(
    ...cfg.hints.map((hint) => {
      const li = document.createElement('li');
      li.className = 'hint-card';
      li.dataset.state = 'waiting';

      const head = document.createElement('div');
      head.className = 'hint-head';
      const title = document.createElement('h3');
      title.className = 'hint-title';
      title.id = `hint-${hint.type}-title`;
      title.textContent = hint.label;
      const state = document.createElement('p');
      state.className = 'hint-state';
      state.id = `hint-${hint.type}-state`;
      state.textContent = WAITING_HINT_STATE;
      head.append(title, state);

      const description = document.createElement('p');
      description.className = 'hint-description';
      description.textContent = hint.description;

      // Space for the result is reserved in CSS, so revealing it never resizes the panel.
      const result = document.createElement('p');
      result.className = 'hint-result';
      result.id = `hint-${hint.type}-result`;

      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'button button-secondary hint-button';
      button.dataset.hint = hint.type;
      button.id = `hint-${hint.type}`;
      // The visible text is the same on every card, so the accessible name adds the hint
      // (it still starts with the visible words, so voice control "click Use Hint" works).
      button.textContent = 'Use Hint';
      button.setAttribute('aria-label', `Use Hint: ${hint.label}`);
      button.setAttribute('aria-describedby', `hint-${hint.type}-state hint-${hint.type}-result`);
      button.addEventListener('click', () => void requestHint(hint.type));

      li.append(head, description, result, button);
      return li;
    }),
  );
}

/** Hint state shown before a round exists (hints panel is always on screen). */
const WAITING_HINT_STATE = 'Start a game to use';

/** Fills the descriptions from the config, so they always match the rules the server enforces. */
function describeRules(cfg: GameConfig) {
  const text = describeGame(cfg);
  els.welcomeDescription.textContent = text;
  els.gameDescription.textContent = text;
  els.attemptDots.replaceChildren(
    ...Array.from({ length: cfg.maxAttempts }, () => {
      const dot = document.createElement('span');
      dot.className = 'dot';
      return dot;
    }),
  );
}

function renderWelcome() {
  view = null;
  clearSuggestion();
  els.loading.hidden = true;
  els.welcome.hidden = false;
  els.game.hidden = true;
  for (const li of els.hintList.querySelectorAll<HTMLElement>('.hint-card')) {
    li.dataset.state = 'waiting';
    li.querySelector('.hint-state')!.textContent = WAITING_HINT_STATE;
    li.querySelector('.hint-result')!.textContent = '';
  }
  updateHeader();
  updateControls();
}

/** Restores the player from this browser tab, if any, and shows their history. */
function restorePlayerAndHistory() {
  const saved = restorePlayer();
  if (!saved) return;
  setPlayer(saved);
  void loadHistory();
}

function renderView(next: PublicView) {
  view = next;
  clearSuggestion();
  els.loading.hidden = true;
  els.welcome.hidden = true;
  els.game.hidden = false;

  els.attempts.textContent = String(next.attemptsRemaining);
  els.attemptsOf.textContent = ` of ${next.maxAttempts}`;
  els.attemptDots.querySelectorAll('.dot').forEach((dot, i) => {
    dot.classList.toggle('dot-used', i >= next.attemptsRemaining);
  });
  els.hintsLeft.textContent = String(next.hintsRemaining);
  els.range.textContent = formatInterval(next);

  for (const li of els.hintList.children) {
    const button = li.querySelector<HTMLButtonElement>('button[data-hint]');
    if (!button) continue;
    const type = button.dataset.hint as HintType;
    const used = next.hints.find((h) => h.type === type);
    li.querySelector('.hint-state')!.textContent = hintStateLabel(next, type);
    li.querySelector('.hint-result')!.textContent = used ? used.text : '';
    (li as HTMLElement).dataset.state = used ? 'used' : next.availableHints.includes(type) ? 'available' : 'unavailable';
  }

  els.history.replaceChildren(
    ...next.guesses.map((g, i) => {
      const li = document.createElement('li');
      li.className = 'guess-badge';
      li.dataset.feedback = g.feedback;
      const attempt = document.createElement('span');
      attempt.className = 'guess-attempt';
      attempt.textContent = `Attempt ${i + 1}`;
      const value = document.createElement('span');
      value.className = 'guess-value';
      value.textContent = String(g.value);
      const label = document.createElement('span');
      label.className = 'guess-feedback';
      label.textContent = feedbackLabel(g.feedback);
      li.append(attempt, value, label);
      return li;
    }),
  );
  els.historyEmpty.hidden = next.guesses.length > 0;

  const summary = resultSummary(next);
  els.result.hidden = !summary;
  els.game.dataset.status = next.status;
  if (summary) {
    els.result.dataset.outcome = next.status;
    els.resultTitle.textContent = summary.title;
    els.resultText.textContent = summary.text;
    els.resultDetails.replaceChildren(
      ...summary.details.map(({ label, value }) => {
        const row = document.createElement('div');
        const dt = document.createElement('dt');
        dt.textContent = label;
        const dd = document.createElement('dd');
        dd.textContent = value;
        row.append(dt, dd);
        return row;
      }),
    );
  }
  updateHeader();

  if (els.eventLog.open) void loadEvents();
  updateControls();
}

/** Accepts a server response as the new confirmed state. */
function confirm(envelope: ApiEnvelope) {
  if (!envelope.state || !envelope.sessionId) return;
  sessionId = envelope.sessionId;
  store(sessionId, envelope.state);
  renderView(envelope.state);
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

/**
 * Runs one request. Transport errors leave the last confirmed state on screen
 * and offer a retry; responses that arrive after a newer request are dropped.
 */
async function run<T>(work: () => Promise<T>, onResult: (value: T) => void, retry?: () => void) {
  if (busy) return;
  const token = ++requestToken;
  setBusy(true);
  try {
    const value = await work();
    if (token !== requestToken) return;
    hideBanner();
    onResult(value);
  } catch (error) {
    if (token !== requestToken) return;
    const message = error instanceof ApiError ? error.message : 'Something unexpected went wrong.';
    showBanner(view ? `${message} Your progress so far has been kept.` : message, retry);
  } finally {
    if (token === requestToken) {
      setBusy(false);
      // Controls are disabled while busy, so focus can only move once they are re-enabled.
      const target = pendingFocus;
      pendingFocus = null;
      target?.el.focus();
      if (target?.select && target.el instanceof HTMLInputElement) target.el.select();
    }
  }
}

let pendingFocus: { el: HTMLElement; select: boolean } | null = null;
function focusWhenReady(el: HTMLElement, select = false) {
  pendingFocus = { el, select };
}

/** Finds or creates the player named in the welcome form, then starts a round for them. */
function startGame() {
  const checked = validateUsername(els.username.value);
  if (!checked.ok) {
    setPlayerNotice(checked.message);
    els.username.focus();
    return;
  }
  type Outcome = { entered: PlayerResult; started?: EnvelopeResult };
  return run<Outcome>(
    async () => {
      const entered = await api.enterPlayer(checked.username);
      if (!entered.ok) return { entered };
      return { entered, started: await api.startGame(entered.player.id) };
    },
    ({ entered, started }) => {
      if (!entered.ok) {
        setPlayerNotice(entered.message);
        focusWhenReady(els.username, true);
        return;
      }
      setPlayer(entered.player);
      if (!started) return;
      const { envelope } = started;
      if (!envelope.accepted) {
        renderWelcome();
        setPlayerNotice(envelope.message);
        return;
      }
      setPlayerNotice('');
      setNotice('');
      const greeting = entered.returning ? `Welcome back, ${entered.player.username}! ` : '';
      setFeedback(`${greeting}${envelope.message}`, 'neutral');
      confirm(envelope);
      els.input.value = '';
      showPanel('panel-play');
      focusWhenReady(els.input);
      void loadHistory();
    },
    () => void startGame(),
  );
}

/** Looks up an existing player by name and shows their history, without starting a game. */
function viewHistory() {
  const checked = validateUsername(els.username.value);
  if (!checked.ok) {
    setPlayerNotice(checked.message);
    els.username.focus();
    return;
  }
  return run(
    () => api.findPlayer(checked.username),
    (found) => {
      if (!found.ok) {
        setPlayerNotice(found.message);
        return;
      }
      setPlayerNotice('');
      setPlayer(found.player);
      void loadHistory();
      showPanel('panel-history');
      focusWhenReady(els.myHistory);
    },
    () => void viewHistory(),
  );
}

/** Incremented per history request so a slow, older response cannot overwrite a newer one. */
let historyToken = 0;

/**
 * Loads "My Game History". Runs outside `run()` on purpose: history is
 * secondary, so it never blocks gameplay controls and its errors stay inside
 * the history panel.
 */
async function loadHistory() {
  if (!player) return;
  const current = player;
  const token = ++historyToken;
  els.myHistory.hidden = false;
  updateHeader();
  els.myHistoryPlayer.textContent = `Completed games for ${current.username}.`;
  els.myHistoryStatus.textContent = 'Loading your game history…';
  try {
    const history = await api.history(current.id);
    if (token !== historyToken || player?.id !== current.id) return;
    renderHistory(history);
  } catch (error) {
    if (token !== historyToken) return;
    const message = error instanceof ApiError ? error.message : 'Could not load your game history.';
    els.myHistoryStatus.textContent = `${message} Your current game is not affected.`;
  }
}

/** Completed games from the last history response; shown one page at a time (no scrolling). */
let historyGames: readonly GameRecord[] = [];
let historyPageIndex = 0;
/** Rows per page, recalculated to fill the space the panel actually has. */
let historyPageSize = 5;
const HISTORY_PAGE_MAX = 10;

function renderHistory(history: PlayerHistory) {
  const { stats, games } = history;
  els.statPlayed.textContent = String(stats.gamesPlayed);
  els.statWins.textContent = String(stats.wins);
  els.statLosses.textContent = String(stats.losses);
  els.statRate.textContent = formatWinRate(stats);

  historyGames = games;
  historyPageIndex = 0;
  els.myHistoryTable.hidden = games.length === 0;
  els.myHistoryStatus.textContent =
    games.length === 0
      ? 'No completed games yet. Finish a round to see it here.'
      : stats.gamesPlayed > games.length
        ? `Showing the ${games.length} most recent of ${stats.gamesPlayed} games.`
        : '';
  fitHistoryPage();
}

function renderHistoryPage() {
  const pages = Math.max(1, Math.ceil(historyGames.length / historyPageSize));
  historyPageIndex = Math.min(historyPageIndex, pages - 1);
  const first = historyPageIndex * historyPageSize;
  const shown = historyGames.slice(first, first + historyPageSize);
  els.myHistoryRows.replaceChildren(
    ...shown.map((game) => {
      const tr = document.createElement('tr');
      tr.setAttribute('role', 'row');
      historyRow(game).forEach((text, column) => {
        const td = document.createElement('td');
        td.setAttribute('role', 'cell');
        td.textContent = text;
        td.dataset.label = HISTORY_COLUMNS[column] ?? '';
        if (column === 1) td.className = game.result === 'win' ? 'result-win' : 'result-loss';
        tr.append(td);
      });
      return tr;
    }),
  );
  els.historyPager.hidden = pages <= 1;
  els.historyNewer.disabled = historyPageIndex === 0;
  els.historyOlder.disabled = historyPageIndex >= pages - 1;
  els.historyPage.textContent = shown.length
    ? `${first + 1}–${first + shown.length} of ${historyGames.length}`
    : '';
}

const overflows = (el: HTMLElement) => el.scrollHeight > el.clientHeight + 1;

/**
 * Chooses how many games fit on one page: as many as the panel can show
 * without overflowing, between 1 and HISTORY_PAGE_MAX. Measured, not guessed,
 * so it adapts to every screen size and to wrapped rows.
 */
function fitHistoryPage() {
  const panel = els.historyPanel;
  if (panel.clientHeight === 0) {
    // Not on screen (another tab is open): render now, fit when it is shown.
    renderHistoryPage();
    return;
  }
  const firstShown = historyPageIndex * historyPageSize;
  let size = Math.min(HISTORY_PAGE_MAX, Math.max(1, historyGames.length));
  for (;;) {
    historyPageSize = size;
    historyPageIndex = Math.floor(firstShown / size);
    renderHistoryPage();
    if (size === 1 || !overflows(panel)) break;
    size--;
  }
}

function changeHistoryPage(step: number) {
  historyPageIndex += step;
  renderHistoryPage();
}

function submitGuess() {
  if (!sessionId) return;
  const id = sessionId;
  const raw = els.input.value;
  return run(
    () => api.guess(id, raw),
    ({ envelope }) => {
      if (envelope.sessionId && envelope.sessionId !== sessionId) return; // stale
      if (envelope.accepted && envelope.state) {
        setNotice('');
        const headline = describeAccepted(envelope.state, envelope.message);
        setFeedback(headline.text, headline.tone);
        confirm(envelope);
        els.input.value = '';
        if (envelope.state.status === 'playing') focusWhenReady(els.input);
        else {
          focusWhenReady(els.result);
          void loadHistory(); // the finished round is now in the database
        }
      } else {
        // Rejected: show why, keep everything else exactly as it was.
        setNotice(`Invalid input: ${envelope.message} No attempt was used.`);
        if (envelope.state) confirm(envelope);
        focusWhenReady(els.input, true);
      }
    },
  );
}

/**
 * Asks the server for an idea for the next guess. It does not use `run()` because it
 * is not a game action: it never uses an attempt, never changes the game, and a
 * failure only shows a short message.
 */
async function suggestNextGuess() {
  if (!sessionId || !view || view.status !== 'playing' || busy || suggestionPending) return;
  const id = sessionId;
  const token = suggestionToken;
  suggestionPending = true;
  els.suggestStatus.textContent = 'Thinking of a number…';
  updateControls();

  const outcome = await api.suggestion(id);

  // The game moved on while we waited (a guess, a restart, a new round): drop the answer.
  if (token !== suggestionToken || id !== sessionId) return;
  suggestionPending = false;
  if (outcome.ok && suggestionIsCurrent(view, outcome.suggestion.value, outcome.suggestion.guessCount)) {
    els.suggestStatus.textContent = suggestionText(outcome.suggestion.value, outcome.suggestion.source);
  } else {
    els.suggestStatus.textContent = SUGGESTION_UNAVAILABLE;
  }
  updateControls();
}

function requestHint(type: HintType) {
  if (!sessionId) return;
  const id = sessionId;
  return run(
    () => api.hint(id, type),
    ({ envelope }) => {
      if (envelope.sessionId && envelope.sessionId !== sessionId) return; // stale
      setNotice(envelope.accepted ? '' : `Not accepted: ${envelope.message}`);
      if (envelope.state) confirm(envelope);
    },
  );
}

/**
 * The next game may be played by someone else, so Play Again forgets this
 * tab's player and round and reloads the page. The reloaded page shows an
 * empty name field and no history, so the next person never sees the previous
 * player's results. Nothing is lost: the finished game is already saved.
 */
function playAgain() {
  store(null, null);
  storePlayer(null);
  try {
    sessionStorage.setItem(STORAGE_ASK_NAME, '1');
  } catch {
    /* without storage the page still reloads to an empty welcome screen */
  }
  window.location.reload();
}

/**
 * Header "New Game": the same fresh start as Play Again. A round in progress
 * is not a completed game, so it is not saved; ask first if guesses were made.
 */
function newGame() {
  if (busy) return;
  const inProgress = view?.status === 'playing' && view.guesses.length > 0;
  if (inProgress && !window.confirm('Start a new game? This round is not finished, so it will not be saved to your history.')) {
    return;
  }
  playAgain();
}

/** Called on startup: after a Play Again reload, prompt for the next player's name. */
function promptForNextPlayer() {
  let asked = false;
  try {
    asked = sessionStorage.getItem(STORAGE_ASK_NAME) === '1';
    sessionStorage.removeItem(STORAGE_ASK_NAME);
  } catch {
    /* ignore */
  }
  if (!asked) return;
  setPlayerNotice('');
  els.playerPrompt.textContent = "Who's playing next? Enter your name to start a new game.";
  focusWhenReady(els.username);
}

const EVENT_PAGE_SIZE = 8;
let events: readonly GameEvent[] = [];
let eventPageIndex = 0;

async function loadEvents() {
  if (!sessionId) return;
  const id = sessionId;
  els.eventStatus.textContent = 'Loading…';
  try {
    const loaded = await api.events(id);
    if (id !== sessionId) return;
    events = loaded;
    // Open on the latest page, where the newest actions are.
    eventPageIndex = Math.max(0, Math.ceil(events.length / EVENT_PAGE_SIZE) - 1);
    renderEventPage();
    els.eventStatus.textContent = `${events.length} event${events.length === 1 ? '' : 's'} recorded.`;
  } catch (error) {
    els.eventStatus.textContent = error instanceof ApiError ? error.message : 'Could not load the event log.';
  }
}

function renderEventPage() {
  const pages = Math.max(1, Math.ceil(events.length / EVENT_PAGE_SIZE));
  eventPageIndex = Math.min(Math.max(0, eventPageIndex), pages - 1);
  const first = eventPageIndex * EVENT_PAGE_SIZE;
  els.eventList.replaceChildren(
    ...events.slice(first, first + EVENT_PAGE_SIZE).map((e) => {
      const li = document.createElement('li');
      li.textContent = describeEvent(e);
      return li;
    }),
  );
  els.eventPager.hidden = pages <= 1;
  els.eventPrev.disabled = eventPageIndex === 0;
  els.eventNext.disabled = eventPageIndex >= pages - 1;
  els.eventPage.textContent = `Page ${eventPageIndex + 1} of ${pages}`;
}

function openEventLog() {
  if (!els.eventLog.open) els.eventLog.showModal();
  void loadEvents();
}

// ---------------------------------------------------------------------------
// Panels: all three side by side on wide screens, tabs on small ones
// ---------------------------------------------------------------------------

/** Must match the breakpoint in styles.css where the tab bar appears. */
const TABS_QUERY = window.matchMedia('(max-width: 700px)');
const tabs = Array.from(els.panelTabs.querySelectorAll<HTMLButtonElement>('[role="tab"]'));

function panelOf(tab: HTMLButtonElement): HTMLElement {
  return $(tab.dataset.panel!);
}

/** Shows one panel in tab mode. On wide screens all panels stay visible; only the selection is remembered. */
function selectTab(tab: HTMLButtonElement, focus = false) {
  for (const other of tabs) {
    const selected = other === tab;
    other.setAttribute('aria-selected', String(selected));
    other.tabIndex = selected ? 0 : -1;
    panelOf(other).classList.toggle('is-active', selected);
  }
  if (focus) tab.focus();
  if (tab.id === 'tab-history') fitHistoryPage();
}

function showPanel(id: 'panel-play' | 'panel-hints' | 'panel-history') {
  const tab = tabs.find((t) => t.dataset.panel === id);
  if (tab) selectTab(tab);
}

/** Tab semantics only make sense while the tab bar is shown. */
function applyLayoutMode() {
  const tabbed = TABS_QUERY.matches;
  for (const tab of tabs) {
    const panel = panelOf(tab);
    if (tabbed) {
      panel.setAttribute('role', 'tabpanel');
      panel.setAttribute('aria-labelledby', tab.id);
    } else {
      panel.removeAttribute('role');
      panel.removeAttribute('aria-labelledby');
    }
  }
  fitHistoryPage();
}

for (const tab of tabs) {
  tab.addEventListener('click', () => selectTab(tab));
  tab.addEventListener('keydown', (event) => {
    const i = tabs.indexOf(tab);
    const next =
      event.key === 'ArrowRight' ? tabs[(i + 1) % tabs.length]
      : event.key === 'ArrowLeft' ? tabs[(i - 1 + tabs.length) % tabs.length]
      : event.key === 'Home' ? tabs[0]
      : event.key === 'End' ? tabs[tabs.length - 1]
      : undefined;
    if (!next) return;
    event.preventDefault();
    selectTab(next, true);
  });
}
TABS_QUERY.addEventListener('change', applyLayoutMode);
// Refit the history page whenever its panel changes size (window resize, rotation, font zoom).
new ResizeObserver(() => fitHistoryPage()).observe(els.historyPanel);

// ---------------------------------------------------------------------------
// Startup
// ---------------------------------------------------------------------------

function loadConfig() {
  els.loading.hidden = false;
  els.loading.textContent = 'Loading game settings…';
  return run(
    () => api.getConfig(),
    (cfg) => {
      config = cfg;
      buildHintButtons(cfg);
      describeRules(cfg);
      restorePlayerAndHistory();
      // Browsers can refill form fields after a reload; with no player remembered
      // for this tab, the name box must start empty for the next person.
      if (!player) els.username.value = '';
      const saved = restoreStored();
      // Deferred: this callback runs while the config request still holds `busy`.
      if (saved) queueMicrotask(() => void resume(saved.id, saved.state));
      else {
        renderWelcome();
        promptForNextPlayer();
      }
    },
    () => void loadConfig(),
  ).then(() => {
    if (!config) {
      els.loading.textContent = 'The game could not start yet.';
      updateControls();
    }
  });
}

/** Reloads a saved round. A failed reload keeps the last confirmed state visible. */
function resume(id: string, cached: PublicView | null) {
  sessionId = id;
  if (cached) {
    renderView(cached);
    const d = describeView(cached);
    setFeedback(d.text, d.tone);
  } else {
    els.loading.hidden = false;
    els.loading.textContent = 'Reconnecting to your round…';
  }
  return run(
    () => api.getGame(id),
    ({ status, envelope }) => {
      if (envelope.accepted && envelope.state) {
        confirm(envelope);
        const d = describeView(envelope.state);
        setFeedback(d.text, d.tone);
        return;
      }
      if (status === 404) {
        sessionId = null;
        store(null, null);
        renderWelcome();
        showBanner('Your previous round could not be found, so a new one is needed.');
        return;
      }
      showBanner(envelope.message || 'Could not reload your round.', () => void resume(id, cached));
    },
    () => void resume(id, view ?? cached),
  );
}

els.playerForm.addEventListener('submit', (event) => {
  event.preventDefault();
  void startGame();
});
els.viewHistory.addEventListener('click', () => void viewHistory());
els.suggest.addEventListener('click', () => void suggestNextGuess());
els.playAgain.addEventListener('click', () => void playAgain());
els.newGame.addEventListener('click', () => newGame());
els.form.addEventListener('submit', (event) => {
  event.preventDefault();
  void submitGuess();
});
els.eventOpen.addEventListener('click', () => openEventLog());
els.eventClose.addEventListener('click', () => els.eventLog.close());
els.eventRefresh.addEventListener('click', () => void loadEvents());
els.eventPrev.addEventListener('click', () => {
  eventPageIndex--;
  renderEventPage();
});
els.eventNext.addEventListener('click', () => {
  eventPageIndex++;
  renderEventPage();
});
els.historyNewer.addEventListener('click', () => changeHistoryPage(-1));
els.historyOlder.addEventListener('click', () => changeHistoryPage(1));
// The header's Game History link: on small screens it switches to the History tab.
els.historyLink.addEventListener('click', () => {
  showPanel('panel-history');
  queueMicrotask(() => els.myHistory.focus());
});

applyLayoutMode();
updateControls();
void loadConfig();
