// #/ : the welcome screen. A big name field, a row of avatars, and "Let's play".
// Names are checked with the same rules the server uses, with friendly inline
// messages. A returning name (any capitalisation) loads the existing player.
// After a successful sign-in a 3-2-1-GO countdown leads on to Home.

import { validateUsername } from '../../shared/username.js';
import type { AppState, SignInResult } from '../core/controller.js';
import { h } from '../core/dom.js';
import { type AvatarId, AVATAR_IDS, AVATAR_LABELS, isAvatarId } from '../core/profile.js';
import { avatar } from '../components/avatars.js';
import { startBackground, type Background } from '../components/background.js';
import { runCountdown } from '../components/countdown.js';
import { createThemeToggle, logoMark } from '../components/header.js';
import { icon } from '../components/icons.js';
import { describeGame } from '../present.js';
import type { Screen, ScreenContext } from './types.js';

export function createWelcomeScreen(ctx: ScreenContext): Screen {
  const { controller } = ctx;
  const initial = controller.lastPlayer();

  const title = h('h1', { class: 'welcome-title', text: 'Number Quest', attrs: { tabindex: -1 } });
  const tagline = h('p', { class: 'welcome-tagline', text: 'A quick game of smart guesses.' });
  const description = h('p', { class: 'welcome-description', data: { testid: 'welcome-description' } });

  const input = h('input', {
    class: 'name-input',
    id: 'name-input',
    attrs: {
      type: 'text',
      name: 'name',
      autocomplete: 'nickname',
      autocapitalize: 'words',
      spellcheck: 'false',
      enterkeyhint: 'go',
      placeholder: 'Type your name',
      'aria-describedby': 'name-help name-error',
      'aria-invalid': 'false',
    },
    data: { testid: 'name-input' },
  });
  input.value = initial.name;
  const help = h('p', { class: 'field-help', id: 'name-help', text: '2 to 20 letters or numbers. Come back with the same name to see your history.' });
  const error = h('p', { class: 'field-error', id: 'name-error', attrs: { role: 'alert' }, data: { testid: 'name-error' } });

  let chosen: AvatarId = initial.avatar;
  let pickedByHand = false;
  const radios = new Map<AvatarId, HTMLInputElement>();
  const options = (['default', ...AVATAR_IDS] as AvatarId[]).map((id) => {
    const radio = h('input', {
      class: 'avatar-input',
      id: `avatar-${id}`,
      attrs: { type: 'radio', name: 'avatar', value: id },
      data: { testid: `avatar-${id}` },
    });
    radio.checked = id === chosen;
    radio.addEventListener('change', () => {
      if (radio.checked) {
        chosen = id;
        pickedByHand = true;
      }
    });
    radios.set(id, radio);
    return h('div', { class: 'avatar-choice' },
      radio,
      h('label', { class: 'avatar-option', attrs: { for: `avatar-${id}` } },
        avatar(id, { size: 56 }),
        h('span', { class: 'avatar-name', text: AVATAR_LABELS[id] }),
      ),
    );
  });
  const picker = h('fieldset', { class: 'avatar-picker', data: { testid: 'avatar-picker' } },
    h('legend', { class: 'field-label', text: 'Pick your buddy' }),
    h('div', { class: 'avatar-grid' }, ...options),
  );

  const submit = h('button', { class: 'button button-accent button-xl', attrs: { type: 'submit' }, data: { testid: 'start-button' } }, h('span', { text: "Let's play" }), icon('arrow-up', { size: 22, class: 'icon-go' }));
  const form = h('form', { class: 'welcome-form', attrs: { novalidate: true }, data: { testid: 'welcome-form' } },
    h('div', { class: 'field' },
      h('label', { class: 'field-label', attrs: { for: 'name-input' }, text: 'Your name' }),
      input,
      h('div', { class: 'field-notes' }, help, error),
    ),
    picker,
    submit,
  );

  const toggle = createThemeToggle(() => ctx.theme.toggle());
  const stopWatchingTheme = ctx.theme.onChange((theme) => {
    toggle.update(theme);
    background?.refresh(); // the drifting digits were painted in the colours of the other theme
  });
  toggle.update(ctx.theme.current);

  const card = h('div', { class: 'welcome-card' },
    h('div', { class: 'welcome-brand' }, logoMark(52), title),
    tagline,
    description,
    form,
  );
  const el = h('section', { class: 'screen welcome', data: { testid: 'welcome-screen' } },
    h('div', { class: 'welcome-top' }, toggle.button),
    card,
  );

  let background: Background | null = null;
  let touched = false;
  let leaving = false;
  let destroyed = false;

  const showError = (message: string) => {
    error.textContent = message;
    input.setAttribute('aria-invalid', message ? 'true' : 'false');
    help.hidden = message !== '';
    input.classList.toggle('is-invalid', message !== '');
  };

  function check(): boolean {
    const result = validateUsername(input.value);
    showError(result.ok ? '' : result.message);
    return result.ok;
  }

  input.addEventListener('input', () => {
    // Once a message is showing, keep it honest while the name is edited: it goes as soon as the name is fine.
    if (touched || input.value.trim().length > 20 || error.textContent !== '') check();
    // A name this browser has seen before brings its avatar back, unless one was chosen by hand.
    if (!pickedByHand) {
      const remembered = controller.avatarFor(input.value);
      if (remembered && isAvatarId(remembered)) {
        chosen = remembered;
        const radio = radios.get(remembered);
        if (radio) radio.checked = true;
      }
    }
  });
  input.addEventListener('blur', () => {
    if (input.value.trim() !== '') {
      touched = true;
      check();
    }
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void begin();
  });

  async function begin(): Promise<void> {
    if (leaving || controller.getState().busy) return;
    touched = true;
    if (!check()) {
      input.focus();
      input.classList.remove('shake');
      void input.offsetWidth;
      input.classList.add('shake');
      return;
    }
    // The same follow-up runs when the banner's Retry repeats a request that failed.
    proceed(await controller.signIn(input.value, chosen, { afterRetry: proceed }));
  }

  /** What happens once the server has answered: show why not, or greet the player and count down to Home. */
  function proceed(result: SignInResult): void {
    if (destroyed || leaving) return;
    if (!result.ok) {
      // A server rejection is shown under the field. A network problem already has a banner with Retry.
      showError(controller.getState().banner ? '' : result.message);
      input.focus();
      return;
    }
    showError('');
    leaving = true;
    update(controller.getState());
    const greeting = result.returning ? `Welcome back, ${result.player.username}!` : `Nice to meet you, ${result.player.username}!`;
    runCountdown(greeting, () => {
      if (!destroyed) void ctx.navigate('home', 'replace');
    });
  }

  function update(state: AppState): void {
    const busy = state.busy;
    submit.disabled = busy || leaving;
    submit.dataset.busy = String(busy);
    input.disabled = leaving;
    if (state.config) description.textContent = describeGame(state.config);
  }

  background = startBackground(el);

  return {
    el,
    update,
    focusTarget: () => title, // not the field: on a phone that would open the keyboard before the player is ready
    destroy() {
      destroyed = true;
      stopWatchingTheme();
      background?.stop();
      background = null;
    },
  };
}
