// Number Quest in the browser. This file only wires things together: the
// controller (state and server calls), the router (#/, #/home, #/play), the
// header and banner that every screen shares, and the three screens. Game
// rules live on the server; everything shown here comes from its answers.

import { createApiClient } from './api.js';
import { createBanner } from './components/banner.js';
import { confirmDialog } from './components/dialog.js';
import { createHeader } from './components/header.js';
import { type AppState, GameController } from './core/controller.js';
import { announce, focusProgrammatically, h } from './core/dom.js';
import { ROUTE_TITLE, type RouteName, Router } from './core/router.js';
import { browserLocalStore, browserSessionStore } from './core/storage.js';
import { createThemeController } from './core/theme.js';
import { createHomeScreen } from './screens/home.js';
import { createPlayScreen } from './screens/play.js';
import type { Screen, ScreenContext } from './screens/types.js';
import { createWelcomeScreen } from './screens/welcome.js';

/** Coming back to the tab fires several events at once; one refresh is enough. */
const RESYNC_MIN_GAP_MS = 800;

const SCREENS: Record<RouteName, (ctx: ScreenContext) => Screen> = {
  welcome: createWelcomeScreen,
  home: createHomeScreen,
  play: createPlayScreen,
};

function slot(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`The page is missing #${id}`);
  return el;
}

function start(): void {
  const main = slot('main');
  const local = browserLocalStore();
  const controller = new GameController({ api: createApiClient(), local, session: browserSessionStore() });
  const theme = createThemeController(local);

  let router: Router;
  let screen: Screen | null = null;

  const ctx: ScreenContext = {
    controller,
    theme,
    navigate: (route, mode) => router.navigate(route, mode),
    logout: () => logout(),
  };

  // --- shared chrome -----------------------------------------------------------------
  const header = createHeader({
    onHome: () => {
      if (router.route !== 'home') void router.navigate(controller.getState().player ? 'home' : 'welcome');
    },
    onLogout: () => void logout(),
    onToggleTheme: () => {
      announce(`${theme.toggle() === 'dark' ? 'Dark' : 'Light'} theme on.`);
    },
  });
  const banner = createBanner(() => controller.dismissBanner());
  slot('header-slot').replaceChildren(header.el);
  slot('banner-slot').replaceChildren(banner.el);

  const refreshHeader = (state: AppState) =>
    header.update({
      player: state.player,
      avatar: state.avatar,
      theme: theme.current,
      showing: router.route !== null && router.route !== 'welcome',
    });
  theme.onChange(() => refreshHeader(controller.getState()));

  // --- routes ------------------------------------------------------------------------
  router = new Router({
    getContext: () => {
      const { player, round } = controller.getState();
      return {
        hasPlayer: player !== null,
        round: round === null ? 'none' : round.view.status === 'playing' ? 'playing' : 'finished',
      };
    },
    // Only a round with at least one guess is worth a warning: an untouched one costs nothing to drop.
    needsConfirmation: (from, to) => from === 'play' && to !== 'play' && controller.hasProgress(),
    confirmLeave: () =>
      confirmDialog({
        title: 'Leave this round?',
        message: "Your current round won't be saved.",
        confirmLabel: 'Leave round',
        cancelLabel: 'Keep playing',
        danger: true,
      }),
    onRoute: (route, previous) => {
      if (previous === 'play' && route !== 'play') controller.abandonRound(); // an unfinished round is never kept
      screen?.destroy();
      screen = SCREENS[route](ctx);
      main.replaceChildren(screen.el);
      document.body.dataset.route = route;
      document.title = ROUTE_TITLE[route];
      screen.update(controller.getState());
      refreshHeader(controller.getState());
      window.scrollTo(0, 0);
      focusProgrammatically(screen.focusTarget() ?? main);
      if (route === 'home' && controller.getState().player) void controller.loadHistory();
    },
  });

  async function logout(): Promise<void> {
    if (controller.hasProgress()) {
      const confirmed = await confirmDialog({
        title: 'Log out?',
        message: "Your current round won't be saved.",
        confirmLabel: 'Log out',
        cancelLabel: 'Keep playing',
        danger: true,
      });
      if (!confirmed) return;
    }
    // Clears the player, the round and the saved session; the guard below then returns the page to #/.
    controller.logout();
  }

  /** Keeps the address and the page honest when the state changes under a screen. */
  function guard(state: AppState): void {
    const route = router.route;
    if (route === null) return;
    if (route !== 'welcome' && state.player === null) void router.navigate('welcome', 'replace');
    else if (route === 'play' && state.round === null) void router.navigate('home', 'replace');
  }

  controller.subscribe((state) => {
    refreshHeader(state);
    banner.update(state.banner);
    screen?.update(state);
    guard(state);
  });

  // --- the page and the tab ----------------------------------------------------------------
  document.querySelector('.skip-link')?.addEventListener('click', (event) => {
    event.preventDefault(); // "#main" would be an unknown route
    focusProgrammatically(main);
  });

  let lastSync = 0;
  const resyncSoon = () => {
    const now = Date.now();
    if (now - lastSync < RESYNC_MIN_GAP_MS) return;
    lastSync = now;
    if (router.route === 'play') void controller.resync(); // another tab may have moved the round on
    else if (router.route === 'home' && controller.getState().player) void controller.loadHistory();
  };
  window.addEventListener('focus', resyncSoon);
  window.addEventListener('pageshow', (event) => event.persisted && resyncSoon());
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) resyncSoon();
  });
  window.addEventListener('online', () => controller.setOnline(true));
  window.addEventListener('offline', () => controller.setOnline(false));
  if (!navigator.onLine) controller.setOnline(false);

  // --- start-up ----------------------------------------------------------------------------
  function showBoot(message: string, failed: boolean): void {
    const children: (HTMLElement | null)[] = [
      h('h1', { text: 'Number Quest' }),
      h('p', { class: 'boot-text', text: message, attrs: { role: failed ? 'alert' : 'status' }, data: { testid: 'boot-text' } }),
    ];
    if (failed) {
      const retry = h('button', { class: 'button button-primary', text: 'Try again', attrs: { type: 'button' }, data: { testid: 'boot-retry' } });
      retry.addEventListener('click', () => void bootApp());
      children.push(retry);
    }
    main.replaceChildren(h('section', { class: failed ? 'boot boot-failed' : 'boot', data: { testid: failed ? 'boot-failed' : 'boot' } }, ...children));
  }

  async function bootApp(): Promise<void> {
    showBoot('Loading game settings…', false);
    await controller.boot();
    const state = controller.getState();
    if (state.boot === 'failed') {
      showBoot(state.bootMessage, true);
      return;
    }
    router.start();
  }

  void bootApp();
}

start();
