// The app's brain. It owns what the player is doing (who they are, the round
// in progress, their history) and every conversation with the server, but it
// never touches the page: screens read `getState()`, subscribe to changes and
// call the methods below. That keeps the rules for busy/stale requests, saving,
// banners and scoring in one place that can be tested without a browser.
//
// The server is the source of truth. The controller never works out whether a
// guess was right; it shows what the server says and keeps the last confirmed
// round on screen when a request fails.

import type { FinishedView, GameConfig, GameEvent, HintType, Player, PlayerHistory, PublicView } from '../../shared/models.js';
import { type ScoreBreakdown, scoreFinishedView } from '../../shared/points.js';
import { guessKind } from '../../shared/rules.js';
import { suggestionFits } from '../../shared/suggestion.js';
import { validateUsername } from '../../shared/username.js';
import { type ApiClient, ApiError, type EnvelopeResult, parsePlayer, parseView } from '../api.js';
import {
  duplicateReaction,
  guessReaction,
  invalidReaction,
  lossReaction,
  type Random,
  type Reaction,
  resumeReaction,
  startReaction,
  winReaction,
} from '../game/reactions.js';
import { type AvatarId, avatarForName, loadLastPlayer, rememberPlayer } from './profile.js';
import { type KeyValueStore, readJson, writeJson } from './storage.js';

export const KEY_SESSION_ID = 'numberQuest.sessionId';
export const KEY_LAST_STATE = 'numberQuest.lastState';
export const KEY_PLAYER = 'numberQuest.player';

/** A banner's optional reference, spread into the banner object. */
const refOf = (id?: string): { reference?: string } => (id ? { reference: id } : {});

export type BannerKind = 'error' | 'offline' | 'info';

export interface Banner {
  readonly kind: BannerKind;
  readonly message: string;
  /** The server's request ID, when the banner comes from a server answer. */
  readonly reference?: string;
  readonly retry?: () => void;
}

export type HistoryState =
  | { readonly status: 'idle'; readonly data: null }
  | { readonly status: 'loading'; readonly data: PlayerHistory | null }
  | { readonly status: 'ready'; readonly data: PlayerHistory }
  | { readonly status: 'error'; readonly data: PlayerHistory | null; readonly message: string };

export type SuggestionState =
  | { readonly status: 'none' }
  | { readonly status: 'pending' }
  | { readonly status: 'ready'; readonly value: number; readonly source: 'service' | 'fallback' }
  | { readonly status: 'unavailable' };

/** What the player earned, kept for the end-of-round screen. */
export interface RoundResult {
  readonly score: ScoreBreakdown;
  /** Wins in a row including this round, once the history has been reloaded. */
  readonly streak: number | null;
  /** True when this tab just finished the round (so it may celebrate); false for one found already over. */
  readonly fresh: boolean;
}

export interface RoundState {
  readonly sessionId: string;
  readonly view: PublicView;
  readonly reaction: Reaction | null;
  readonly suggestion: SuggestionState;
  readonly result: RoundResult | null;
  /** Counts accepted actions, so screens can tell "something new happened" from a plain redraw. */
  readonly revision: number;
}

export interface AppState {
  readonly boot: 'loading' | 'ready' | 'failed';
  readonly bootMessage: string;
  readonly config: GameConfig | null;
  readonly player: Player | null;
  readonly avatar: AvatarId;
  /** The server knew this name already when it was entered. */
  readonly returning: boolean;
  readonly history: HistoryState;
  readonly round: RoundState | null;
  readonly busy: boolean;
  readonly banner: Banner | null;
  readonly online: boolean;
}

export type SignInResult =
  | { readonly ok: true; readonly player: Player; readonly returning: boolean }
  | { readonly ok: false; readonly message: string };

/**
 * A screen's way of carrying on after the banner's Retry button has repeated a
 * failed request. Without it Retry would only repeat the request and the screen
 * that asked for it would never find out that it succeeded.
 */
export interface RetryHooks<T> {
  readonly afterRetry?: (result: T) => void;
}

export interface ControllerDeps {
  readonly api: ApiClient;
  /** Long-lived: last name, avatar. */
  readonly local: KeyValueStore;
  /** Per tab: who is signed in and which round is open. */
  readonly session: KeyValueStore;
  readonly rng?: Random;
}

export const MESSAGES = {
  roundMissing: 'Your previous round could not be found, so a new one is needed.',
  /** The server's database no longer has this player, so the only way on is to enter the name again. */
  playerMissing: 'That player could not be found. Enter your name again.',
  offline: "You're offline. Your round is safe on screen. Reconnect to keep playing.",
  /** The same news when there is no round on screen to be safe. */
  offlineNoRound: "You're offline. Reconnect to keep playing.",
  roundOverElsewhere: 'That round has already finished.',
} as const;

function isFinished(view: PublicView): view is FinishedView {
  return view.status !== 'playing';
}

export function sameView(a: PublicView, b: PublicView): boolean {
  return (
    a.status === b.status &&
    a.attemptsRemaining === b.attemptsRemaining &&
    a.guesses.length === b.guesses.length &&
    a.hints.length === b.hints.length &&
    a.interval.low === b.interval.low &&
    a.interval.high === b.interval.high
  );
}

export class GameController {
  private state: AppState;
  private readonly listeners = new Set<(state: AppState) => void>();
  /** Incremented per request; an answer for an older token is dropped as stale. */
  private requestToken = 0;
  private historyToken = 0;
  private suggestionToken = 0;
  private readonly rng: Random;

  constructor(private readonly deps: ControllerDeps) {
    this.rng = deps.rng ?? Math.random;
    const saved = parsePlayer(readJson(deps.session, KEY_PLAYER));
    const last = loadLastPlayer(deps.local);
    this.state = {
      boot: 'loading',
      bootMessage: 'Loading game settings…',
      config: null,
      player: saved,
      avatar: saved ? (avatarForName(deps.local, saved.username) ?? 'default') : (last?.avatar ?? 'default'),
      returning: false,
      history: { status: 'idle', data: null },
      round: null,
      busy: false,
      banner: null,
      online: true,
    };
  }

  // --- state plumbing ------------------------------------------------------

  getState(): AppState {
    return this.state;
  }

  subscribe(listener: (state: AppState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private set(patch: Partial<AppState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener(this.state);
  }

  private setRound(patch: Partial<RoundState> | null): void {
    if (patch === null) return this.set({ round: null });
    const current = this.state.round;
    if (!current) return;
    this.set({ round: { ...current, ...patch } });
  }

  /** The name and avatar the welcome form should start with. */
  lastPlayer(): { name: string; avatar: AvatarId } {
    const last = loadLastPlayer(this.deps.local);
    return { name: this.state.player?.username ?? last?.name ?? '', avatar: this.state.avatar };
  }

  /** What each avatar this browser used with a name was, for pre-selecting it while typing. */
  avatarFor(name: string): AvatarId | null {
    return avatarForName(this.deps.local, name);
  }

  dismissBanner(): void {
    this.set({ banner: null });
  }

  /**
   * Runs one request. Only one runs at a time (a second call while busy is
   * ignored). A failed request leaves the last confirmed state on screen and
   * offers a retry; an answer that arrives after a newer request, a logout or
   * a restart is dropped.
   */
  private async run<T>(
    work: () => Promise<T>,
    onResult: (value: T) => void,
    options: { retry?: () => void; onError?: (error: unknown) => boolean } = {},
  ): Promise<boolean> {
    if (this.state.busy) return false;
    const token = ++this.requestToken;
    this.set({ busy: true });
    try {
      const value = await work();
      if (token !== this.requestToken) return false;
      // A request that got through proves the connection works, whatever the browser's online flag says.
      this.set({ banner: null, online: true });
      onResult(value);
      return true;
    } catch (error) {
      if (token !== this.requestToken) return false;
      if (options.onError?.(error)) return false;
      const message = error instanceof ApiError ? error.message : 'Something unexpected went wrong.';
      this.set({
        banner: {
          kind: 'error',
          message: this.state.round ? `${message} Your round is safe on screen.` : message,
          ...(error instanceof ApiError && error.requestId ? { reference: error.requestId } : {}),
          ...(options.retry ? { retry: options.retry } : {}),
        },
      });
      return false;
    } finally {
      if (token === this.requestToken) this.set({ busy: false });
    }
  }

  // --- start-up --------------------------------------------------------------

  /** Loads the game settings, then picks up a round left open in this tab. Safe to call again to retry. */
  async boot(): Promise<void> {
    this.set({ boot: 'loading', bootMessage: 'Loading game settings…', banner: null });
    try {
      const config = await this.deps.api.getConfig();
      this.set({ config, boot: 'ready' });
    } catch (error) {
      const message = error instanceof ApiError ? error.message : 'The game could not start yet.';
      this.set({ boot: 'failed', bootMessage: message });
      return;
    }
    if (this.state.player) void this.loadHistory();
    await this.restoreRound();
  }

  /** Reopens the round saved by this tab. Anything finished or missing is forgotten. */
  async restoreRound(): Promise<'playing' | 'finished' | 'missing' | 'none' | 'error'> {
    const id = this.deps.session.get(KEY_SESSION_ID);
    if (!id) return 'none';
    if (!this.state.player) {
      this.forgetRound();
      return 'none';
    }
    const cached = parseView(readJson(this.deps.session, KEY_LAST_STATE));
    if (cached && cached.status === 'playing') {
      // Show what we last knew straight away; the server confirms it below.
      this.set({ round: this.freshRound(id, cached, resumeReaction(cached)) });
    }

    let outcome: 'playing' | 'finished' | 'missing' | 'none' | 'error' = 'error';
    await this.run(
      () => this.deps.api.getGame(id),
      ({ status, envelope }) => {
        if (envelope.accepted && envelope.state) {
          if (envelope.state.status === 'playing') {
            // The words shown straight away came from the saved copy of the round; keep them only if
            // the server agrees with that copy (another tab may have played on since).
            const shown = this.state.round?.sessionId === id ? this.state.round : null;
            const keepReaction = shown && sameView(shown.view, envelope.state) ? shown.reaction : null;
            this.set({ round: this.freshRound(id, envelope.state, keepReaction ?? resumeReaction(envelope.state)) });
            this.persistRound();
            outcome = 'playing';
          } else {
            this.forgetRound();
            outcome = 'finished';
          }
          return;
        }
        if (status === 404 || envelope.code === 'SESSION_NOT_FOUND') {
          this.forgetRound();
          outcome = 'missing';
          return;
        }
        this.set({ banner: { kind: 'error', message: envelope.message || 'Could not reload your round.', ...refOf(envelope.requestId), retry: () => void this.restoreRound() } });
      },
      { retry: () => void this.restoreRound() },
    );
    return outcome;
  }

  private freshRound(sessionId: string, view: PublicView, reaction: Reaction | null): RoundState {
    return { sessionId, view, reaction, suggestion: { status: 'none' }, result: null, revision: 0 };
  }

  private persistRound(): void {
    const round = this.state.round;
    if (!round || round.view.status !== 'playing') return this.clearPersistedRound();
    this.deps.session.set(KEY_SESSION_ID, round.sessionId);
    writeJson(this.deps.session, KEY_LAST_STATE, round.view);
  }

  private clearPersistedRound(): void {
    this.deps.session.remove(KEY_SESSION_ID);
    this.deps.session.remove(KEY_LAST_STATE);
  }

  /** Drops the round from memory and storage without telling the server (rounds are never deleted there). */
  private forgetRound(): void {
    this.suggestionToken++;
    this.clearPersistedRound();
    this.set({ round: null });
  }

  /**
   * Leaving the play screen: the unfinished round is not saved anywhere, and nothing still on its way for it may
   * come back later (a "Play again" answer would otherwise open a round on Home). A failure message about that
   * round ("Your round is safe on screen", with a Retry that no longer has a round to retry) goes with it.
   */
  abandonRound(): void {
    this.requestToken++;
    this.suggestionToken++;
    this.clearPersistedRound();
    const banner = this.state.banner;
    this.set({ round: null, busy: false, banner: banner?.kind === 'error' ? null : banner });
  }

  // --- players ---------------------------------------------------------------

  /**
   * Finds or creates the player for this name. Validation problems come back as a message, not a throw.
   * If the request fails and the player presses Retry on the banner, `hooks.afterRetry` gets the result of
   * the repeated request, so the welcome screen can go on to the countdown just as it does the first time.
   */
  async signIn(rawName: string, avatar: AvatarId, hooks: RetryHooks<SignInResult> = {}): Promise<SignInResult> {
    const checked = validateUsername(rawName);
    if (!checked.ok) return { ok: false, message: checked.message };
    if (this.state.busy) return { ok: false, message: 'One moment, the last request is still running.' };

    let result: SignInResult = { ok: false, message: 'Could not sign in. Please try again.' };
    await this.run(
      () => this.deps.api.enterPlayer(checked.username),
      (entered) => {
        if (!entered.ok) {
          result = { ok: false, message: entered.message };
          return;
        }
        const { player, returning } = entered;
        // A new sign-in always starts clean: any round left open is dropped.
        this.forgetRound();
        this.deps.session.set(KEY_PLAYER, JSON.stringify(player));
        rememberPlayer(this.deps.local, player.username, avatar);
        this.set({ player, avatar, returning, history: { status: 'idle', data: null } });
        void this.loadHistory();
        result = { ok: true, player, returning };
      },
      {
        retry: () => void this.signIn(rawName, avatar, hooks).then((again) => hooks.afterRetry?.(again)),
        onError: (error) => {
          result = { ok: false, message: error instanceof ApiError ? error.message : 'Something unexpected went wrong.' };
          return false; // still show the banner with Retry
        },
      },
    );
    return result;
  }

  /**
   * Loads the player's history. It runs outside `run()` on purpose: history is
   * secondary, so it never blocks the game and its errors stay with the history.
   */
  async loadHistory(): Promise<void> {
    const player = this.state.player;
    if (!player) return;
    const token = ++this.historyToken;
    this.set({ history: { status: 'loading', data: this.state.history.data } });
    try {
      const data = await this.deps.api.history(player.id);
      if (token !== this.historyToken || this.state.player?.id !== player.id) return;
      this.set({ history: { status: 'ready', data } });
      this.attachStreak(data);
    } catch (error) {
      if (token !== this.historyToken) return;
      if (error instanceof ApiError && error.code === 'PLAYER_NOT_FOUND') return this.playerGone(error.requestId);
      const message = error instanceof ApiError ? error.message : 'Could not load your game history.';
      this.set({ history: { status: 'error', data: this.state.history.data, message } });
    }
  }

  /** Once history is fresh, the streak for the round that just ended can be shown. */
  private attachStreak(history: PlayerHistory): void {
    const round = this.state.round;
    if (!round?.result || round.result.streak !== null) return;
    this.setRound({ result: { ...round.result, streak: history.stats.currentStreak } });
  }

  /** Signs out: forgets the player, the round and the history. The last name stays for the welcome form. */
  logout(): void {
    this.requestToken++; // anything still in flight is stale now
    this.historyToken++;
    this.suggestionToken++;
    this.clearPersistedRound();
    this.deps.session.remove(KEY_PLAYER);
    this.set({
      player: null,
      avatar: loadLastPlayer(this.deps.local)?.avatar ?? 'default',
      returning: false,
      history: { status: 'idle', data: null },
      round: null,
      busy: false,
      banner: null,
    });
  }

  /**
   * The server answered "no such player": its database was replaced while this tab stayed open. Trying again
   * cannot help, so the player is signed out and asked for the name again (the last name fills the form).
   */
  private playerGone(reference?: string): void {
    this.logout();
    this.set({ banner: { kind: 'info', message: MESSAGES.playerMissing, ...refOf(reference) } });
  }

  // --- rounds ----------------------------------------------------------------

  /**
   * Starts a new round for the signed-in player. Resolves true once there is a round to play.
   * `hooks.afterRetry` gets the answer when the banner's Retry button repeats a failed start, so the
   * Home screen can take the player to the board then too.
   */
  async startRound(hooks: RetryHooks<boolean> = {}): Promise<boolean> {
    const player = this.state.player;
    if (!player) return false;
    if (this.state.busy) return false;
    const again = () => void this.startRound(hooks).then((started) => hooks.afterRetry?.(started));
    let started = false;
    await this.run(
      () => this.deps.api.startGame(player.id),
      ({ envelope }) => {
        if (!envelope.accepted || !envelope.state || !envelope.sessionId) {
          if (envelope.code === 'PLAYER_NOT_FOUND') return this.playerGone(envelope.requestId);
          this.set({ banner: { kind: 'error', message: envelope.message || 'Could not start a round.', ...refOf(envelope.requestId), retry: again } });
          return;
        }
        this.openRound(envelope.sessionId, envelope.state);
        started = true;
      },
      { retry: again },
    );
    return started;
  }

  private openRound(sessionId: string, view: PublicView): void {
    this.suggestionToken++;
    this.set({ round: this.freshRound(sessionId, view, startReaction(view)) });
    this.persistRound();
  }

  /** "Play again" for the same player. If the old round is gone, a fresh one is started instead. */
  async playAgain(): Promise<boolean> {
    const player = this.state.player;
    const round = this.state.round;
    if (!player || this.state.busy) return false;
    let started = false;
    await this.run(
      async () => {
        if (!round) return this.deps.api.startGame(player.id);
        const restarted = await this.deps.api.restart(round.sessionId);
        return restarted.status === 404 ? this.deps.api.startGame(player.id) : restarted;
      },
      ({ envelope }) => {
        if (!envelope.accepted || !envelope.state || !envelope.sessionId) {
          if (envelope.code === 'PLAYER_NOT_FOUND') return this.playerGone(envelope.requestId);
          this.set({ banner: { kind: 'error', message: envelope.message || 'Could not start a new round.', ...refOf(envelope.requestId), retry: () => void this.playAgain() } });
          return;
        }
        this.openRound(envelope.sessionId, envelope.state);
        started = true;
      },
      { retry: () => void this.playAgain() },
    );
    return started;
  }

  /** Sends one guess. The screen reads the result from the state; the return value says whether it was accepted. */
  async submitGuess(value: number): Promise<'accepted' | 'rejected' | 'failed' | 'ignored'> {
    const round = this.state.round;
    if (!round || round.view.status !== 'playing' || this.state.busy) return 'ignored';
    const id = round.sessionId;
    let outcome: 'accepted' | 'rejected' | 'failed' | 'ignored' = 'failed';

    await this.run(
      () => this.deps.api.guess(id, String(value)),
      ({ envelope }) => {
        const current = this.state.round;
        if (!current || current.sessionId !== id) {
          outcome = 'ignored';
          return;
        }
        if (envelope.state) this.applyView(id, envelope.state, envelope, value);
        else this.handleNoState(envelope);
        outcome = envelope.accepted ? 'accepted' : 'rejected';
      },
      { retry: () => void this.submitGuess(value) },
    );
    return this.settledOutcome(outcome, id);
  }

  /** A hint costs nothing. The result arrives inside the round's view. */
  async useHint(type: HintType): Promise<'accepted' | 'rejected' | 'failed' | 'ignored'> {
    const round = this.state.round;
    if (!round || round.view.status !== 'playing' || this.state.busy) return 'ignored';
    const id = round.sessionId;
    let outcome: 'accepted' | 'rejected' | 'failed' | 'ignored' = 'failed';

    await this.run(
      () => this.deps.api.hint(id, type),
      ({ envelope }) => {
        const current = this.state.round;
        if (!current || current.sessionId !== id) {
          outcome = 'ignored';
          return;
        }
        if (envelope.state) {
          // Keep the last reaction: a hint does not answer a guess.
          this.applyView(id, envelope.state, envelope, null);
        } else this.handleNoState(envelope);
        outcome = envelope.accepted ? 'accepted' : 'rejected';
      },
      { retry: () => void this.useHint(type) },
    );
    return this.settledOutcome(outcome, id);
  }

  /**
   * A request whose answer was dropped because the round was left (abandoned, replaced or signed out) while it was
   * out did not fail: there is nothing left to retry, so the screens are told it was ignored.
   */
  private settledOutcome<T extends string>(outcome: T | 'failed', id: string): T | 'failed' | 'ignored' {
    return outcome === 'failed' && this.state.round?.sessionId !== id ? 'ignored' : outcome;
  }

  /**
   * Takes a view from the server as the new confirmed state and works out the
   * reaction. `attempted` is the number just guessed (null for a hint).
   */
  private applyView(id: string, view: PublicView, envelope: EnvelopeResult['envelope'], attempted: number | null): void {
    const round = this.state.round;
    if (!round || round.sessionId !== id) return;
    this.suggestionToken++;
    const previousHeadline = round.reaction?.headline;
    const grew = view.guesses.length > round.view.guesses.length;
    let reaction = round.reaction;
    let result = round.result;

    if (attempted !== null) {
      if (!envelope.accepted) {
        reaction =
          envelope.code === 'DUPLICATE_GUESS'
            ? duplicateReaction(view, attempted)
            : invalidReaction(view, envelope.code ?? '', envelope.message);
      } else if (grew) {
        const record = view.guesses[view.guesses.length - 1];
        if (record) {
          if (isFinished(view)) {
            reaction = view.status === 'won' ? winReaction(view, this.rng) : lossReaction(view);
            result = { score: scoreFinishedView(view, this.state.config ?? undefined), streak: null, fresh: true };
          } else reaction = guessReaction(view, record, this.rng, previousHeadline);
        }
      }
    } else if (grew && !isFinished(view)) {
      // Another tab played on: the words on screen belong to an older guess, so describe the newest one.
      reaction = resumeReaction(view);
    }

    // The game may already be over (another tab finished it): show the result without celebrating.
    if (isFinished(view) && !result) {
      result = { score: scoreFinishedView(view, this.state.config ?? undefined), streak: null, fresh: false };
      reaction = view.status === 'won' ? winReaction(view, this.rng) : lossReaction(view);
    }

    const revision = grew || view.hints.length > round.view.hints.length || isFinished(view) !== isFinished(round.view)
      ? round.revision + 1
      : round.revision;
    this.set({
      round: { ...round, view, reaction, result, revision, suggestion: { status: 'none' } },
    });
    if (isFinished(view)) {
      this.clearPersistedRound();
      if (round.view.status === 'playing') void this.loadHistory(); // the finished game is stored now
    } else this.persistRound();
  }

  /** The server refused without sending a round: either it lost ours, or the request was malformed. */
  private handleNoState(envelope: EnvelopeResult['envelope']): void {
    if (envelope.code === 'SESSION_NOT_FOUND') {
      this.forgetRound();
      this.set({ banner: { kind: 'info', message: MESSAGES.roundMissing, ...refOf(envelope.requestId) } });
    } else if (envelope.code === 'PLAYER_NOT_FOUND') {
      this.playerGone(envelope.requestId); // the round's last guess could not be recorded: its player is gone
    } else {
      this.set({ banner: { kind: 'error', message: envelope.message || 'That did not work. Please try again.', ...refOf(envelope.requestId) } });
    }
  }

  /**
   * Asks the server for an idea for the next guess. Not a game action: it never
   * costs a life, never changes the round, and a failure only shows a short note.
   */
  async suggest(): Promise<void> {
    const round = this.state.round;
    if (!round || round.view.status !== 'playing' || this.state.busy || round.suggestion.status === 'pending') return;
    const id = round.sessionId;
    const token = ++this.suggestionToken;
    this.setRound({ suggestion: { status: 'pending' } });

    const outcome = await this.deps.api.suggestion(id);

    // The game moved on while waiting (a guess, a restart, a new round): drop the answer.
    const current = this.state.round;
    if (token !== this.suggestionToken || !current || current.sessionId !== id) return;
    if (outcome.ok && suggestionFits(current.view, outcome.suggestion.value) && outcome.suggestion.guessCount === current.view.guesses.length) {
      this.setRound({ suggestion: { status: 'ready', value: outcome.suggestion.value, source: outcome.suggestion.source } });
    } else {
      this.setRound({ suggestion: { status: 'unavailable' } });
    }
  }

  clearSuggestion(): void {
    if (this.state.round && this.state.round.suggestion.status !== 'none') {
      this.suggestionToken++;
      this.setRound({ suggestion: { status: 'none' } });
    }
  }

  /** Two tabs, or a tab that slept: ask the server what the round looks like now. */
  async resync(): Promise<'updated' | 'same' | 'failed' | 'ignored'> {
    const round = this.state.round;
    if (!round || this.state.busy || !this.state.online) return 'ignored';
    const id = round.sessionId;
    const token = this.requestToken; // a request that starts (and finishes) meanwhile makes this answer old
    try {
      const { envelope, status } = await this.deps.api.getGame(id);
      const current = this.state.round;
      if (!current || current.sessionId !== id || this.state.busy || token !== this.requestToken) return 'ignored';
      if (envelope.accepted && envelope.state) {
        if (sameView(current.view, envelope.state)) return 'same';
        this.applyView(id, envelope.state, envelope, null);
        return 'updated';
      }
      if (status === 404) this.handleNoState(envelope);
      return 'failed';
    } catch {
      return 'failed'; // best effort: the round on screen stays as it is
    }
  }

  setOnline(online: boolean): void {
    if (online === this.state.online) return;
    if (online) {
      this.set({ online: true, banner: this.state.banner?.kind === 'offline' ? null : this.state.banner });
      void this.resync();
      if (this.state.player && this.state.history.status === 'error') void this.loadHistory();
    } else {
      this.set({ online: false, banner: { kind: 'offline', message: this.state.round ? MESSAGES.offline : MESSAGES.offlineNoRound } });
    }
  }

  /** True while a round with at least one guess is open, i.e. leaving would throw progress away. */
  hasProgress(): boolean {
    const round = this.state.round;
    return !!round && round.view.status === 'playing' && round.view.guesses.length > 0;
  }

  /** The server's log of this round (for the "Round log" dialog). Read-only: never changes the round. */
  async loadEvents(): Promise<readonly GameEvent[]> {
    const round = this.state.round;
    if (!round) return [];
    return this.deps.api.events(round.sessionId);
  }
}
