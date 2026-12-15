// Hash router. First the pure rules (routeFromHash, resolveRoute) as tables, then the Router
// class driven by a hand-written fake of `window`: this run has no DOM.
//
// The fake copies the browser where the router depends on it:
//   - assigning location.hash adds a history entry and fires hashchange later (a microtask);
//   - history.replaceState / pushState change the address and fire nothing;
//   - history.back() moves one entry back later (a microtask) and then fires hashchange.
// A browser delivers hashchange in a later task, not in a microtask, so a click or a server answer cannot be placed
// between history.back() and its event here: races between the browser and the page are left to the browser tests
// (shell.spec.ts, interaction.spec.ts).
// The last describe block checks the fake itself, so the router tests above it can be trusted.

import { describe, expect, it, vi } from 'vitest';
import type { RouteContext, RouteName, RouterOptions } from '../../src/client/core/router.js';
import { ROUTE_HASH, ROUTE_TITLE, Router, resolveRoute, routeFromHash } from '../../src/client/core/router.js';
import { cases, show } from './cases.js';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

describe('ROUTE_HASH and ROUTE_TITLE', () => {
  it('writes the routes as #/, #/home and #/play', () => {
    expect(ROUTE_HASH).toEqual({ welcome: '#/', home: '#/home', play: '#/play' });
  });

  it('gives each route a title that names the game, and no two titles are the same', () => {
    expect(Object.keys(ROUTE_TITLE).sort()).toEqual(['home', 'play', 'welcome']);
    const titles = Object.values(ROUTE_TITLE);
    expect(new Set(titles).size).toBe(3);
    for (const title of titles) expect(title).toContain('Number Quest');
  });
});

// ---------------------------------------------------------------------------
// routeFromHash
// ---------------------------------------------------------------------------

describe('routeFromHash', () => {
  cases<[string, RouteName]>(
    [
      ['', 'welcome'],
      ['#', 'welcome'],
      ['#/', 'welcome'],
      ['#/home', 'home'],
      ['#/play', 'play'],
    ],
    (hash, route) => `maps ${show(hash)} to ${route}`,
    (hash, route) => {
      expect(routeFromHash(hash)).toBe(route);
    },
  );

  cases<[string, RouteName]>(
    [
      ['#/home/', 'home'],
      ['#/play/', 'play'],
      ['#/home?tab=history', 'home'],
      ['#/play?round=3', 'play'],
      ['#/home/?tab=history', 'home'],
      ['#/play/?round=3', 'play'],
      ['#/?welcome=back', 'welcome'],
      ['#/home?next=/play', 'home'], // a slash inside the query is not part of the path
    ],
    (hash, route) => `tolerates a trailing slash or a query: ${show(hash)} is ${route}`,
    (hash, route) => {
      expect(routeFromHash(hash)).toBe(route);
    },
  );

  cases<[string]>(
    [
      ['#/nope'],
      ['#/nope/'],
      ['#/nope?x=1'],
      ['#/home/extra'],
      ['#/play/extra'],
      ['#/home/play'],
      ['#/homepage'],
      ['#/HOME'],
      ['#home'],
      ['#play'],
    ],
    (hash) => `returns null for ${show(hash)}`,
    (hash) => {
      expect(routeFromHash(hash)).toBeNull();
    },
  );

  cases<[RouteName]>(
    [['welcome'], ['home'], ['play']],
    (route) => `reads the canonical address of ${route} back as ${route}`,
    (route) => {
      expect(routeFromHash(ROUTE_HASH[route])).toBe(route);
    },
  );
});

// ---------------------------------------------------------------------------
// resolveRoute: every address in every context
// ---------------------------------------------------------------------------

type Outcome = readonly [route: RouteName, redirected: boolean];

const WELCOME: Outcome = ['welcome', false]; // shown as asked
const HOME: Outcome = ['home', false];
const PLAY: Outcome = ['play', false];
const TO_WELCOME: Outcome = ['welcome', true]; // asked for something else, sent to welcome
const TO_HOME: Outcome = ['home', true];

/** The address each route settles on, written out here rather than read from ROUTE_HASH. */
const SETTLED_HASH: Record<RouteName, string> = { welcome: '#/', home: '#/home', play: '#/play' };

/**
 * The six contexts, in the column order of MATRIX below. A round with nobody signed in should
 * not happen in the app, but the rules still have to give a sensible answer for it.
 */
const CONTEXTS: ReadonlyArray<readonly [label: string, context: RouteContext]> = [
  ['nobody signed in, no round', { hasPlayer: false, round: 'none' }],
  ['nobody signed in, round playing', { hasPlayer: false, round: 'playing' }],
  ['nobody signed in, round finished', { hasPlayer: false, round: 'finished' }],
  ['player signed in, no round', { hasPlayer: true, round: 'none' }],
  ['player signed in, round playing', { hasPlayer: true, round: 'playing' }],
  ['player signed in, round finished', { hasPlayer: true, round: 'finished' }],
];

/**
 * Hand-written expectations. Columns: nobody signed in with round none / playing / finished,
 * then a player signed in with round none / playing / finished.
 */
const MATRIX: ReadonlyArray<readonly [hash: string, outcomes: readonly Outcome[]]> = [
  ['', [WELCOME, WELCOME, WELCOME, WELCOME, WELCOME, WELCOME]],
  ['#', [WELCOME, WELCOME, WELCOME, WELCOME, WELCOME, WELCOME]],
  ['#/', [WELCOME, WELCOME, WELCOME, WELCOME, WELCOME, WELCOME]],
  ['#/home', [TO_WELCOME, TO_WELCOME, TO_WELCOME, HOME, HOME, HOME]],
  ['#/home/', [TO_WELCOME, TO_WELCOME, TO_WELCOME, HOME, HOME, HOME]],
  ['#/play', [TO_WELCOME, TO_WELCOME, TO_WELCOME, TO_HOME, PLAY, TO_HOME]],
  ['#/play?round=2', [TO_WELCOME, TO_WELCOME, TO_WELCOME, TO_HOME, PLAY, TO_HOME]],
  ['#/nope', [TO_WELCOME, TO_WELCOME, TO_WELCOME, TO_WELCOME, TO_WELCOME, TO_WELCOME]],
  ['#/home/extra', [TO_WELCOME, TO_WELCOME, TO_WELCOME, TO_WELCOME, TO_WELCOME, TO_WELCOME]],
  ['#home', [TO_WELCOME, TO_WELCOME, TO_WELCOME, TO_WELCOME, TO_WELCOME, TO_WELCOME]],
];

const CELLS: Array<[string, string, RouteContext, Outcome]> = MATRIX.flatMap(([hash, outcomes]) =>
  CONTEXTS.map(([label, context], column): [string, string, RouteContext, Outcome] => [
    hash,
    label,
    context,
    outcomes[column] as Outcome,
  ]),
);

describe('resolveRoute', () => {
  it('has an expectation for every context in every row of the matrix', () => {
    expect(CONTEXTS).toHaveLength(6);
    for (const [hash, outcomes] of MATRIX) {
      expect(outcomes, `row ${show(hash)}`).toHaveLength(CONTEXTS.length);
    }
  });

  cases<[string, string, RouteContext, Outcome]>(
    CELLS,
    (hash, label, _context, [route, redirected]) =>
      `${show(hash)} with ${label} gives ${route}${redirected ? ' (redirected)' : ''}`,
    (hash, _label, context, [route, redirected]) => {
      expect(resolveRoute(hash, context)).toEqual({ route, hash: SETTLED_HASH[route], redirected });
    },
  );

  it('settles on an address that is itself allowed: resolving it again changes nothing', () => {
    for (const [hash, label, context] of CELLS) {
      const first = resolveRoute(hash, context);
      expect(resolveRoute(first.hash, context), `${show(hash)} with ${label}`).toEqual({
        route: first.route,
        hash: first.hash,
        redirected: false,
      });
    }
  });

  it('does not modify the context it is given', () => {
    const context = Object.freeze({ hasPlayer: true, round: 'playing' }) as RouteContext;
    expect(resolveRoute('#/play', context).route).toBe('play'); // would throw on a write: modules are strict
    expect(context).toEqual({ hasPlayer: true, round: 'playing' });
  });
});

// ---------------------------------------------------------------------------
// A hand-written window
// ---------------------------------------------------------------------------

type FakeSpy = { mock: { calls: ReadonlyArray<readonly unknown[]> } };

/** The address (third argument) of every call to a replaceState / pushState spy. */
function urlsOf(spy: FakeSpy): unknown[] {
  return spy.mock.calls.map((call) => call[2]);
}

/** What location.hash reads for an address such as "#/home" ('#' alone reads as empty). */
function fragmentOf(url: string): string {
  if (!url.startsWith('#')) {
    throw new Error(`FakeWindow only understands fragment addresses such as "#/home", got ${show(url)}`);
  }
  return url === '#' ? '' : url;
}

class FakeWindow {
  private stack: string[];
  private cursor: number;
  private readonly listeners = new Set<() => void>();

  /** Every value assigned to location.hash, in order. */
  readonly assigned: string[] = [];

  readonly replaceState = vi.fn((_state: unknown, _title: string, url: string): void => {
    this.stack[this.cursor] = fragmentOf(url);
  });

  readonly pushState = vi.fn((_state: unknown, _title: string, url: string): void => {
    this.stack.splice(this.cursor + 1); // as in a browser, pushing drops the forward entries
    this.stack.push(fragmentOf(url));
    this.cursor += 1;
  });

  readonly back = vi.fn((): void => {
    this.traverse(-1);
  });

  readonly history = { replaceState: this.replaceState, pushState: this.pushState, back: this.back };

  readonly location: { hash: string };

  /** `entries` is the address history; the current entry is `position` (the last one by default). */
  constructor(entries: readonly string[], position = entries.length - 1) {
    this.stack = [...entries];
    this.cursor = position;
    const fake = this;
    this.location = {
      get hash(): string {
        return fake.currentHash;
      },
      set hash(value: string) {
        fake.assigned.push(value);
        fake.addEntry(value);
      },
    };
  }

  get currentHash(): string {
    return this.stack[this.cursor] ?? '';
  }

  get entries(): string[] {
    return [...this.stack];
  }

  get position(): number {
    return this.cursor;
  }

  get listenerCount(): number {
    return this.listeners.size;
  }

  addEventListener(type: string, listener: () => void): void {
    this.requireHashChange(type);
    this.listeners.add(listener);
  }

  removeEventListener(type: string, listener: () => void): void {
    this.requireHashChange(type);
    this.listeners.delete(listener);
  }

  /** Delivers a hashchange to every listener. */
  fireHashChange(): void {
    for (const listener of [...this.listeners]) {
      if (this.listeners.has(listener)) listener(); // one removed while delivering is skipped, as in a browser
    }
  }

  /** The player presses the browser's Back button. */
  pressBack(): void {
    this.traverse(-1);
  }

  /** The player presses the browser's Forward button. */
  pressForward(): void {
    this.traverse(1);
  }

  /** The player types an address and presses Enter: a new entry, then hashchange. */
  typeAddress(address: string): void {
    this.addEntry(address);
  }

  private addEntry(address: string): void {
    const next = address === '' || address.startsWith('#') ? address : `#${address}`;
    if (next === this.currentHash) return; // same address: no new entry and no event
    this.stack.splice(this.cursor + 1);
    this.stack.push(next);
    this.cursor += 1;
    queueMicrotask(() => this.fireHashChange());
  }

  private traverse(delta: number): void {
    queueMicrotask(() => {
      const target = this.cursor + delta;
      if (target < 0 || target >= this.stack.length) return; // nowhere to go
      const before = this.currentHash;
      this.cursor = target;
      if (this.currentHash !== before) this.fireHashChange(); // hashchange only fires when the fragment differs
    });
  }

  private requireHashChange(type: string): void {
    if (type !== 'hashchange') throw new Error(`FakeWindow only supports the hashchange event, got ${show(type)}`);
  }
}

type RouterWindow = NonNullable<ConstructorParameters<typeof Router>[1]>;

/** What the app would answer when the router asks. */
type Answer = boolean | (() => Promise<boolean>);

function makeHarness(
  options: {
    history?: readonly string[];
    position?: number;
    hasPlayer?: boolean;
    round?: RouteContext['round'];
  } = {},
) {
  const win = new FakeWindow(options.history ?? [''], options.position);

  /** What getContext() returns. Change it between steps to model signing in or a round ending. */
  const context: { hasPlayer: boolean; round: RouteContext['round'] } = {
    hasPlayer: options.hasPlayer ?? true,
    round: options.round ?? 'playing',
  };

  /** The app's side of the conversation. Change it between steps. */
  const app: { confirmNeeded: boolean; answer: Answer } = { confirmNeeded: false, answer: false };

  const onRoute = vi.fn<RouterOptions['onRoute']>();
  const needsConfirmation = vi.fn<RouterOptions['needsConfirmation']>(() => app.confirmNeeded);
  const confirmLeave = vi.fn<RouterOptions['confirmLeave']>(async () =>
    typeof app.answer === 'function' ? app.answer() : app.answer,
  );

  const router = new Router(
    { getContext: () => context, onRoute, needsConfirmation, confirmLeave },
    win as unknown as RouterWindow,
  );

  return { win, router, context, app, onRoute, needsConfirmation, confirmLeave };
}

type Harness = ReturnType<typeof makeHarness>;

function clearCalls(h: Harness): void {
  h.onRoute.mockClear();
  h.needsConfirmation.mockClear();
  h.confirmLeave.mockClear();
  h.win.replaceState.mockClear();
  h.win.pushState.mockClear();
  h.win.back.mockClear();
  h.win.assigned.length = 0;
}

/** Starts the router and forgets what start() did, so a test can look only at what follows. */
function startQuietly(h: Harness): void {
  h.router.start();
  clearCalls(h);
}

/**
 * The player reached the play screen from home: history is #/, #/home, #/play, a round is in
 * progress and the app wants a say before they leave it.
 */
function onPlayScreen(): Harness {
  const h = makeHarness({ history: ['#/', '#/home', '#/play'] });
  startQuietly(h);
  expect(h.router.route).toBe('play');
  h.app.confirmNeeded = true;
  return h;
}

/** Home is on screen, and the app has pushed Play on top of it: the router knows which entry is behind Play. */
async function playPushedFromHome(): Promise<Harness> {
  const h = makeHarness({ history: ['#/', '#/home'], hasPlayer: true, round: 'playing' });
  startQuietly(h);
  await h.router.navigate('play');
  await flush();
  clearCalls(h);
  return h;
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** Lets every queued microtask and promise reaction run before the test looks at the result. */
function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Router drops the promise returned by its hashchange handler (`void this.onHashChange()`), so a
 * failure inside it would be reported as an unhandled rejection. This collects such failures.
 */
function captureHandlerFailures(router: Router): unknown[] {
  const failures: unknown[] = [];
  const host = router as unknown as { onHashChange?: () => Promise<void> };
  if (typeof host.onHashChange !== 'function') {
    throw new Error('Router no longer has onHashChange: update captureHandlerFailures');
  }
  const original = host.onHashChange.bind(host);
  host.onHashChange = () => {
    const run = original();
    run.catch((error: unknown) => failures.push(error));
    return run;
  };
  return failures;
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

describe('Router before start()', () => {
  it('has no route, has reported nothing and is not listening yet', () => {
    const h = makeHarness({ history: ['#/home'] });

    expect(h.router.route).toBeNull();
    expect(h.onRoute).not.toHaveBeenCalled();
    expect(h.win.listenerCount).toBe(0);
    expect(h.win.entries).toEqual(['#/home']);
  });
});

describe('Router.start()', () => {
  it('replaces an empty address with #/ and reports welcome with no previous route', () => {
    const h = makeHarness({ history: [''] });

    h.router.start();

    expect(h.win.location.hash).toBe('#/');
    expect(urlsOf(h.win.replaceState)).toEqual(['#/']);
    expect(h.win.entries).toEqual(['#/']); // replaced in place: no new history entry
    expect(h.win.pushState).not.toHaveBeenCalled();
    expect(h.onRoute.mock.calls).toEqual([['welcome', null]]);
    expect(h.router.route).toBe('welcome');
  });

  it('never asks a question while starting, even if every move would need one', () => {
    const h = makeHarness({ history: ['#/play'], hasPlayer: true, round: 'playing' });
    h.app.confirmNeeded = true;

    h.router.start();

    expect(h.confirmLeave).not.toHaveBeenCalled();
    expect(h.onRoute.mock.calls).toEqual([['play', null]]);
  });

  it('leaves #/ alone, even for a signed-in player with a round in progress', () => {
    const h = makeHarness({ history: ['#/'], hasPlayer: true, round: 'playing' });

    h.router.start();

    expect(h.win.replaceState).not.toHaveBeenCalled();
    expect(h.win.pushState).not.toHaveBeenCalled();
    expect(h.win.assigned).toEqual([]);
    expect(h.win.entries).toEqual(['#/']);
    expect(h.onRoute.mock.calls).toEqual([['welcome', null]]);
  });

  it('shows home for #/home when a player is signed in, without touching the address', () => {
    const h = makeHarness({ history: ['#/home'], hasPlayer: true, round: 'none' });

    h.router.start();

    expect(h.win.replaceState).not.toHaveBeenCalled();
    expect(h.win.entries).toEqual(['#/home']);
    expect(h.onRoute.mock.calls).toEqual([['home', null]]);
    expect(h.router.route).toBe('home');
  });

  it('redirects #/home to #/ with replaceState when nobody is signed in, adding no history entry', () => {
    const h = makeHarness({ history: ['#/home'], hasPlayer: false });

    h.router.start();

    expect(urlsOf(h.win.replaceState)).toEqual(['#/']);
    expect(h.win.entries).toEqual(['#/']);
    expect(h.win.pushState).not.toHaveBeenCalled();
    expect(h.win.assigned).toEqual([]);
    expect(h.onRoute.mock.calls).toEqual([['welcome', null]]); // only the screen it ended on, never home
    expect(h.router.route).toBe('welcome');
  });

  it('redirects #/play to #/ when nobody is signed in, even with a round in progress', () => {
    const h = makeHarness({ history: ['#/play'], hasPlayer: false, round: 'playing' });

    h.router.start();

    expect(urlsOf(h.win.replaceState)).toEqual(['#/']);
    expect(h.win.entries).toEqual(['#/']);
    expect(h.onRoute.mock.calls).toEqual([['welcome', null]]);
  });

  cases<[RouteContext['round']]>(
    [['none'], ['finished']],
    (round) => `redirects #/play to #/home when a player is signed in but the round is ${round}`,
    (round) => {
      const h = makeHarness({ history: ['#/play'], hasPlayer: true, round });

      h.router.start();

      expect(urlsOf(h.win.replaceState)).toEqual(['#/home']);
      expect(h.win.entries).toEqual(['#/home']);
      expect(h.win.pushState).not.toHaveBeenCalled();
      expect(h.onRoute.mock.calls).toEqual([['home', null]]);
    },
  );

  it('shows play for #/play when a player has a round in progress, without touching the address', () => {
    const h = makeHarness({ history: ['#/play'], hasPlayer: true, round: 'playing' });

    h.router.start();

    expect(h.win.replaceState).not.toHaveBeenCalled();
    expect(h.win.pushState).not.toHaveBeenCalled();
    expect(h.win.entries).toEqual(['#/play']);
    expect(h.onRoute.mock.calls).toEqual([['play', null]]);
    expect(h.router.route).toBe('play');
  });

  it('replaces an unknown address with #/ even for a signed-in player', () => {
    const h = makeHarness({ history: ['#/nope'], hasPlayer: true, round: 'playing' });

    h.router.start();

    expect(urlsOf(h.win.replaceState)).toEqual(['#/']);
    expect(h.win.entries).toEqual(['#/']);
    expect(h.onRoute.mock.calls).toEqual([['welcome', null]]);
  });

  cases<[string]>(
    [['#/home/'], ['#/home?tab=history'], ['#/home/?tab=history']],
    (hash) => `rewrites ${show(hash)} to the canonical #/home`,
    (hash) => {
      const h = makeHarness({ history: [hash], hasPlayer: true, round: 'none' });

      h.router.start();

      expect(urlsOf(h.win.replaceState)).toEqual(['#/home']);
      expect(h.win.entries).toEqual(['#/home']);
      expect(h.onRoute.mock.calls).toEqual([['home', null]]);
    },
  );

  it('reads the context when it starts, not when it was built', () => {
    const h = makeHarness({ history: ['#/home'], hasPlayer: false });
    h.context.hasPlayer = true; // signed in after the router was built

    h.router.start();

    expect(h.win.replaceState).not.toHaveBeenCalled();
    expect(h.onRoute.mock.calls).toEqual([['home', null]]);
  });
});

describe('Router.navigate()', () => {
  describe('moving between routes', () => {
    cases<[string, readonly string[], RouteName, readonly string[], RouteName, RouteName]>(
      [
        ['welcome to home', ['#/'], 'home', ['#/', '#/home'], 'home', 'welcome'],
        ['home to play', ['#/', '#/home'], 'play', ['#/', '#/home', '#/play'], 'play', 'home'],
        ['home to welcome', ['#/', '#/home'], 'welcome', ['#/', '#/home', '#/'], 'welcome', 'home'],
        [
          'play to home',
          ['#/', '#/home', '#/play'],
          'home',
          ['#/', '#/home', '#/play', '#/home'],
          'home',
          'play',
        ],
      ],
      (title) => `pushes a new history entry for ${title} and reports it once`,
      async (_title, history, target, expectedEntries, reportedRoute, reportedPrevious) => {
        const h = makeHarness({ history, hasPlayer: true, round: 'playing' });
        startQuietly(h);

        const moved = await h.router.navigate(target);
        await flush(); // the browser announces the new address; the router must not report it again

        expect(moved).toBe(true);
        expect(h.win.entries).toEqual(expectedEntries);
        expect(h.win.location.hash).toBe(expectedEntries[expectedEntries.length - 1]);
        expect(h.win.replaceState).not.toHaveBeenCalled();
        expect(h.router.route).toBe(target);
        expect(h.onRoute.mock.calls).toEqual([[reportedRoute, reportedPrevious]]);
        expect(h.confirmLeave).not.toHaveBeenCalled();
      },
    );

    it('replaces the current entry instead of pushing when asked to', async () => {
      const h = makeHarness({ history: ['#/'] });
      startQuietly(h);

      const moved = await h.router.navigate('home', 'replace');
      await flush();

      expect(moved).toBe(true);
      expect(h.win.entries).toEqual(['#/home']);
      expect(urlsOf(h.win.replaceState)).toEqual(['#/home']);
      expect(h.onRoute.mock.calls).toEqual([['home', 'welcome']]);
    });

    it('does not swallow the next real Back press after pushing', async () => {
      const h = makeHarness({ history: ['#/'] });
      startQuietly(h);
      await h.router.navigate('home');
      await flush();

      h.win.pressBack();
      await flush();

      expect(h.router.route).toBe('welcome');
      expect(h.win.location.hash).toBe('#/');
      expect(h.onRoute.mock.calls).toEqual([
        ['home', 'welcome'],
        ['welcome', 'home'],
      ]);
    });
  });

  describe('going back to the Home the app came from', () => {
    it('steps back to that Home entry instead of pushing a second one on top of Play', async () => {
      const h = await playPushedFromHome();

      const moved = await h.router.navigate('home');
      await flush();

      expect(moved).toBe(true);
      expect(h.win.back).toHaveBeenCalledOnce();
      expect(h.win.assigned).toEqual([]); // nothing was pushed
      expect(h.win.entries).toEqual(['#/', '#/home', '#/play']); // Play is only ahead of the player now
      expect(h.win.position).toBe(1);
      expect(h.router.route).toBe('home');
      expect(h.onRoute.mock.calls).toEqual([['home', 'play']]); // reported once, not again for the browser's event
    });

    it('leaves the Back button one press away from the page before the app', async () => {
      const h = await playPushedFromHome();
      await h.router.navigate('home');
      await flush();

      h.win.pressBack();
      await flush();

      expect(h.router.route).toBe('welcome');
      expect(h.win.location.hash).toBe('#/');
      expect(h.onRoute.mock.calls).toEqual([
        ['home', 'play'],
        ['welcome', 'home'],
      ]);
    });

    it('asks once when the round has guesses, then steps back', async () => {
      const h = await playPushedFromHome();
      h.app.confirmNeeded = true;
      h.app.answer = true;

      const moved = await h.router.navigate('home');
      await flush();

      expect(moved).toBe(true);
      expect(h.confirmLeave).toHaveBeenCalledOnce(); // the browser's own event does not ask again
      expect(h.win.back).toHaveBeenCalledOnce();
      expect(h.router.route).toBe('home');
    });

    it('stays on Play, without stepping back, when the player keeps playing', async () => {
      const h = await playPushedFromHome();
      h.app.confirmNeeded = true;
      h.app.answer = false;

      const moved = await h.router.navigate('home');
      await flush();

      expect(moved).toBe(false);
      expect(h.win.back).not.toHaveBeenCalled();
      expect(h.router.route).toBe('play');
      expect(h.win.location.hash).toBe('#/play');
    });

    it('pushes Home when the app did not push Play itself (a reload, a typed address)', async () => {
      const h = makeHarness({ history: ['#/', '#/home', '#/play'], hasPlayer: true, round: 'playing' });
      startQuietly(h);

      await h.router.navigate('home');
      await flush();

      expect(h.win.back).not.toHaveBeenCalled();
      expect(h.win.entries).toEqual(['#/', '#/home', '#/play', '#/home']);
    });

    it('forgets where it came from once the browser has moved through the history', async () => {
      const h = await playPushedFromHome();
      h.win.pressBack(); // the player uses the browser: Home
      await flush();
      h.win.pressForward(); // and Play again
      await flush();
      expect(h.router.route).toBe('play');
      clearCalls(h);

      await h.router.navigate('home');
      await flush();

      expect(h.win.back).not.toHaveBeenCalled();
      expect(h.win.assigned).toEqual(['#/home']);
      expect(h.router.route).toBe('home');
    });

    it('still steps back after the Back button of the browser was answered with Keep playing', async () => {
      const h = await playPushedFromHome();
      h.app.confirmNeeded = true;
      h.app.answer = false;
      h.win.pressBack(); // asks; the player keeps playing, and the router puts the Play entry back on top of Home
      await flush();
      expect(h.win.entries).toEqual(['#/', '#/home', '#/play']);
      expect(h.router.route).toBe('play');
      clearCalls(h);

      h.app.answer = true;
      expect(await h.router.navigate('home')).toBe(true); // the Home button on the screen; the player leaves the round
      await flush();

      expect(h.win.back).toHaveBeenCalledOnce(); // back to the Home entry, as if the browser's button had never been used
      expect(h.win.assigned).toEqual([]);
      expect(h.win.entries).toEqual(['#/', '#/home', '#/play']);
      expect(h.win.position).toBe(1);
      expect(h.onRoute.mock.calls).toEqual([['home', 'play']]);
    });

    it('pushes Home after the Back button of the browser was pressed again while its question was open', async () => {
      // Then it is not known how far back the player has gone, so nothing is assumed about the entry behind Play.
      const h = await playPushedFromHome();
      h.app.confirmNeeded = true;
      const answer = deferred<boolean>();
      h.app.answer = () => answer.promise;
      h.win.pressBack();
      await flush();
      h.win.pressBack(); // again, while the question is open
      await flush();
      answer.resolve(false);
      await flush();
      expect(h.router.route).toBe('play');
      clearCalls(h);

      h.app.answer = true;
      await h.router.navigate('home');
      await flush();

      expect(h.win.back).not.toHaveBeenCalled();
      expect(h.win.assigned).toEqual(['#/home']);
      expect(h.router.route).toBe('home');
    });

    it('pushes Home as usual when the browser does not move', async () => {
      vi.useFakeTimers();
      try {
        const h = makeHarness({ history: ['#/', '#/home'], hasPlayer: true, round: 'playing' });
        startQuietly(h);
        await h.router.navigate('play');
        await vi.advanceTimersByTimeAsync(0);
        clearCalls(h);
        h.win.back.mockImplementation(() => undefined); // nowhere to go back to: no event ever arrives

        const moving = h.router.navigate('home');
        await vi.advanceTimersByTimeAsync(1000);

        expect(await moving).toBe(true);
        expect(h.win.assigned).toEqual(['#/home']);
        expect(h.router.route).toBe('home');
      } finally {
        vi.useRealTimers();
      }
    });

    // The app asks for Home on every change of its state while the round is gone (the round is dropped, then the
    // message is set, then the busy flag clears), and `route` still says Play until the browser has answered.
    it('goes back only once when Home is asked for again before the browser has answered', async () => {
      const h = await playPushedFromHome();

      const asked = [1, 2, 3, 4].map(() => h.router.navigate('home', 'replace'));
      await flush();

      expect(await Promise.all(asked)).toEqual([true, true, true, true]);
      expect(h.win.back).toHaveBeenCalledOnce();
      expect(h.win.entries).toEqual(['#/', '#/home', '#/play']);
      expect(h.win.position).toBe(1); // one step, so still inside the app
      expect(h.router.route).toBe('home');
      expect(h.onRoute.mock.calls).toEqual([['home', 'play']]);
      expect(h.confirmLeave).not.toHaveBeenCalled();
    });

    it('lets the step finish on the welcome screen when the player signs out while it is on its way', async () => {
      const h = await playPushedFromHome();

      const stepping = h.router.navigate('home', 'replace');
      h.context.hasPlayer = false; // logged out before the browser answered
      const signedOut = h.router.navigate('welcome', 'replace');
      await flush();

      expect(await stepping).toBe(true); // it moved, to where the guards allowed: the welcome screen, not Home
      expect(await signedOut).toBe(true);
      expect(h.win.back).toHaveBeenCalledOnce();
      expect(h.router.route).toBe('welcome');
      expect(h.win.location.hash).toBe('#/');
      expect(h.onRoute.mock.calls).toEqual([['welcome', 'play']]);
    });

    it('steps back again for the next round once the first step is over', async () => {
      const h = await playPushedFromHome();
      await Promise.all([h.router.navigate('home', 'replace'), h.router.navigate('home', 'replace')]);
      await flush();

      await h.router.navigate('play'); // a second round, pushed on top of the same Home
      await flush();
      const moved = await h.router.navigate('home');
      await flush();

      expect(moved).toBe(true);
      expect(h.win.back).toHaveBeenCalledTimes(2); // once for each round
      expect(h.win.position).toBe(1);
      expect(h.router.route).toBe('home');
    });

    it('is ready for another step after one the browser never answered', async () => {
      vi.useFakeTimers();
      try {
        const h = makeHarness({ history: ['#/', '#/home'], hasPlayer: true, round: 'playing' });
        startQuietly(h);
        await h.router.navigate('play');
        await vi.advanceTimersByTimeAsync(0);
        clearCalls(h);
        h.win.back.mockImplementation(() => undefined); // no event ever arrives

        const first = h.router.navigate('home');
        await vi.advanceTimersByTimeAsync(1000);
        await first;
        await h.router.navigate('play');
        await vi.advanceTimersByTimeAsync(0);
        const second = h.router.navigate('home');
        await vi.advanceTimersByTimeAsync(1000);
        await second;

        expect(h.win.back).toHaveBeenCalledTimes(2); // the second step was tried: nothing was left waiting
        expect(h.router.route).toBe('home');
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('a question answered after the round was lost', () => {
    // The question is a dialog and the page goes on while it is open. When the server loses the round meanwhile, the app
    // drops it and asks for Home (it does so on every change of its state), so by the time "Leave round" is pressed the
    // router is already on Home.
    it('does not move again when the player leaves a round that is already gone', async () => {
      const h = await playPushedFromHome();
      h.app.confirmNeeded = true;
      const answer = deferred<boolean>();
      h.app.answer = () => answer.promise;

      const asking = h.router.navigate('home'); // the Home button on the screen
      await flush();
      expect(h.confirmLeave).toHaveBeenCalledOnce();

      h.context.round = 'none'; // the round is lost; nothing is left to lose
      h.app.confirmNeeded = false;
      await h.router.navigate('home', 'replace'); // what the app asks for then
      await flush();
      expect(h.router.route).toBe('home');
      expect(h.onRoute.mock.calls).toEqual([['home', 'play']]);

      answer.resolve(true);
      expect(await asking).toBe(true); // the player is where they asked to be
      await flush();

      expect(h.onRoute.mock.calls).toEqual([['home', 'play']]); // Home was not built a second time
      expect(h.win.assigned).toEqual([]);
      expect(h.win.back).toHaveBeenCalledOnce(); // and the history was not touched again
    });

    it('does not rebuild the welcome screen either when the player was signed out meanwhile', async () => {
      const h = await playPushedFromHome();
      h.app.confirmNeeded = true;
      const answer = deferred<boolean>();
      h.app.answer = () => answer.promise;

      const asking = h.router.navigate('home');
      await flush();
      h.context.hasPlayer = false; // the server no longer knows the player
      h.context.round = 'none';
      h.app.confirmNeeded = false;
      await h.router.navigate('welcome', 'replace');
      await flush();
      expect(h.router.route).toBe('welcome');

      answer.resolve(true);
      expect(await asking).toBe(false); // Home was asked for, and the player is on the welcome screen
      await flush();

      expect(h.router.route).toBe('welcome');
      expect(h.onRoute.mock.calls).toEqual([['welcome', 'play']]);
    });
  });

  describe('the guards still apply', () => {
    it('stays on welcome when asked for home with nobody signed in', async () => {
      const h = makeHarness({ history: ['#/'], hasPlayer: false });
      startQuietly(h);

      await h.router.navigate('home');
      await flush();

      expect(h.router.route).toBe('welcome');
      expect(h.win.location.hash).toBe('#/');
      expect(h.win.entries).toEqual(['#/']);
    });

    cases<[RouteContext['round']]>(
      [['none'], ['finished']],
      (round) => `stays on home when asked for play and the round is ${round}`,
      async (round) => {
        const h = makeHarness({ history: ['#/', '#/home'], hasPlayer: true, round });
        startQuietly(h);

        await h.router.navigate('play');
        await flush();

        expect(h.router.route).toBe('home');
        expect(h.win.location.hash).toBe('#/home');
        expect(h.win.entries).toEqual(['#/', '#/home']);
      },
    );

    it('lands on home, not play, when a signed-in player has no round and asks for play from welcome', async () => {
      const h = makeHarness({ history: ['#/'], hasPlayer: true, round: 'none' });
      startQuietly(h);

      await h.router.navigate('play');
      await flush();

      expect(h.router.route).toBe('home');
      expect(h.win.location.hash).toBe('#/home');
    });

    it('sees a player who signed in after start()', async () => {
      const h = makeHarness({ history: ['#/'], hasPlayer: false });
      startQuietly(h);
      h.context.hasPlayer = true;

      await h.router.navigate('home');
      await flush();

      expect(h.router.route).toBe('home');
      expect(h.win.entries).toEqual(['#/', '#/home']);
    });
  });

  describe('leaving a round in progress', () => {
    it('asks needsConfirmation and then confirmLeave about the move, and waits for the answer', async () => {
      const h = onPlayScreen();
      const answer = deferred<boolean>();
      h.app.answer = () => answer.promise;

      const pending = h.router.navigate('home');
      await flush();

      expect(h.needsConfirmation).toHaveBeenCalledWith('play', 'home');
      expect(h.confirmLeave.mock.calls).toEqual([['play', 'home']]);
      // Nothing has moved while the question is open.
      expect(h.router.route).toBe('play');
      expect(h.win.location.hash).toBe('#/play');
      expect(h.win.entries).toEqual(['#/', '#/home', '#/play']);
      expect(h.onRoute).not.toHaveBeenCalled();

      answer.resolve(true);
      await expect(pending).resolves.toBe(true);
    });

    it('stays put and resolves false when the player says no', async () => {
      const h = onPlayScreen();
      h.app.answer = false;

      const moved = await h.router.navigate('home');
      await flush();

      expect(moved).toBe(false);
      expect(h.router.route).toBe('play');
      expect(h.win.location.hash).toBe('#/play');
      expect(h.win.entries).toEqual(['#/', '#/home', '#/play']);
      expect(h.win.position).toBe(2);
      expect(h.win.assigned).toEqual([]);
      expect(h.win.replaceState).not.toHaveBeenCalled();
      expect(h.win.pushState).not.toHaveBeenCalled();
      expect(h.onRoute).not.toHaveBeenCalled();
    });

    it('moves and resolves true when the player says yes', async () => {
      const h = onPlayScreen();
      h.app.answer = true;

      const moved = await h.router.navigate('home');
      await flush();

      expect(moved).toBe(true);
      expect(h.router.route).toBe('home');
      expect(h.win.location.hash).toBe('#/home');
      expect(h.win.entries).toEqual(['#/', '#/home', '#/play', '#/home']);
      expect(h.onRoute.mock.calls).toEqual([['home', 'play']]);
      expect(h.confirmLeave).toHaveBeenCalledTimes(1);
    });

    it('does not ask when navigating to the route it is already on', async () => {
      const h = onPlayScreen(); // needsConfirmation answers yes to everything

      const moved = await h.router.navigate('play');
      await flush();

      expect(moved).toBe(true);
      expect(h.confirmLeave).not.toHaveBeenCalled();
      expect(h.router.route).toBe('play');
      expect(h.win.location.hash).toBe('#/play');
      expect(h.win.entries).toEqual(['#/', '#/home', '#/play']); // no duplicate entry
    });

    it('does not ask when needsConfirmation says the move is free', async () => {
      const h = onPlayScreen();
      h.app.confirmNeeded = false;

      const moved = await h.router.navigate('home');
      await flush();

      expect(moved).toBe(true);
      expect(h.needsConfirmation).toHaveBeenCalledWith('play', 'home');
      expect(h.confirmLeave).not.toHaveBeenCalled();
      expect(h.router.route).toBe('home');
      expect(h.win.location.hash).toBe('#/home');
    });

    it('does not move when the question itself fails', async () => {
      const h = onPlayScreen();
      h.app.answer = () => Promise.reject(new Error('dialog crashed'));

      // Rejecting and resolving false are both reasonable; moving is not.
      const outcome = await h.router.navigate('home').then(
        (moved) => moved,
        () => 'rejected' as const,
      );
      await flush();

      expect(outcome).not.toBe(true);
      expect(h.router.route).toBe('play');
      expect(h.win.location.hash).toBe('#/play');
      expect(h.win.entries).toEqual(['#/', '#/home', '#/play']);
      expect(h.onRoute).not.toHaveBeenCalled();
    });
  });
});

describe('Router when the browser changes the address (Back, Forward, typing)', () => {
  describe('Back from play to home while the app wants a say', () => {
    it('puts the old address back with pushState and asks before deciding', async () => {
      const h = onPlayScreen();
      const answer = deferred<boolean>();
      h.app.answer = () => answer.promise;

      h.win.pressBack();
      await flush();

      expect(h.needsConfirmation).toHaveBeenCalledWith('play', 'home');
      expect(urlsOf(h.win.pushState)).toEqual(['#/play']);
      expect(h.win.location.hash).toBe('#/play'); // restored while the question is open
      expect(h.confirmLeave.mock.calls).toEqual([['play', 'home']]);
      expect(h.router.route).toBe('play');
      expect(h.onRoute).not.toHaveBeenCalled();

      answer.resolve(false);
      await flush();
    });

    it('stays on play with the address #/play when the answer is no', async () => {
      const h = onPlayScreen();
      h.app.answer = false;

      h.win.pressBack();
      await flush();

      expect(h.router.route).toBe('play');
      expect(h.win.location.hash).toBe('#/play');
      expect(h.win.entries).toEqual(['#/', '#/home', '#/play']); // history looks as it did before the press
      expect(h.win.position).toBe(2);
      expect(h.win.back).not.toHaveBeenCalled();
      expect(h.onRoute).not.toHaveBeenCalled();
      expect(h.confirmLeave).toHaveBeenCalledTimes(1);
    });

    it('asks again on the next Back press after the player stayed', async () => {
      const h = onPlayScreen();
      h.app.answer = false;

      h.win.pressBack();
      await flush();
      h.win.pressBack();
      await flush();

      expect(h.confirmLeave.mock.calls).toEqual([
        ['play', 'home'],
        ['play', 'home'],
      ]);
      expect(h.router.route).toBe('play');
      expect(h.win.location.hash).toBe('#/play');
      expect(h.win.entries).toEqual(['#/', '#/home', '#/play']);
    });

    it('ends on #/home and reports home when the answer is yes', async () => {
      const h = onPlayScreen();
      h.app.answer = true;

      h.win.pressBack();
      await flush();

      expect(h.router.route).toBe('home');
      expect(h.win.location.hash).toBe('#/home');
      expect(h.onRoute.mock.calls).toEqual([['home', 'play']]); // once, not again for the router's own step back
      expect(h.confirmLeave.mock.calls).toEqual([['play', 'home']]); // and no second question either
    });

    it('does not leave a temporary hashchange listener behind', async () => {
      const h = onPlayScreen();
      const before = h.win.listenerCount;
      h.app.answer = true;

      h.win.pressBack();
      await flush();

      expect(before).toBe(1); // the router's own listener
      expect(h.win.listenerCount).toBe(before);
    });

    it('handles the next Back press normally after the player agreed to leave', async () => {
      const h = onPlayScreen();
      h.app.answer = true;
      h.win.pressBack();
      await flush();
      h.app.confirmNeeded = false; // home to welcome costs nothing
      h.onRoute.mockClear();

      h.win.pressBack();
      await flush();

      expect(h.router.route).toBe('welcome');
      expect(h.win.location.hash).toBe('#/');
      expect(h.onRoute.mock.calls).toEqual([['welcome', 'home']]);
    });
  });

  describe('a change that needs no confirmation', () => {
    it('just settles: no pushState, no replaceState, no question', async () => {
      const h = onPlayScreen();
      h.app.confirmNeeded = false;

      h.win.pressBack();
      await flush();

      expect(h.needsConfirmation).toHaveBeenCalledWith('play', 'home');
      expect(h.router.route).toBe('home');
      expect(h.win.location.hash).toBe('#/home');
      expect(h.onRoute.mock.calls).toEqual([['home', 'play']]);
      expect(h.win.pushState).not.toHaveBeenCalled();
      expect(h.win.replaceState).not.toHaveBeenCalled();
      expect(h.confirmLeave).not.toHaveBeenCalled();
    });

    it('reports welcome after Back from home when the round is not at stake', async () => {
      const h = makeHarness({ history: ['#/', '#/home'], hasPlayer: true, round: 'none' });
      startQuietly(h);

      h.win.pressBack();
      await flush();

      expect(h.router.route).toBe('welcome');
      expect(h.win.location.hash).toBe('#/');
      expect(h.onRoute.mock.calls).toEqual([['welcome', 'home']]);
      expect(h.win.pushState).not.toHaveBeenCalled();
    });

    it('sends Forward to #/play back to home when there is no round left to resume', async () => {
      const h = makeHarness({ history: ['#/', '#/home', '#/play'], position: 1, round: 'finished' });
      startQuietly(h);
      expect(h.router.route).toBe('home');

      h.win.pressForward();
      await flush();

      expect(h.router.route).toBe('home');
      expect(h.win.location.hash).toBe('#/home');
      expect(urlsOf(h.win.replaceState)).toEqual(['#/home']); // fixed in place
      expect(h.win.entries).toHaveLength(3);
      expect(h.confirmLeave).not.toHaveBeenCalled();
    });

    it('replaces an address the player typed and the app does not know with #/', async () => {
      const h = makeHarness({ history: ['#/', '#/home'], hasPlayer: true, round: 'none' });
      startQuietly(h);

      h.win.typeAddress('#/nope');
      await flush();

      expect(h.router.route).toBe('welcome');
      expect(h.win.location.hash).toBe('#/');
      expect(urlsOf(h.win.replaceState)).toEqual(['#/']);
      expect(h.win.entries).toHaveLength(3); // the typed entry was rewritten, not followed by another
      expect(h.onRoute.mock.calls).toEqual([['welcome', 'home']]);
    });

    it('does not ask when the typed address is only another spelling of the route being played', async () => {
      const h = onPlayScreen();

      h.win.typeAddress('#/play/?round=2');
      await flush();

      expect(h.confirmLeave).not.toHaveBeenCalled();
      expect(h.router.route).toBe('play');
      expect(h.win.location.hash).toBe('#/play'); // tidied
    });
  });

  describe('typing an unknown address while a round is in progress', () => {
    it('asks about the welcome screen, which is where the guard would send the player', async () => {
      const h = onPlayScreen();
      const answer = deferred<boolean>();
      h.app.answer = () => answer.promise;

      h.win.typeAddress('#/nope');
      await flush();

      expect(h.confirmLeave.mock.calls).toEqual([['play', 'welcome']]);
      expect(h.win.location.hash).toBe('#/play');

      answer.resolve(false);
      await flush();
    });

    it('stays on play at #/play when the answer is no', async () => {
      const h = onPlayScreen();
      h.app.answer = false;

      h.win.typeAddress('#/nope');
      await flush();

      expect(h.router.route).toBe('play');
      expect(h.win.location.hash).toBe('#/play');
      expect(h.onRoute).not.toHaveBeenCalled();
    });

    it('goes to welcome at #/ when the answer is yes', async () => {
      const h = onPlayScreen();
      h.app.answer = true;

      h.win.typeAddress('#/nope');
      await flush();

      expect(h.router.route).toBe('welcome');
      expect(h.win.location.hash).toBe('#/');
      expect(h.onRoute.mock.calls).toEqual([['welcome', 'play']]);
    });
  });

  describe('a second press while the question is open', () => {
    it('does not open a second question', async () => {
      const h = onPlayScreen();
      const answer = deferred<boolean>();
      h.app.answer = () => answer.promise;

      h.win.pressBack(); // opens the question
      await flush();
      h.win.pressBack(); // pressed again while it is still open
      await flush();

      expect(h.confirmLeave).toHaveBeenCalledTimes(1);

      answer.resolve(false);
      await flush();
    });

    // The player said stay, so the screen is play and the address must read #/play, whatever
    // else was pressed while the question was open. This can happen in the app: its question is
    // a modal dialog, which does not stop the browser's own Back button.
    it('still leaves the address on #/play when the player stays', async () => {
      const h = onPlayScreen();
      const answer = deferred<boolean>();
      h.app.answer = () => answer.promise;

      h.win.pressBack();
      await flush();
      h.win.pressBack();
      await flush();
      answer.resolve(false);
      await flush();

      expect(h.router.route).toBe('play');
      expect(h.win.location.hash).toBe('#/play');
    });
  });

  describe('a question about Back that outlives the round', () => {
    // As above, for the browser's own Back button: the router has put the Play address back and is waiting for the
    // answer when the round is lost and the app asks for Home.
    async function backWithTheRoundLostMeanwhile(answerLater: boolean, hasPlayer: boolean) {
      const h = onPlayScreen();
      const answer = deferred<boolean>();
      h.app.answer = () => answer.promise;
      h.win.pressBack();
      await flush();
      expect(h.confirmLeave).toHaveBeenCalledOnce();
      expect(h.win.location.hash).toBe('#/play'); // put back while the question is open

      h.context.round = 'none'; // the round is lost; the app drops it and asks for the screen it can show
      h.context.hasPlayer = hasPlayer;
      h.app.confirmNeeded = false;
      await h.router.navigate(hasPlayer ? 'home' : 'welcome', 'replace');
      await flush();
      h.win.pushState.mockClear();

      answer.resolve(answerLater);
      await flush();
      return h;
    }

    it('does not put the Play address back when the player keeps playing a round that is gone', async () => {
      const h = await backWithTheRoundLostMeanwhile(false, true);

      expect(h.win.pushState).not.toHaveBeenCalled();
      expect(h.win.location.hash).toBe('#/home');
      expect(h.router.route).toBe('home');
      expect(h.onRoute.mock.calls).toEqual([['home', 'play']]);
    });

    it('leaves the address on the welcome screen when the player was signed out meanwhile', async () => {
      const h = await backWithTheRoundLostMeanwhile(false, false);

      expect(h.win.pushState).not.toHaveBeenCalled();
      expect(h.win.location.hash).toBe('#/');
      expect(h.router.route).toBe('welcome');
      expect(h.onRoute.mock.calls).toEqual([['welcome', 'play']]);
    });

    it('does not settle a second time when the player leaves a round that is gone', async () => {
      const h = await backWithTheRoundLostMeanwhile(true, true);

      expect(h.win.back).not.toHaveBeenCalled();
      expect(h.win.location.hash).toBe('#/home');
      expect(h.onRoute.mock.calls).toEqual([['home', 'play']]); // not again as ('home', 'home')
    });

    it('is ready for the next presses afterwards', async () => {
      const h = await backWithTheRoundLostMeanwhile(false, true);
      h.win.pressBack(); // onto the entry Home was written over: the same address, so the browser reports nothing
      await flush();
      h.win.pressBack(); // from Home to the welcome screen
      await flush();

      expect(h.router.route).toBe('welcome');
      expect(h.onRoute.mock.calls).toEqual([
        ['home', 'play'],
        ['welcome', 'home'],
      ]);
    });
  });

  describe('a browser change to the screen that is already showing', () => {
    // Back or Forward onto an entry the guards send to the screen on show, or an address typed another way. The screen
    // keeps what the player typed or selected; only the address is put right.
    it('keeps the welcome screen, and what was typed on it, when Back lands on an entry the guards refuse', async () => {
      // Signed out from Play: the entry behind the welcome screen is the old Home.
      const h = makeHarness({ history: ['#/', '#/home', '#/'], hasPlayer: false, round: 'none' });
      startQuietly(h);
      expect(h.router.route).toBe('welcome');

      h.win.pressBack();
      await flush();

      expect(h.router.route).toBe('welcome');
      expect(h.onRoute).not.toHaveBeenCalled();
      expect(urlsOf(h.win.replaceState)).toEqual(['#/']);
      expect(h.win.location.hash).toBe('#/');
    });

    it('keeps Home, and does not load it again, when Forward lands on the Play entry that cannot be shown', async () => {
      const h = makeHarness({ history: ['#/', '#/home', '#/play'], position: 1, round: 'none' });
      startQuietly(h);

      h.win.pressForward();
      await flush();

      expect(h.router.route).toBe('home');
      expect(h.onRoute).not.toHaveBeenCalled();
      expect(urlsOf(h.win.replaceState)).toEqual(['#/home']);
    });

    it('keeps the Play screen of a round in progress when its address is typed another way', async () => {
      const h = onPlayScreen();

      h.win.typeAddress('#/play/?round=2');
      await flush();

      expect(h.router.route).toBe('play');
      expect(h.onRoute).not.toHaveBeenCalled();
      expect(urlsOf(h.win.replaceState)).toEqual(['#/play']);
    });

    it('still moves to another screen when the browser asks for one', async () => {
      const h = makeHarness({ history: ['#/', '#/home'], hasPlayer: true, round: 'none' });
      startQuietly(h);

      h.win.pressBack();
      await flush();

      expect(h.onRoute.mock.calls).toEqual([['welcome', 'home']]);
    });
  });

  describe('when the browser never answers the step back', () => {
    it('stops ignoring the browser after a second, so the next press is not lost', async () => {
      vi.useFakeTimers();
      try {
        const h = onPlayScreen();
        h.app.answer = true;
        h.win.back.mockImplementation(() => undefined); // nowhere to go back to: no event ever arrives

        h.win.pressBack(); // asks, the player leaves, the router steps back and waits for the browser
        await vi.advanceTimersByTimeAsync(1000);
        expect(h.confirmLeave).toHaveBeenCalledOnce();
        expect(h.win.back).toHaveBeenCalledOnce();

        h.app.answer = false;
        h.win.pressBack(); // a press the router must not mistake for the answer it was waiting for
        await vi.advanceTimersByTimeAsync(0);

        expect(h.confirmLeave).toHaveBeenCalledTimes(2);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('when the question itself fails', () => {
    // Whatever happens to that one question, later Back presses must still be handled: the
    // router must not stay "busy" for ever. The app's confirmDialog always resolves true or
    // false, so this guards the router's contract (Promise<boolean>) rather than a live path.
    it('still handles a later Back press', async () => {
      const h = onPlayScreen();
      captureHandlerFailures(h.router); // keeps the failure from being reported as unhandled
      h.app.answer = () => Promise.reject(new Error('dialog crashed'));

      h.win.pressBack();
      await flush();

      h.app.answer = false;
      h.win.pressBack();
      await flush();

      expect(h.confirmLeave).toHaveBeenCalledTimes(2);
      expect(h.router.route).toBe('play');
      expect(h.win.location.hash).toBe('#/play');
    });
  });
});

// ---------------------------------------------------------------------------
// The fake window itself
// ---------------------------------------------------------------------------

describe('FakeWindow (the test double)', () => {
  it('adds an entry when location.hash is assigned and fires hashchange later, not at once', async () => {
    const win = new FakeWindow(['#/']);
    const heard = vi.fn();
    win.addEventListener('hashchange', heard);

    win.location.hash = '#/home';

    expect(win.location.hash).toBe('#/home');
    expect(win.entries).toEqual(['#/', '#/home']);
    expect(win.position).toBe(1);
    expect(heard).not.toHaveBeenCalled();
    await flush();
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it('does nothing when location.hash is assigned the address it already has', async () => {
    const win = new FakeWindow(['#/home']);
    const heard = vi.fn();
    win.addEventListener('hashchange', heard);

    win.location.hash = '#/home';
    await flush();

    expect(win.entries).toEqual(['#/home']);
    expect(heard).not.toHaveBeenCalled();
  });

  it('changes the address on replaceState without adding an entry or firing hashchange', async () => {
    const win = new FakeWindow(['#/', '#/home']);
    const heard = vi.fn();
    win.addEventListener('hashchange', heard);

    win.history.replaceState(null, '', '#/play');
    await flush();

    expect(win.location.hash).toBe('#/play');
    expect(win.entries).toEqual(['#/', '#/play']);
    expect(heard).not.toHaveBeenCalled();
  });

  it('adds an entry on pushState, drops the forward entries and fires nothing', async () => {
    const win = new FakeWindow(['#/', '#/home', '#/play'], 1);
    const heard = vi.fn();
    win.addEventListener('hashchange', heard);

    win.history.pushState(null, '', '#/');
    await flush();

    expect(win.entries).toEqual(['#/', '#/home', '#/']);
    expect(win.position).toBe(2);
    expect(heard).not.toHaveBeenCalled();
  });

  it('moves back one entry on back() and then fires hashchange', async () => {
    const win = new FakeWindow(['#/', '#/home']);
    const heard = vi.fn(() => win.location.hash);
    win.addEventListener('hashchange', heard);

    win.history.back();
    expect(heard).not.toHaveBeenCalled(); // traversal is not instant
    await flush();

    expect(win.position).toBe(0);
    expect(win.location.hash).toBe('#/');
    expect(heard).toHaveBeenCalledTimes(1);
    expect(heard).toHaveReturnedWith('#/'); // the address had already moved when the event arrived
  });

  it('ignores back() on the first entry', async () => {
    const win = new FakeWindow(['#/']);
    const heard = vi.fn();
    win.addEventListener('hashchange', heard);

    win.history.back();
    await flush();

    expect(win.position).toBe(0);
    expect(heard).not.toHaveBeenCalled();
  });

  it('skips a listener that was removed while the event was being delivered', () => {
    const win = new FakeWindow(['#/']);
    const second = vi.fn();
    win.addEventListener('hashchange', () => win.removeEventListener('hashchange', second));
    win.addEventListener('hashchange', second);

    win.fireHashChange();

    expect(second).not.toHaveBeenCalled();
    expect(win.listenerCount).toBe(1);
  });

  it('refuses events other than hashchange, so a router change cannot go unnoticed', () => {
    const win = new FakeWindow(['#/']);

    expect(() => win.addEventListener('popstate', () => undefined)).toThrow(/hashchange/);
  });
});
