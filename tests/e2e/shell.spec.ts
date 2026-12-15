// The shell around the game: the welcome screen, the three screens and the guards between them,
// logging out, the light/dark theme, a browser without storage, and what the page does when the
// server or the network lets it down outside a round.
//
// The test server always picks 14 and keeps one in-memory database for the whole run, so every test
// makes its own player with uniqueName(). Every test also fails if the page throws an error that
// nobody caught.

import { expect, type Locator, type Page, test as base } from '@playwright/test';
import {
  byId,
  canGoForward,
  currentHash,
  enterName,
  guess,
  logout,
  seedPlayer,
  select,
  signIn,
  skipCountdown,
  startGame,
  startRound,
  tile,
  uniqueName,
  win,
  winRound,
} from './helpers.js';

// ---------------------------------------------------------------------------
// Setup shared by the tests in this file
// ---------------------------------------------------------------------------

/** Like the normal test, but the test fails when the page throws an error nobody caught. */
const test = base.extend<{ pageErrors: string[] }>({
  pageErrors: [
    async ({ page, context }, use) => {
      const errors: string[] = [];
      const watch = (tab: Page) => tab.on('pageerror', (error) => errors.push(error.message));
      watch(page);
      context.on('page', watch); // other tabs of the same test
      await use(errors);
      expect(errors, 'uncaught errors in the page').toEqual([]);
    },
    { auto: true },
  ],
});

const MESSAGE = {
  empty: 'Enter a name to play.',
  length: 'Names must be 2 to 20 characters long.',
  characters: "Use letters, numbers, spaces and - _ . ' only, starting and ending with a letter or number.",
};

const AVATARS = ['default', 'fox', 'owl', 'cat', 'bear', 'robot', 'alien', 'astronaut', 'dino'] as const;
const AVATAR_LABELS = ['Starter', 'Fox', 'Owl', 'Cat', 'Bear', 'Robot', 'Alien', 'Astro', 'Dino'];

const welcome = (page: Page) => byId(page, 'welcome-screen');
const home = (page: Page) => byId(page, 'home-screen');
const play = (page: Page) => byId(page, 'play-screen');
const nameInput = (page: Page) => byId(page, 'name-input');
const nameError = (page: Page) => byId(page, 'name-error');
const startButton = (page: Page) => byId(page, 'start-button');
const question = (page: Page) => byId(page, 'confirm-dialog');
const banner = (page: Page) => byId(page, 'banner');

/** The value of a key in the browser's long-term (local) or per-tab (session) storage. */
const local = (page: Page, key: string) => page.evaluate((k) => window.localStorage.getItem(k), key);
const session = (page: Page, key: string) => page.evaluate((k) => window.sessionStorage.getItem(k), key);

/** What typing a new address does: the hash changes while the page stays open. */
const goToHash = (page: Page, hash: string) =>
  page.evaluate((next) => {
    window.location.hash = next;
  }, hash);

/** The address bar ends up on this hash (it may take a moment: the page rewrites addresses it does not allow). */
const expectHash = (page: Page, hash: string) =>
  expect.poll(() => currentHash(page), { message: `the address should be ${hash}` }).toBe(hash);

async function signedInPlayerId(page: Page): Promise<string> {
  const stored = await session(page, 'numberQuest.player');
  return (JSON.parse(stored ?? 'null') as { id: string }).id;
}

/**
 * Remembers everything the page sends to the players API (sign-in, lookups, history). Reading it first
 * makes one round trip of its own, so a request that is still on its way has been noted by then.
 */
function watchPlayerRequests(page: Page): () => Promise<string[]> {
  const seen: string[] = [];
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith('/api/players')) seen.push(`${request.method()} ${pathname.replace(/[0-9a-f-]{36}/, ':id')}`);
  });
  return async () => {
    await page.evaluate(() => fetch('/healthz').then((response) => response.text()));
    return [...seen];
  };
}

/**
 * Starts noting whether an element with this test id is ever put on the page, even for an instant.
 * Call it before the page loads. The function it returns says whether the element has shown up since
 * the page last loaded. (A screen the page draws and then replaces within the same moment leaves no
 * trace for the normal "is it visible" checks, but it is exactly what this notices.)
 */
async function watchForElement(page: Page, testId: string): Promise<() => Promise<boolean>> {
  await page.addInitScript((id) => {
    const flags = window as unknown as Record<string, boolean>;
    const selector = `[data-testid="${id}"]`;
    flags[`seen:${id}`] = false;
    new MutationObserver((records) => {
      for (const record of records) {
        record.addedNodes.forEach((node) => {
          if (node instanceof Element && (node.matches(selector) || node.querySelector(selector) !== null)) flags[`seen:${id}`] = true;
        });
      }
    }).observe(document, { subtree: true, childList: true });
  }, testId);
  return () => page.evaluate((id) => (window as unknown as Record<string, boolean>)[`seen:${id}`] === true, testId);
}

// --- avatars -----------------------------------------------------------------------------------

/**
 * Tap an avatar. The radio input sits right on top of its picture, so that is where a finger lands.
 * (Clicking the label instead does not work: the input covers it and takes the click, so the click
 * waits until it times out. That is why the avatar option of the shared signIn helper is not used here.)
 */
const pickAvatar = (page: Page, id: string) => byId(page, `avatar-${id}`).check();

/** Welcome screen, a name, an avatar if given, "Let's play", skip the countdown. */
async function signInAs(page: Page, name: string, avatar?: string, { open = true } = {}): Promise<void> {
  if (open) await page.goto('/');
  await expect(welcome(page)).toBeVisible();
  await enterName(page, name);
  if (avatar) await pickAvatar(page, avatar);
  await startButton(page).click();
  await skipCountdown(page);
}

/** The avatar picture in the header chip, or in the big Home card: its class says which one it is. */
const chipAvatar = (page: Page) => byId(page, 'player-chip').locator('svg.avatar');
const heroAvatar = (page: Page) => byId(page, 'hero').locator('svg.avatar');

/** The name field and the chosen avatar hold these values. */
async function expectPrefilled(page: Page, name: string, avatar: string): Promise<void> {
  await expect(nameInput(page)).toHaveValue(name);
  await expect(page.locator('input[name="avatar"]:checked')).toHaveValue(avatar);
}

// --- the countdown, with time stood still -----------------------------------------------------------

/** One number of the 3-2-1-GO countdown lasts about 0.6 seconds. */
const COUNTDOWN_STEP_MS = 600;

/**
 * Opens the welcome screen with the page's clock stopped. The countdown then only moves when a test
 * says so, which makes "it can be skipped" provable: nothing else can end it.
 */
async function openWelcomeWithTimeStopped(page: Page): Promise<void> {
  await page.clock.install({ time: 0 });
  await page.goto('/');
  await expect(welcome(page)).toBeVisible();
  await page.clock.pauseAt(1000);
}

// --- the theme -------------------------------------------------------------------------------------

type Theme = 'dark' | 'light';
const THEME_COLOUR: Record<Theme, string> = { dark: '#0E1124', light: '#F6F5FF' };

/** "#0E1124" the way a browser reports a computed colour: "rgb(14, 17, 36)". */
function asRgb(hex: string): string {
  const value = Number.parseInt(hex.slice(1), 16);
  return `rgb(${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255})`;
}

/** The page is in this theme: the attribute, the real background colour and the tint of the browser bar. */
async function expectTheme(page: Page, theme: Theme): Promise<void> {
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
  // The colours fade for a moment when the theme changes, so this waits for the end of the fade.
  await expect(page.locator('body')).toHaveCSS('background-color', asRgb(THEME_COLOUR[theme]));
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', THEME_COLOUR[theme]);
}

/**
 * The sun/moon button that is on screen. The welcome screen has its own and the (hidden) header has
 * another, so the bare test id would match two elements there.
 */
const themeToggle = (page: Page): Locator => byId(page, 'theme-toggle').filter({ visible: true });

/** Gives the page time to react to a change of system setting (those are reported once per frame). */
const settleFrames = (page: Page) =>
  page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));

// ===========================================================================
// Welcome screen: names are checked before anything is sent
// ===========================================================================

test.describe('welcome screen: the name', () => {
  test('an empty name is explained next to the field, announced as an alert, and not sent', async ({ page }) => {
    const sent = watchPlayerRequests(page);
    await page.goto('/');
    await expect(welcome(page)).toBeVisible();

    // The field starts calm: no message, nothing marked as wrong, the hint is showing.
    await expect(nameError(page)).toHaveText('');
    await expect(nameInput(page)).toHaveAttribute('aria-invalid', 'false');
    await expect(page.locator('#name-help')).toBeVisible();

    await startButton(page).click();
    await expect(nameError(page)).toHaveText(MESSAGE.empty);
    await expect(nameError(page)).toHaveAttribute('role', 'alert'); // read out as soon as it appears
    await expect(nameInput(page)).toHaveAttribute('aria-invalid', 'true');
    await expect(nameInput(page)).toHaveAttribute('aria-describedby', /\bname-error\b/);
    await expect(page.locator('#name-help')).toBeHidden(); // the message replaces the hint
    await expect(nameInput(page)).toBeFocused(); // so the player can simply start typing
    await expect(welcome(page)).toBeVisible();

    // A name made only of spaces is just as empty.
    await enterName(page, '   ');
    await startButton(page).click();
    await expect(nameError(page)).toHaveText(MESSAGE.empty);

    // Typing a real name takes the message away and brings the hint back.
    await enterName(page, 'Zed');
    await expect(nameError(page)).toHaveText('');
    await expect(nameInput(page)).toHaveAttribute('aria-invalid', 'false');
    await expect(page.locator('#name-help')).toBeVisible();

    expect(await sent()).toEqual([]);
  });

  test('a name that is too short is explained, and one that is too long is flagged while it is typed', async ({ page }) => {
    const sent = watchPlayerRequests(page);

    // One character is too short; the message comes when the player presses "Let's play".
    await page.goto('/');
    await enterName(page, 'A');
    await startButton(page).click();
    await expect(nameError(page)).toHaveText(MESSAGE.length);
    await expect(nameInput(page)).toHaveAttribute('aria-invalid', 'true');
    await expect(nameInput(page)).toBeFocused();

    // A fresh page: 21 characters are flagged straight away, with nothing pressed and no other field visited.
    await page.reload();
    await expect(nameError(page)).toHaveText('');
    await enterName(page, 'x'.repeat(21));
    await expect(nameError(page)).toHaveText(MESSAGE.length);
    await expect(nameInput(page)).toHaveAttribute('aria-invalid', 'true');

    // Spaces around a name do not count towards its length, so 20 letters with padding is fine...
    await page.reload();
    await enterName(page, `  ${'x'.repeat(20)}  `);
    await nameInput(page).blur();
    await expect(nameError(page)).toHaveText('');
    // ...and two characters is the shortest name there is.
    await enterName(page, 'Zq');
    await nameInput(page).blur();
    await expect(nameError(page)).toHaveText('');
    await expect(nameInput(page)).toHaveAttribute('aria-invalid', 'false');

    expect(await sent()).toEqual([]);
  });

  test('the too-long message goes away as soon as the name is shortened to 20 characters', async ({ page }) => {
    await page.goto('/');
    await enterName(page, 'y'.repeat(21));
    await expect(nameError(page)).toHaveText(MESSAGE.length);

    await page.keyboard.press('Backspace'); // 20 characters is allowed
    await expect(nameError(page)).toHaveText('');
    await expect(nameInput(page)).toHaveAttribute('aria-invalid', 'false');
    await expect(page.locator('#name-help')).toBeVisible();
  });

  test('characters that are not allowed are explained, and the message goes when the name is fixed', async ({ page }) => {
    const sent = watchPlayerRequests(page);
    await page.goto('/');

    const rejected = [
      'Max😀', // an emoji at the end
      '😀😀', // only emoji: long enough, but not letters or numbers
      'Ma😀x', // an emoji in the middle
      'Bob!',
      'Bob@home',
      '<b>Bob</b>',
      '-Bob', // must start with a letter or a number
      'Bob-', // and end with one
      '_Bob',
      'Bob.',
      '  Bob!  ', // spaces around a bad name do not rescue it
    ];
    for (const value of rejected) {
      await enterName(page, value);
      await nameInput(page).press('Enter'); // submitting, as a player does
      await expect(nameError(page), `the message for "${value}"`).toHaveText(MESSAGE.characters);
      await expect(nameInput(page)).toHaveAttribute('aria-invalid', 'true');
      // Fixing the name makes the message disappear again, so the next one is a new message.
      await enterName(page, 'Okay');
      await expect(nameError(page), `the message clears after "${value}"`).toHaveText('');
    }

    // Letters from other alphabets, digits and the allowed marks are all fine (the field is checked as
    // it is typed by now, so a name wrongly turned down would be explained at once).
    for (const value of ["O'Brien", 'Mary-Jane', 'J.R. Smith', 'snake_case', '山田', 'Zoë', '2024']) {
      await enterName(page, value);
      await expect(nameError(page), `"${value}" is a fine name`).toHaveText('');
      await expect(nameInput(page)).toHaveAttribute('aria-invalid', 'false');
    }

    expect(await sent()).toEqual([]);
  });

  test('spaces around a name, extra spaces inside it and capital letters are tidied up, not rejected', async ({ page }) => {
    const first = uniqueName('Mix');
    const typed = `   ${first}     LEE   `; // padding, a wide gap, and shouting
    const tidy = `${first} LEE`;

    await page.goto('/');
    await enterName(page, typed);
    await startButton(page).click();
    await expect(byId(page, 'countdown-greeting')).toHaveText(`Nice to meet you, ${tidy}!`);
    await skipCountdown(page);
    await expect(byId(page, 'player-name')).toHaveText(tidy);
    expect(JSON.parse((await session(page, 'numberQuest.player')) ?? '{}')).toMatchObject({ username: tidy });

    // 20 characters is the longest name there is: it is accepted and shown in full.
    const twenty = (uniqueName('Tw') + 'abcdefghijklmnopqrstuvwxyz').slice(0, 20);
    expect(twenty).toHaveLength(20);
    await logout(page);
    await signIn(page, twenty, { open: false });
    await expect(byId(page, 'player-name')).toHaveText(twenty);
  });

  test('nothing is sent to the server for an invalid name, however it is submitted', async ({ page }) => {
    const sent = watchPlayerRequests(page);
    await page.goto('/');

    for (const bad of ['', '   ', 'A', 'x'.repeat(21), 'Bob!', '😀😀']) {
      await enterName(page, bad);
      await startButton(page).click(); // with the button...
      await expect(nameError(page), `the message for "${bad}"`).not.toHaveText('');
      await nameInput(page).press('Enter'); // ...and with the keyboard
      await expect(welcome(page)).toBeVisible();
    }
    expect(await sent(), 'after every invalid attempt').toEqual([]);

    // A good name then sends exactly one sign-in.
    await signIn(page, uniqueName('One'), { open: false });
    const requests = await sent();
    expect(requests.filter((request) => request.startsWith('POST'))).toEqual(['POST /api/players']);
    expect(requests[0]).toBe('POST /api/players'); // nothing was sent before it
  });

  test('pressing Enter in the name field submits the form, or explains a bad name instead', async ({ page }) => {
    await page.goto('/');
    await enterName(page, 'Bad!Name');
    await nameInput(page).press('Enter');
    await expect(nameError(page)).toHaveText(MESSAGE.characters);
    await expect(welcome(page)).toBeVisible();

    const name = uniqueName('Enter');
    await enterName(page, name);
    await nameInput(page).press('Enter');
    await expect(byId(page, 'countdown-greeting')).toHaveText(`Nice to meet you, ${name}!`);
    await skipCountdown(page);
    await expect(byId(page, 'player-name')).toHaveText(name);
  });
});

// ===========================================================================
// Welcome screen: avatars
// ===========================================================================

test.describe('welcome screen: avatars', () => {
  test('nine avatars are offered with the neutral one selected, and the chosen one shows in the header and on Home', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('input[type="radio"][name="avatar"]')).toHaveCount(AVATARS.length);
    await expect(page.locator('label[for^="avatar-"]')).toHaveText(AVATAR_LABELS);
    await expect(page.locator('input[name="avatar"]:checked')).toHaveValue('default');
    await expect(byId(page, 'avatar-picker')).toBeVisible();

    // Choosing one deselects the others, whichever it is.
    for (const id of AVATARS) {
      await pickAvatar(page, id);
      await expect(page.locator('input[name="avatar"]:checked')).toHaveValue(id);
      await expect(page.locator('input[name="avatar"]:checked')).toHaveCount(1);
    }

    // Someone who picks nothing gets the neutral avatar in the header and on Home.
    const plain = uniqueName('Plain');
    await page.reload();
    await signInAs(page, plain, undefined, { open: false });
    await expect(chipAvatar(page)).toHaveClass(/\bavatar-default\b/);
    await expect(heroAvatar(page)).toHaveClass(/\bavatar-default\b/);
    await logout(page);

    // Someone who picks the fox gets it in both places, and it is still there after a reload.
    const fox = uniqueName('Fox');
    await signInAs(page, fox, 'fox', { open: false });
    await expect(chipAvatar(page)).toHaveClass(/\bavatar-fox\b/);
    await expect(heroAvatar(page)).toHaveClass(/\bavatar-fox\b/);
    await page.reload();
    await expect(home(page)).toBeVisible();
    await expect(chipAvatar(page)).toHaveClass(/\bavatar-fox\b/);
    await expect(heroAvatar(page)).toHaveClass(/\bavatar-fox\b/);
  });

  test('an avatar is remembered for its name and returns when the name is typed again, in any capitalisation', async ({ page }) => {
    const first = uniqueName('Ava');
    const second = uniqueName('Avb');
    await signInAs(page, first, 'owl');
    await logout(page);
    await signInAs(page, second, 'bear', { open: false });
    await logout(page);

    // Kept in this browser, one entry per name, under the lower-case name.
    const stored = JSON.parse((await local(page, 'numberQuest.avatars')) ?? '{}') as Record<string, string>;
    expect(stored[first.toLowerCase()]).toBe('owl');
    expect(stored[second.toLowerCase()]).toBe('bear');

    // The form holds the second player (bear). Typing the first name, even shouted, brings the owl back...
    await expectPrefilled(page, second, 'bear');
    await enterName(page, first.toUpperCase());
    await expect(byId(page, 'avatar-owl')).toBeChecked();
    // ...and the second name, in lower case, brings the bear back.
    await enterName(page, second.toLowerCase());
    await expect(byId(page, 'avatar-bear')).toBeChecked();
    // A name this browser has never seen leaves the choice alone.
    await enterName(page, uniqueName('Avc'));
    await expect(byId(page, 'avatar-bear')).toBeChecked();

    // Signing in with the shouted name uses the remembered owl.
    await enterName(page, first.toUpperCase());
    await startButton(page).click();
    await skipCountdown(page);
    await expect(chipAvatar(page)).toHaveClass(/\bavatar-owl\b/);
    await expect(byId(page, 'player-name')).toHaveText(first); // the name is shown as it was first written
  });

  test('an avatar picked by hand is not overridden by the one remembered for the name', async ({ page }) => {
    const remembered = uniqueName('Hand');
    await signInAs(page, remembered, 'owl');
    await logout(page);
    await signInAs(page, uniqueName('Oth'), 'bear', { open: false });
    await logout(page);

    // Pick the cat first, then type the name that is remembered with the owl: the cat stays.
    await pickAvatar(page, 'cat');
    await enterName(page, remembered);
    await expect(byId(page, 'avatar-cat')).toBeChecked();
    await expect(byId(page, 'avatar-owl')).not.toBeChecked();

    // The hand-picked avatar is the one that is used, and it replaces what was remembered.
    await startButton(page).click();
    await skipCountdown(page);
    await expect(chipAvatar(page)).toHaveClass(/\bavatar-cat\b/);
    const stored = JSON.parse((await local(page, 'numberQuest.avatars')) ?? '{}') as Record<string, string>;
    expect(stored[remembered.toLowerCase()]).toBe('cat');
  });
});

// ===========================================================================
// Welcome screen: new and returning names, pre-filling, the countdown
// ===========================================================================

test.describe('welcome screen: greeting, pre-fill and countdown', () => {
  test('a new name is greeted as new', async ({ page }) => {
    const name = uniqueName('New');
    await page.goto('/');
    await enterName(page, name);
    await startButton(page).click();
    await expect(byId(page, 'countdown-greeting')).toHaveText(`Nice to meet you, ${name}!`);
    await skipCountdown(page);
    await expect(byId(page, 'home-greeting')).toHaveText(`Welcome, ${name}!`);
  });

  test('a name the server already knows is greeted as returning, in any capitalisation', async ({ page, request }) => {
    const name = uniqueName('Back');
    await seedPlayer(request, name, [win()]); // played before, in some other browser

    await page.goto('/');
    for (const typed of [name.toUpperCase(), name.toLowerCase(), name]) {
      await enterName(page, typed);
      await startButton(page).click();
      // The greeting uses the name as it was first written, whatever was typed now.
      await expect(byId(page, 'countdown-greeting'), `typed as "${typed}"`).toHaveText(`Welcome back, ${name}!`);
      await skipCountdown(page);
      await expect(byId(page, 'player-name')).toHaveText(name);
      await expect(byId(page, 'game-row')).toHaveCount(1); // their earlier game is there
      await logout(page);
    }
  });

  test('the last name and avatar are pre-filled after a reload and in a new tab, where nobody is signed in', async ({ page, context }) => {
    const name = uniqueName('Pre');
    await signInAs(page, name, 'robot');
    await logout(page);
    await expect(welcome(page)).toBeVisible();
    await expectPrefilled(page, name, 'robot');

    await page.reload();
    await expect(welcome(page)).toBeVisible();
    await expectPrefilled(page, name, 'robot');

    // A new tab shares what the browser remembers (the last player) but not who is signed in.
    const tab = await context.newPage();
    await tab.goto('/');
    await expect(welcome(tab)).toBeVisible();
    await expectPrefilled(tab, name, 'robot');
    expect(await session(tab, 'numberQuest.player')).toBeNull();
    await goToHash(tab, '#/home');
    await expectHash(tab, '#/'); // the history of the last player is not open to whoever sits down next
    await expect(home(tab)).toHaveCount(0);
    await tab.close();
  });

  test('the countdown shows 3, 2, 1, GO! and then opens Home', async ({ page }) => {
    const name = uniqueName('Count');
    await openWelcomeWithTimeStopped(page);
    await enterName(page, name);
    await startButton(page).click();

    await expect(byId(page, 'countdown')).toBeVisible();
    await expect(byId(page, 'countdown-greeting')).toHaveText(`Nice to meet you, ${name}!`);
    for (const shown of ['3', '2', '1', 'GO!']) {
      await expect(byId(page, 'countdown-step')).toHaveText(shown);
      await expect(home(page)).toHaveCount(0); // Home waits for the end of the countdown
      await page.clock.runFor(COUNTDOWN_STEP_MS);
    }
    await expect(home(page)).toBeVisible();
    await expect(byId(page, 'countdown')).toHaveCount(0);
    await expectHash(page, '#/home');
  });

  test('the countdown can be skipped with a click, Enter, Space or Escape, and other keys do not skip it', async ({ page }) => {
    const ways: [string, () => Promise<void>][] = [
      ['a click', () => byId(page, 'countdown').click()],
      ['Enter', () => page.keyboard.press('Enter')],
      ['Space', () => page.keyboard.press('Space')],
      ['Escape', () => page.keyboard.press('Escape')],
    ];
    await openWelcomeWithTimeStopped(page);
    await enterName(page, uniqueName('Skip'));

    for (const [how, skip] of ways) {
      if (how !== 'a click') await expect(welcome(page)).toBeVisible();
      await startButton(page).click();
      await expect(byId(page, 'countdown')).toBeVisible();

      // Time is stopped, so only the player can end the countdown. Keys that mean nothing here do nothing.
      if (how === 'a click') {
        await page.keyboard.press('a');
        await page.keyboard.press('ArrowRight');
        await expect(byId(page, 'countdown')).toBeVisible();
      }
      await skip();
      await expect(home(page), `skipped with ${how}`).toBeVisible();
      await expect(byId(page, 'countdown')).toHaveCount(0);
      await byId(page, 'logout-button').click();
    }
  });

  test.describe('when the system asks for reduced motion', () => {
    test.use({ reducedMotion: 'reduce' });

    test('there is no countdown: signing in goes straight to Home', async ({ page }) => {
      const countdownShown = await watchForElement(page, 'countdown'); // even for an instant
      const name = uniqueName('Calm');
      await page.goto('/');
      await enterName(page, name);
      await startButton(page).click();

      await expect(home(page)).toBeVisible();
      await expect(byId(page, 'home-greeting')).toContainText(name);
      await expect(byId(page, 'home-greeting')).toBeFocused(); // a screen reader says who is playing
      expect(await countdownShown(), 'the countdown was never put on the page').toBe(false);
    });
  });
});

// ===========================================================================
// Routes and their guards
// ===========================================================================

test.describe('routes and guards', () => {
  test('with nobody signed in, #/home, #/play and unknown addresses all end on the welcome screen', async ({ page }) => {
    const addresses = ['#/home', '#/play', '#/nope', '#/home/extra'];
    // Neither of the screens behind the welcome screen may be shown, not even for an instant.
    const homeShown = await watchForElement(page, 'home-screen');
    const playShown = await watchForElement(page, 'play-screen');

    // Opened directly: the page starts on that address.
    for (const hash of addresses) {
      await page.goto('/healthz'); // leave the app, so that the next load starts it afresh
      await page.goto(`/${hash}`);
      await expect(welcome(page), hash).toBeVisible();
      await expectHash(page, '#/');
      await expect(home(page)).toHaveCount(0);
      await expect(play(page)).toHaveCount(0);
      expect(await homeShown(), `Home was shown for ${hash}`).toBe(false);
      expect(await playShown(), `Play was shown for ${hash}`).toBe(false);
    }

    // Typed while the page is open.
    await page.goto('/');
    for (const hash of addresses) {
      await goToHash(page, hash);
      await expectHash(page, '#/');
      await expect(welcome(page), hash).toBeVisible();
      await expect(home(page)).toHaveCount(0);
      expect(await homeShown(), `Home was shown for ${hash}`).toBe(false);
      expect(await playShown(), `Play was shown for ${hash}`).toBe(false);
    }
  });

  test('an address the guards turn away is replaced rather than added, so the Back button is never trapped by it', async ({ page }) => {
    // If a turned-away address stayed in the history, Back would land on it, be turned away again and
    // go nowhere. Instead a few presses of Back must always lead out of the app (to /healthz here).
    const backOutOfTheApp = async () => {
      for (let presses = 0; presses < 6 && !page.url().endsWith('/healthz'); presses++) await page.goBack();
      expect(page.url()).toMatch(/\/healthz$/);
    };

    // Nobody signed in: an unknown address, and Home.
    for (const hash of ['#/nope', '#/home']) {
      await page.goto('/healthz');
      await page.goto('/');
      await expect(welcome(page)).toBeVisible();
      await goToHash(page, hash);
      await expectHash(page, '#/');
      await backOutOfTheApp();
    }

    // Signed in: Play without a round has nothing to show, so it turns into Home.
    await page.goto('/healthz');
    await signIn(page, uniqueName('Trap'));
    await goToHash(page, '#/play');
    await expectHash(page, '#/home');
    await backOutOfTheApp();
  });

  test('when signed in, #/play without a round goes to Home and an unknown address goes to the welcome screen', async ({ page }) => {
    const playShown = await watchForElement(page, 'play-screen'); // not even for an instant
    const name = await signIn(page, uniqueName('Guard'));
    // Home has finished loading its history, so the only thing that can change the page now is the address.
    await expect(byId(page, 'empty-state')).toBeVisible();

    // Typed while the page is open.
    await goToHash(page, '#/play');
    await expectHash(page, '#/home');
    await expect(home(page)).toBeVisible();
    await expect(play(page)).toHaveCount(0);
    expect(await playShown(), 'the play screen was never put on the page').toBe(false);

    await goToHash(page, '#/nope');
    await expectHash(page, '#/');
    await expect(welcome(page)).toBeVisible();

    // Opened directly (still signed in: the player lives in the tab): nothing to resume, so Home.
    await page.goto('/healthz');
    await page.goto('/#/play');
    await expect(home(page)).toBeVisible();
    await expectHash(page, '#/home');
    await expect(byId(page, 'player-name')).toHaveText(name);
    expect(await playShown(), 'the play screen was never put on the page').toBe(false);
  });

  test('the welcome screen is not skipped when signed in, and Back and Forward move between it and Home', async ({ page }) => {
    const name = await signIn(page, uniqueName('Nav'));
    await expectHash(page, '#/home');
    await expect(page).toHaveTitle('Home · Number Quest');

    await goToHash(page, '#/');
    await expect(welcome(page)).toBeVisible();
    await expect(home(page)).toHaveCount(0);
    await expect(page).toHaveTitle('Number Quest');
    await expect(welcome(page).getByRole('heading', { level: 1 })).toBeFocused(); // each new screen starts at its heading
    await expect(byId(page, 'app-header')).toBeHidden(); // no header on the welcome screen
    await expect(nameInput(page)).toHaveValue(name); // pre-filled with the signed-in player

    await page.goBack();
    await expect(home(page)).toBeVisible();
    await expectHash(page, '#/home');
    await expect(page).toHaveTitle('Home · Number Quest');
    await expect(byId(page, 'home-greeting')).toBeFocused();
    await page.goForward();
    await expect(welcome(page)).toBeVisible();
    await expectHash(page, '#/');

    // Opening the page afresh shows the welcome screen too, and does not sign anybody out.
    await page.goto('/');
    await expect(welcome(page)).toBeVisible();
    await expect(nameInput(page)).toHaveValue(name);
    expect(await session(page, 'numberQuest.player')).not.toBeNull();
    await goToHash(page, '#/home');
    await expect(home(page)).toBeVisible();
    await expect(byId(page, 'player-name')).toHaveText(name); // no second sign-in was needed
  });

  test('the skip link moves focus to the main area without changing the address', async ({ page }) => {
    await signIn(page, uniqueName('Skip'));
    await expectHash(page, '#/home');

    // A keyboard user reaches the skip link first; it only shows itself while focused.
    const link = page.getByRole('link', { name: 'Skip to content' });
    await link.focus();
    await expect(link).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(page.locator('#main')).toBeFocused();
    // Followed as an ordinary link it would set the address to "#main", which the app would take for an unknown screen.
    expect(await currentHash(page)).toBe('#/home');
    await expect(home(page)).toBeVisible();
  });

  test('a reload in the middle of a round resumes it, and a reload on Home stays on Home', async ({ page }) => {
    const name = await startGame(page, uniqueName('Reload'));
    await guess(page, 10);
    await expect(byId(page, 'lives-text')).toHaveText('4 lives left');

    await page.reload();
    await expect(play(page)).toBeVisible();
    await expectHash(page, '#/play');
    await expect(page).toHaveTitle('Play · Number Quest');
    await expect(byId(page, 'lives-text')).toHaveText('4 lives left');
    await expect(tile(page, 10)).toHaveAttribute('data-guess', 'higher'); // the guess is still marked
    await expect(byId(page, 'player-name')).toHaveText(name);

    // And it is the same round: it carries on to a win.
    await winRound(page);
    await byId(page, 'back-home-button').click();
    await expect(home(page)).toBeVisible();

    await page.reload();
    await expect(home(page)).toBeVisible();
    await expectHash(page, '#/home');
    await expect(byId(page, 'player-name')).toHaveText(name);
    await expect(play(page)).toHaveCount(0);
  });

  test('a reload while the server cannot be reached keeps the last known round on screen, and Retry carries on', async ({ page }) => {
    await startGame(page, uniqueName('Away'));
    await guess(page, 10);
    await expect(byId(page, 'lives-text')).toHaveText('4 lives left');

    // Only the "what does my round look like" request fails, not the settings.
    const gameUrl = /\/api\/games\/[0-9a-f-]+$/;
    await page.route(gameUrl, (route) => route.abort('failed'));
    await page.reload();
    await expect(play(page)).toBeVisible();
    await expectHash(page, '#/play');
    await expect(byId(page, 'lives-text')).toHaveText('4 lives left'); // what the tab last knew
    await expect(tile(page, 10)).toHaveAttribute('data-guess', 'higher');
    await expect(banner(page)).toBeVisible();
    await expect(byId(page, 'banner-text')).toContainText('Could not reach the game server');
    await expect(byId(page, 'banner-text')).toContainText('Your round is safe on screen.');

    await page.unroute(gameUrl);
    await byId(page, 'banner-retry').click();
    await expect(banner(page)).toBeHidden();
    await expect(byId(page, 'lives-text')).toHaveText('4 lives left');
    await winRound(page);
  });

  test('a reload when the server no longer has the round lands on Home without a fuss', async ({ page }) => {
    const name = await startGame(page, uniqueName('Lost'));
    await guess(page, 10);

    await page.route(/\/api\/games\/[0-9a-f-]+$/, (route) =>
      route.fulfill({
        status: 404,
        contentType: 'application/json',
        body: JSON.stringify({ accepted: false, sessionId: null, state: null, message: 'gone', code: 'SESSION_NOT_FOUND' }),
      }),
    );
    await page.reload();
    await expect(home(page)).toBeVisible();
    await expectHash(page, '#/home');
    await expect(byId(page, 'player-name')).toHaveText(name); // still signed in
    expect(await session(page, 'numberQuest.sessionId')).toBeNull(); // the lost round is forgotten
  });

  test('Back from a round with guesses asks first: Keep playing stays put, Leave round goes Home and drops the round', async ({ page, request }) => {
    await startGame(page, uniqueName('Leave'));
    await guess(page, 10);
    await expect(byId(page, 'lives-text')).toHaveText('4 lives left');

    // The browser's Back button asks.
    await page.goBack();
    await expect(question(page)).toBeVisible();
    await expect(question(page).getByRole('heading')).toHaveText('Leave this round?');
    await expect(question(page)).toContainText("Your current round won't be saved.");
    await expect(byId(page, 'confirm-ok')).toHaveText('Leave round');
    await expect(byId(page, 'confirm-cancel')).toHaveText('Keep playing');
    await expect(byId(page, 'confirm-cancel')).toBeFocused(); // the safe answer has the focus

    // Keep playing: still on Play, same round, same lives, and the address is #/play again.
    await byId(page, 'confirm-cancel').click();
    await expect(question(page)).toHaveCount(0);
    await expect(play(page)).toBeVisible();
    await expectHash(page, '#/play');
    await expect(byId(page, 'lives-text')).toHaveText('4 lives left');
    await expect(tile(page, 10)).toHaveAttribute('data-guess', 'higher');

    // The Back button on the screen and the logo ask too, and Escape means "keep playing" as well.
    for (const leave of [byId(page, 'back-button'), byId(page, 'logo')]) {
      await leave.click();
      await expect(question(page)).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(question(page)).toHaveCount(0);
      await expect(play(page)).toBeVisible();
      await expect(byId(page, 'lives-text')).toHaveText('4 lives left');
    }

    // Asking again asks again; this time the player leaves.
    await page.goBack();
    await expect(question(page)).toBeVisible();
    await byId(page, 'confirm-ok').click();
    await expect(home(page)).toBeVisible();
    await expectHash(page, '#/home');
    await expect(play(page)).toHaveCount(0);

    // The abandoned round is not in the history: not on screen, and not on the server.
    await expect(byId(page, 'empty-state')).toBeVisible();
    await expect(byId(page, 'game-row')).toHaveCount(0);
    const history = await (await request.get(`/api/players/${await signedInPlayerId(page)}/history`)).json();
    expect(history.stats.gamesPlayed).toBe(0);
    expect(history.games).toEqual([]);

    // Going Forward again does not bring the dropped round back. (There is an entry to go forward to: the Play one.)
    expect(await canGoForward(page), 'the Play entry is ahead of the player').toBe(true);
    await page.goForward();
    await expect(home(page)).toBeVisible();
    await expectHash(page, '#/home');
    await expect(play(page)).toHaveCount(0);
  });

  test('leaving a round before the first guess never asks', async ({ page }) => {
    await startGame(page, uniqueName('Quiet'));

    // Nothing has been guessed, so there is nothing to lose: every way out just goes.
    const ways: [string, () => Promise<unknown>][] = [
      ["the browser's Back button", () => page.goBack()],
      ['the Back button on the screen', () => byId(page, 'back-button').click()],
      ['the logo', () => byId(page, 'logo').click()],
    ];
    for (const [how, leave] of ways) {
      await expect(play(page)).toBeVisible();
      await leave();
      await expect(home(page), how).toBeVisible();
      await expect(question(page), how).toHaveCount(0);
      await startRound(page);
    }

    await byId(page, 'logout-button').click(); // logging out
    await expect(question(page)).toHaveCount(0);
    await expect(welcome(page)).toBeVisible();
    await expectHash(page, '#/');
  });
});

// ===========================================================================
// Logging out
// ===========================================================================

test.describe('logging out', () => {
  test('the logout button has an accessible name and a tooltip text', async ({ page }) => {
    await signIn(page, uniqueName('Tip'));
    const button = byId(page, 'logout-button');
    await expect(button).toHaveAccessibleName('Log out'); // an icon-only button still says what it does
    await expect(page.getByRole('button', { name: 'Log out' })).toBeVisible();
    await expect(button).toHaveAttribute('data-tooltip', 'Log out');
  });

  test('hovering the logout button shows its tooltip', async ({ page, isMobile }) => {
    test.skip(isMobile, 'A touch screen cannot hover, so the tooltip bubble is never drawn there.');
    await signIn(page, uniqueName('Hover'));
    const button = byId(page, 'logout-button');
    // The bubble is drawn by the style sheet from the data-tooltip text, so it can only be read from the style.
    const bubble = () =>
      button.evaluate((element) => {
        const style = window.getComputedStyle(element, '::after');
        return { text: style.content, opacity: style.opacity };
      });
    await page.mouse.move(0, 0);
    await expect.poll(bubble).toEqual({ text: '"Log out"', opacity: '0' }); // there, but invisible until asked for
    await button.hover();
    await expect.poll(bubble).toEqual({ text: '"Log out"', opacity: '1' });
    await page.mouse.move(0, 0);
    await expect.poll(bubble).toEqual({ text: '"Log out"', opacity: '0' });
  });

  test('logging out from Home goes straight to the welcome screen, forgets the player but not the name, and shows the next person nothing of theirs', async ({ page, request }) => {
    const first = uniqueName('Out');
    await seedPlayer(request, first, [win()]);
    await signIn(page, first);
    await expect(byId(page, 'game-row')).toHaveCount(1);
    expect(await session(page, 'numberQuest.player')).not.toBeNull();

    await byId(page, 'logout-button').click();
    await expect(question(page)).toHaveCount(0); // nothing is lost, so nothing is asked
    await expect(welcome(page)).toBeVisible();
    await expectHash(page, '#/');
    await expect(byId(page, 'app-header')).toBeHidden();
    expect(await session(page, 'numberQuest.player')).toBeNull();
    expect(await session(page, 'numberQuest.sessionId')).toBeNull();
    // The last name stays, so the form is ready for the same person to come back.
    expect(JSON.parse((await local(page, 'numberQuest.lastPlayer')) ?? '{}')).toMatchObject({ name: first });
    await expect(nameInput(page)).toHaveValue(first);

    // Somebody else sits down: they see their own, empty, history and nobody's greeting back.
    const second = uniqueName('Next');
    await signIn(page, second, { open: false });
    await expect(byId(page, 'player-name')).toHaveText(second);
    await expect(byId(page, 'empty-state')).toBeVisible();
    await expect(byId(page, 'game-row')).toHaveCount(0);
    await expect(byId(page, 'home-greeting')).not.toContainText('back');
  });

  test('logging out in the middle of a round asks first: Keep playing keeps the round, Log out ends it', async ({ page }) => {
    const name = await startGame(page, uniqueName('Mid'));
    await guess(page, 10);
    await expect(byId(page, 'lives-text')).toHaveText('4 lives left');

    await byId(page, 'logout-button').click();
    await expect(question(page)).toBeVisible();
    await expect(question(page).getByRole('heading')).toHaveText('Log out?');
    await expect(question(page)).toContainText("Your current round won't be saved.");
    await expect(byId(page, 'confirm-ok')).toHaveText('Log out');
    await expect(byId(page, 'confirm-cancel')).toHaveText('Keep playing');
    await expect(byId(page, 'confirm-cancel')).toBeFocused();

    // Cancel: the round, the player and the saved copy of the round are all still there.
    await byId(page, 'confirm-cancel').click();
    await expect(question(page)).toHaveCount(0);
    await expect(play(page)).toBeVisible();
    await expect(byId(page, 'lives-text')).toHaveText('4 lives left');
    await expect(byId(page, 'player-name')).toHaveText(name);
    expect(await session(page, 'numberQuest.player')).not.toBeNull();
    expect(await session(page, 'numberQuest.sessionId')).not.toBeNull();

    // Escape is "keep playing" as well.
    await byId(page, 'logout-button').click();
    await expect(question(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(question(page)).toHaveCount(0);
    await expect(play(page)).toBeVisible();

    // Confirming ends the session: back to the welcome screen with everything of the round forgotten.
    await byId(page, 'logout-button').click();
    await byId(page, 'confirm-ok').click();
    await expect(welcome(page)).toBeVisible();
    await expectHash(page, '#/');
    expect(await page.evaluate(() => Object.keys(window.sessionStorage))).toEqual([]);
    await expect(nameInput(page)).toHaveValue(name);

    // The abandoned round did not become a finished game.
    await signIn(page, name, { open: false });
    await expect(byId(page, 'empty-state')).toBeVisible();
    await expect(byId(page, 'game-row')).toHaveCount(0);
  });

  // Protects the guard on the history entries that stay behind: signing in replaces the welcome entry with Home, so
  // the entry behind the welcome screen after logging out is the old Home, which the page must not show.
  test('after logging out from Play the Back button cannot return to Home', async ({ page }) => {
    await signIn(page, uniqueName('Gone'));
    await startRound(page); // the history is now Home, Play; the round has no guess yet, so logging out asks nothing
    await logout(page);
    await expect(welcome(page)).toBeVisible();
    await expectHash(page, '#/');
    await enterName(page, 'Typed here'); // half of a new sign-in: Back must not throw it away

    await page.goBack(); // the entry for Home, which nobody is signed in to see
    await expectHash(page, '#/');
    await expect(welcome(page)).toBeVisible();
    await expect(home(page)).toHaveCount(0);
    await expect(play(page)).toHaveCount(0);
    await expect(byId(page, 'name-input')).toHaveValue('Typed here');
  });

  // Protects the same guard from the other side: pressing the Home button on Play steps back instead of adding an
  // entry, so the Play entry stays in front of the player, and Forward would reach it after logging out.
  test('after logging out from Home the Forward button cannot bring Play back', async ({ page }) => {
    await signIn(page, uniqueName('Gone'));
    await startRound(page);
    await byId(page, 'back-button').click(); // steps back to the Home entry; the Play entry stays ahead of it
    await expect(home(page)).toBeVisible();

    await logout(page);
    await expect(welcome(page)).toBeVisible();
    await expectHash(page, '#/');

    expect(await canGoForward(page), 'the Play entry is ahead of the player').toBe(true);
    await page.goForward(); // the entry for Play
    await expectHash(page, '#/');
    await expect(welcome(page)).toBeVisible();
    await expect(home(page)).toHaveCount(0);
    await expect(play(page)).toHaveCount(0);
    expect(await session(page, 'numberQuest.sessionId'), 'no round was kept').toBeNull();
  });
});

// ===========================================================================
// Theme
// ===========================================================================

test.describe('theme', () => {
  test('the page starts dark or light to match the system, and follows it until the player chooses', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto('/');
    await expectTheme(page, 'dark');

    // Nothing has been chosen yet, so a change of the system setting changes the open page too.
    await page.emulateMedia({ colorScheme: 'light' });
    await expectTheme(page, 'light');
    expect(await local(page, 'numberQuest.theme')).toBeNull(); // following the system is not a choice

    // A fresh load in light mode comes up light.
    await page.reload();
    await expectTheme(page, 'light');

    // A stored value that is not "light" or "dark" is ignored: the system decides.
    await page.evaluate(() => window.localStorage.setItem('numberQuest.theme', 'purple'));
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.reload();
    await expectTheme(page, 'dark');

    // Once the player chooses, the system no longer decides.
    await themeToggle(page).click();
    await expectTheme(page, 'light');
    await page.emulateMedia({ colorScheme: 'light' });
    await page.emulateMedia({ colorScheme: 'dark' });
    await settleFrames(page);
    await expectTheme(page, 'light');
  });

  test('the toggle flips the theme, says what it will do, saves the choice and keeps it after a reload', async ({ page, context }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto('/');
    await expectTheme(page, 'dark');
    await expect(themeToggle(page)).toHaveAccessibleName('Switch to light theme');
    await expect(themeToggle(page)).toHaveAttribute('data-tooltip', 'Light theme');

    await themeToggle(page).click();
    await expectTheme(page, 'light');
    await expect(themeToggle(page)).toHaveAccessibleName('Switch to dark theme');
    await expect(themeToggle(page)).toHaveAttribute('data-tooltip', 'Dark theme');
    expect(await local(page, 'numberQuest.theme')).toBe('light');

    // The system still says dark, but the saved choice wins after a reload...
    await page.reload();
    await expectTheme(page, 'light');
    await expect(themeToggle(page)).toHaveAccessibleName('Switch to dark theme');

    // ...and in a new tab of the same browser.
    const tab = await context.newPage();
    await tab.emulateMedia({ colorScheme: 'dark' });
    await tab.goto('/');
    await expectTheme(tab, 'light');
    await tab.close();

    // Switching back is saved as well...
    await themeToggle(page).click();
    await expectTheme(page, 'dark');
    await expect(themeToggle(page)).toHaveAccessibleName('Switch to light theme');
    expect(await local(page, 'numberQuest.theme')).toBe('dark');

    // ...and a saved "dark" wins over a light system setting, just as a saved "light" won over a dark one.
    await page.emulateMedia({ colorScheme: 'light' });
    await page.reload();
    await expectTheme(page, 'dark');
    await expect(themeToggle(page)).toHaveAccessibleName('Switch to light theme');
  });

  test('the saved theme is set before the first paint, by a blocking script in the head', async ({ page }) => {
    type ThemeSet = { value: string; bodyExists: boolean; readyState: string; at: number };
    // Note every time the page sets its theme, and what state the page was in at that moment.
    await page.addInitScript(() => {
      const sets: ThemeSet[] = [];
      (window as unknown as { __themeSets: ThemeSet[] }).__themeSets = sets;
      const original = Element.prototype.setAttribute;
      Element.prototype.setAttribute = function (this: Element, name: string, value: string) {
        if (name === 'data-theme') sets.push({ value, bodyExists: document.body !== null, readyState: document.readyState, at: performance.now() });
        return original.call(this, name, value);
      };
    });

    // Whichever way round the saved choice and the system setting disagree, the choice is what the first paint uses.
    for (const [saved, system] of [
      ['light', 'dark'],
      ['dark', 'light'],
    ] as const) {
      const situation = `saved ${saved}, system ${system}`;
      await page.emulateMedia({ colorScheme: system });
      await page.goto('/');
      await page.evaluate((value) => window.localStorage.setItem('numberQuest.theme', value), saved);
      await page.reload();
      await expect(welcome(page)).toBeVisible();
      await expectTheme(page, saved);

      const report = await page.evaluate(() => {
        const sets = (window as unknown as { __themeSets: ThemeSet[] }).__themeSets;
        const script = document.head.querySelector<HTMLScriptElement>('script[src="/js/client/theme-init.js"]');
        const stylesheet = document.head.querySelector('link[rel="stylesheet"]');
        return {
          firstSet: sets[0] ?? null,
          firstPaint: performance.getEntriesByName('first-paint')[0]?.startTime ?? null,
          script: script && {
            async: script.async,
            defer: script.defer,
            type: script.type,
            beforeStylesheet: stylesheet !== null && (script.compareDocumentPosition(stylesheet) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
          },
        };
      });

      // The very first time the theme is set, the page has no body yet, so nothing can have been painted.
      expect(report.firstSet, situation).toMatchObject({ value: saved, bodyExists: false, readyState: 'loading' });
      expect(report.firstPaint, `${situation}: the browser reports when it first painted`).not.toBeNull();
      expect(report.firstSet?.at ?? Infinity, situation).toBeLessThan(report.firstPaint ?? 0);
      // It is an ordinary external script in the head: not async, not deferred, not a module, ahead of the styles.
      expect(report.script, situation).toEqual({ async: false, defer: false, type: '', beforeStylesheet: true });
    }
  });

  test('the toggle works on the welcome, home and play screens, and the choice goes with the player', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto('/');
    await expectTheme(page, 'dark');

    await themeToggle(page).click(); // on the welcome screen
    await expectTheme(page, 'light');

    await signIn(page, uniqueName('Look'), { open: false });
    await expectTheme(page, 'light'); // Home starts the way the welcome screen was left
    await themeToggle(page).click(); // on Home
    await expectTheme(page, 'dark');

    await startRound(page);
    await expectTheme(page, 'dark');
    await themeToggle(page).click(); // on the play screen
    await expectTheme(page, 'light');
    await expect(themeToggle(page)).toHaveAccessibleName('Switch to dark theme');
    expect(await local(page, 'numberQuest.theme')).toBe('light');
  });
});

// ===========================================================================
// A browser that will not store anything
// ===========================================================================

test.describe('storage that is not available', () => {
  /** Plays a whole round and shows that nothing is kept afterwards. */
  async function playWithoutStorage(page: Page, pageErrors: string[]): Promise<void> {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto('/');
    await expect(welcome(page)).toBeVisible();
    await expectTheme(page, 'dark'); // the head script falls back to the system setting

    const name = uniqueName('NoStore');
    await signIn(page, name, { open: false });
    await expect(byId(page, 'player-name')).toHaveText(name);
    await startRound(page);
    await guess(page, 10);
    await expect(byId(page, 'lives-text')).toHaveText('4 lives left');
    await winRound(page);
    await expect(byId(page, 'result-title')).toHaveText('You won!');

    // Everything else still works while the page stays open: the theme switch, and Home with its history.
    await themeToggle(page).click();
    await expectTheme(page, 'light');
    await byId(page, 'back-home-button').click();
    await expect(home(page)).toBeVisible();
    await expect(byId(page, 'game-row')).toHaveCount(1);
    expect(pageErrors).toEqual([]);

    // But nothing is remembered: a reload starts again at the welcome screen, empty-handed.
    await page.reload();
    await expect(welcome(page)).toBeVisible();
    await expectHash(page, '#/');
    await expect(nameInput(page)).toHaveValue('');
    await expectTheme(page, 'dark');
    expect(pageErrors).toEqual([]);
  }

  test('when reading and writing storage throws, the app still works and nothing is kept', async ({ page, pageErrors }) => {
    await page.addInitScript(() => {
      const refuse = () => {
        throw new DOMException('Storage is blocked', 'SecurityError');
      };
      Storage.prototype.getItem = refuse;
      Storage.prototype.setItem = refuse;
      Storage.prototype.removeItem = refuse;
    });
    await playWithoutStorage(page, pageErrors);
  });

  test('when the storage objects themselves cannot be opened, the app still works and nothing is kept', async ({ page, pageErrors }) => {
    await page.addInitScript(() => {
      for (const key of ['localStorage', 'sessionStorage']) {
        Object.defineProperty(window, key, {
          configurable: true,
          get() {
            throw new DOMException('Access is denied for this document', 'SecurityError');
          },
        });
      }
    });
    await playWithoutStorage(page, pageErrors);
  });
});

// ===========================================================================
// Server and network problems outside a round
// ===========================================================================

test.describe('server and network problems', () => {
  const unavailable = {
    accepted: false,
    sessionId: null,
    state: null,
    message: 'Game history could not be saved or loaded right now. Nothing was lost; please try again.',
    code: 'DATABASE_UNAVAILABLE',
  };

  test('a 503 while signing in shows a banner with Retry and Dismiss, keeps the name and leaves the form usable', async ({ page }) => {
    const name = uniqueName('Down');
    await page.route('**/api/players', (route) =>
      route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify(unavailable) }),
    );
    await page.goto('/');
    await enterName(page, name);
    await startButton(page).click();

    await expect(banner(page)).toBeVisible();
    await expect(banner(page)).toHaveAttribute('data-kind', 'error');
    await expect(banner(page)).toHaveAttribute('role', 'alert');
    await expect(byId(page, 'banner-text')).toContainText('Nothing was lost; please try again.');
    await expect(byId(page, 'banner-text')).toContainText('HTTP 503');
    await expect(byId(page, 'banner-retry')).toBeVisible();
    await expect(byId(page, 'banner-retry')).toHaveAccessibleName('Retry');
    await expect(byId(page, 'banner-dismiss')).toHaveAccessibleName('Dismiss message');

    // The name is still there, the problem is not blamed on it, and the form is not blocked.
    await expect(nameInput(page)).toHaveValue(name);
    await expect(nameError(page)).toHaveText('');
    await expect(welcome(page)).toBeVisible();
    await expect(nameInput(page)).toBeEnabled();
    await expect(startButton(page)).toBeEnabled();

    // Dismiss closes the banner and still keeps the name; trying again by hand brings the banner back.
    await byId(page, 'banner-dismiss').click();
    await expect(banner(page)).toBeHidden();
    await expect(nameInput(page)).toHaveValue(name);
    await startButton(page).click();
    await expect(banner(page)).toBeVisible();
    await expect(byId(page, 'banner-text')).toContainText('HTTP 503');
  });

  test('a network failure while signing in shows a banner with Retry and keeps the name', async ({ page }) => {
    const name = uniqueName('Net');
    await page.route('**/api/players', (route) => route.abort('failed'));
    await page.goto('/');
    await enterName(page, name);
    await startButton(page).click();

    await expect(banner(page)).toBeVisible();
    await expect(banner(page)).toHaveAttribute('data-kind', 'error');
    await expect(byId(page, 'banner-text')).toHaveText('Could not reach the game server. Check your connection and try again.');
    await expect(byId(page, 'banner-retry')).toBeVisible();
    await expect(byId(page, 'banner-dismiss')).toBeVisible();
    await expect(nameInput(page)).toHaveValue(name);
    await expect(nameError(page)).toHaveText('');
    await expect(welcome(page)).toBeVisible();
    await expect(startButton(page)).toBeEnabled();

    await byId(page, 'banner-dismiss').click();
    await expect(banner(page)).toBeHidden();
    await expect(nameInput(page)).toHaveValue(name);
  });

  for (const failure of ['a 503', 'a network failure'] as const) {
    test(`Retry on the sign-in banner finishes signing in once the server answers again (${failure})`, async ({ page }) => {
      const name = uniqueName('Retry');
      await page.route('**/api/players', (route) =>
        failure === 'a 503'
          ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify(unavailable) })
          : route.abort('failed'),
      );
      await page.goto('/');
      await enterName(page, name);
      await startButton(page).click();
      await expect(banner(page)).toBeVisible();

      await page.unroute('**/api/players');
      await byId(page, 'banner-retry').click();
      await expect(banner(page)).toBeHidden();

      // Retrying is the same as pressing "Let's play" again: the countdown, then Home.
      await expect(
        byId(page, 'countdown').or(home(page)),
        'after Retry the player is taken on to the countdown and Home',
      ).toBeVisible();
      await skipCountdown(page);
      await expect(byId(page, 'player-name')).toHaveText(name);
    });
  }

  test('going offline on the welcome screen shows the offline banner, which goes away by itself when the connection returns', async ({ page, context }) => {
    await page.goto('/');
    await expect(welcome(page)).toBeVisible();
    await expect(banner(page)).toBeHidden();

    await context.setOffline(true);
    await expect(banner(page)).toBeVisible();
    await expect(banner(page)).toHaveAttribute('data-kind', 'offline');
    await expect(banner(page)).toHaveAttribute('role', 'status'); // said politely, not shouted as an alert
    await expect(byId(page, 'banner-text')).toContainText("You're offline");
    await expect(byId(page, 'banner-retry')).toBeHidden(); // nothing to retry yet
    await expect(byId(page, 'banner-dismiss')).toBeVisible();
    await expect(startButton(page)).toBeEnabled(); // the page is not blocked

    await context.setOffline(false);
    await expect(banner(page)).toBeHidden();

    // And the app is as good as new: a player can sign in.
    await signIn(page, uniqueName('Wifi'), { open: false });
    await expect(home(page)).toBeVisible();
    await expect(banner(page)).toBeHidden();
  });

  test('going offline mid-round shows the offline banner, keeps the board usable and loses no guess', async ({ page, context, request }) => {
    await startGame(page, uniqueName('Off'));
    await guess(page, 10);
    await expect(byId(page, 'lives-text')).toHaveText('4 lives left');
    const sessionId = await session(page, 'numberQuest.sessionId');
    expect(sessionId).not.toBeNull();

    // What the server actually answers to guesses (a request that never gets there has no answer).
    const answers: number[] = [];
    page.on('response', (response) => {
      if (response.request().method() === 'POST' && response.url().endsWith('/guesses')) answers.push(response.status());
    });

    await context.setOffline(true);
    await expect(banner(page)).toBeVisible();
    await expect(banner(page)).toHaveAttribute('data-kind', 'offline');
    await expect(byId(page, 'banner-text')).toContainText("You're offline");
    await expect(byId(page, 'banner-retry')).toBeHidden(); // nothing to retry yet

    // The board still works: tiles can be selected and the Guess button is ready.
    await select(page, 20);
    await expect(byId(page, 'selection-display')).toHaveText('20');
    await expect(tile(page, 20)).toHaveClass(/\bis-selected\b/);
    await expect(byId(page, 'guess-button')).toBeEnabled();

    // Guessing while offline does not get through, and nothing is lost: the lives are as they were,
    // the number is still selected, and the banner now offers to try again.
    await byId(page, 'guess-button').click();
    await expect(banner(page)).toHaveAttribute('data-kind', 'error');
    await expect(byId(page, 'banner-text')).toContainText('Could not reach the game server');
    await expect(byId(page, 'banner-text')).toContainText('Your round is safe on screen.');
    await expect(byId(page, 'banner-retry')).toBeVisible();
    await expect(byId(page, 'lives-text')).toHaveText('4 lives left');
    await expect(byId(page, 'selection-display')).toHaveText('20');
    expect(answers).toEqual([]);

    // Back online, Retry sends the guess, once.
    await context.setOffline(false);
    await byId(page, 'banner-retry').click();
    await expect(byId(page, 'lives-text')).toHaveText('3 lives left');
    await expect(banner(page)).toBeHidden();
    await expect(tile(page, 20)).toHaveAttribute('data-guess', 'lower'); // 20 is above the secret
    // Wait until the page has sent nothing for half a second, so that a stray second send would have been answered by now.
    await page.waitForLoadState('networkidle');
    expect(answers, 'one answer from the server, and it accepted the guess').toEqual([200]);

    // The server holds exactly the two guesses that were made: the retry did not add a copy.
    const game = await (await request.get(`/api/games/${sessionId}`)).json();
    expect(game.state.guesses.map((g: { value: number }) => g.value)).toEqual([10, 20]);
  });

  test('while the game settings load a message is shown; if they fail, Try again recovers', async ({ page }) => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    await page.route('**/api/game-config', async (route) => {
      await gate;
      await route.fulfill({ status: 503, contentType: 'text/plain', body: 'down' });
    });
    await page.goto('/');
    await expect(byId(page, 'boot')).toBeVisible();
    await expect(byId(page, 'boot-text')).toHaveText('Loading game settings…');
    await expect(welcome(page)).toHaveCount(0);

    release();
    await expect(byId(page, 'boot-failed')).toBeVisible();
    await expect(byId(page, 'boot-text')).toContainText('Could not load the game settings (HTTP 503)');
    await expect(byId(page, 'boot-text')).toHaveAttribute('role', 'alert');
    await expect(welcome(page)).toHaveCount(0); // no form that could not work

    await page.unroute('**/api/game-config');
    await byId(page, 'boot-retry').click();
    await expect(welcome(page)).toBeVisible();
    await expect(byId(page, 'boot-failed')).toHaveCount(0);
  });

  test('game settings the page cannot read, or does not expect, are reported', async ({ page }) => {
    await page.route('**/api/game-config', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '{"min": 1,' }),
    );
    await page.goto('/');
    await expect(byId(page, 'boot-failed')).toBeVisible();
    await expect(byId(page, 'boot-text')).toContainText('could not read');
    await expect(byId(page, 'boot-retry')).toBeVisible();

    await page.unroute('**/api/game-config');
    await page.route('**/api/game-config', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ min: 1, max: 100, maxAttempts: 5, hints: [] }),
      }),
    );
    await byId(page, 'boot-retry').click();
    await expect(byId(page, 'boot-failed')).toBeVisible();
    await expect(byId(page, 'boot-text')).toContainText('not what this page expects');
  });
});
