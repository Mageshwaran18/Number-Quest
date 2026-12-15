// Unit tests for the browser game controller (src/client/core/controller.ts).
//
// The controller owns what the player is doing and every conversation with the
// server, so it is driven here through a hand-written fake ApiClient. The fake
// keeps real Rounds and answers with applyGuess / applyHint / toPublicView, so
// the views the controller receives are realistic. Every method is a vi.fn(),
// which lets a test swap one answer for a deferred promise and decide exactly
// when it arrives (busy, stale and ordering rules all depend on timing).
//
// There is no DOM and there are no timers: every wait is a promise, so no fake
// timers are needed and flush() only drains microtasks.
//
// Expected values are written by hand from the rules:
//   win  = 50 + 20 x lives left + 10 x unused hints - 10 x missed clues (at least 10)
//   loss = 5
// Secret 14 is used for most rounds. Against it, 10 is "too low" (not close),
// 12 is too low and close (within 3), 20 is "too high", and once 10 has been
// tried the range left is 11-30, so 5 is then a missed clue against 10.

import { describe, expect, it, type Mock, vi } from 'vitest';
import {
  type ApiClient,
  ApiError,
  type EnvelopeResult,
  type PlayerResult,
  type SuggestionOutcome,
} from '../../src/client/api.js';
import {
  type AppState,
  GameController,
  KEY_LAST_STATE,
  KEY_PLAYER,
  KEY_SESSION_ID,
  MESSAGES,
  type RoundState,
  sameView,
} from '../../src/client/core/controller.js';
import { KEY_AVATARS, KEY_LAST_PLAYER } from '../../src/client/core/profile.js';
import { resumeReaction } from '../../src/client/game/reactions.js';
import { createMemoryStore, type KeyValueStore } from '../../src/client/core/storage.js';
import type {
  ApiErrorCode,
  Decision,
  GameConfig,
  HintType,
  Player,
  PlayerHistory,
  PublicView,
  Round,
} from '../../src/shared/models.js';
import { applyGuess, applyHint, createRound, DEFAULT_CONFIG, toPublicView } from '../../src/shared/rules.js';
import { cases, show } from './cases.js';

// ---------------------------------------------------------------------------
// Test doubles and helpers
// ---------------------------------------------------------------------------

const CREATED_AT = '2026-01-01T00:00:00.000Z';
const NETWORK_MESSAGE = 'Could not reach the game server. Check your connection and try again.';
const HISTORY_MESSAGE = 'Could not load your game history (HTTP 500).';
const ROUND_IS_SAFE = ' Your round is safe on screen.';

function playerFor(username: string): Player {
  return { id: `p-${username.toLowerCase()}`, username, createdAt: CREATED_AT };
}

const ALICE = playerFor('Alice');
const BOB = playerFor('Bob');

const networkError = () => new ApiError('network', NETWORK_MESSAGE);

interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T): void;
  reject(reason: unknown): void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Lets every promise already in flight settle. Nothing here uses timers, so microtasks are enough. */
async function flush(): Promise<void> {
  for (let i = 0; i < 50; i++) await Promise.resolve();
}

interface Stats {
  totalPoints: number;
  currentStreak: number;
  bestStreak: number;
}

function historyFor(player: Player, stats: Stats): PlayerHistory {
  return { player, stats: { gamesPlayed: 0, wins: 0, losses: 0, winPercentage: null, ...stats }, games: [] };
}

/** The server's answer when a session id is unknown: 404 with no round attached. */
const SESSION_GONE: EnvelopeResult = {
  status: 404,
  envelope: {
    accepted: false,
    sessionId: null,
    state: null,
    message: 'That game session does not exist. Start a new game.',
    code: 'SESSION_NOT_FOUND',
  },
};

/** A refusal that carries no round, like the server's 400 for a malformed request. */
function refusal(status: number, message: string, code: ApiErrorCode): EnvelopeResult {
  return { status, envelope: { accepted: false, sessionId: null, state: null, message, code } };
}

/** Applies guesses in order and fails loudly if any is rejected. */
function play(round: Round, ...guesses: number[]): Round {
  return guesses.reduce((current, guess) => {
    const decision = applyGuess(current, guess);
    if (!decision.accepted) throw new Error(`setup: guess ${guess} was rejected: ${decision.code}`);
    return decision.round;
  }, round);
}

type FakeApi = { [K in keyof ApiClient]: Mock<ApiClient[K]> };

interface Fake {
  readonly api: FakeApi;
  /** The server's private rounds, by session id. */
  readonly rounds: Map<string, Round>;
  /** What history() reports; change a field to change the next answer. */
  readonly stats: Stats;
  /**
   * What the default fake methods answer. A test that holds a request back with
   * a deferred promise calls these to build the answer at the moment it resolves.
   */
  readonly serve: {
    start(): EnvelopeResult;
    get(id: string): EnvelopeResult;
    guess(id: string, raw: string): EnvelopeResult;
    hint(id: string, type: HintType): EnvelopeResult;
    restart(id: string): EnvelopeResult;
  };
  /** Another tab plays on the server's copy of the round without this controller knowing. */
  playElsewhere(id: string, ...moves: ReadonlyArray<number | HintType>): void;
  /** The public view of a server-side round. */
  view(id: string): PublicView;
}

/**
 * `secrets` are used in order for the rounds the fake starts or restarts (14 once they run out).
 * `config` is what getConfig() announces and what every round it starts is played under.
 */
function createFake(secrets: readonly number[] = [14], config: GameConfig = DEFAULT_CONFIG): Fake {
  const rounds = new Map<string, Round>();
  const queue = [...secrets];
  const stats: Stats = { totalPoints: 0, currentStreak: 0, bestStreak: 0 };
  let counter = 0;

  const accepted = (id: string, round: Round, message: string): EnvelopeResult => ({
    status: 200,
    envelope: { accepted: true, sessionId: id, state: toPublicView(round), message },
  });

  const decide = (id: string, act: (round: Round) => Decision): EnvelopeResult => {
    const round = rounds.get(id);
    if (!round) return SESSION_GONE;
    const decision = act(round);
    if (decision.accepted) {
      rounds.set(id, decision.round);
      return accepted(id, decision.round, decision.message);
    }
    const conflict =
      decision.code === 'DUPLICATE_GUESS' || decision.code === 'GAME_OVER' || decision.code === 'HINT_ALREADY_USED';
    return {
      status: conflict ? 409 : 400,
      envelope: {
        accepted: false,
        sessionId: id,
        state: toPublicView(decision.round),
        message: decision.message,
        code: decision.code,
      },
    };
  };

  const open = (): EnvelopeResult => {
    counter += 1;
    const id = `session-${counter}`;
    const round = createRound(queue.shift() ?? 14, config);
    rounds.set(id, round);
    return accepted(id, round, 'New round started.');
  };

  const serve: Fake['serve'] = {
    start: open,
    get: (id) => {
      const round = rounds.get(id);
      return round ? accepted(id, round, '') : SESSION_GONE;
    },
    guess: (id, raw) => decide(id, (round) => applyGuess(round, raw)),
    hint: (id, type) => decide(id, (round) => applyHint(round, type)),
    restart: (id) => (rounds.has(id) ? open() : SESSION_GONE),
  };

  const api: FakeApi = {
    getConfig: vi.fn<ApiClient['getConfig']>(async () => config),
    enterPlayer: vi.fn<ApiClient['enterPlayer']>(async (username) => ({
      ok: true,
      player: playerFor(username),
      returning: false,
    })),
    findPlayer: vi.fn<ApiClient['findPlayer']>(async () => ({
      ok: false,
      code: 'PLAYER_NOT_FOUND',
      message: 'No player has that name.',
    })),
    history: vi.fn<ApiClient['history']>(async (playerId) => historyFor({ ...ALICE, id: playerId }, stats)),
    startGame: vi.fn<ApiClient['startGame']>(async () => serve.start()),
    getGame: vi.fn<ApiClient['getGame']>(async (id) => serve.get(id)),
    guess: vi.fn<ApiClient['guess']>(async (id, raw) => serve.guess(id, raw)),
    hint: vi.fn<ApiClient['hint']>(async (id, type) => serve.hint(id, type)),
    restart: vi.fn<ApiClient['restart']>(async (id) => serve.restart(id)),
    suggestion: vi.fn<ApiClient['suggestion']>(async () => ({ ok: false })),
    events: vi.fn<ApiClient['events']>(async () => []),
  };

  return {
    api,
    rounds,
    stats,
    serve,
    view(id) {
      const round = rounds.get(id);
      if (!round) throw new Error(`setup: no server round ${id}`);
      return toPublicView(round);
    },
    playElsewhere(id, ...moves) {
      const start = rounds.get(id);
      if (!start) throw new Error(`setup: no server round ${id}`);
      let round: Round = start;
      for (const move of moves) {
        const decision: Decision = typeof move === 'number' ? applyGuess(round, move) : applyHint(round, move);
        if (!decision.accepted) throw new Error(`setup: ${move} was rejected elsewhere: ${decision.code}`);
        round = decision.round;
      }
      rounds.set(id, round);
    },
  };
}

interface Harness {
  readonly controller: GameController;
  readonly fake: Fake;
  readonly api: FakeApi;
  readonly local: KeyValueStore;
  readonly session: KeyValueStore;
}

interface HarnessOptions {
  readonly secrets?: readonly number[];
  /** The game settings the fake announces (the standard ones by default). */
  readonly config?: GameConfig;
  /** The controller's random source: `() => 0` by default, `null` to leave it to the controller. */
  readonly rng?: (() => number) | null;
  /** Runs before the controller is built (it reads storage in its constructor). */
  readonly setup?: (context: { fake: Fake; local: KeyValueStore; session: KeyValueStore }) => void;
}

function harness(options: HarnessOptions = {}): Harness {
  const fake = createFake(options.secrets, options.config);
  const local = createMemoryStore();
  const session = createMemoryStore();
  options.setup?.({ fake, local, session });
  const rng = options.rng === null ? undefined : (options.rng ?? (() => 0));
  const controller = new GameController({ api: fake.api, local, session, rng });
  return { controller, fake, api: fake.api, local, session };
}

/** Booted and signed in as Alice with the fox avatar; her history has finished loading. */
async function signedIn(options: HarnessOptions = {}): Promise<Harness> {
  const h = harness(options);
  await h.controller.boot();
  const entered = await h.controller.signIn('Alice', 'fox');
  if (!entered.ok) throw new Error(`setup: sign-in failed: ${entered.message}`);
  await flush();
  return h;
}

/** Signed in with a fresh round open (secret 14 unless `secrets` says otherwise). */
async function playing(options: HarnessOptions = {}): Promise<Harness> {
  const h = await signedIn(options);
  if (!(await h.controller.startRound())) throw new Error('setup: could not start a round');
  return h;
}

const stateOf = (h: Harness): AppState => h.controller.getState();

function roundOf(h: Harness): RoundState {
  const round = h.controller.getState().round;
  if (!round) throw new Error('expected a round to be open');
  return round;
}

/** Plays guesses (numbers) and hints (names) in order and fails loudly if one is not accepted. */
async function perform(h: Harness, ...moves: ReadonlyArray<number | HintType>): Promise<void> {
  for (const move of moves) {
    const outcome = typeof move === 'number' ? await h.controller.submitGuess(move) : await h.controller.useHint(move);
    if (outcome !== 'accepted') throw new Error(`setup: ${move} was ${outcome}`);
  }
}

/** Presses the Retry button of the current banner and lets the retried request finish. */
async function pressRetry(h: Harness): Promise<void> {
  const retry = h.controller.getState().banner?.retry;
  if (!retry) throw new Error('expected a banner with a retry function');
  retry();
  await flush();
}

/** The round last written to session storage, as the next page load would read it. */
function savedView(session: KeyValueStore): unknown {
  const raw = session.get(KEY_LAST_STATE);
  return raw === null ? null : JSON.parse(raw);
}

const SAVED_ID = 'saved-session';

/**
 * A tab that was reloaded mid-round: Alice is signed in, one guess (10) has been
 * made on secret 14, and the round is saved in session storage and on the server.
 * `cached` overrides what is written under the last-state key.
 */
function reloadedTab(cached?: string): HarnessOptions {
  return {
    setup: ({ fake, session }) => {
      const round = play(createRound(14), 10);
      fake.rounds.set(SAVED_ID, round);
      session.set(KEY_PLAYER, JSON.stringify(ALICE));
      session.set(KEY_SESSION_ID, SAVED_ID);
      session.set(KEY_LAST_STATE, cached ?? JSON.stringify(toPublicView(round)));
    },
  };
}

// ---------------------------------------------------------------------------
// Construction and small accessors
// ---------------------------------------------------------------------------

describe('construction', () => {
  it('starts loading, signed out, online and idle', () => {
    const { controller } = harness();
    expect(controller.getState()).toEqual({
      boot: 'loading',
      bootMessage: 'Loading game settings\u2026',
      config: null,
      player: null,
      avatar: 'default',
      returning: false,
      history: { status: 'idle', data: null },
      round: null,
      busy: false,
      banner: null,
      online: true,
    });
  });

  it('does not talk to the server until it is asked to', () => {
    const { api } = harness();
    for (const [name, method] of Object.entries(api)) {
      expect(method, name).not.toHaveBeenCalled();
    }
  });

  it('picks up the player saved in this tab', () => {
    const { controller } = harness({ setup: ({ session }) => session.set(KEY_PLAYER, JSON.stringify(ALICE)) });
    expect(controller.getState().player).toEqual(ALICE);
  });

  cases<[string, string]>(
    [
      ['not JSON', 'not json'],
      ['an array', '[]'],
      ['null', 'null'],
      ['missing its id', JSON.stringify({ username: 'Alice', createdAt: CREATED_AT })],
      ['given a numeric id', JSON.stringify({ ...ALICE, id: 7 })],
    ],
    (label) => `ignores a saved player that is ${label}`,
    (_label, raw) => {
      const { controller } = harness({ setup: ({ session }) => session.set(KEY_PLAYER, raw) });
      expect(controller.getState().player).toBeNull();
    },
  );

  it('uses the avatar this browser remembers for the saved player', () => {
    const { controller } = harness({
      setup: ({ local, session }) => {
        session.set(KEY_PLAYER, JSON.stringify(ALICE));
        local.set(KEY_AVATARS, JSON.stringify({ alice: 'owl' }));
      },
    });
    expect(controller.getState().avatar).toBe('owl');
  });

  it('uses the default avatar for a saved player this browser has no avatar for', () => {
    const { controller } = harness({ setup: ({ session }) => session.set(KEY_PLAYER, JSON.stringify(ALICE)) });
    expect(controller.getState().avatar).toBe('default');
  });

  it('pre-selects the avatar of the last player when nobody is signed in', () => {
    const { controller } = harness({
      setup: ({ local }) => local.set(KEY_LAST_PLAYER, JSON.stringify({ name: 'Zed', avatar: 'robot' })),
    });
    expect(controller.getState()).toMatchObject({ player: null, avatar: 'robot' });
  });

  it('keeps the storage key names that saved rounds and players depend on', () => {
    expect(KEY_PLAYER).toBe('numberQuest.player');
    expect(KEY_SESSION_ID).toBe('numberQuest.sessionId');
    expect(KEY_LAST_STATE).toBe('numberQuest.lastState');
  });

  it('words its stock messages as the screens expect', () => {
    expect(MESSAGES.roundMissing).toBe('Your previous round could not be found, so a new one is needed.');
    expect(MESSAGES.offline).toBe("You're offline. Your round is safe on screen. Reconnect to keep playing.");
    expect(MESSAGES.offlineNoRound).toBe("You're offline. Reconnect to keep playing."); // there is no round to call safe
    expect(MESSAGES.roundOverElsewhere).toBe('That round has already finished.');
  });
});

describe('lastPlayer and avatarFor', () => {
  it('lastPlayer() is empty on a browser that has never been used', () => {
    expect(harness().controller.lastPlayer()).toEqual({ name: '', avatar: 'default' });
  });

  it('lastPlayer() gives back the name and avatar the browser remembers', () => {
    const { controller } = harness({
      setup: ({ local }) => local.set(KEY_LAST_PLAYER, JSON.stringify({ name: 'Zed', avatar: 'robot' })),
    });
    expect(controller.lastPlayer()).toEqual({ name: 'Zed', avatar: 'robot' });
  });

  it('lastPlayer() names the player signed in to this tab, even when another tab remembered someone else', () => {
    const { controller } = harness({
      setup: ({ local, session }) => {
        session.set(KEY_PLAYER, JSON.stringify(ALICE));
        local.set(KEY_LAST_PLAYER, JSON.stringify({ name: 'Zed', avatar: 'robot' }));
      },
    });
    expect(controller.lastPlayer().name).toBe('Alice');
  });

  it('lastPlayer() follows a sign-in', async () => {
    const h = harness();
    await h.controller.signIn('Alice', 'fox');
    expect(h.controller.lastPlayer()).toEqual({ name: 'Alice', avatar: 'fox' });
  });

  it('avatarFor() finds the avatar used with a name, whatever its letter case', () => {
    const { controller } = harness({
      setup: ({ local }) => local.set(KEY_AVATARS, JSON.stringify({ alice: 'cat' })),
    });
    expect(controller.avatarFor('Alice')).toBe('cat');
    expect(controller.avatarFor('ALICE')).toBe('cat');
  });

  it('avatarFor() is null for a name this browser has not seen', () => {
    expect(harness().controller.avatarFor('Nobody')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// boot
// ---------------------------------------------------------------------------

describe('boot', () => {
  it('goes from loading to ready and keeps the game settings', async () => {
    const h = harness();
    const pending = deferred<GameConfig>();
    h.api.getConfig.mockReturnValueOnce(pending.promise);

    const booting = h.controller.boot();
    expect(stateOf(h)).toMatchObject({ boot: 'loading', config: null });

    pending.resolve(DEFAULT_CONFIG);
    await booting;
    expect(stateOf(h)).toMatchObject({ boot: 'ready', config: DEFAULT_CONFIG });
  });

  it('looks for no player, history or round when nothing is saved', async () => {
    const h = harness();
    await h.controller.boot();
    expect(h.api.history).not.toHaveBeenCalled();
    expect(h.api.getGame).not.toHaveBeenCalled();
    expect(stateOf(h)).toMatchObject({ player: null, round: null, history: { status: 'idle', data: null } });
  });

  it('fails with the error message when the settings cannot be loaded', async () => {
    const h = harness();
    h.api.getConfig.mockRejectedValueOnce(networkError());
    await h.controller.boot();
    expect(stateOf(h)).toMatchObject({ boot: 'failed', bootMessage: NETWORK_MESSAGE, config: null });
  });

  it('uses a generic message when the failure is not an ApiError', async () => {
    const h = harness();
    h.api.getConfig.mockRejectedValueOnce(new TypeError('boom'));
    await h.controller.boot();
    expect(stateOf(h)).toMatchObject({ boot: 'failed', bootMessage: 'The game could not start yet.' });
  });

  it('can be retried: a second boot() after the API recovers succeeds', async () => {
    const h = harness();
    h.api.getConfig.mockRejectedValueOnce(networkError());
    await h.controller.boot();
    expect(stateOf(h).boot).toBe('failed');

    const pending = deferred<GameConfig>();
    h.api.getConfig.mockReturnValueOnce(pending.promise);
    const retrying = h.controller.boot();
    expect(stateOf(h).boot).toBe('loading');

    pending.resolve(DEFAULT_CONFIG);
    await retrying;
    expect(stateOf(h)).toMatchObject({ boot: 'ready', config: DEFAULT_CONFIG });
    expect(h.api.getConfig).toHaveBeenCalledTimes(2);
  });

  it('clears an old banner when it starts', async () => {
    const h = harness();
    h.api.enterPlayer.mockRejectedValueOnce(networkError());
    await h.controller.signIn('Alice', 'fox');
    expect(stateOf(h).banner).not.toBeNull();
    await h.controller.boot();
    expect(stateOf(h).banner).toBeNull();
  });

  it('loads the history of the player saved in this tab', async () => {
    const h = harness({ setup: ({ session }) => session.set(KEY_PLAYER, JSON.stringify(ALICE)) });
    await h.controller.boot();
    await flush();
    expect(h.api.history).toHaveBeenCalledTimes(1);
    expect(h.api.history).toHaveBeenCalledWith('p-alice');
    expect(stateOf(h).history).toMatchObject({ status: 'ready', data: { player: { id: 'p-alice' } } });
    expect(h.api.getGame).not.toHaveBeenCalled();
  });

  it('restores the saved round as "playing" and greets the player back', async () => {
    const h = harness(reloadedTab());
    await h.controller.boot();
    await flush();

    const state = stateOf(h);
    expect(state.boot).toBe('ready');
    expect(h.api.getGame).toHaveBeenCalledWith(SAVED_ID);
    expect(state.round).toMatchObject({
      sessionId: SAVED_ID,
      revision: 0,
      result: null,
      suggestion: { status: 'none' },
    });
    expect(state.round?.view).toEqual(h.fake.view(SAVED_ID));
    expect(state.round?.reaction).toMatchObject({
      kind: 'resume',
      headline: 'Welcome back!',
      line: 'Your last guess, 10, was too low.',
    });
    expect(state).toMatchObject({ busy: false, banner: null });
    expect(h.session.get(KEY_SESSION_ID)).toBe(SAVED_ID);
  });

  it('leaves the saved round in storage when the settings fail, so a retry can restore it', async () => {
    const h = harness(reloadedTab());
    h.api.getConfig.mockRejectedValueOnce(networkError());
    await h.controller.boot();
    expect(h.api.getGame).not.toHaveBeenCalled();
    expect(h.session.get(KEY_SESSION_ID)).toBe(SAVED_ID);

    await h.controller.boot();
    expect(stateOf(h).round).toMatchObject({ sessionId: SAVED_ID });
  });

  it('forgets a saved round whose session the server no longer knows', async () => {
    const h = harness(reloadedTab());
    h.fake.rounds.delete(SAVED_ID);
    await h.controller.boot();
    expect(stateOf(h)).toMatchObject({ boot: 'ready', round: null, banner: null });
    expect(h.session.get(KEY_SESSION_ID)).toBeNull();
    expect(h.session.get(KEY_LAST_STATE)).toBeNull();
  });

  it('shows a retry banner and keeps the cached round when the round cannot be reloaded', async () => {
    const h = harness(reloadedTab());
    h.api.getGame.mockRejectedValueOnce(networkError());
    await h.controller.boot();

    const state = stateOf(h);
    expect(state.boot).toBe('ready');
    expect(state.round).toMatchObject({ sessionId: SAVED_ID });
    expect(state.banner).toMatchObject({ kind: 'error', message: NETWORK_MESSAGE + ROUND_IS_SAFE });
    expect(state.banner?.retry).toBeTypeOf('function');
  });
});

// ---------------------------------------------------------------------------
// restoreRound
// ---------------------------------------------------------------------------

describe('restoreRound', () => {
  it('returns "playing" and shows the server\'s round', async () => {
    const h = harness(reloadedTab());
    expect(await h.controller.restoreRound()).toBe('playing');
    expect(roundOf(h).view).toEqual(h.fake.view(SAVED_ID));
    expect(h.session.get(KEY_SESSION_ID)).toBe(SAVED_ID);
    expect(savedView(h.session)).toEqual(h.fake.view(SAVED_ID));
  });

  it('returns "none" without asking the server when no round is saved', async () => {
    const h = await signedIn();
    expect(await h.controller.restoreRound()).toBe('none');
    expect(h.api.getGame).not.toHaveBeenCalled();
  });

  it('forgets a saved round when nobody is signed in', async () => {
    const h = harness({
      setup: ({ session }) => {
        session.set(KEY_SESSION_ID, SAVED_ID);
        session.set(KEY_LAST_STATE, JSON.stringify(toPublicView(play(createRound(14), 10))));
      },
    });
    expect(await h.controller.restoreRound()).toBe('none');
    expect(h.api.getGame).not.toHaveBeenCalled();
    expect(h.session.get(KEY_SESSION_ID)).toBeNull();
    expect(h.session.get(KEY_LAST_STATE)).toBeNull();
    expect(stateOf(h).round).toBeNull();
  });

  it('shows the cached round straight away, before the server has answered', async () => {
    const h = harness(reloadedTab());
    const pending = deferred<EnvelopeResult>();
    h.api.getGame.mockReturnValueOnce(pending.promise);

    const restoring = h.controller.restoreRound();
    expect(stateOf(h).busy).toBe(true);
    expect(roundOf(h).view).toEqual(toPublicView(play(createRound(14), 10)));
    expect(roundOf(h).reaction?.kind).toBe('resume');

    pending.resolve(h.fake.serve.get(SAVED_ID));
    expect(await restoring).toBe('playing');
    expect(stateOf(h).busy).toBe(false);
  });

  it('replaces the cached round with the server\'s when the server is further on', async () => {
    const h = harness(reloadedTab());
    h.fake.playElsewhere(SAVED_ID, 12); // the answer to a guess never reached this tab
    expect(await h.controller.restoreRound()).toBe('playing');

    const view = roundOf(h).view;
    expect(view.guesses.map((g) => g.value)).toEqual([10, 12]);
    expect(view.attemptsRemaining).toBe(3);
    expect(savedView(h.session)).toEqual(view);
  });

  // Intended: whatever is on screen agrees with itself. Here the "welcome back"
  // text still describes the older cached round (guess 10, 4 lives) while the view
  // beside it is the server's (guess 12, 3 lives).
  it('words the welcome-back reaction from the round the server confirmed', async () => {
    const h = harness(reloadedTab());
    h.fake.playElsewhere(SAVED_ID, 12);
    await h.controller.restoreRound();
    expect(roundOf(h).reaction).toMatchObject({
      kind: 'resume',
      line: 'Your last guess, 12, was too low.',
    });
  });

  it('opens a round that has no guesses yet with the start reaction', async () => {
    const h = harness({
      setup: ({ fake, session }) => {
        fake.rounds.set(SAVED_ID, createRound(14));
        session.set(KEY_PLAYER, JSON.stringify(ALICE));
        session.set(KEY_SESSION_ID, SAVED_ID);
        session.set(KEY_LAST_STATE, JSON.stringify(toPublicView(createRound(14))));
      },
    });
    expect(await h.controller.restoreRound()).toBe('playing');
    expect(roundOf(h).reaction?.kind).toBe('start');
  });

  cases<[string, string]>(
    [
      ['unreadable', 'not json'],
      ['not a round', '{"status":"playing"}'],
      ['a round that was already over', JSON.stringify(toPublicView(play(createRound(14), 14)))],
    ],
    (label) => `does not show a cached round that is ${label}, but still restores from the server`,
    async (_label, cached) => {
      const h = harness(reloadedTab(cached));
      const pending = deferred<EnvelopeResult>();
      h.api.getGame.mockReturnValueOnce(pending.promise);

      const restoring = h.controller.restoreRound();
      expect(stateOf(h).round).toBeNull();

      pending.resolve(h.fake.serve.get(SAVED_ID));
      expect(await restoring).toBe('playing');
      expect(roundOf(h).view).toEqual(h.fake.view(SAVED_ID));
    },
  );

  it('returns "missing" and clears the saved ids when the server answers 404 SESSION_NOT_FOUND', async () => {
    const h = harness(reloadedTab());
    h.fake.rounds.delete(SAVED_ID);
    expect(await h.controller.restoreRound()).toBe('missing');
    expect(stateOf(h).round).toBeNull();
    expect(stateOf(h).banner).toBeNull();
    expect(h.session.get(KEY_SESSION_ID)).toBeNull();
    expect(h.session.get(KEY_LAST_STATE)).toBeNull();
    expect(stateOf(h).player).toEqual(ALICE);
  });

  it('returns "missing" for a bare 404 as well', async () => {
    const h = harness(reloadedTab());
    h.api.getGame.mockResolvedValueOnce(refusal(404, 'Not found.', 'NOT_FOUND'));
    expect(await h.controller.restoreRound()).toBe('missing');
    expect(h.session.get(KEY_SESSION_ID)).toBeNull();
  });

  it('returns "missing" when the server names the lost session even without a 404 status', async () => {
    const h = harness(reloadedTab());
    h.api.getGame.mockResolvedValueOnce(refusal(410, 'That session is gone.', 'SESSION_NOT_FOUND'));
    expect(await h.controller.restoreRound()).toBe('missing');
    expect(stateOf(h).round).toBeNull();
    expect(h.session.get(KEY_SESSION_ID)).toBeNull();
  });

  it('sends nothing while another request is in flight', async () => {
    const h = harness(reloadedTab());
    expect(await h.controller.restoreRound()).toBe('playing');
    const pending = deferred<EnvelopeResult>();
    h.api.guess.mockReturnValueOnce(pending.promise);
    const guessing = h.controller.submitGuess(12);
    expect(stateOf(h).busy).toBe(true);
    h.api.getGame.mockClear();

    await h.controller.restoreRound();
    expect(h.api.getGame).not.toHaveBeenCalled();

    pending.resolve(h.fake.serve.guess(SAVED_ID, '12'));
    expect(await guessing).toBe('accepted');
    expect(roundOf(h).view.guesses.map((g) => g.value)).toEqual([10, 12]);
    expect(stateOf(h).busy).toBe(false);
  });

  it('returns "finished" and forgets a round that was finished elsewhere', async () => {
    const h = harness(reloadedTab());
    h.fake.playElsewhere(SAVED_ID, 14);
    expect(await h.controller.restoreRound()).toBe('finished');
    expect(stateOf(h).round).toBeNull();
    expect(h.session.get(KEY_SESSION_ID)).toBeNull();
    expect(h.session.get(KEY_LAST_STATE)).toBeNull();
  });

  it('returns "error" on a network failure, keeping the cached round, a banner and a retry', async () => {
    const h = harness(reloadedTab());
    h.api.getGame.mockRejectedValueOnce(networkError());
    expect(await h.controller.restoreRound()).toBe('error');

    const state = stateOf(h);
    expect(state.round?.view).toEqual(toPublicView(play(createRound(14), 10)));
    expect(state.banner).toMatchObject({ kind: 'error', message: NETWORK_MESSAGE + ROUND_IS_SAFE });
    expect(state.banner?.retry).toBeTypeOf('function');
    expect(state.busy).toBe(false);
    expect(h.session.get(KEY_SESSION_ID)).toBe(SAVED_ID);
  });

  it('reloads the round when the banner\'s Retry is pressed after the network returns', async () => {
    const h = harness(reloadedTab());
    h.fake.playElsewhere(SAVED_ID, 12);
    h.api.getGame.mockRejectedValueOnce(networkError());
    await h.controller.restoreRound();

    await pressRetry(h);
    expect(h.api.getGame).toHaveBeenCalledTimes(2);
    expect(stateOf(h).banner).toBeNull();
    expect(roundOf(h).view.guesses.map((g) => g.value)).toEqual([10, 12]);
  });

  it('shows the server\'s message with a retry when a reload is refused for another reason', async () => {
    const h = harness(reloadedTab());
    h.api.getGame.mockResolvedValueOnce(refusal(400, 'Bad request.', 'MALFORMED_REQUEST'));
    expect(await h.controller.restoreRound()).toBe('error');
    expect(stateOf(h).banner).toMatchObject({ kind: 'error', message: 'Bad request.' });
    expect(stateOf(h).banner?.retry).toBeTypeOf('function');
    expect(stateOf(h).round).not.toBeNull();
  });

  it('falls back to its own words when a refusal has no message', async () => {
    const h = harness(reloadedTab());
    h.api.getGame.mockResolvedValueOnce(refusal(400, '', 'MALFORMED_REQUEST'));
    await h.controller.restoreRound();
    expect(stateOf(h).banner?.kind).toBe('error');
    expect(stateOf(h).banner?.message).toMatch(/reload your round/i);
  });
});

// ---------------------------------------------------------------------------
// signIn
// ---------------------------------------------------------------------------

describe('signIn', () => {
  cases<[string, string, RegExp]>(
    [
      ['an empty name', '', /enter a name/i],
      ['a name that is too short once trimmed', ' a ', /2 to 20/],
      ['a name of 21 characters', 'x'.repeat(21), /2 to 20/],
      ['a name with a forbidden character', 'bad<name>', /letters, numbers/i],
    ],
    (label) => `refuses ${label} without calling the API`,
    async (_label, raw, expected) => {
      const h = harness();
      const result = await h.controller.signIn(raw, 'fox');
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.message).toMatch(expected);
      expect(h.api.enterPlayer).not.toHaveBeenCalled();
      expect(stateOf(h)).toMatchObject({ player: null, busy: false, banner: null });
      expect(h.session.get(KEY_PLAYER)).toBeNull();
      expect(h.local.get(KEY_LAST_PLAYER)).toBeNull();
    },
  );

  cases<[string, string]>(
    [
      ['a 2-character name', 'Al'],
      ['a 20-character name', 'x'.repeat(20)],
      ['a name with a hyphen and an apostrophe', "Mary-Ann O'Neil"],
    ],
    (label) => `accepts ${label}`,
    async (_label, name) => {
      const h = harness();
      const result = await h.controller.signIn(name, 'cat');
      expect(result.ok).toBe(true);
      expect(h.api.enterPlayer).toHaveBeenCalledWith(name);
    },
  );

  it('sends the name trimmed and with inner spaces collapsed', async () => {
    const h = harness();
    await h.controller.signIn('  Alice   Smith ', 'fox');
    expect(h.api.enterPlayer).toHaveBeenCalledTimes(1);
    expect(h.api.enterPlayer).toHaveBeenCalledWith('Alice Smith');
  });

  it('sends a name with a combining accent in its composed (NFC) form', async () => {
    const h = harness();
    await h.controller.signIn('Zoe\u0308', 'fox'); // "e" followed by a combining diaeresis (decomposed)
    expect(h.api.enterPlayer).toHaveBeenCalledWith('Zo\u00EB'); // the single composed character
  });

  it('treats a name of only spaces as an empty name', async () => {
    const h = harness();
    const result = await h.controller.signIn('     ', 'fox');
    expect(result.ok).toBe(false);
    expect(h.api.enterPlayer).not.toHaveBeenCalled();
  });

  it('signs a new player in and says they are not returning', async () => {
    const h = harness();
    const result = await h.controller.signIn('Alice', 'fox');
    expect(result).toEqual({ ok: true, player: ALICE, returning: false });
    expect(stateOf(h)).toMatchObject({ player: ALICE, avatar: 'fox', returning: false, busy: false, banner: null });
  });

  it('says a player is returning when the server says so', async () => {
    const h = harness();
    h.api.enterPlayer.mockResolvedValueOnce({ ok: true, player: ALICE, returning: true });
    const result = await h.controller.signIn('alice', 'owl');
    expect(result).toEqual({ ok: true, player: ALICE, returning: true });
    expect(stateOf(h)).toMatchObject({ player: ALICE, returning: true, avatar: 'owl' });
  });

  it('saves the player in session storage so a reload keeps them signed in', async () => {
    const h = harness();
    await h.controller.signIn('Alice', 'fox');
    expect(JSON.parse(h.session.get(KEY_PLAYER) ?? 'null')).toEqual(ALICE);

    const reloaded = new GameController({ api: h.api, local: h.local, session: h.session, rng: () => 0 });
    expect(reloaded.getState()).toMatchObject({ player: ALICE, avatar: 'fox' });
  });

  it('remembers the name and avatar in local storage for the next visit', async () => {
    const h = harness();
    await h.controller.signIn('Alice', 'fox');

    const nextVisit = new GameController({ api: h.api, local: h.local, session: createMemoryStore() });
    expect(nextVisit.lastPlayer()).toEqual({ name: 'Alice', avatar: 'fox' });
    expect(nextVisit.getState()).toMatchObject({ player: null, avatar: 'fox' });
    expect(nextVisit.avatarFor('alice')).toBe('fox');
  });

  it('remembers the name the server knows the player by, not the way it was typed', async () => {
    const h = harness();
    h.api.enterPlayer.mockResolvedValueOnce({ ok: true, player: ALICE, returning: true });
    await h.controller.signIn('ALICE', 'bear');
    h.controller.logout();
    expect(h.controller.lastPlayer()).toEqual({ name: 'Alice', avatar: 'bear' });
  });

  it('starts loading the player\'s history, which arrives later', async () => {
    const h = harness();
    const pending = deferred<PlayerHistory>();
    h.api.history.mockReturnValueOnce(pending.promise);

    await h.controller.signIn('Alice', 'fox');
    expect(h.api.history).toHaveBeenCalledWith('p-alice');
    expect(stateOf(h).history).toEqual({ status: 'loading', data: null });

    const history = historyFor(ALICE, { totalPoints: 220, currentStreak: 2, bestStreak: 4 });
    pending.resolve(history);
    await flush();
    expect(stateOf(h).history).toEqual({ status: 'ready', data: history });
  });

  it('drops any round that was open', async () => {
    const h = await playing();
    await perform(h, 10);
    expect(h.session.get(KEY_SESSION_ID)).not.toBeNull();

    const result = await h.controller.signIn('Bob', 'owl');
    expect(result).toEqual({ ok: true, player: BOB, returning: false });
    expect(stateOf(h).round).toBeNull();
    expect(stateOf(h).player).toEqual(BOB);
    expect(h.session.get(KEY_SESSION_ID)).toBeNull();
    expect(h.session.get(KEY_LAST_STATE)).toBeNull();
  });

  it('returns a server refusal as a message and signs nobody in', async () => {
    const h = harness();
    h.api.enterPlayer.mockResolvedValueOnce({ ok: false, code: 'INVALID_USERNAME', message: 'That name is not available.' });
    const result = await h.controller.signIn('Alice', 'fox');

    expect(result).toEqual({ ok: false, message: 'That name is not available.' });
    expect(stateOf(h)).toMatchObject({ player: null, busy: false, banner: null });
    expect(h.session.get(KEY_PLAYER)).toBeNull();
    expect(h.local.get(KEY_LAST_PLAYER)).toBeNull();
    expect(h.api.history).not.toHaveBeenCalled();
  });

  it('returns ok:false and shows a banner with Retry on a network failure', async () => {
    const h = harness();
    h.api.enterPlayer.mockRejectedValueOnce(networkError());
    const result = await h.controller.signIn('Alice', 'fox');

    expect(result).toEqual({ ok: false, message: NETWORK_MESSAGE });
    expect(stateOf(h).banner).toMatchObject({ kind: 'error', message: NETWORK_MESSAGE });
    expect(stateOf(h).banner?.retry).toBeTypeOf('function');
    expect(stateOf(h)).toMatchObject({ player: null, busy: false });
  });

  it('uses a generic message for a failure that is not an ApiError', async () => {
    const h = harness();
    h.api.enterPlayer.mockRejectedValueOnce(new TypeError('boom'));
    const result = await h.controller.signIn('Alice', 'fox');
    expect(result).toEqual({ ok: false, message: 'Something unexpected went wrong.' });
    expect(stateOf(h).banner).toMatchObject({ kind: 'error', message: 'Something unexpected went wrong.' });
  });

  it('signs in with the same name and avatar when the banner\'s Retry is pressed', async () => {
    const h = harness();
    h.api.enterPlayer.mockRejectedValueOnce(networkError());
    await h.controller.signIn('Alice', 'fox');

    await pressRetry(h);
    expect(h.api.enterPlayer).toHaveBeenCalledTimes(2);
    expect(h.api.enterPlayer).toHaveBeenLastCalledWith('Alice');
    expect(stateOf(h)).toMatchObject({ player: ALICE, avatar: 'fox', banner: null, busy: false });
  });

  it('refuses a second sign-in while the first is still running', async () => {
    const h = harness();
    const pending = deferred<PlayerResult>();
    h.api.enterPlayer.mockReturnValueOnce(pending.promise);

    const first = h.controller.signIn('Alice', 'fox');
    const second = await h.controller.signIn('Bob', 'owl');
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.message).toMatch(/still running/i);
    expect(h.api.enterPlayer).toHaveBeenCalledTimes(1);

    pending.resolve({ ok: true, player: ALICE, returning: false });
    expect(await first).toEqual({ ok: true, player: ALICE, returning: false });
    expect(stateOf(h).player).toEqual(ALICE);
  });

  it('ignores a sign-in answer that arrives after logout()', async () => {
    const h = harness();
    const pending = deferred<PlayerResult>();
    h.api.enterPlayer.mockReturnValueOnce(pending.promise);

    const signing = h.controller.signIn('Alice', 'fox');
    h.controller.logout();
    pending.resolve({ ok: true, player: ALICE, returning: false });

    expect((await signing).ok).toBe(false);
    expect(stateOf(h)).toMatchObject({ player: null, busy: false, banner: null });
    expect(h.session.get(KEY_PLAYER)).toBeNull();
    expect(h.api.history).not.toHaveBeenCalled();
  });

  it('lets the same name sign in again with a different avatar', async () => {
    const h = await signedIn();
    h.controller.logout();
    await h.controller.signIn('Alice', 'owl');
    expect(stateOf(h).avatar).toBe('owl');
    expect(h.controller.avatarFor('Alice')).toBe('owl');
  });
});

// ---------------------------------------------------------------------------
// loadHistory
// ---------------------------------------------------------------------------

describe('loadHistory', () => {
  it('does nothing when nobody is signed in', async () => {
    const h = harness();
    await h.controller.loadHistory();
    expect(h.api.history).not.toHaveBeenCalled();
    expect(stateOf(h).history).toEqual({ status: 'idle', data: null });
  });

  it('keeps the earlier data on screen while a reload is running, then swaps it', async () => {
    const h = await signedIn();
    const earlier = stateOf(h).history.data;
    expect(earlier).not.toBeNull();

    const pending = deferred<PlayerHistory>();
    h.api.history.mockReturnValueOnce(pending.promise);
    const reloading = h.controller.loadHistory();
    expect(stateOf(h).history).toEqual({ status: 'loading', data: earlier });

    const later = historyFor(ALICE, { totalPoints: 300, currentStreak: 1, bestStreak: 5 });
    pending.resolve(later);
    await reloading;
    expect(stateOf(h).history).toEqual({ status: 'ready', data: later });
  });

  it('reports the failure message and keeps the earlier data', async () => {
    const h = await signedIn();
    const earlier = stateOf(h).history.data;
    h.api.history.mockRejectedValueOnce(new ApiError('http', HISTORY_MESSAGE, 500));
    await h.controller.loadHistory();
    expect(stateOf(h).history).toEqual({ status: 'error', data: earlier, message: HISTORY_MESSAGE });
  });

  it('uses a generic message when the failure is not an ApiError', async () => {
    const h = harness();
    h.api.history.mockRejectedValueOnce(new TypeError('boom'));
    await h.controller.signIn('Alice', 'fox');
    await flush();
    expect(stateOf(h).history).toEqual({ status: 'error', data: null, message: 'Could not load your game history.' });
  });

  it('never blocks the game or raises a banner when it fails', async () => {
    const h = harness();
    h.api.history.mockRejectedValueOnce(new ApiError('http', HISTORY_MESSAGE, 500));
    await h.controller.signIn('Alice', 'fox');
    await flush();

    expect(stateOf(h).history.status).toBe('error');
    expect(stateOf(h)).toMatchObject({ busy: false, banner: null });
    expect(await h.controller.startRound()).toBe(true);
  });

  it('drops an older answer that arrives after a newer one', async () => {
    const h = await signedIn();
    const slow = deferred<PlayerHistory>();
    h.api.history.mockReturnValueOnce(slow.promise);
    const first = h.controller.loadHistory();

    const newest = historyFor(ALICE, { totalPoints: 0, currentStreak: 0, bestStreak: 0 });
    await h.controller.loadHistory(); // answered at once by the fake
    expect(stateOf(h).history).toEqual({ status: 'ready', data: newest });

    slow.resolve(historyFor(ALICE, { totalPoints: 500, currentStreak: 3, bestStreak: 3 }));
    await first;
    expect(stateOf(h).history).toEqual({ status: 'ready', data: newest });
  });

  it('drops an older failure that arrives after a newer success', async () => {
    const h = await signedIn();
    const older = deferred<PlayerHistory>();
    h.api.history.mockReturnValueOnce(older.promise);
    const first = h.controller.loadHistory();
    await h.controller.loadHistory();

    older.reject(new ApiError('http', HISTORY_MESSAGE, 500));
    await first;
    expect(stateOf(h).history.status).toBe('ready');
  });

  it('drops an answer that arrives after logout()', async () => {
    const h = await signedIn();
    const pending = deferred<PlayerHistory>();
    h.api.history.mockReturnValueOnce(pending.promise);
    const reloading = h.controller.loadHistory();

    h.controller.logout();
    pending.resolve(historyFor(ALICE, { totalPoints: 90, currentStreak: 1, bestStreak: 1 }));
    await reloading;
    expect(stateOf(h).history).toEqual({ status: 'idle', data: null });
  });

  it('drops a failure that arrives after logout()', async () => {
    const h = await signedIn();
    const pending = deferred<PlayerHistory>();
    h.api.history.mockReturnValueOnce(pending.promise);
    const reloading = h.controller.loadHistory();

    h.controller.logout();
    pending.reject(new ApiError('http', HISTORY_MESSAGE, 500));
    await reloading;
    expect(stateOf(h).history).toEqual({ status: 'idle', data: null });
  });

  it('drops the previous player\'s answer when someone else has signed in since', async () => {
    const h = harness();
    const alicesHistory = deferred<PlayerHistory>();
    h.api.history.mockReturnValueOnce(alicesHistory.promise);
    await h.controller.signIn('Alice', 'fox');

    h.controller.logout();
    await h.controller.signIn('Bob', 'owl');
    await flush();
    expect(stateOf(h).history).toMatchObject({ status: 'ready', data: { player: { id: 'p-bob' } } });

    alicesHistory.resolve(historyFor(ALICE, { totalPoints: 999, currentStreak: 9, bestStreak: 9 }));
    await flush();
    expect(stateOf(h).history).toMatchObject({ status: 'ready', data: { player: { id: 'p-bob' } } });
  });
});

// ---------------------------------------------------------------------------
// startRound
// ---------------------------------------------------------------------------

describe('startRound', () => {
  it('returns false, sends nothing and shows nothing without a signed-in player', async () => {
    const h = harness();
    expect(await h.controller.startRound()).toBe(false);
    expect(h.api.startGame).not.toHaveBeenCalled();
    expect(stateOf(h)).toMatchObject({ round: null, banner: null, busy: false });
  });

  it('opens a fresh round for the player with the start reaction', async () => {
    const h = await signedIn();
    expect(await h.controller.startRound()).toBe(true);
    expect(h.api.startGame).toHaveBeenCalledWith('p-alice');

    const round = roundOf(h);
    expect(round.sessionId).toBe('session-1');
    expect(round.view).toEqual({
      status: 'playing',
      min: 1,
      max: 30,
      maxAttempts: 5,
      attemptsRemaining: 5,
      hintsRemaining: 3,
      availableHints: ['parity', 'prime', 'divisibility'],
      interval: { low: 1, high: 30 },
      guesses: [],
      hints: [],
    });
    expect(round.reaction).toMatchObject({
      kind: 'start',
      headline: 'Pick a number from 1 to 30',
      line: 'You have 5 lives. Tap a tile or type a number.',
    });
    expect(round).toMatchObject({ result: null, revision: 0, suggestion: { status: 'none' } });
    expect(stateOf(h)).toMatchObject({ busy: false, banner: null });
  });

  it('saves the session id and the round in session storage', async () => {
    const h = await signedIn();
    await h.controller.startRound();
    expect(h.session.get(KEY_SESSION_ID)).toBe('session-1');
    expect(savedView(h.session)).toEqual(roundOf(h).view);
  });

  it('replaces a round that is already open, starting its revision again at 0', async () => {
    const h = await playing();
    await perform(h, 10);
    expect(roundOf(h).revision).toBe(1);

    expect(await h.controller.startRound()).toBe(true);
    expect(roundOf(h)).toMatchObject({ sessionId: 'session-2', revision: 0 });
    expect(roundOf(h).view.guesses).toEqual([]);
    expect(h.session.get(KEY_SESSION_ID)).toBe('session-2');
  });

  it('tells the screen how a retried sign-in ended, through afterRetry', async () => {
    const h = harness();
    h.api.enterPlayer.mockRejectedValueOnce(networkError());
    const afterRetry = vi.fn();
    expect(await h.controller.signIn('Alice', 'fox', { afterRetry })).toMatchObject({ ok: false });
    expect(afterRetry).not.toHaveBeenCalled(); // the first answer is the return value, not a retry

    await pressRetry(h);

    expect(afterRetry).toHaveBeenCalledTimes(1);
    expect(afterRetry).toHaveBeenCalledWith(expect.objectContaining({ ok: true, returning: false }));
    expect(stateOf(h).player).toMatchObject({ username: 'Alice' });
  });

  it('keeps the afterRetry hook for the next Retry when a retry fails again', async () => {
    const h = harness();
    h.api.enterPlayer.mockRejectedValueOnce(networkError()).mockRejectedValueOnce(networkError());
    const afterRetry = vi.fn();
    await h.controller.signIn('Alice', 'fox', { afterRetry });

    await pressRetry(h); // fails again
    expect(afterRetry).toHaveBeenCalledTimes(1);
    expect(afterRetry).toHaveBeenLastCalledWith(expect.objectContaining({ ok: false, message: NETWORK_MESSAGE }));
    expect(stateOf(h).banner?.retry).toBeTypeOf('function');

    await pressRetry(h); // works
    expect(afterRetry).toHaveBeenCalledTimes(2);
    expect(afterRetry).toHaveBeenLastCalledWith(expect.objectContaining({ ok: true }));
  });

  it('shows the server\'s message with a retry when the start is refused', async () => {
    const h = await signedIn();
    h.api.startGame.mockResolvedValueOnce(refusal(400, 'The player id is not valid.', 'MALFORMED_REQUEST'));
    expect(await h.controller.startRound()).toBe(false);

    expect(stateOf(h).banner).toMatchObject({ kind: 'error', message: 'The player id is not valid.' });
    expect(stateOf(h).banner?.retry).toBeTypeOf('function');
    expect(stateOf(h)).toMatchObject({ round: null, busy: false });
    expect(h.session.get(KEY_SESSION_ID)).toBeNull();
  });

  describe('when the server no longer has the player (its database was replaced)', () => {
    const GONE = () => refusal(404, 'That player could not be found. Enter your name again.', 'PLAYER_NOT_FOUND');

    /** Signed out, asked for the name again, and nothing left to retry: Retry could never succeed. */
    function expectAskedForTheNameAgain(h: Harness): void {
      expect(stateOf(h)).toMatchObject({ player: null, round: null, busy: false });
      expect(stateOf(h).banner).toEqual({ kind: 'info', message: MESSAGES.playerMissing });
      expect(h.session.get(KEY_PLAYER)).toBeNull();
      expect(h.session.get(KEY_SESSION_ID)).toBeNull();
      expect(h.controller.lastPlayer().name).toBe('Alice'); // the form is filled in again
    }

    it('signs the player out when starting a round is refused for that reason', async () => {
      const h = await signedIn();
      h.api.startGame.mockResolvedValueOnce(GONE());
      expect(await h.controller.startRound()).toBe(false);
      expectAskedForTheNameAgain(h);
    });

    it('signs the player out when Play again is refused for that reason', async () => {
      const h = await playing();
      await perform(h, 14); // won
      h.api.restart.mockResolvedValueOnce(GONE());
      h.api.startGame.mockResolvedValueOnce(GONE()); // the fallback after a 404 from restart
      expect(await h.controller.playAgain()).toBe(false);
      expectAskedForTheNameAgain(h);
    });

    it('signs the player out when the guess that ends the round cannot be recorded for that reason', async () => {
      const h = await playing();
      await perform(h, 10);
      h.api.guess.mockResolvedValueOnce(GONE());
      expect(await h.controller.submitGuess(14)).toBe('rejected');
      expectAskedForTheNameAgain(h);
    });

    it('signs the player out when the history answers 404 PLAYER_NOT_FOUND', async () => {
      const h = await signedIn();
      h.api.history.mockRejectedValueOnce(new ApiError('http', HISTORY_MESSAGE, 404, 'PLAYER_NOT_FOUND'));
      await h.controller.loadHistory();
      expectAskedForTheNameAgain(h);
    });

    it('does not sign anyone out for a 404 that is not about the player', async () => {
      const h = await signedIn();
      h.api.history.mockRejectedValueOnce(new ApiError('http', 'Could not load your game history (HTTP 404).', 404));
      await h.controller.loadHistory();
      expect(stateOf(h).player).toEqual(ALICE);
      expect(stateOf(h).history).toMatchObject({ status: 'error' });
    });
  });

  it('falls back to its own words when a refusal has no message', async () => {
    const h = await signedIn();
    h.api.startGame.mockResolvedValueOnce(refusal(400, '', 'MALFORMED_REQUEST'));
    await h.controller.startRound();
    expect(stateOf(h).banner?.kind).toBe('error');
    expect(stateOf(h).banner?.message).toMatch(/start a round/i);
  });

  cases<[string, EnvelopeResult]>(
    [
      [
        'no round and no session id',
        { status: 200, envelope: { accepted: true, sessionId: null, state: null, message: '' } },
      ],
      [
        'a round but no session id',
        { status: 200, envelope: { accepted: true, sessionId: null, state: toPublicView(createRound(14)), message: '' } },
      ],
      [
        'a session id but no round',
        { status: 200, envelope: { accepted: true, sessionId: 'session-9', state: null, message: '' } },
      ],
    ],
    (label) => `does not open a round from an "accepted" answer with ${label}`,
    async (_label, answer) => {
      const h = await signedIn();
      h.api.startGame.mockResolvedValueOnce(answer);
      expect(await h.controller.startRound()).toBe(false);
      expect(stateOf(h).round).toBeNull();
      expect(stateOf(h).banner).toMatchObject({ kind: 'error' });
      expect(h.session.get(KEY_SESSION_ID)).toBeNull();
    },
  );

  it('returns false with a banner and a retry on a network failure', async () => {
    const h = await signedIn();
    h.api.startGame.mockRejectedValueOnce(networkError());
    expect(await h.controller.startRound()).toBe(false);

    expect(stateOf(h).banner).toMatchObject({ kind: 'error', message: NETWORK_MESSAGE });
    expect(stateOf(h)).toMatchObject({ round: null, busy: false });
  });

  it('starts the round when the banner\'s Retry is pressed after a failure', async () => {
    const h = await signedIn();
    h.api.startGame.mockRejectedValueOnce(networkError());
    await h.controller.startRound();

    await pressRetry(h);
    expect(h.api.startGame).toHaveBeenCalledTimes(2);
    expect(roundOf(h).sessionId).toBe('session-1');
    expect(stateOf(h).banner).toBeNull();
  });

  it('tells the screen how a retried start ended, through afterRetry', async () => {
    const h = await signedIn();
    h.api.startGame.mockRejectedValueOnce(networkError());
    const afterRetry = vi.fn();
    expect(await h.controller.startRound({ afterRetry })).toBe(false);
    expect(afterRetry).not.toHaveBeenCalled();

    await pressRetry(h);

    expect(afterRetry).toHaveBeenCalledTimes(1);
    expect(afterRetry).toHaveBeenCalledWith(true);
    expect(roundOf(h).sessionId).toBe('session-1');
  });

  it('keeps the afterRetry hook for the next Retry when a retry of the start fails again', async () => {
    const h = await signedIn();
    h.api.startGame.mockRejectedValueOnce(networkError()).mockRejectedValueOnce(networkError());
    const afterRetry = vi.fn();
    await h.controller.startRound({ afterRetry });

    await pressRetry(h);
    expect(afterRetry).toHaveBeenLastCalledWith(false);
    await pressRetry(h);
    expect(afterRetry).toHaveBeenCalledTimes(2);
    expect(afterRetry).toHaveBeenLastCalledWith(true);
  });

  it('returns false and sends one request when called twice at once', async () => {
    const h = await signedIn();
    const pending = deferred<EnvelopeResult>();
    h.api.startGame.mockReturnValueOnce(pending.promise);

    const first = h.controller.startRound();
    expect(await h.controller.startRound()).toBe(false);
    expect(h.api.startGame).toHaveBeenCalledTimes(1);

    pending.resolve(h.fake.serve.start());
    expect(await first).toBe(true);
  });

  it('drops a start answer that arrives after logout()', async () => {
    const h = await signedIn();
    const pending = deferred<EnvelopeResult>();
    h.api.startGame.mockReturnValueOnce(pending.promise);

    const starting = h.controller.startRound();
    h.controller.logout();
    pending.resolve(h.fake.serve.start());

    expect(await starting).toBe(false);
    expect(stateOf(h)).toMatchObject({ round: null, banner: null, busy: false });
    expect(h.session.get(KEY_SESSION_ID)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// submitGuess
// ---------------------------------------------------------------------------

describe('submitGuess', () => {
  it('is ignored, and sends nothing, when there is no round', async () => {
    const h = await signedIn();
    expect(await h.controller.submitGuess(10)).toBe('ignored');
    expect(h.api.guess).not.toHaveBeenCalled();
  });

  it('is ignored, and sends nothing, once the round is finished', async () => {
    const h = await playing();
    await perform(h, 14);
    expect(await h.controller.submitGuess(10)).toBe('ignored');
    expect(h.api.guess).toHaveBeenCalledTimes(1);
  });

  describe('an accepted guess', () => {
    it('updates the view, gives a "higher" reaction, bumps the revision and saves the round', async () => {
      const h = await playing();
      const id = roundOf(h).sessionId;
      expect(await h.controller.submitGuess(10)).toBe('accepted');
      expect(h.api.guess).toHaveBeenCalledWith(id, '10');

      const round = roundOf(h);
      expect(round.view).toEqual({
        status: 'playing',
        min: 1,
        max: 30,
        maxAttempts: 5,
        attemptsRemaining: 4,
        hintsRemaining: 3,
        availableHints: ['parity', 'prime', 'divisibility'],
        interval: { low: 11, high: 30 },
        guesses: [{ value: 10, feedback: 'higher' }],
        hints: [],
      });
      expect(round.reaction?.kind).toBe('higher');
      expect(round.revision).toBe(1);
      expect(round.result).toBeNull();
      expect(h.session.get(KEY_SESSION_ID)).toBe(id);
      expect(savedView(h.session)).toEqual(round.view);
      expect(stateOf(h)).toMatchObject({ busy: false, banner: null });
    });

    it('gives a "lower" reaction and narrows the top of the range for a guess that is too high', async () => {
      const h = await playing();
      expect(await h.controller.submitGuess(20)).toBe('accepted');
      expect(roundOf(h).reaction?.kind).toBe('lower');
      expect(roundOf(h).view.interval).toEqual({ low: 1, high: 19 });
    });

    it('counts every accepted guess in the revision', async () => {
      const h = await playing();
      await perform(h, 10, 20, 15);
      expect(roundOf(h).revision).toBe(3);
      expect(roundOf(h).view.guesses.map((g) => g.value)).toEqual([10, 20, 15]);
    });

    it('chooses the wording with the random source it was given', async () => {
      const first = await playing({ rng: () => 0 });
      await perform(first, 10);
      const last = await playing({ rng: () => 0.99 });
      await perform(last, 10);

      expect(roundOf(first).reaction?.kind).toBe('higher');
      expect(roundOf(last).reaction?.kind).toBe('higher');
      expect(roundOf(last).reaction?.headline).not.toBe(roundOf(first).reaction?.headline);
    });

    it('falls back to Math.random when no random source is given', async () => {
      const random = vi.spyOn(Math, 'random').mockReturnValue(0);
      try {
        const h = await playing({ rng: null });
        await perform(h, 10);
        expect(random).toHaveBeenCalled();
      } finally {
        random.mockRestore();
      }
    });

    it('does not reuse the previous headline for two guesses in the same direction', async () => {
      const h = await playing();
      await perform(h, 10);
      const first = roundOf(h).reaction?.headline;
      await perform(h, 12);
      const second = roundOf(h).reaction?.headline;
      expect(first).toBeTruthy();
      expect(second).toBeTruthy();
      expect(second).not.toBe(first);
    });

    cases<[string, number, boolean]>(
      [
        ['2 below the secret', 12, true],
        ['3 above the secret', 17, true],
        ['4 below the secret', 10, false],
        ['4 above the secret', 18, false],
      ],
      (label, _guess, warm) => `marks a guess ${label} as ${warm ? 'close' : 'not close'}`,
      async (_label, guess, warm) => {
        const h = await playing();
        await perform(h, guess);
        expect(roundOf(h).reaction?.warm).toBe(warm);
        expect(roundOf(h).view.guesses[0]?.close).toBe(warm ? true : undefined);
      },
    );

    it('gives a missed-clue reaction for a guess below the range already ruled out', async () => {
      const h = await playing();
      await perform(h, 10); // the number is now known to be 11-30
      expect(await h.controller.submitGuess(5)).toBe('accepted');

      const round = roundOf(h);
      expect(round.reaction?.kind).toBe('missed_clue');
      expect(round.view.guesses[1]).toEqual({ value: 5, feedback: 'higher', missedClue: { contradicts: 10 } });
      expect(round.view.interval).toEqual({ low: 11, high: 30 });
      expect(round.view.attemptsRemaining).toBe(3);
      expect(round.revision).toBe(2);
    });

    it('gives a missed-clue reaction for a guess above the range already ruled out', async () => {
      const h = await playing();
      await perform(h, 20); // the number is now known to be 1-19
      expect(await h.controller.submitGuess(25)).toBe('accepted');

      const round = roundOf(h);
      expect(round.reaction?.kind).toBe('missed_clue');
      expect(round.view.guesses[1]).toEqual({ value: 25, feedback: 'lower', missedClue: { contradicts: 20 } });
      expect(round.view.interval).toEqual({ low: 1, high: 19 });
      expect(round.view.attemptsRemaining).toBe(3);
    });
  });

  describe('a refused guess', () => {
    it('answers a duplicate with a "duplicate" reaction and leaves the view and attempts alone', async () => {
      const h = await playing();
      await perform(h, 10);
      const before = roundOf(h);

      expect(await h.controller.submitGuess(10)).toBe('rejected');
      const round = roundOf(h);
      expect(round.reaction?.kind).toBe('duplicate');
      expect(round.view).toEqual(before.view);
      expect(round.view.attemptsRemaining).toBe(4);
      expect(round.view.guesses).toHaveLength(1);
      expect(round.revision).toBe(before.revision);
      expect(stateOf(h)).toMatchObject({ busy: false, banner: null });
    });

    cases<[string, number, string]>(
      [
        ['99', 99, '99'],
        ['0', 0, '0'],
        ['31', 31, '31'],
        ['-3', -3, '-3'],
        ['7.5', 7.5, '7.5'],
        ['NaN', Number.NaN, 'NaN'],
      ],
      (label) => `answers the number ${label} with an "invalid" reaction that costs nothing`,
      async (_label, value, sent) => {
        const h = await playing();
        expect(await h.controller.submitGuess(value)).toBe('rejected');
        expect(h.api.guess).toHaveBeenCalledWith(roundOf(h).sessionId, sent);

        const round = roundOf(h);
        expect(round.reaction?.kind).toBe('invalid');
        expect(round.view.attemptsRemaining).toBe(5);
        expect(round.view.guesses).toEqual([]);
        expect(round.revision).toBe(0);
        expect(stateOf(h)).toMatchObject({ busy: false, banner: null });
      },
    );

    it('words an out-of-range guess as out of range', async () => {
      const h = await playing();
      await h.controller.submitGuess(99);
      expect(roundOf(h).reaction).toMatchObject({ kind: 'invalid', headline: 'Out of range' });
    });

    it('keeps the saved round as it was', async () => {
      const h = await playing();
      await perform(h, 10);
      const saved = savedView(h.session);
      await h.controller.submitGuess(10);
      expect(savedView(h.session)).toEqual(saved);
      expect(h.session.get(KEY_SESSION_ID)).toBe(roundOf(h).sessionId);
    });

    it('shows the finished round, without celebrating, when another tab already ended it', async () => {
      const h = await playing();
      const id = roundOf(h).sessionId;
      h.fake.playElsewhere(id, 14); // the other tab wins on its first guess

      expect(await h.controller.submitGuess(10)).toBe('rejected');
      const round = roundOf(h);
      expect(round.view).toMatchObject({ status: 'won', secret: 14 });
      expect(round.result).toMatchObject({ fresh: false, score: { result: 'win', total: 160 } });
      expect(round.reaction?.kind).toBe('win');
      expect(round.revision).toBe(1);
      expect(h.session.get(KEY_SESSION_ID)).toBeNull();
      expect(h.api.history).toHaveBeenCalledTimes(2); // sign-in and the reload for the finished game
    });

    it('forgets the round and says so when the server has lost the session', async () => {
      const h = await playing();
      h.api.guess.mockResolvedValueOnce(SESSION_GONE);

      expect(await h.controller.submitGuess(10)).toBe('rejected');
      expect(stateOf(h).round).toBeNull();
      expect(stateOf(h).banner).toEqual({ kind: 'info', message: MESSAGES.roundMissing });
      expect(h.session.get(KEY_SESSION_ID)).toBeNull();
      expect(h.session.get(KEY_LAST_STATE)).toBeNull();
      expect(stateOf(h).busy).toBe(false);
    });

    it('shows the server\'s message and keeps the round when a refusal carries no round', async () => {
      const h = await playing();
      const before = roundOf(h);
      h.api.guess.mockResolvedValueOnce(refusal(400, 'The request was not understood.', 'MALFORMED_REQUEST'));

      expect(await h.controller.submitGuess(10)).toBe('rejected');
      expect(stateOf(h).banner).toMatchObject({ kind: 'error', message: 'The request was not understood.' });
      expect(stateOf(h).round).toEqual(before);
    });

    it('falls back to its own words when such a refusal has no message', async () => {
      const h = await playing();
      h.api.guess.mockResolvedValueOnce(refusal(400, '', 'MALFORMED_REQUEST'));
      await h.controller.submitGuess(10);
      expect(stateOf(h).banner?.kind).toBe('error');
      expect(stateOf(h).banner?.message).toMatch(/did not work/i);
    });
  });

  describe('the guess that ends the round', () => {
    it('wins: status won, the secret, a fresh result worth 140 points, and the saved round cleared', async () => {
      const h = await playing();
      const reload = deferred<PlayerHistory>();
      await perform(h, 10);
      h.api.history.mockReturnValueOnce(reload.promise);

      expect(await h.controller.submitGuess(14)).toBe('accepted');
      const round = roundOf(h);
      expect(round.view).toMatchObject({ status: 'won', secret: 14, attemptsRemaining: 3 });
      expect(round.reaction?.kind).toBe('win');
      expect(round.result?.fresh).toBe(true);
      expect(round.result?.score).toEqual({
        result: 'win',
        base: 50,
        livesLeft: 3,
        livesBonus: 60,
        hintsUnused: 3,
        hintsBonus: 30,
        missedClues: 0,
        missedCluePenalty: 0,
        total: 140,
        raisedToMinimum: false,
      });
      expect(round.revision).toBe(2);
      expect(h.session.get(KEY_SESSION_ID)).toBeNull();
      expect(h.session.get(KEY_LAST_STATE)).toBeNull();
      expect(h.controller.hasProgress()).toBe(false);
      expect(stateOf(h).busy).toBe(false);

      reload.resolve(historyFor(ALICE, { totalPoints: 140, currentStreak: 1, bestStreak: 1 }));
    });

    it('reloads the history, and the streak fills in from stats.currentStreak once it arrives', async () => {
      const h = await playing();
      await perform(h, 10);
      const reload = deferred<PlayerHistory>();
      h.api.history.mockReturnValueOnce(reload.promise);

      await h.controller.submitGuess(14);
      expect(h.api.history).toHaveBeenCalledTimes(2); // sign-in, then the finished game
      expect(h.api.history).toHaveBeenLastCalledWith('p-alice');
      expect(roundOf(h).result?.streak).toBeNull();
      expect(stateOf(h).history.status).toBe('loading');

      reload.resolve(historyFor(ALICE, { totalPoints: 140, currentStreak: 3, bestStreak: 3 }));
      await flush();
      expect(roundOf(h).result?.streak).toBe(3);
      expect(stateOf(h).history).toMatchObject({ status: 'ready', data: { stats: { currentStreak: 3 } } });
    });

    it('treats a streak of 0 as a real value, not as "not loaded yet"', async () => {
      const h = await playing();
      await perform(h, 1, 2, 3, 4);
      const reload = deferred<PlayerHistory>();
      h.api.history.mockReturnValueOnce(reload.promise);
      await perform(h, 5); // the last life: a loss

      reload.resolve(historyFor(ALICE, { totalPoints: 5, currentStreak: 0, bestStreak: 2 }));
      await flush();
      expect(roundOf(h).result?.streak).toBe(0);
    });

    it('leaves the streak empty if the history reload fails, and fills it when a later load works', async () => {
      const h = await playing();
      await perform(h, 10);
      h.api.history.mockRejectedValueOnce(new ApiError('http', HISTORY_MESSAGE, 500));
      await perform(h, 14);
      await flush();

      expect(stateOf(h).history).toMatchObject({ status: 'error', message: HISTORY_MESSAGE });
      expect(roundOf(h).result).toMatchObject({ streak: null, score: { total: 140 } });

      h.fake.stats.currentStreak = 2;
      await h.controller.loadHistory();
      expect(roundOf(h).result?.streak).toBe(2);
    });

    cases<[string, ReadonlyArray<number | HintType>, number]>(
      [
        ['on the first guess with no hints', [14], 160], // 50 + 4x20 + 3x10
        ['on the second guess with no hints', [10, 14], 140], // 50 + 3x20 + 3x10
        ['on the third guess after two hints', ['parity', 'prime', 10, 12, 14], 100], // 50 + 2x20 + 1x10
        ['on the third guess with one missed clue', [20, 25, 14], 110], // 50 + 2x20 + 3x10 - 10
        ['on the last attempt with no hints', [1, 2, 3, 4, 14], 80], // 50 + 0 + 3x10
        ['on the last attempt after all three hints', ['parity', 'prime', 'divisibility', 1, 2, 3, 4, 14], 50], // 50
      ],
      (label, _moves, total) => `scores a win ${label} as ${total} points`,
      async (_label, moves, total) => {
        const h = await playing();
        await perform(h, ...moves);
        expect(roundOf(h).view.status).toBe('won');
        expect(roundOf(h).result?.score.total).toBe(total);
      },
    );

    // The real API client only accepts the standard settings, so this is not a game anyone can
    // play today; it shows the controller hands the settings it loaded to the scorer.
    // Six lives: 50 + 5 lives left x 20 + 3 unused hints x 10 = 180 (five lives would give 160).
    it('scores a win with the game settings the server announced at start-up', async () => {
      const h = await playing({ config: { ...DEFAULT_CONFIG, maxAttempts: 6 } });
      expect(roundOf(h).view.maxAttempts).toBe(6);
      await perform(h, 14);
      expect(roundOf(h).result?.score).toMatchObject({ livesLeft: 5, total: 180 });
    });

    it('keeps the streak it first filled in when the history is loaded again later', async () => {
      const h = await playing();
      await perform(h, 1, 2, 3, 4, 5); // a loss, so the reload reports a streak of 0
      await flush();
      expect(roundOf(h).result?.streak).toBe(0);

      h.fake.stats.currentStreak = 5; // a later load reports something else
      await h.controller.loadHistory();
      expect(stateOf(h).history).toMatchObject({ status: 'ready', data: { stats: { currentStreak: 5 } } });
      expect(roundOf(h).result?.streak).toBe(0);
    });

    it('takes 10 points off the score for a missed clue and lists it in the breakdown', async () => {
      const h = await playing();
      await perform(h, 20, 25, 14);
      expect(roundOf(h).result?.score).toMatchObject({ missedClues: 1, missedCluePenalty: 10, total: 110 });
    });

    it('loses on the last attempt: status lost, the secret, and a flat 5 points', async () => {
      const h = await playing();
      await perform(h, 1, 2, 3, 4);
      expect(await h.controller.submitGuess(5)).toBe('accepted');

      const round = roundOf(h);
      expect(round.view).toMatchObject({ status: 'lost', secret: 14, attemptsRemaining: 0 });
      expect(round.reaction?.kind).toBe('loss');
      expect(round.result).toMatchObject({ fresh: true, score: { result: 'loss', total: 5 } });
      expect(h.session.get(KEY_SESSION_ID)).toBeNull();
      expect(h.session.get(KEY_LAST_STATE)).toBeNull();
      expect(h.controller.hasProgress()).toBe(false);
    });

    it('loses with 5 points even after hints were used', async () => {
      const h = await playing();
      await perform(h, 'parity', 1, 2, 3, 4, 5);
      expect(roundOf(h).result?.score).toMatchObject({ result: 'loss', total: 5 });
    });

    it('wins on the very last attempt rather than losing', async () => {
      const h = await playing();
      await perform(h, 1, 2, 3, 4, 14);
      expect(roundOf(h).view).toMatchObject({ status: 'won', attemptsRemaining: 0 });
      expect(roundOf(h).reaction?.kind).toBe('win');
    });

    it('counts hints and accepted guesses in the revision, but not a refused guess', async () => {
      const h = await playing();
      await perform(h, 'parity', 10);
      await h.controller.submitGuess(10); // refused as a duplicate
      await perform(h, 14);
      expect(roundOf(h).revision).toBe(3); // the hint, guess 10 and the winning guess
    });
  });

  describe('timing', () => {
    it('ignores a second guess while the first is in flight and sends only one request', async () => {
      const h = await playing();
      const id = roundOf(h).sessionId;
      const pending = deferred<EnvelopeResult>();
      h.api.guess.mockReturnValueOnce(pending.promise);

      const first = h.controller.submitGuess(10);
      expect(stateOf(h).busy).toBe(true);
      const second = h.controller.submitGuess(20);

      expect(await second).toBe('ignored');
      expect(h.api.guess).toHaveBeenCalledTimes(1);
      expect(h.api.guess).toHaveBeenCalledWith(id, '10');

      pending.resolve(h.fake.serve.guess(id, '10'));
      expect(await first).toBe('accepted');
      expect(stateOf(h).busy).toBe(false);
      expect(roundOf(h).view.guesses.map((g) => g.value)).toEqual([10]);
    });

    it('keeps the previous view on a network failure, with a banner, a retry and busy off', async () => {
      const h = await playing();
      await perform(h, 10);
      const before = roundOf(h);
      h.api.guess.mockRejectedValueOnce(networkError());

      expect(await h.controller.submitGuess(12)).toBe('failed');
      const state = stateOf(h);
      expect(state.round).toEqual(before);
      expect(state.banner).toMatchObject({ kind: 'error', message: NETWORK_MESSAGE + ROUND_IS_SAFE });
      expect(state.banner?.retry).toBeTypeOf('function');
      expect(state.busy).toBe(false);
      expect(savedView(h.session)).toEqual(before.view);
    });

    it('resubmits the same number when the banner\'s Retry is pressed', async () => {
      const h = await playing();
      const id = roundOf(h).sessionId;
      await perform(h, 10);
      h.api.guess.mockRejectedValueOnce(networkError());
      await h.controller.submitGuess(12);

      await pressRetry(h);
      expect(h.api.guess).toHaveBeenCalledTimes(3); // 10, the failed 12, the retried 12
      expect(h.api.guess).toHaveBeenLastCalledWith(id, '12');
      expect(roundOf(h).view.guesses.map((g) => g.value)).toEqual([10, 12]);
      expect(stateOf(h)).toMatchObject({ banner: null, busy: false });
    });

    it('uses generic words for a failure that is not an ApiError', async () => {
      const h = await playing();
      h.api.guess.mockRejectedValueOnce(new TypeError('boom'));
      expect(await h.controller.submitGuess(10)).toBe('failed');
      expect(stateOf(h).banner).toMatchObject({
        kind: 'error',
        message: `Something unexpected went wrong.${ROUND_IS_SAFE}`,
      });
    });

    it('shows a server error (HTTP 500) as a banner and keeps the round', async () => {
      const h = await playing();
      h.api.guess.mockRejectedValueOnce(new ApiError('http', 'The server returned an error (HTTP 500).', 500));
      expect(await h.controller.submitGuess(10)).toBe('failed');
      expect(stateOf(h).banner).toMatchObject({ message: `The server returned an error (HTTP 500).${ROUND_IS_SAFE}` });
      expect(roundOf(h).view.guesses).toEqual([]);
    });

    it('ignores an answer that arrives after logout(): no round comes back and no banner appears', async () => {
      const h = await playing();
      const id = roundOf(h).sessionId;
      const pending = deferred<EnvelopeResult>();
      h.api.guess.mockReturnValueOnce(pending.promise);

      const submitting = h.controller.submitGuess(10);
      h.controller.logout();
      pending.resolve(h.fake.serve.guess(id, '10'));
      await submitting;

      expect(stateOf(h)).toMatchObject({ round: null, banner: null, busy: false, player: null });
      expect(h.session.get(KEY_SESSION_ID)).toBeNull();
      expect(h.session.get(KEY_LAST_STATE)).toBeNull();
    });

    it('ignores a winning answer that arrives after logout(), and does not reload any history', async () => {
      const h = await playing();
      const id = roundOf(h).sessionId;
      await perform(h, 10);
      const pending = deferred<EnvelopeResult>();
      h.api.guess.mockReturnValueOnce(pending.promise);

      const submitting = h.controller.submitGuess(14);
      h.controller.logout();
      pending.resolve(h.fake.serve.guess(id, '14'));
      await submitting;
      await flush();

      expect(stateOf(h).round).toBeNull();
      expect(h.api.history).toHaveBeenCalledTimes(1); // only the sign-in load
    });

    it('does not let a dropped answer free the controller while a newer request is still in flight', async () => {
      const h = await playing();
      const id = roundOf(h).sessionId;
      const oldGuess = deferred<EnvelopeResult>();
      h.api.guess.mockReturnValueOnce(oldGuess.promise);
      const old = h.controller.submitGuess(10);

      h.controller.logout();
      await h.controller.signIn('Bob', 'owl');
      const newStart = deferred<EnvelopeResult>();
      h.api.startGame.mockReturnValueOnce(newStart.promise);
      const starting = h.controller.startRound();
      expect(stateOf(h).busy).toBe(true);

      oldGuess.resolve(h.fake.serve.guess(id, '10')); // Alice's answer lands while Bob's start is in flight
      await old;
      expect(stateOf(h).busy).toBe(true);
      expect(stateOf(h).round).toBeNull();

      newStart.resolve(h.fake.serve.start());
      expect(await starting).toBe(true);
      expect(stateOf(h).busy).toBe(false);
      expect(roundOf(h).sessionId).toBe('session-2');
    });

    it('shows no banner for a failure that arrives after logout()', async () => {
      const h = await playing();
      const pending = deferred<EnvelopeResult>();
      h.api.guess.mockReturnValueOnce(pending.promise);

      const submitting = h.controller.submitGuess(10);
      h.controller.logout();
      pending.reject(networkError());
      await submitting;

      expect(stateOf(h)).toMatchObject({ banner: null, busy: false, round: null });
    });

    it('lets a new request run after logout() even though the old one is still pending', async () => {
      const h = await playing();
      const pending = deferred<EnvelopeResult>();
      h.api.guess.mockReturnValueOnce(pending.promise);
      const old = h.controller.submitGuess(10);

      h.controller.logout();
      await h.controller.signIn('Bob', 'owl');
      expect(await h.controller.startRound()).toBe(true);
      const bobsRound = roundOf(h);

      pending.resolve(h.fake.serve.guess('session-1', '10'));
      await old;
      expect(stateOf(h).round).toEqual(bobsRound);
      expect(stateOf(h).busy).toBe(false);
    });

    it('returns "ignored" and does not bring the round back when it was abandoned in flight', async () => {
      const h = await playing();
      const id = roundOf(h).sessionId;
      const pending = deferred<EnvelopeResult>();
      h.api.guess.mockReturnValueOnce(pending.promise);

      const submitting = h.controller.submitGuess(10);
      h.controller.abandonRound();
      pending.resolve(h.fake.serve.guess(id, '10'));

      expect(await submitting).toBe('ignored');
      expect(stateOf(h)).toMatchObject({ round: null, busy: false });
      expect(h.session.get(KEY_SESSION_ID)).toBeNull();
    });

    it('does not change the earlier state object when a later change happens', async () => {
      const h = await playing();
      const before = stateOf(h);
      await perform(h, 10);
      expect(before.round?.view.guesses).toEqual([]);
      expect(before.round?.revision).toBe(0);
      expect(stateOf(h)).not.toBe(before);
    });
  });
});

// ---------------------------------------------------------------------------
// useHint
// ---------------------------------------------------------------------------

describe('useHint', () => {
  it('is ignored, and sends nothing, when there is no round', async () => {
    const h = await signedIn();
    expect(await h.controller.useHint('parity')).toBe('ignored');
    expect(h.api.hint).not.toHaveBeenCalled();
  });

  it('is ignored, and sends nothing, when the round is already finished here', async () => {
    const h = await playing();
    await perform(h, 14);
    expect(await h.controller.useHint('parity')).toBe('ignored');
    expect(h.api.hint).not.toHaveBeenCalled();
  });

  it('shows the answer of a hint another tab had already used, with no error and no second one spent', async () => {
    const h = await playing();
    const id = roundOf(h).sessionId;
    h.fake.playElsewhere(id, 'parity'); // this tab does not know yet

    expect(await h.controller.useHint('parity')).toBe('rejected'); // the server says it was already used
    expect(roundOf(h).view.hints.map((hint) => hint.type)).toEqual(['parity']);
    expect(roundOf(h).view.hintsRemaining).toBe(2);
    expect(stateOf(h).banner).toBeNull();
    expect(stateOf(h).busy).toBe(false);
  });

  it('shows the result, not an error, when another tab had already ended the round', async () => {
    const h = await playing();
    const id = roundOf(h).sessionId;
    h.fake.playElsewhere(id, 14); // won elsewhere

    expect(await h.controller.useHint('prime')).toBe('rejected'); // GAME_OVER
    expect(roundOf(h).view.status).toBe('won');
    expect(roundOf(h).result).toMatchObject({ fresh: false });
    expect(stateOf(h).banner).toBeNull();
  });

  it('adds an accepted hint to the view without touching the attempts', async () => {
    const h = await playing();
    const id = roundOf(h).sessionId;
    expect(await h.controller.useHint('parity')).toBe('accepted');
    expect(h.api.hint).toHaveBeenCalledWith(id, 'parity');

    const view = roundOf(h).view;
    expect(view.hints).toEqual([{ type: 'parity', parity: 'even', text: 'Even' }]);
    expect(view.availableHints).toEqual(['prime', 'divisibility']);
    expect(view.hintsRemaining).toBe(2);
    expect(view.attemptsRemaining).toBe(5);
    expect(view.guesses).toEqual([]);
    expect(roundOf(h).revision).toBe(1);
    expect(savedView(h.session)).toEqual(view);
  });

  it('keeps the reaction the last guess earned', async () => {
    const h = await playing();
    await perform(h, 10);
    const reaction = roundOf(h).reaction;
    expect(reaction?.kind).toBe('higher');

    await perform(h, 'prime');
    expect(roundOf(h).reaction).toBe(reaction);
    expect(roundOf(h).view.attemptsRemaining).toBe(4);
  });

  it('keeps the start reaction when the first move is a hint', async () => {
    const h = await playing();
    const reaction = roundOf(h).reaction;
    await perform(h, 'divisibility');
    expect(roundOf(h).reaction).toBe(reaction);
    expect(roundOf(h).reaction?.kind).toBe('start');
    expect(roundOf(h).view.hints).toEqual([
      { type: 'divisibility', divisibleBy3: false, divisibleBy5: false, text: 'Not divisible by 3; not divisible by 5' },
    ]);
  });

  it('does not count as progress, because it costs no guess', async () => {
    const h = await playing();
    await perform(h, 'parity');
    expect(h.controller.hasProgress()).toBe(false);
  });

  it('is refused when the same hint is used twice, leaving the round as it was', async () => {
    const h = await playing();
    await perform(h, 'parity');
    const before = roundOf(h);

    expect(await h.controller.useHint('parity')).toBe('rejected');
    expect(roundOf(h).view).toEqual(before.view);
    expect(roundOf(h).view.hints).toHaveLength(1);
    expect(roundOf(h).revision).toBe(before.revision);
    expect(roundOf(h).reaction).toBe(before.reaction);
    expect(stateOf(h)).toMatchObject({ busy: false, banner: null });
  });

  it('is refused for a hint type the game does not have, leaving the round as it was', async () => {
    const h = await playing();
    const before = roundOf(h);
    expect(await h.controller.useHint('magic' as HintType)).toBe('rejected');
    expect(roundOf(h).view).toEqual(before.view);
    expect(roundOf(h).revision).toBe(before.revision);
    expect(stateOf(h)).toMatchObject({ busy: false, banner: null });
  });

  it('shows the finished round, without celebrating, when another tab ended it first', async () => {
    const h = await playing();
    const id = roundOf(h).sessionId;
    h.fake.playElsewhere(id, 1, 2, 3, 4, 5); // the other tab runs out of lives

    expect(await h.controller.useHint('prime')).toBe('rejected');
    const round = roundOf(h);
    expect(round.view).toMatchObject({ status: 'lost', secret: 14 });
    expect(round.result).toMatchObject({ fresh: false, score: { result: 'loss', total: 5 } });
    expect(round.reaction?.kind).toBe('loss');
    expect(h.session.get(KEY_SESSION_ID)).toBeNull();
    expect(stateOf(h)).toMatchObject({ busy: false, banner: null });
  });

  it('forgets the round and says so when the server has lost the session', async () => {
    const h = await playing();
    h.api.hint.mockResolvedValueOnce(SESSION_GONE);
    expect(await h.controller.useHint('parity')).toBe('rejected');
    expect(stateOf(h).round).toBeNull();
    expect(stateOf(h).banner).toEqual({ kind: 'info', message: MESSAGES.roundMissing });
    expect(h.session.get(KEY_SESSION_ID)).toBeNull();
  });

  it('keeps the round and offers a retry of the same hint after a network failure', async () => {
    const h = await playing();
    const id = roundOf(h).sessionId;
    h.api.hint.mockRejectedValueOnce(networkError());

    expect(await h.controller.useHint('prime')).toBe('failed');
    expect(roundOf(h).view.hints).toEqual([]);
    expect(stateOf(h).banner).toMatchObject({ kind: 'error', message: NETWORK_MESSAGE + ROUND_IS_SAFE });
    expect(stateOf(h).busy).toBe(false);

    await pressRetry(h);
    expect(h.api.hint).toHaveBeenLastCalledWith(id, 'prime');
    expect(roundOf(h).view.hints.map((hint) => hint.type)).toEqual(['prime']);
    expect(stateOf(h).banner).toBeNull();
  });

  it('is ignored while a guess is in flight', async () => {
    const h = await playing();
    const id = roundOf(h).sessionId;
    const pending = deferred<EnvelopeResult>();
    h.api.guess.mockReturnValueOnce(pending.promise);
    const guessing = h.controller.submitGuess(10);

    expect(await h.controller.useHint('parity')).toBe('ignored');
    expect(h.api.hint).not.toHaveBeenCalled();

    pending.resolve(h.fake.serve.guess(id, '10'));
    await guessing;
  });

  it('drops a hint answer that arrives after logout()', async () => {
    const h = await playing();
    const id = roundOf(h).sessionId;
    const pending = deferred<EnvelopeResult>();
    h.api.hint.mockReturnValueOnce(pending.promise);

    const hinting = h.controller.useHint('parity');
    h.controller.logout();
    pending.resolve(h.fake.serve.hint(id, 'parity'));
    await hinting;

    expect(stateOf(h)).toMatchObject({ round: null, banner: null, busy: false });
  });
});

// ---------------------------------------------------------------------------
// suggest and clearSuggestion
// ---------------------------------------------------------------------------

describe('suggest', () => {
  it('goes pending, then ready with the suggested number', async () => {
    const h = await playing();
    const id = roundOf(h).sessionId;
    const pending = deferred<SuggestionOutcome>();
    h.api.suggestion.mockReturnValueOnce(pending.promise);

    const asking = h.controller.suggest();
    expect(h.api.suggestion).toHaveBeenCalledWith(id);
    expect(roundOf(h).suggestion).toEqual({ status: 'pending' });

    pending.resolve({ ok: true, suggestion: { value: 15, source: 'service', guessCount: 0 } });
    await asking;
    expect(roundOf(h).suggestion).toEqual({ status: 'ready', value: 15, source: 'service' });
  });

  it('keeps the "fallback" source so the screen can say the backup was used', async () => {
    const h = await playing();
    h.api.suggestion.mockResolvedValueOnce({ ok: true, suggestion: { value: 1, source: 'fallback', guessCount: 0 } });
    await h.controller.suggest();
    expect(roundOf(h).suggestion).toEqual({ status: 'ready', value: 1, source: 'fallback' });
  });

  it('never costs a life, changes the view or counts as an action', async () => {
    const h = await playing();
    await perform(h, 10);
    const before = roundOf(h);
    h.api.suggestion.mockResolvedValueOnce({ ok: true, suggestion: { value: 20, source: 'service', guessCount: 1 } });

    await h.controller.suggest();
    expect(roundOf(h).view).toBe(before.view);
    expect(roundOf(h).view.attemptsRemaining).toBe(4);
    expect(roundOf(h).revision).toBe(before.revision);
    expect(roundOf(h).reaction).toBe(before.reaction);
    expect(h.api.guess).toHaveBeenCalledTimes(1);
  });

  it('does not make the controller busy while it waits', async () => {
    const h = await playing();
    const pending = deferred<SuggestionOutcome>();
    h.api.suggestion.mockReturnValueOnce(pending.promise);
    const asking = h.controller.suggest();
    expect(stateOf(h).busy).toBe(false);
    pending.resolve({ ok: false });
    await asking;
  });

  it('becomes "unavailable" when the service has nothing to offer', async () => {
    const h = await playing();
    h.api.suggestion.mockResolvedValueOnce({ ok: false });
    await h.controller.suggest();
    expect(roundOf(h).suggestion).toEqual({ status: 'unavailable' });
    expect(stateOf(h).banner).toBeNull();
  });

  it('becomes "unavailable" when the suggestion was worked out for a different number of guesses', async () => {
    const h = await playing();
    await perform(h, 10);
    h.api.suggestion.mockResolvedValueOnce({ ok: true, suggestion: { value: 20, source: 'service', guessCount: 0 } });
    await h.controller.suggest();
    expect(roundOf(h).suggestion).toEqual({ status: 'unavailable' });
  });

  cases<[string, number]>(
    [
      ['a number that was already guessed', 10],
      ['a number the clues have ruled out', 5],
      ['a number above the range', 31],
      ['a number below the range', 0],
    ],
    (label) => `becomes "unavailable" for ${label}`,
    async (_label, value) => {
      const h = await playing();
      await perform(h, 10); // range left: 11-30
      h.api.suggestion.mockResolvedValueOnce({ ok: true, suggestion: { value, source: 'service', guessCount: 1 } });
      await h.controller.suggest();
      expect(roundOf(h).suggestion).toEqual({ status: 'unavailable' });
    },
  );

  it('can be asked again after "unavailable" and after "ready"', async () => {
    const h = await playing();
    await h.controller.suggest(); // default fake: nothing to offer
    expect(roundOf(h).suggestion).toEqual({ status: 'unavailable' });

    h.api.suggestion.mockResolvedValueOnce({ ok: true, suggestion: { value: 15, source: 'service', guessCount: 0 } });
    await h.controller.suggest();
    expect(roundOf(h).suggestion).toEqual({ status: 'ready', value: 15, source: 'service' });

    h.api.suggestion.mockResolvedValueOnce({ ok: true, suggestion: { value: 16, source: 'service', guessCount: 0 } });
    await h.controller.suggest();
    expect(roundOf(h).suggestion).toEqual({ status: 'ready', value: 16, source: 'service' });
    expect(h.api.suggestion).toHaveBeenCalledTimes(3);
  });

  it('asks the service only once while an answer is pending', async () => {
    const h = await playing();
    const pending = deferred<SuggestionOutcome>();
    h.api.suggestion.mockReturnValueOnce(pending.promise);

    const first = h.controller.suggest();
    await h.controller.suggest();
    expect(h.api.suggestion).toHaveBeenCalledTimes(1);

    pending.resolve({ ok: false });
    await first;
  });

  it('asks nothing when there is no round, or the round is over', async () => {
    const h = await signedIn();
    await h.controller.suggest();
    expect(h.api.suggestion).not.toHaveBeenCalled();

    await h.controller.startRound();
    await perform(h, 14);
    await h.controller.suggest();
    expect(h.api.suggestion).not.toHaveBeenCalled();
  });

  it('asks nothing while a game request is in flight', async () => {
    const h = await playing();
    const id = roundOf(h).sessionId;
    const pending = deferred<EnvelopeResult>();
    h.api.guess.mockReturnValueOnce(pending.promise);
    const guessing = h.controller.submitGuess(10);

    await h.controller.suggest();
    expect(h.api.suggestion).not.toHaveBeenCalled();
    expect(roundOf(h).suggestion).toEqual({ status: 'none' });

    pending.resolve(h.fake.serve.guess(id, '10'));
    await guessing;
  });

  it('drops a late answer when a guess is made while it is pending, so the status goes back to "none"', async () => {
    const h = await playing();
    const pending = deferred<SuggestionOutcome>();
    h.api.suggestion.mockReturnValueOnce(pending.promise);
    const asking = h.controller.suggest();
    expect(roundOf(h).suggestion.status).toBe('pending');

    await perform(h, 10);
    expect(roundOf(h).suggestion).toEqual({ status: 'none' });

    pending.resolve({ ok: true, suggestion: { value: 15, source: 'service', guessCount: 0 } });
    await asking;
    expect(roundOf(h).suggestion).toEqual({ status: 'none' });
  });

  it('drops a late answer when a hint is used while it is pending', async () => {
    const h = await playing();
    const pending = deferred<SuggestionOutcome>();
    h.api.suggestion.mockReturnValueOnce(pending.promise);
    const asking = h.controller.suggest();

    await perform(h, 'parity');
    pending.resolve({ ok: true, suggestion: { value: 15, source: 'service', guessCount: 0 } });
    await asking;
    expect(roundOf(h).suggestion).toEqual({ status: 'none' });
  });

  it('drops a ready suggestion as soon as the next guess is made', async () => {
    const h = await playing();
    h.api.suggestion.mockResolvedValueOnce({ ok: true, suggestion: { value: 15, source: 'service', guessCount: 0 } });
    await h.controller.suggest();
    expect(roundOf(h).suggestion.status).toBe('ready');

    await perform(h, 10);
    expect(roundOf(h).suggestion).toEqual({ status: 'none' });
  });

  it('drops a late answer when the round is abandoned', async () => {
    const h = await playing();
    const pending = deferred<SuggestionOutcome>();
    h.api.suggestion.mockReturnValueOnce(pending.promise);
    const asking = h.controller.suggest();

    h.controller.abandonRound();
    pending.resolve({ ok: true, suggestion: { value: 15, source: 'service', guessCount: 0 } });
    await asking;
    expect(stateOf(h).round).toBeNull();
  });

  it('drops a late answer when the player logs out', async () => {
    const h = await playing();
    const pending = deferred<SuggestionOutcome>();
    h.api.suggestion.mockReturnValueOnce(pending.promise);
    const asking = h.controller.suggest();

    h.controller.logout();
    pending.resolve({ ok: true, suggestion: { value: 15, source: 'service', guessCount: 0 } });
    await asking;
    expect(stateOf(h).round).toBeNull();
  });

  it('drops a late answer meant for the previous round once Play again has opened a new one', async () => {
    const h = await playing();
    const pending = deferred<SuggestionOutcome>();
    h.api.suggestion.mockReturnValueOnce(pending.promise);
    const asking = h.controller.suggest();

    expect(await h.controller.playAgain()).toBe(true);
    expect(roundOf(h).sessionId).toBe('session-2');

    pending.resolve({ ok: true, suggestion: { value: 15, source: 'service', guessCount: 0 } });
    await asking;
    expect(roundOf(h).suggestion).toEqual({ status: 'none' });
  });

  it('clearSuggestion() puts a ready suggestion back to "none"', async () => {
    const h = await playing();
    h.api.suggestion.mockResolvedValueOnce({ ok: true, suggestion: { value: 15, source: 'service', guessCount: 0 } });
    await h.controller.suggest();
    h.controller.clearSuggestion();
    expect(roundOf(h).suggestion).toEqual({ status: 'none' });
  });

  it('clearSuggestion() also cancels a pending one, so its late answer is dropped', async () => {
    const h = await playing();
    const pending = deferred<SuggestionOutcome>();
    h.api.suggestion.mockReturnValueOnce(pending.promise);
    const asking = h.controller.suggest();

    h.controller.clearSuggestion();
    expect(roundOf(h).suggestion).toEqual({ status: 'none' });

    pending.resolve({ ok: true, suggestion: { value: 15, source: 'service', guessCount: 0 } });
    await asking;
    expect(roundOf(h).suggestion).toEqual({ status: 'none' });
  });

  it('clearSuggestion() does nothing, and tells nobody, when there is no suggestion', async () => {
    const h = await playing();
    const listener = vi.fn();
    h.controller.subscribe(listener);
    h.controller.clearSuggestion();
    expect(listener).not.toHaveBeenCalled();
  });

  it('clearSuggestion() is harmless without a round', () => {
    const h = harness();
    expect(() => h.controller.clearSuggestion()).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// playAgain
// ---------------------------------------------------------------------------

describe('playAgain', () => {
  it('restarts the finished round through api.restart and opens a new round for the same player', async () => {
    const h = await playing({ secrets: [14, 22] });
    const oldId = roundOf(h).sessionId;
    await perform(h, 14);
    expect(roundOf(h).view.status).toBe('won');

    expect(await h.controller.playAgain()).toBe(true);
    expect(h.api.restart).toHaveBeenCalledTimes(1);
    expect(h.api.restart).toHaveBeenCalledWith(oldId);
    expect(h.api.startGame).toHaveBeenCalledTimes(1); // only the first round used startGame

    const round = roundOf(h);
    expect(round.sessionId).toBe('session-2');
    expect(round.sessionId).not.toBe(oldId);
    expect(round.view).toEqual(h.fake.view('session-2'));
    expect(round.view.status).toBe('playing');
    expect(round.view.guesses).toEqual([]);
    expect(round.view.attemptsRemaining).toBe(5);
    expect(round).toMatchObject({ result: null, revision: 0, suggestion: { status: 'none' } });
    expect(round.reaction?.kind).toBe('start');
    expect(stateOf(h).player).toEqual(ALICE);
    expect(stateOf(h)).toMatchObject({ busy: false, banner: null });
  });

  it('saves the new round in place of the old one', async () => {
    const h = await playing();
    await perform(h, 14);
    expect(h.session.get(KEY_SESSION_ID)).toBeNull();

    await h.controller.playAgain();
    expect(h.session.get(KEY_SESSION_ID)).toBe('session-2');
    expect(savedView(h.session)).toEqual(roundOf(h).view);
  });

  it('works after a loss as well', async () => {
    const h = await playing();
    await perform(h, 1, 2, 3, 4, 5);
    expect(roundOf(h).view.status).toBe('lost');
    expect(await h.controller.playAgain()).toBe(true);
    expect(roundOf(h).view.status).toBe('playing');
  });

  it('falls back to startGame(player.id) when restart answers 404', async () => {
    const h = await playing();
    await perform(h, 14);
    h.api.restart.mockResolvedValueOnce(SESSION_GONE);

    expect(await h.controller.playAgain()).toBe(true);
    expect(h.api.restart).toHaveBeenCalledTimes(1);
    expect(h.api.startGame).toHaveBeenCalledTimes(2);
    expect(h.api.startGame).toHaveBeenLastCalledWith('p-alice');
    expect(roundOf(h).sessionId).toBe('session-2');
    expect(roundOf(h).view.status).toBe('playing');
    expect(stateOf(h).banner).toBeNull();
  });

  it('starts a round with startGame when there is no round to restart', async () => {
    const h = await signedIn();
    expect(await h.controller.playAgain()).toBe(true);
    expect(h.api.restart).not.toHaveBeenCalled();
    expect(h.api.startGame).toHaveBeenCalledWith('p-alice');
    expect(roundOf(h).sessionId).toBe('session-1');
  });

  it('returns false, sends nothing and shows nothing when nobody is signed in', async () => {
    const h = harness();
    expect(await h.controller.playAgain()).toBe(false);
    expect(h.api.restart).not.toHaveBeenCalled();
    expect(h.api.startGame).not.toHaveBeenCalled();
    expect(stateOf(h)).toMatchObject({ round: null, banner: null, busy: false });
  });

  cases<[string, EnvelopeResult]>(
    [
      [
        'no round and no session id',
        { status: 200, envelope: { accepted: true, sessionId: null, state: null, message: '' } },
      ],
      [
        'a round but no session id',
        { status: 200, envelope: { accepted: true, sessionId: null, state: toPublicView(createRound(14)), message: '' } },
      ],
    ],
    (label) => `does not open a round from an "accepted" restart answer with ${label}`,
    async (_label, answer) => {
      const h = await playing();
      await perform(h, 14);
      const finished = roundOf(h);
      h.api.restart.mockResolvedValueOnce(answer);

      expect(await h.controller.playAgain()).toBe(false);
      expect(stateOf(h).round).toEqual(finished);
      expect(stateOf(h).banner).toMatchObject({ kind: 'error' });
    },
  );

  it('returns false while another request is in flight', async () => {
    const h = await playing();
    const id = roundOf(h).sessionId;
    const pending = deferred<EnvelopeResult>();
    h.api.guess.mockReturnValueOnce(pending.promise);
    const guessing = h.controller.submitGuess(10);

    expect(await h.controller.playAgain()).toBe(false);
    expect(h.api.restart).not.toHaveBeenCalled();

    pending.resolve(h.fake.serve.guess(id, '10'));
    await guessing;
  });

  it('keeps the finished round and shows a retry when the restart is refused', async () => {
    const h = await playing();
    await perform(h, 14);
    const finished = roundOf(h);
    h.api.restart.mockResolvedValueOnce(refusal(400, 'Could not restart that round.', 'MALFORMED_REQUEST'));

    expect(await h.controller.playAgain()).toBe(false);
    expect(stateOf(h).banner).toMatchObject({ kind: 'error', message: 'Could not restart that round.' });
    expect(stateOf(h).banner?.retry).toBeTypeOf('function');
    expect(stateOf(h).round).toEqual(finished);
  });

  it('falls back to its own words when a refusal has no message', async () => {
    const h = await playing();
    await perform(h, 14);
    h.api.restart.mockResolvedValueOnce(refusal(400, '', 'MALFORMED_REQUEST'));
    await h.controller.playAgain();
    expect(stateOf(h).banner?.kind).toBe('error');
    expect(stateOf(h).banner?.message).toMatch(/new round/i);
  });

  it('keeps the finished round and starts again when the banner\'s Retry is pressed', async () => {
    const h = await playing();
    await perform(h, 14);
    const finished = roundOf(h);
    h.api.restart.mockRejectedValueOnce(networkError());

    expect(await h.controller.playAgain()).toBe(false);
    expect(stateOf(h).banner).toMatchObject({ kind: 'error', message: NETWORK_MESSAGE + ROUND_IS_SAFE });
    expect(stateOf(h).round).toEqual(finished);
    expect(stateOf(h).busy).toBe(false);

    await pressRetry(h);
    expect(h.api.restart).toHaveBeenCalledTimes(2);
    expect(roundOf(h).sessionId).toBe('session-2');
    expect(roundOf(h).view.status).toBe('playing');
    expect(stateOf(h).banner).toBeNull();
  });

  it('drops an answer that arrives after logout()', async () => {
    const h = await playing();
    const id = roundOf(h).sessionId;
    await perform(h, 14);
    const pending = deferred<EnvelopeResult>();
    h.api.restart.mockReturnValueOnce(pending.promise);

    const restarting = h.controller.playAgain();
    h.controller.logout();
    pending.resolve(h.fake.serve.restart(id));

    expect(await restarting).toBe(false);
    expect(stateOf(h)).toMatchObject({ round: null, banner: null, busy: false });
    expect(h.session.get(KEY_SESSION_ID)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// logout
// ---------------------------------------------------------------------------

describe('logout', () => {
  it('clears the player, round and history, and the saved player and round', async () => {
    const h = await playing();
    await perform(h, 10);
    expect(h.session.get(KEY_PLAYER)).not.toBeNull();
    expect(h.session.get(KEY_SESSION_ID)).not.toBeNull();

    h.controller.logout();
    expect(stateOf(h)).toMatchObject({
      player: null,
      returning: false,
      history: { status: 'idle', data: null },
      round: null,
      busy: false,
      banner: null,
    });
    expect(h.session.get(KEY_PLAYER)).toBeNull();
    expect(h.session.get(KEY_SESSION_ID)).toBeNull();
    expect(h.session.get(KEY_LAST_STATE)).toBeNull();
  });

  it('keeps the last name in local storage so the welcome form can offer it', async () => {
    const h = await signedIn();
    h.controller.logout();
    expect(h.local.get(KEY_LAST_PLAYER)).not.toBeNull();
    expect(h.controller.lastPlayer().name).toBe('Alice');
    expect(h.controller.lastPlayer()).toEqual({ name: 'Alice', avatar: 'fox' });
    expect(stateOf(h).avatar).toBe('fox');
  });

  it('keeps the name for the next visit too', async () => {
    const h = await signedIn();
    h.controller.logout();
    const nextVisit = new GameController({ api: h.api, local: h.local, session: createMemoryStore() });
    expect(nextVisit.lastPlayer().name).toBe('Alice');
  });

  it('leaves a controller that reloads in the same tab signed out', async () => {
    const h = await signedIn();
    h.controller.logout();
    const reloaded = new GameController({ api: h.api, local: h.local, session: h.session });
    expect(reloaded.getState().player).toBeNull();
  });

  it('clears a banner', async () => {
    const h = harness();
    h.api.enterPlayer.mockRejectedValueOnce(networkError());
    await h.controller.signIn('Alice', 'fox');
    expect(stateOf(h).banner).not.toBeNull();
    h.controller.logout();
    expect(stateOf(h).banner).toBeNull();
  });

  it('frees the controller at once, even while a request is still in flight', async () => {
    const h = await playing();
    const id = roundOf(h).sessionId;
    const pending = deferred<EnvelopeResult>();
    h.api.guess.mockReturnValueOnce(pending.promise);
    const guessing = h.controller.submitGuess(10);
    expect(stateOf(h).busy).toBe(true);

    h.controller.logout();
    expect(stateOf(h).busy).toBe(false);

    pending.resolve(h.fake.serve.guess(id, '10'));
    await guessing;
    expect(stateOf(h).busy).toBe(false);
  });

  it('lets another player sign in afterwards with a clean slate', async () => {
    const h = await playing();
    await perform(h, 10);
    h.controller.logout();

    expect((await h.controller.signIn('Bob', 'owl')).ok).toBe(true);
    await flush();
    expect(stateOf(h)).toMatchObject({ player: BOB, round: null, avatar: 'owl' });
    expect(h.controller.hasProgress()).toBe(false);
  });

  it('is harmless when nobody is signed in', () => {
    const h = harness();
    expect(() => h.controller.logout()).not.toThrow();
    expect(stateOf(h).player).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// resync
// ---------------------------------------------------------------------------

describe('resync', () => {
  it('is ignored when there is no round', async () => {
    const h = await signedIn();
    expect(await h.controller.resync()).toBe('ignored');
    expect(h.api.getGame).not.toHaveBeenCalled();
  });

  it('says "same", and changes nothing, when the server\'s round matches', async () => {
    const h = await playing();
    await perform(h, 10);
    const before = stateOf(h);
    const listener = vi.fn();
    h.controller.subscribe(listener);

    expect(await h.controller.resync()).toBe('same');
    expect(h.api.getGame).toHaveBeenLastCalledWith(roundOf(h).sessionId);
    expect(stateOf(h)).toBe(before);
    expect(listener).not.toHaveBeenCalled();
  });

  it('says "updated" and shows the new view when another tab made a guess', async () => {
    const h = await playing();
    const id = roundOf(h).sessionId;
    const reaction = roundOf(h).reaction;
    h.fake.playElsewhere(id, 10);

    expect(await h.controller.resync()).toBe('updated');
    const round = roundOf(h);
    expect(round.view).toEqual(h.fake.view(id));
    expect(round.view.guesses.map((g) => g.value)).toEqual([10]);
    expect(round.view.attemptsRemaining).toBe(4);
    expect(round.revision).toBe(1);
    // Nothing was guessed here, but the words on screen belong to an older guess: they now describe the newest one.
    expect(round.reaction).not.toBe(reaction);
    expect(round.reaction).toEqual(resumeReaction(round.view));
    expect(round.reaction?.kind).toBe('resume');
    expect(round.result).toBeNull();
    expect(savedView(h.session)).toEqual(round.view);
    expect(stateOf(h).busy).toBe(false);
  });

  it('says "updated" when another tab used a hint', async () => {
    const h = await playing();
    const id = roundOf(h).sessionId;
    h.fake.playElsewhere(id, 'parity');
    const reaction = roundOf(h).reaction;
    expect(await h.controller.resync()).toBe('updated');
    expect(roundOf(h).view.hints.map((hint) => hint.type)).toEqual(['parity']);
    expect(roundOf(h).revision).toBe(1);
    expect(roundOf(h).reaction).toBe(reaction); // a hint is not a guess: the words on screen are still right
  });

  it('shows a round won in another tab as a result that is not fresh', async () => {
    const h = await playing();
    const id = roundOf(h).sessionId;
    h.fake.playElsewhere(id, 10, 14);
    const reload = deferred<PlayerHistory>(); // hold the history back so the streak is still unknown
    h.api.history.mockReturnValueOnce(reload.promise);

    expect(await h.controller.resync()).toBe('updated');
    const round = roundOf(h);
    expect(round.view).toMatchObject({ status: 'won', secret: 14 });
    expect(round.result).toMatchObject({ fresh: false, streak: null, score: { result: 'win', total: 140 } });
    expect(round.reaction?.kind).toBe('win');
    expect(round.revision).toBe(1);
    expect(h.session.get(KEY_SESSION_ID)).toBeNull();
    expect(h.session.get(KEY_LAST_STATE)).toBeNull();

    reload.resolve(historyFor(ALICE, { totalPoints: 140, currentStreak: 1, bestStreak: 1 }));
    await flush();
  });

  it('shows a round lost in another tab as a result that is not fresh', async () => {
    const h = await playing();
    const id = roundOf(h).sessionId;
    h.fake.playElsewhere(id, 1, 2, 3, 4, 5);

    expect(await h.controller.resync()).toBe('updated');
    expect(roundOf(h).view).toMatchObject({ status: 'lost', secret: 14 });
    expect(roundOf(h).result).toMatchObject({ fresh: false, score: { result: 'loss', total: 5 } });
    expect(roundOf(h).reaction?.kind).toBe('loss');
  });

  it('reloads the history for a round that turned out to be finished, and fills the streak in', async () => {
    const h = await playing();
    h.fake.playElsewhere(roundOf(h).sessionId, 14);
    h.fake.stats.currentStreak = 4;

    await h.controller.resync();
    await flush();
    expect(h.api.history).toHaveBeenCalledTimes(2);
    expect(roundOf(h).result?.streak).toBe(4);
  });

  it('says "same" for a finished round that is still finished on the server', async () => {
    const h = await playing();
    await perform(h, 14);
    expect(await h.controller.resync()).toBe('same');
    expect(roundOf(h).result?.fresh).toBe(true);
  });

  it('is ignored while a request is in flight, and sends nothing', async () => {
    const h = await playing();
    const id = roundOf(h).sessionId;
    const pending = deferred<EnvelopeResult>();
    h.api.guess.mockReturnValueOnce(pending.promise);
    const guessing = h.controller.submitGuess(10);
    h.api.getGame.mockClear();

    expect(await h.controller.resync()).toBe('ignored');
    expect(h.api.getGame).not.toHaveBeenCalled();

    pending.resolve(h.fake.serve.guess(id, '10'));
    await guessing;
  });

  it('is ignored while offline, and sends nothing', async () => {
    const h = await playing();
    h.controller.setOnline(false);
    expect(await h.controller.resync()).toBe('ignored');
    expect(h.api.getGame).not.toHaveBeenCalled();
  });

  it('does not make the controller busy while it waits', async () => {
    const h = await playing();
    const pending = deferred<EnvelopeResult>();
    h.api.getGame.mockReturnValueOnce(pending.promise);
    const syncing = h.controller.resync();
    expect(stateOf(h).busy).toBe(false);
    pending.resolve(h.fake.serve.get(roundOf(h).sessionId));
    await syncing;
  });

  it('drops its answer when a guess started while it was waiting', async () => {
    const h = await playing();
    const id = roundOf(h).sessionId;
    const olderView = deferred<EnvelopeResult>();
    h.api.getGame.mockReturnValueOnce(olderView.promise);
    const syncing = h.controller.resync();

    const guessAnswer = deferred<EnvelopeResult>();
    h.api.guess.mockReturnValueOnce(guessAnswer.promise);
    const guessing = h.controller.submitGuess(10);

    olderView.resolve(h.fake.serve.get(id)); // the view from before the guess
    expect(await syncing).toBe('ignored');

    guessAnswer.resolve(h.fake.serve.guess(id, '10'));
    expect(await guessing).toBe('accepted');
    expect(roundOf(h).view.guesses.map((g) => g.value)).toEqual([10]);
  });

  // Intended: the server is the source of truth, and an answer worked out before a guess that
  // has since been confirmed must not roll the round back. Here the resync asks first, the guess
  // then goes out and is confirmed, and the older answer lands last.
  it('drops its answer when a guess finished while it was waiting', async () => {
    const h = await playing();
    const id = roundOf(h).sessionId;
    const slow = deferred<EnvelopeResult>();
    h.api.getGame.mockReturnValueOnce(slow.promise);
    const syncing = h.controller.resync();
    const answerFromBeforeTheGuess = h.fake.serve.get(id);

    await perform(h, 10);
    slow.resolve(answerFromBeforeTheGuess);

    expect(await syncing).not.toBe('updated');
    const round = roundOf(h);
    expect(round.view.guesses.map((g) => g.value)).toEqual([10]);
    expect(round.view.attemptsRemaining).toBe(4);
    expect(savedView(h.session)).toEqual(round.view);
  });

  it('drops its answer when the round was abandoned while it was waiting', async () => {
    const h = await playing();
    const pending = deferred<EnvelopeResult>();
    h.api.getGame.mockReturnValueOnce(pending.promise);
    const syncing = h.controller.resync();

    h.controller.abandonRound();
    pending.resolve(h.fake.serve.get('session-1'));
    expect(await syncing).toBe('ignored');
    expect(stateOf(h).round).toBeNull();
  });

  it('drops its answer when a different round has been opened while it was waiting', async () => {
    const h = await playing();
    const pending = deferred<EnvelopeResult>();
    h.api.getGame.mockReturnValueOnce(pending.promise);
    const syncing = h.controller.resync();

    h.controller.abandonRound();
    await h.controller.startRound(); // session-2
    pending.resolve(h.fake.serve.get('session-1'));
    expect(await syncing).toBe('ignored');
    expect(roundOf(h).sessionId).toBe('session-2');
  });

  it('returns "failed" and keeps the round when the request cannot be made', async () => {
    const h = await playing();
    await perform(h, 10);
    const before = roundOf(h);
    h.api.getGame.mockRejectedValueOnce(networkError());

    expect(await h.controller.resync()).toBe('failed');
    expect(stateOf(h).round).toEqual(before);
    expect(stateOf(h)).toMatchObject({ busy: false, banner: null });
    expect(h.session.get(KEY_SESSION_ID)).toBe(before.sessionId);
  });

  it('returns "failed" for an error that is not an ApiError too', async () => {
    const h = await playing();
    h.api.getGame.mockRejectedValueOnce(new TypeError('boom'));
    expect(await h.controller.resync()).toBe('failed');
    expect(stateOf(h).round).not.toBeNull();
  });

  it('returns "failed", forgets the round and says so when the server no longer knows it', async () => {
    const h = await playing();
    h.fake.rounds.delete(roundOf(h).sessionId);

    expect(await h.controller.resync()).toBe('failed');
    expect(stateOf(h).round).toBeNull();
    expect(stateOf(h).banner).toEqual({ kind: 'info', message: MESSAGES.roundMissing });
    expect(h.session.get(KEY_SESSION_ID)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// setOnline
// ---------------------------------------------------------------------------

describe('setOnline', () => {
  it('shows an "offline" banner that does not mention a round when none is open', () => {
    const h = harness();
    h.controller.setOnline(false);
    expect(stateOf(h).online).toBe(false);
    expect(stateOf(h).banner).toEqual({ kind: 'offline', message: MESSAGES.offlineNoRound });
    expect(MESSAGES.offlineNoRound).not.toMatch(/round/i);
  });

  it('shows an "offline" banner that says the round is safe when one is open', async () => {
    const h = await playing();
    h.controller.setOnline(false);
    expect(stateOf(h).banner).toEqual({ kind: 'offline', message: MESSAGES.offline });
  });

  it('clears the offline banner when the connection comes back', () => {
    const h = harness();
    h.controller.setOnline(false);
    h.controller.setOnline(true);
    expect(stateOf(h)).toMatchObject({ online: true, banner: null });
  });

  it('asks the server for the round again when the connection comes back', async () => {
    const h = await playing();
    const id = roundOf(h).sessionId;
    h.controller.setOnline(false);
    h.fake.playElsewhere(id, 10); // another tab played while this one was offline
    h.api.getGame.mockClear();

    h.controller.setOnline(true);
    await flush();
    expect(h.api.getGame).toHaveBeenCalledTimes(1);
    expect(h.api.getGame).toHaveBeenCalledWith(id);
    expect(roundOf(h).view.guesses.map((g) => g.value)).toEqual([10]);
  });

  it('has nothing to ask for when it comes back with no round open', async () => {
    const h = await signedIn();
    h.controller.setOnline(false);
    h.controller.setOnline(true);
    await flush();
    expect(h.api.getGame).not.toHaveBeenCalled();
  });

  it('keeps a real error banner when the connection comes back', async () => {
    const h = await playing();
    h.controller.setOnline(false);
    h.api.guess.mockRejectedValueOnce(networkError());
    await h.controller.submitGuess(10);
    expect(stateOf(h).banner).toMatchObject({ kind: 'error' });

    h.controller.setOnline(true);
    expect(stateOf(h).online).toBe(true);
    expect(stateOf(h).banner).toMatchObject({ kind: 'error', message: NETWORK_MESSAGE + ROUND_IS_SAFE });
  });

  it('clears the offline banner, and marks the app online, when a request gets through', async () => {
    const h = await playing();
    h.controller.setOnline(false);
    expect(stateOf(h).banner?.kind).toBe('offline');

    expect(await h.controller.submitGuess(10)).toBe('accepted');
    expect(stateOf(h)).toMatchObject({ online: true, banner: null });
  });

  it('does nothing, and tells nobody, when the state is already what was asked for', () => {
    const h = harness();
    const listener = vi.fn();
    h.controller.subscribe(listener);

    h.controller.setOnline(true);
    expect(listener).not.toHaveBeenCalled();

    h.controller.setOnline(false);
    expect(listener).toHaveBeenCalledTimes(1);
    h.controller.setOnline(false);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('reloads a history that had failed to load when the connection comes back', async () => {
    const h = harness();
    h.api.history.mockRejectedValueOnce(new ApiError('http', HISTORY_MESSAGE, 500));
    await h.controller.signIn('Alice', 'fox');
    await flush();
    expect(stateOf(h).history.status).toBe('error');

    h.controller.setOnline(false);
    h.controller.setOnline(true);
    await flush();
    expect(h.api.history).toHaveBeenCalledTimes(2);
    expect(stateOf(h).history.status).toBe('ready');
  });

  it('leaves a history that loaded fine alone when the connection comes back', async () => {
    const h = await signedIn();
    h.controller.setOnline(false);
    h.controller.setOnline(true);
    await flush();
    expect(h.api.history).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------
// hasProgress, abandonRound, dismissBanner
// ---------------------------------------------------------------------------

describe('hasProgress', () => {
  it('is false with no round', async () => {
    const h = await signedIn();
    expect(h.controller.hasProgress()).toBe(false);
  });

  it('is false for a round with no guesses', async () => {
    const h = await playing();
    expect(h.controller.hasProgress()).toBe(false);
  });

  it('is true after one guess', async () => {
    const h = await playing();
    await perform(h, 10);
    expect(h.controller.hasProgress()).toBe(true);
  });

  it('is true for a guess that was a missed clue', async () => {
    const h = await playing();
    await perform(h, 10, 5);
    expect(h.controller.hasProgress()).toBe(true);
  });

  it('stays false after a refused guess', async () => {
    const h = await playing();
    await h.controller.submitGuess(99);
    expect(h.controller.hasProgress()).toBe(false);
  });

  it('is false once the round is won', async () => {
    const h = await playing();
    await perform(h, 10, 14);
    expect(h.controller.hasProgress()).toBe(false);
  });

  it('is false once the round is lost', async () => {
    const h = await playing();
    await perform(h, 1, 2, 3, 4, 5);
    expect(h.controller.hasProgress()).toBe(false);
  });

  it('is false again after the player logs out', async () => {
    const h = await playing();
    await perform(h, 10);
    h.controller.logout();
    expect(h.controller.hasProgress()).toBe(false);
  });
});

describe('abandonRound', () => {
  it('drops the round from memory and storage without telling the server', async () => {
    const h = await playing();
    await perform(h, 10);
    const calls = h.api.guess.mock.calls.length;

    h.controller.abandonRound();
    expect(stateOf(h).round).toBeNull();
    expect(h.session.get(KEY_SESSION_ID)).toBeNull();
    expect(h.session.get(KEY_LAST_STATE)).toBeNull();
    expect(h.controller.hasProgress()).toBe(false);
    expect(h.api.guess).toHaveBeenCalledTimes(calls);
    expect(h.api.restart).not.toHaveBeenCalled();
    expect(stateOf(h).player).toEqual(ALICE);
  });

  it('is harmless when there is no round', async () => {
    const h = await signedIn();
    expect(() => h.controller.abandonRound()).not.toThrow();
    expect(stateOf(h).round).toBeNull();
  });

  it('takes an error message about the round with it: Retry would have no round to retry', async () => {
    const h = await playing();
    h.api.guess.mockRejectedValueOnce(networkError());
    await h.controller.submitGuess(10);
    expect(stateOf(h).banner).toMatchObject({ kind: 'error' });

    h.controller.abandonRound();
    expect(stateOf(h).banner).toBeNull();
  });

  it('keeps a message that is not about the round (offline, or "your round could not be found")', async () => {
    const h = await playing();
    h.controller.setOnline(false);
    h.controller.abandonRound();
    expect(stateOf(h).banner).toMatchObject({ kind: 'offline' });

    const second = await playing();
    second.api.getGame.mockResolvedValueOnce(SESSION_GONE);
    await second.controller.resync(); // the server lost the round: an info banner, and the round is forgotten
    second.controller.abandonRound(); // what leaving the play screen does next
    expect(stateOf(second).banner).toEqual({ kind: 'info', message: MESSAGES.roundMissing });
  });

  it('does not let a "Play again" that was still on its way open a round on Home afterwards', async () => {
    const h = await playing();
    await perform(h, 14); // won; the result panel's buttons are on screen
    const id = roundOf(h).sessionId;
    const pending = deferred<EnvelopeResult>();
    h.api.restart.mockReturnValueOnce(pending.promise);

    const again = h.controller.playAgain();
    expect(stateOf(h).busy).toBe(true);
    h.controller.abandonRound(); // "Back to home", pressed before the answer arrives
    expect(stateOf(h)).toMatchObject({ round: null, busy: false }); // free again straight away

    pending.resolve(h.fake.serve.restart(id));
    expect(await again).toBe(false);
    expect(stateOf(h).round).toBeNull();
    expect(h.session.get(KEY_SESSION_ID)).toBeNull();
    expect(h.session.get(KEY_LAST_STATE)).toBeNull();
  });
});

describe('dismissBanner', () => {
  it('removes the banner', async () => {
    const h = await playing();
    h.api.guess.mockRejectedValueOnce(networkError());
    await h.controller.submitGuess(10);
    expect(stateOf(h).banner).not.toBeNull();

    h.controller.dismissBanner();
    expect(stateOf(h).banner).toBeNull();
    expect(roundOf(h).view.guesses).toEqual([]);
  });

  it('is harmless when there is no banner', () => {
    const h = harness();
    expect(() => h.controller.dismissBanner()).not.toThrow();
    expect(stateOf(h).banner).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// subscribe
// ---------------------------------------------------------------------------

describe('subscribe', () => {
  it('does not call a new listener until something changes', () => {
    const h = harness();
    const listener = vi.fn();
    h.controller.subscribe(listener);
    expect(listener).not.toHaveBeenCalled();
  });

  it('calls the listener with the new state on every change', () => {
    const h = harness();
    const seen: AppState[] = [];
    h.controller.subscribe((state) => void seen.push(state));

    h.controller.setOnline(false);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toBe(stateOf(h));
    expect(seen[0]?.online).toBe(false);

    h.controller.dismissBanner();
    expect(seen).toHaveLength(2);
    expect(seen[1]).toBe(stateOf(h));
    expect(seen[1]?.banner).toBeNull();
  });

  it('reports busy while a request runs and not busy once it is done', async () => {
    const h = await playing();
    const busy: boolean[] = [];
    h.controller.subscribe((state) => void busy.push(state.busy));

    await h.controller.submitGuess(10);
    expect(busy.length).toBeGreaterThanOrEqual(2);
    expect(busy[0]).toBe(true);
    expect(busy[busy.length - 1]).toBe(false);
  });

  it('tells every subscriber, in the order they subscribed', () => {
    const h = harness();
    const order: string[] = [];
    h.controller.subscribe(() => void order.push('first'));
    h.controller.subscribe(() => void order.push('second'));
    h.controller.setOnline(false);
    expect(order).toEqual(['first', 'second']);
  });

  it('stops calling a listener once it unsubscribes, and leaves the others alone', () => {
    const h = harness();
    const stays = vi.fn();
    const leaves = vi.fn();
    h.controller.subscribe(stays);
    const unsubscribe = h.controller.subscribe(leaves);

    h.controller.setOnline(false);
    expect(leaves).toHaveBeenCalledTimes(1);
    unsubscribe();

    h.controller.setOnline(true);
    expect(leaves).toHaveBeenCalledTimes(1);
    expect(stays).toHaveBeenCalledTimes(2);
  });

  it('returns an unsubscribe function that can be called twice', () => {
    const h = harness();
    const listener = vi.fn();
    const unsubscribe = h.controller.subscribe(listener);
    expect(unsubscribe).toBeTypeOf('function');
    unsubscribe();
    expect(() => unsubscribe()).not.toThrow();
    h.controller.setOnline(false);
    expect(listener).not.toHaveBeenCalled();
  });

  it('tells subscribers about changes made by a request that finishes later', async () => {
    const h = await playing();
    const guesses: number[] = [];
    h.controller.subscribe((state) => void guesses.push(state.round?.view.guesses.length ?? -1));
    await h.controller.submitGuess(10);
    expect(guesses[guesses.length - 1]).toBe(1);
    expect(guesses).toContain(1);
  });
});

// ---------------------------------------------------------------------------
// sameView
// ---------------------------------------------------------------------------

describe('sameView', () => {
  const base = toPublicView(play(createRound(14), 10)); // playing, 4 attempts left, range 11-30, one guess

  it('treats a view and an identical copy as the same', () => {
    expect(sameView(base, JSON.parse(JSON.stringify(base)) as PublicView)).toBe(true);
    expect(sameView(base, base)).toBe(true);
  });

  cases<[string, PublicView]>(
    [
      ['another status and everything that goes with it', toPublicView(play(createRound(14), 10, 14))],
      ['another status and nothing else', { ...base, status: 'lost', secret: 14 }],
      ['fewer attempts left', { ...base, attemptsRemaining: 3 }],
      ['one more guess', { ...base, guesses: [...base.guesses, { value: 12, feedback: 'higher' }] }],
      ['one more hint', { ...base, hints: [{ type: 'parity', parity: 'even', text: 'Even' }] }],
      ['a different lower end of the range', { ...base, interval: { low: 12, high: 30 } }],
      ['a different upper end of the range', { ...base, interval: { low: 11, high: 29 } }],
    ],
    (label) => `tells views apart when they have ${label}`,
    (_label, other) => {
      expect(sameView(base, other), show(other.status)).toBe(false);
      expect(sameView(other, base)).toBe(false);
    },
  );
});
