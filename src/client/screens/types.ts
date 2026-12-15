import type { AppState, GameController } from '../core/controller.js';
import type { RouteName } from '../core/router.js';
import type { ThemeController } from '../core/theme.js';

/** What every screen is given when it is created. */
export interface ScreenContext {
  readonly controller: GameController;
  readonly theme: ThemeController;
  /** Moves to another route, asking first if a round with guesses would be abandoned. Resolves false if the player stays. */
  navigate(route: RouteName, mode?: 'push' | 'replace'): Promise<boolean>;
  /** Asks the player to confirm logging out (when a round is in progress), then signs out. */
  logout(): Promise<void>;
}

export interface Screen {
  readonly el: HTMLElement;
  /** Called with the current state right after the screen is placed on the page, and after every change. */
  update(state: AppState): void;
  /** The element that should receive focus after navigating here (usually the heading). */
  focusTarget(): HTMLElement | null;
  destroy(): void;
}
