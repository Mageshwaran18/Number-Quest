// Hash routes: #/ (welcome), #/home and #/play. `resolveRoute` is pure so the
// guard rules can be unit-tested; `Router` wires it to the browser history.

export type RouteName = 'welcome' | 'home' | 'play';

export const ROUTE_HASH: Record<RouteName, string> = {
  welcome: '#/',
  home: '#/home',
  play: '#/play',
};

export const ROUTE_TITLE: Record<RouteName, string> = {
  welcome: 'Number Quest',
  home: 'Home · Number Quest',
  play: 'Play · Number Quest',
};

/** What the guard rules need to know about the app. */
export interface RouteContext {
  /** Someone is signed in on this tab. */
  readonly hasPlayer: boolean;
  /** `playing`: a round that can be continued; `finished` or `none`: nothing to continue. */
  readonly round: 'none' | 'playing' | 'finished';
}

export interface ResolvedRoute {
  readonly route: RouteName;
  /** The canonical hash for the route. */
  readonly hash: string;
  /** True when the requested hash was not allowed or not known, so the address should be replaced. */
  readonly redirected: boolean;
}

/** Reads a hash such as "#/home". Returns null for anything unknown. */
export function routeFromHash(hash: string): RouteName | null {
  const path = hash.replace(/^#/, '').split('?')[0]?.replace(/\/+$/, '') ?? '';
  switch (path) {
    case '':
      return 'welcome';
    case '/home':
      return 'home';
    case '/play':
      return 'play';
    default:
      return null;
  }
}

/**
 * Applies the guards:
 *   unknown hash                     -> #/
 *   #/home without a player          -> #/
 *   #/play without a player          -> #/
 *   #/play without a round to resume -> #/home
 */
export function resolveRoute(hash: string, context: RouteContext): ResolvedRoute {
  const requested = routeFromHash(hash);
  const settle = (route: RouteName, redirected: boolean): ResolvedRoute => ({
    route,
    hash: ROUTE_HASH[route],
    redirected,
  });

  if (requested === null) return settle('welcome', true);
  if (requested === 'welcome') return settle('welcome', false);
  if (!context.hasPlayer) return settle('welcome', true);
  if (requested === 'play' && context.round !== 'playing') return settle('home', true);
  return settle(requested, false);
}

export interface RouterOptions {
  readonly getContext: () => RouteContext;
  /** Called after every route change, including the first one. */
  readonly onRoute: (route: RouteName, previous: RouteName | null) => void;
  /** True when moving between these routes needs the player's say-so (a round with guesses in progress). */
  readonly needsConfirmation: (from: RouteName, to: RouteName) => boolean;
  /** Asks the player. Resolve `false` to stay where they are. */
  readonly confirmLeave: (from: RouteName, to: RouteName) => Promise<boolean>;
}

export class Router {
  private current: RouteName | null = null;
  private ignoreNextHashChange = false;
  private asking = false;
  /**
   * The route whose history entry sits right behind this one, when the app itself pushed this entry on top of it
   * (Home, then Play). Null when that is not known: a reload, a typed address, the browser's own Back or Forward.
   */
  private cameFrom: RouteName | null = null;
  /**
   * The step back to Home that is on its way. Until the browser has answered, `current` still says Play, and the app
   * asks for Home on every change of its state, so a second request must wait for this one instead of going back again.
   */
  private steppingBack: Promise<void> | null = null;

  constructor(
    private readonly options: RouterOptions,
    private readonly win: Window = window,
  ) {}

  get route(): RouteName | null {
    return this.current;
  }

  start(): void {
    this.win.addEventListener('hashchange', () => void this.onHashChange());
    this.settle(this.win.location.hash, 'replace');
  }

  /** Moves to a route from inside the app (buttons), asking first when a round would be abandoned. */
  async navigate(route: RouteName, mode: 'push' | 'replace' = 'push'): Promise<boolean> {
    if (this.steppingBack) {
      // The step ends by settling on what the guards allow at that moment, so this request needs nothing more.
      await this.steppingBack;
      return this.current === route;
    }
    const from = this.current;
    if (from !== null && from !== route && this.options.needsConfirmation(from, route)) {
      if (!(await this.options.confirmLeave(from, route))) return false;
      // The question is a dialog and the page goes on meanwhile: if the round was lost while it was open, the app has
      // already moved on (it asks for Home on every change of its state), and the answer changes nothing.
      if (this.current !== from) return this.current === route;
    }
    // Back to the Home the app came from: step back to that entry instead of pushing a second Home on top of a
    // Play entry that can never be shown again. Otherwise the browser's Back button would seem to do nothing
    // for several presses.
    if (from === 'play' && route === 'home' && this.cameFrom === 'home' && this.win.location.hash === ROUTE_HASH.play) {
      this.steppingBack = this.stepBack();
      try {
        await this.steppingBack;
      } finally {
        this.steppingBack = null;
      }
      this.cameFrom = null;
      if (this.win.location.hash !== ROUTE_HASH.play) {
        this.settle(this.win.location.hash, 'replace');
        return true;
      }
      // The browser did not move (nowhere to go back to): push Home as usual.
    }
    this.settle(ROUTE_HASH[route], mode);
    return true;
  }

  /** Shows whatever the current context allows for `hash`, fixing the address bar when needed. */
  private settle(hash: string, mode: 'push' | 'replace'): void {
    const resolved = resolveRoute(hash, this.options.getContext());
    const target = ROUTE_HASH[resolved.route];
    const previous = this.current;
    if (this.win.location.hash !== target) {
      if (mode === 'replace' || resolved.redirected) {
        this.win.history.replaceState(null, '', target); // replaceState fires no hashchange
        this.cameFrom = null;
      } else {
        this.ignoreNextHashChange = true; // the assignment below fires one; the route is already known
        this.win.location.hash = target;
        this.cameFrom = previous; // the entry behind this new one is the screen the player has just left
      }
    }
    this.current = resolved.route;
    this.options.onRoute(resolved.route, previous);
  }

  /** The player pressed Back or Forward, or typed an address. */
  private async onHashChange(): Promise<void> {
    if (this.ignoreNextHashChange) {
      this.ignoreNextHashChange = false;
      return;
    }
    if (this.asking) return; // the answer to the open question puts the address right (see below)

    const cameFromBefore = this.cameFrom;
    const landedOn = this.win.location.hash;
    this.cameFrom = null; // the browser moved through the history: what is behind the new entry is not known
    const from = this.current;
    const resolved = resolveRoute(landedOn, this.options.getContext());
    if (from !== null && resolved.route !== from && this.options.needsConfirmation(from, resolved.route)) {
      // The address has already changed. Put the old one back while the player decides: pushing
      // it replaces the history entry they just moved to, so the history looks as it did before.
      const here = ROUTE_HASH[from];
      this.asking = true;
      let allowed = false;
      try {
        this.win.history.pushState(null, '', here);
        try {
          allowed = await this.options.confirmLeave(from, resolved.route);
        } catch {
          allowed = false; // a question that could not be asked is treated as "stay"
        }
        // The page goes on while the question is open: if the round was lost meanwhile, the app has already moved on
        // and put the address right, so there is nothing to restore and nothing to settle.
        if (this.current !== from) return;
        // The question is a dialog, which does not stop the browser's own Back button: the player
        // may have pressed it again meanwhile, so look at where the address is now.
        if (allowed) {
          if (this.win.location.hash === here) await this.stepBack(); // back to the address they asked for
        } else if (this.win.location.hash !== here) {
          this.win.history.pushState(null, '', here);
        } else if (cameFromBefore !== null && landedOn === ROUTE_HASH[cameFromBefore]) {
          // Back, then "Keep playing": the entry that was put back sits on top of the one the player came from, which is
          // just how the history was before the press, so the in-app Home can step back to it again.
          this.cameFrom = cameFromBefore;
        }
      } finally {
        this.asking = false;
      }
      if (allowed) this.settle(this.win.location.hash, 'replace');
      return;
    }
    if (resolved.route === from) {
      // The browser asked for the screen that is already showing (Back onto an entry the guards send to this screen, or
      // an address typed another way): the screen stays as it is, with what the player typed or selected, and only the
      // address is put right.
      if (this.win.location.hash !== resolved.hash) this.win.history.replaceState(null, '', resolved.hash);
      return;
    }
    this.settle(this.win.location.hash, 'replace');
  }

  /** Goes back one entry and resolves once the browser has reported the new address. */
  private stepBack(): Promise<void> {
    return new Promise((resolve) => {
      this.ignoreNextHashChange = true;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const done = () => {
        this.win.removeEventListener('hashchange', done);
        if (timer !== undefined) clearTimeout(timer);
        resolve();
      };
      this.win.addEventListener('hashchange', done);
      // If the browser has nowhere to go back to no event arrives; do not wait for ever.
      timer = setTimeout(() => {
        this.ignoreNextHashChange = false;
        done();
      }, 1000);
      this.win.history.back();
    });
  }
}
