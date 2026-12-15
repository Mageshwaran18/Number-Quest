// The bar across the top of every signed-in screen: logo, the player's avatar
// and name, the sun/moon theme switch and a logout button. Icon buttons carry
// both a tooltip (shown on hover and keyboard focus) and an aria-label.

import type { Player } from '../../shared/models.js';
import { h, svg } from '../core/dom.js';
import type { AvatarId } from '../core/profile.js';
import type { Theme } from '../core/theme.js';
import { avatar } from './avatars.js';
import { icon } from './icons.js';

export function logoMark(size = 36): SVGSVGElement {
  return svg(
    'svg',
    { viewBox: '0 0 48 48', width: size, height: size, class: 'logo-mark', 'aria-hidden': 'true', focusable: 'false' },
    svg('rect', { x: 2, y: 2, width: 44, height: 44, rx: 14, class: 'logo-tile' }),
    svg('path', { d: 'M17 19a7 7 0 0 1 14 0c0 4.500-4.500 5.500-7 8.500V30', fill: 'none', stroke: '#fff', 'stroke-width': 4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
    svg('circle', { cx: 24, cy: 37, r: 2.600, fill: '#fff' }),
    svg('path', { d: 'M38 6l1.400 3.600L43 11l-3.600 1.400L38 16l-1.400-3.600L33 11l3.600-1.400z', class: 'logo-spark' }),
  );
}

export interface ThemeToggle {
  readonly button: HTMLButtonElement;
  update(theme: Theme): void;
}

/** The sun/moon button. It names the theme it will switch to. */
export function createThemeToggle(onToggle: () => void): ThemeToggle {
  const button = h('button', { class: 'icon-button theme-toggle', attrs: { type: 'button' }, data: { testid: 'theme-toggle' } });
  button.addEventListener('click', onToggle);
  return {
    button,
    update(theme) {
      const next = theme === 'dark' ? 'light' : 'dark';
      button.replaceChildren(icon(theme === 'dark' ? 'sun' : 'moon', { size: 20 }));
      button.setAttribute('aria-label', `Switch to ${next} theme`);
      button.dataset.tooltip = `${next[0]?.toUpperCase()}${next.slice(1)} theme`;
      button.dataset.theme = theme;
    },
  };
}

export interface HeaderHandlers {
  onHome(): void;
  onLogout(): void;
  onToggleTheme(): void;
}

export interface HeaderInput {
  readonly player: Player | null;
  readonly avatar: AvatarId;
  readonly theme: Theme;
  readonly showing: boolean;
}

export interface Header {
  readonly el: HTMLElement;
  update(input: HeaderInput): void;
}

export function createHeader(handlers: HeaderHandlers): Header {
  const logo = h('a', { class: 'brand', attrs: { href: '#/home', 'aria-label': 'Number Quest, go to home' }, data: { testid: 'logo' } }, logoMark(34), h('span', { class: 'brand-name', text: 'Number Quest' }));
  logo.addEventListener('click', (event) => {
    event.preventDefault();
    handlers.onHome();
  });

  const chipAvatar = h('span', { class: 'chip-avatar' });
  const chipName = h('span', { class: 'chip-name', data: { testid: 'player-name' } });
  const chip = h('div', { class: 'player-chip', data: { testid: 'player-chip' } }, chipAvatar, h('span', { class: 'sr-only', text: 'Playing as ' }), chipName);

  const toggle = createThemeToggle(handlers.onToggleTheme);
  const logout = h(
    'button',
    { class: 'icon-button', attrs: { type: 'button', 'aria-label': 'Log out' }, data: { testid: 'logout-button', tooltip: 'Log out' } },
    icon('logout', { size: 20 }),
  );
  logout.addEventListener('click', handlers.onLogout);

  const el = h('header', { class: 'app-header', data: { testid: 'app-header' } },
    h('div', { class: 'app-header-inner' }, logo, h('div', { class: 'header-actions' }, chip, toggle.button, logout)),
  );

  return {
    el,
    update({ player, avatar: avatarId, theme, showing }) {
      el.hidden = !showing || !player;
      toggle.update(theme);
      if (!player) return;
      chipAvatar.replaceChildren(avatar(avatarId, { size: 32 }));
      chipName.textContent = player.username;
      chip.title = player.username; // the name is cut short on small screens; the tooltip has all of it
    },
  };
}
