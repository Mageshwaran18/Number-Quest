// Light / dark theme. The first choice comes from the browser's colour-scheme
// preference; the toggle overrides it and the override is remembered. The
// stored value is applied before the first paint by theme-init.ts (a small
// classic script in the page head), which must keep the same key and rules.

import type { KeyValueStore } from './storage.js';

export type Theme = 'light' | 'dark';

export const THEME_KEY = 'numberQuest.theme';

export function parseTheme(value: unknown): Theme | null {
  return value === 'light' || value === 'dark' ? value : null;
}

/** The theme to show: the saved choice if there is one, otherwise what the system prefers. */
export function resolveTheme(stored: unknown, prefersDark: boolean): Theme {
  return parseTheme(stored) ?? (prefersDark ? 'dark' : 'light');
}

export function otherTheme(theme: Theme): Theme {
  return theme === 'dark' ? 'light' : 'dark';
}

export const THEME_COLORS: Record<Theme, string> = { dark: '#0E1124', light: '#F6F5FF' };

export interface ThemeController {
  readonly current: Theme;
  /** Switches to the other theme, remembers the choice and returns the new theme. */
  toggle(): Theme;
  /** Calls `listener` whenever the theme changes. Returns a function that stops the calls. */
  onChange(listener: (theme: Theme) => void): () => void;
}

/** Applies themes to the document and keeps following the system until the player picks one. */
export function createThemeController(store: KeyValueStore, doc: Document = document, win: Window = window): ThemeController {
  const query = win.matchMedia('(prefers-color-scheme: dark)');
  const listeners: ((theme: Theme) => void)[] = [];
  let current = resolveTheme(store.get(THEME_KEY), query.matches);

  const apply = (theme: Theme, animate: boolean) => {
    current = theme;
    const root = doc.documentElement;
    if (animate) {
      // A short colour transition, only while switching: it would be noise on first paint.
      root.classList.add('theme-switching');
      win.setTimeout(() => root.classList.remove('theme-switching'), 400);
    }
    root.setAttribute('data-theme', theme);
    doc.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLORS[theme]);
    // A listener may unsubscribe (itself or another) while this runs: go through a copy, and skip any that have left.
    for (const listener of [...listeners]) if (listeners.includes(listener)) listener(theme);
  };

  apply(current, false);

  query.addEventListener('change', (event) => {
    if (parseTheme(store.get(THEME_KEY)) === null) apply(event.matches ? 'dark' : 'light', true);
  });

  return {
    get current() {
      return current;
    },
    toggle() {
      const next = otherTheme(current);
      store.set(THEME_KEY, next);
      apply(next, true);
      return next;
    },
    onChange(listener) {
      listeners.push(listener);
      return () => {
        const at = listeners.indexOf(listener);
        if (at >= 0) listeners.splice(at, 1);
      };
    },
  };
}
