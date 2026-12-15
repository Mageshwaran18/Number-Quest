// Accessibility, keyboard and motion behaviour of the three-screen app, plus a console-health check.
//
// In order:
//   1. Landmarks and names: one heading per screen, the main area, the skip link, a name on every control,
//      the three dialogs, tile labels, the hearts and the charts.
//   2. Live regions: what is spoken to a screen reader, how often, and how loudly.
//   3. Focus and the keyboard: where focus lands, the board as one tab stop, Tab order, typing, whole games
//      played without a mouse.
//   4. Reduced motion, and the motion a normal browser gets.
//   5. Visible focus rings, in normal and forced-colour mode.
//   6. Console health and the Content-Security-Policy.
//
// The test server always picks 14 and keeps one in-memory database for the whole run, so every test makes
// its own player with uniqueName(). Every test also fails if the page throws an error nobody caught.
//
// A few tests below describe things the app does not do yet; each one says so in a comment ("Known app
// issue"). They are written for the behaviour a keyboard or screen-reader user needs, so they pass once the
// app is fixed. Do not loosen them.

import { expect, type Locator, type Page, test as base } from '@playwright/test';
import {
  byId,
  DOTNET_SKIP_REASON,
  enterName,
  guess,
  isDotnet,
  loseRound,
  openHints,
  revealHint,
  SECRET,
  seedPlayer,
  select,
  signIn,
  skipCountdown,
  startGame,
  startRound,
  tile,
  uniqueName,
  win,
  loss,
  winRound,
} from './helpers.js';

// ---------------------------------------------------------------------------
// Setup shared by the tests in this file
// ---------------------------------------------------------------------------

/** Like the normal test, but the test fails when the page throws an error nobody caught. */
const test = base.extend<{ pageErrors: string[] }>({
  pageErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await use(errors);
      expect(errors, 'uncaught errors in the page').toEqual([]);
    },
    { auto: true },
  ],
});

const welcome = (page: Page) => byId(page, 'welcome-screen');
const home = (page: Page) => byId(page, 'home-screen');
const play = (page: Page) => byId(page, 'play-screen');
const display = (page: Page) => byId(page, 'selection-display');
const livesText = (page: Page) => byId(page, 'lives-text');

/** The one h1 the play screen has: it is visually hidden but it is what a screen reader lands on. */
const playHeading = (page: Page) => page.getByRole('heading', { level: 1, name: 'Play' });

/** What the page shows when nothing is picked. */
const NOTHING_PICKED = '–';

// --- where the focus is -----------------------------------------------------------------------------

/**
 * The test id (or id) of the element that has the focus; "skip-link" for the skip link and "body" when
 * the focus is on the page itself (where it falls when whatever had it disappears or the Tab key leaves the page).
 */
async function focusedId(page: Page): Promise<string> {
  return page.evaluate(() => {
    const element = document.activeElement;
    if (!element || element === document.body || element === document.documentElement) return 'body';
    if (element.classList.contains('skip-link')) return 'skip-link';
    return element.getAttribute('data-testid') || element.id || element.tagName.toLowerCase();
  });
}

/** Presses Tab (or Shift+Tab) `count` times and returns where the focus was after each press. */
async function tabStops(page: Page, count: number, key: 'Tab' | 'Shift+Tab' = 'Tab'): Promise<string[]> {
  const stops: string[] = [];
  for (let i = 0; i < count; i++) {
    await page.keyboard.press(key);
    stops.push(await focusedId(page));
  }
  return stops;
}

/** Waits until the focus is somewhere in the page, not on <body>; says where it was if it never gets there. */
async function expectFocusNotOnBody(page: Page, message: string): Promise<void> {
  await expect.poll(() => focusedId(page), { message }).not.toBe('body');
}

/** A dialog opened with showModal() matches :modal, which is what makes everything behind it unreachable. */
const isModal = (dialog: Locator) => dialog.evaluate((element) => element.matches(':modal'));

/** A dialog is named by its own visible heading: aria-labelledby points at an h2 inside it, and that text is its name. */
async function expectNamedByItsHeading(dialog: Locator, title: string): Promise<void> {
  const heading = await dialog.evaluate((box) => {
    const id = box.getAttribute('aria-labelledby') ?? '';
    const target = id ? document.getElementById(id) : null;
    return { id, tag: target?.tagName.toLowerCase() ?? null, text: target?.textContent ?? null, inside: target ? box.contains(target) : false };
  });
  expect(heading.id, 'the dialog says which element names it (aria-labelledby)').not.toBe('');
  expect(heading, `aria-labelledby="${heading.id}" points at the dialog's own heading`).toEqual({ id: heading.id, tag: 'h2', text: title, inside: true });
  await expect(dialog).toHaveAccessibleName(title);
}

/**
 * Tab and Shift+Tab only ever move between the dialog's own controls (or out to the browser, which shows up
 * here as <body>), and together they reach every control the dialog has.
 */
async function expectFocusStaysIn(page: Page, dialog: Locator, controls: string[]): Promise<void> {
  for (const key of ['Tab', 'Shift+Tab'] as const) {
    const reached = new Set<string>();
    for (let press = 1; press <= controls.length * 2 + 2; press++) {
      await page.keyboard.press(key);
      const where = await dialog.evaluate((box) => {
        const element = document.activeElement;
        return {
          inside: element !== null && box.contains(element),
          body: element === document.body,
          id: element?.getAttribute('data-testid') ?? element?.tagName.toLowerCase() ?? 'nothing',
        };
      });
      expect(where.inside || where.body, `${key} press ${press} put the focus on "${where.id}", outside the dialog`).toBe(true);
      if (where.inside) reached.add(where.id);
    }
    expect([...reached].sort(), `the controls ${key} reaches inside the dialog`).toEqual([...controls].sort());
  }
}

// --- what a screen reader is told ----------------------------------------------------------------------

interface Spoken {
  region: 'polite' | 'assertive';
  text: string;
}

/**
 * Writes down every message the two live regions are given. Call it BEFORE the page is opened (it installs
 * a script that runs at the start of every page load). A message counts each time the region's text is set,
 * so a sentence said twice shows up twice.
 */
async function listenToAnnouncements(page: Page) {
  await page.addInitScript(() => {
    const spoken: { region: string; text: string }[] = [];
    (window as unknown as { __spoken: typeof spoken }).__spoken = spoken;
    const watch = () => {
      for (const [id, region] of [
        ['live-polite', 'polite'],
        ['live-assertive', 'assertive'],
      ] as const) {
        const node = document.getElementById(id);
        if (!node) continue;
        new MutationObserver(() => {
          const text = node.textContent ?? '';
          if (text !== '') spoken.push({ region, text });
        }).observe(node, { childList: true, characterData: true, subtree: true });
      }
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watch, { once: true });
    else watch();
  });
  const read = () => page.evaluate(() => (window as unknown as { __spoken: Spoken[] }).__spoken.slice());
  return {
    /** Everything said so far, oldest first, with the region it went through. */
    all: read,
    polite: async () => (await read()).filter((item) => item.region === 'polite').map((item) => item.text),
    assertive: async () => (await read()).filter((item) => item.region === 'assertive').map((item) => item.text),
  };
}

/** How many of these messages match the pattern. */
const countMatching = (messages: string[], pattern: RegExp) => messages.filter((message) => pattern.test(message)).length;

const SELECTED_MESSAGE = /selected\. Press Guess to confirm\.$/;
const ROUND_START_MESSAGE = /^Pick a number from 1 to 30 You have 5 lives\. Tap a tile or type a number\. 5 lives left\.$/;

// ===========================================================================
// 1. Landmarks and names
// ===========================================================================

test.describe('landmarks and names', () => {
  test('each screen has one h1 and one main area, and focus lands on the heading after every route change', async ({ page }) => {
    const headings = page.locator('h1');
    const mainAreas = page.locator('main');

    // Welcome: the title is the heading, and it has the focus (not the name field: on a phone that would open the keyboard).
    await page.goto('/');
    await expect(welcome(page)).toBeVisible();
    await expect(headings).toHaveCount(1);
    await expect(headings).toHaveText('Number Quest');
    await expect(headings).toBeFocused();
    await expect(mainAreas).toHaveCount(1);
    await expect(mainAreas).toHaveAttribute('id', 'main');
    await expect(mainAreas).toHaveAttribute('tabindex', '-1'); // so the skip link can move focus there
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(byId(page, 'app-header')).toBeHidden(); // no header (and so no banner landmark) on this screen

    // Home: the greeting is the heading and has the focus.
    const name = await signIn(page, uniqueName('Land'), { open: false });
    await expect(headings).toHaveCount(1);
    await expect(headings).toHaveAttribute('data-testid', 'home-greeting');
    await expect(headings).toContainText(name);
    await expect(headings).toBeFocused();
    await expect(mainAreas).toHaveCount(1);
    await expect(page.getByRole('banner')).toBeVisible();

    // Play: a visually hidden "Play" heading has the focus.
    await startRound(page);
    await expect(headings).toHaveCount(1);
    await expect(playHeading(page)).toBeFocused();
    await expect(mainAreas).toHaveCount(1);
    await expect(page.getByRole('banner')).toBeVisible();

    // Dialogs add headings of a lower level, never a second h1.
    await openHints(page);
    await expect(headings).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(byId(page, 'hint-sheet')).toBeHidden();

    // Back to Home with the on-screen button: the greeting again.
    await byId(page, 'back-button').click();
    await expect(home(page)).toBeVisible();
    await expect(byId(page, 'home-greeting')).toBeFocused();

    // Logging out lands on the welcome title.
    await byId(page, 'logout-button').click();
    await expect(welcome(page)).toBeVisible();
    await expect(headings).toBeFocused();
    await expect(headings).toHaveText('Number Quest');
  });

  test('the skip link hides until it is focused, then shows itself and moves focus to the main area', async ({ page }) => {
    await signIn(page, uniqueName('Skip'));
    const link = page.getByRole('link', { name: 'Skip to content' });

    // Hidden: it sits above the top edge of the page, out of sight.
    const hiddenBox = await link.boundingBox();
    expect(hiddenBox, 'the skip link is in the page').not.toBeNull();
    expect((hiddenBox?.y ?? 0) + (hiddenBox?.height ?? 0), 'the skip link is off screen until focused').toBeLessThanOrEqual(0);

    // A keyboard user reaches it by stepping back from the page content; it is the first thing in the page.
    for (let press = 0; press < 8 && (await focusedId(page)) !== 'skip-link'; press++) await page.keyboard.press('Shift+Tab');
    await expect(link).toBeFocused();
    await expect.poll(async () => (await link.boundingBox())?.y ?? -999, { message: 'the skip link slides into view' }).toBeGreaterThanOrEqual(0);
    await expect(link).toBeInViewport({ ratio: 1 });

    await page.keyboard.press('Enter');
    await expect(page.locator('#main')).toBeFocused();
    // Followed as an ordinary link it would set the address to "#main", which the app would take for an unknown screen.
    expect(await page.evaluate(() => window.location.hash)).toBe('#/home');
    await expect(home(page)).toBeVisible();
  });

  /** Lines of an ARIA snapshot that name a kind of control and then give it no name. */
  const unnamedControls = (snapshot: string) =>
    snapshot
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => /^- (button|link|radio|checkbox|textbox|combobox|switch|tab)\b(?! ")/.test(line));

  test('every control has an accessible name on every screen, and the icon-only buttons say what they do', async ({ page, request }) => {
    // Welcome. The header (and its second theme button) is hidden here, so only visible controls count.
    await page.goto('/');
    await expect(welcome(page)).toBeVisible();
    expect(unnamedControls(await page.locator('body').ariaSnapshot()), 'unnamed controls on the welcome screen').toEqual([]);
    await expect(byId(page, 'theme-toggle').filter({ visible: true })).toHaveAccessibleName(/^Switch to (dark|light) theme$/);
    await expect(byId(page, 'name-input')).toHaveAccessibleName('Your name');
    await expect(byId(page, 'start-button')).toHaveAccessibleName("Let's play");
    await expect(page.getByRole('radio')).toHaveCount(9);
    await expect(page.getByRole('radio', { name: 'Starter' })).toBeChecked();
    await expect(page.getByRole('group', { name: 'Pick your buddy' })).toBeVisible();

    // Home, with games, so the pager buttons exist too.
    const name = uniqueName('Names');
    await seedPlayer(request, name, [win(), win(10), loss(), win(), win(), win()]);
    await signIn(page, name, { open: false });
    await expect(byId(page, 'dashboard')).toBeVisible();
    expect(unnamedControls(await page.locator('body').ariaSnapshot()), 'unnamed controls on Home').toEqual([]);
    await expect(byId(page, 'logo')).toHaveAccessibleName('Number Quest, go to home');
    await expect(byId(page, 'theme-toggle')).toHaveAccessibleName(/^Switch to (dark|light) theme$/);
    await expect(byId(page, 'logout-button')).toHaveAccessibleName('Log out');
    await expect(byId(page, 'play-button')).toHaveAccessibleName('Play');
    await expect(byId(page, 'history-older')).toHaveAccessibleName('Older');
    await expect(byId(page, 'history-newer')).toHaveAccessibleName('Newer');
    await expect(page.getByRole('navigation', { name: 'Recent games pages' })).toBeVisible();

    // Play: the icon-only buttons (back, round log, hints) and the board.
    await startRound(page);
    expect(unnamedControls(await page.locator('body').ariaSnapshot()), 'unnamed controls on the play screen').toEqual([]);
    await expect(byId(page, 'back-button')).toHaveAccessibleName('Home');
    await expect(byId(page, 'round-log-button')).toHaveAccessibleName('Round log');
    await expect(byId(page, 'hint-button')).toHaveAccessibleName('Hints, 3 left');
    await expect(page.getByRole('group', { name: 'Number board, 1 to 30' })).toBeVisible();
    await expect(page.getByRole('group', { name: 'Number board, 1 to 30' }).getByRole('button')).toHaveCount(30);
    await expect(byId(page, 'guess-button')).toHaveAccessibleName('Guess');
    // Once a number is picked the Guess button says which one it will send.
    await select(page, 12);
    await expect(byId(page, 'guess-button')).toHaveAccessibleName(/^Guess\s*12$/);

    // The buttons inside the dialogs.
    await openHints(page);
    expect(unnamedControls(await byId(page, 'hint-sheet').ariaSnapshot()), 'unnamed controls in the hint sheet').toEqual([]);
    await expect(byId(page, 'hint-close')).toHaveAccessibleName('Close hints');
    await expect(byId(page, 'hint-card-parity')).toHaveAccessibleName('Even or odd. Tells you whether the number is even or odd. Tap to reveal.');
    await expect(byId(page, 'suggest-button')).toHaveAccessibleName('Suggest next guess');
    await page.keyboard.press('Escape');
    await expect(byId(page, 'hint-sheet')).toBeHidden();

    await byId(page, 'round-log-button').click();
    await expect(byId(page, 'event-log')).toBeVisible();
    expect(unnamedControls(await byId(page, 'event-log').ariaSnapshot()), 'unnamed controls in the round log').toEqual([]);
    await expect(byId(page, 'event-close')).toHaveAccessibleName('Close round log');
    await expect(byId(page, 'event-refresh')).toHaveAccessibleName('Refresh');
    await page.keyboard.press('Escape');
    await expect(byId(page, 'event-log')).toBeHidden();
  });

  test('the hint sheet is a named modal dialog: it takes focus, keeps it, and gives it back however it closes', async ({ page }) => {
    await startGame(page, uniqueName('Sheet'));
    const opener = byId(page, 'hint-button');
    const sheet = byId(page, 'hint-sheet');

    // Before it opens: the button says it opens a dialog, and that it is closed.
    await expect(opener).toHaveAttribute('aria-haspopup', 'dialog');
    await expect(opener).toHaveAttribute('aria-expanded', 'false');
    await expect(sheet).toBeHidden();

    const openWithKeyboard = async () => {
      await opener.focus();
      await page.keyboard.press('Enter');
      await expect(sheet).toBeVisible();
    };

    await openWithKeyboard();
    await expect(page.getByRole('dialog', { name: 'Hints' })).toBeVisible();
    await expectNamedByItsHeading(sheet, 'Hints');
    expect(await isModal(sheet), 'the hint sheet is a modal dialog').toBe(true);
    await expect(opener).toHaveAttribute('aria-expanded', 'true');
    await expect(byId(page, 'hint-card-parity')).toBeFocused(); // the first card, so a keyboard player can flip it at once
    await expectFocusStaysIn(page, sheet, ['hint-card-parity', 'hint-card-prime', 'hint-card-divisibility', 'suggest-button', 'hint-close']);

    // Each way of closing it puts the focus back on the lightbulb, never on <body>.
    const closers: [string, () => Promise<unknown>][] = [
      ['Escape', () => page.keyboard.press('Escape')],
      ['the close button', () => byId(page, 'hint-close').click()],
      ['a click outside the sheet', () => page.mouse.click(3, 120)],
      ['a suggestion arriving (the sheet closes by itself)', () => byId(page, 'suggest-button').click()],
    ];
    for (const [how, close] of closers) {
      if (!(await sheet.isVisible())) await openWithKeyboard();
      await close();
      await expect(sheet, `the sheet closes with ${how}`).toBeHidden();
      await expect(opener).toHaveAttribute('aria-expanded', 'false');
      await expect(opener, `focus returns to the lightbulb after ${how}`).toBeFocused();
    }
  });

  test('the round log is a named modal dialog: it takes focus, keeps it, and gives it back however it closes', async ({ page }) => {
    await startGame(page, uniqueName('Log'));
    await guess(page, 10);
    const opener = byId(page, 'round-log-button');
    const log = byId(page, 'event-log');

    await expect(opener).toHaveAttribute('aria-haspopup', 'dialog');
    const openWithKeyboard = async () => {
      await opener.focus();
      await page.keyboard.press('Enter');
      await expect(log).toBeVisible();
    };

    await openWithKeyboard();
    await expect(page.getByRole('dialog', { name: 'Round log' })).toBeVisible();
    await expectNamedByItsHeading(log, 'Round log');
    expect(await isModal(log), 'the round log is a modal dialog').toBe(true);
    await expect(byId(page, 'event-status')).toHaveText('2 events recorded.'); // the start and the guess
    await expect(byId(page, 'event-close')).toBeFocused();
    await expectFocusStaysIn(page, log, ['event-close', 'event-refresh']);

    const closers: [string, () => Promise<unknown>][] = [
      ['Escape', () => page.keyboard.press('Escape')],
      ['the close button', () => byId(page, 'event-close').click()],
      ['a click outside the dialog', () => page.mouse.click(3, 3)],
    ];
    for (const [how, close] of closers) {
      if (!(await log.isVisible())) await openWithKeyboard();
      await close();
      await expect(log, `the log closes with ${how}`).toBeHidden();
      await expect(opener, `focus returns to the round log button after ${how}`).toBeFocused();
    }
  });

  test('the leave-round question is a named modal dialog with a description; Keep playing gives the focus back to what opened it', async ({ page }) => {
    await startGame(page, uniqueName('Ask'));
    await guess(page, 10); // a round with a guess is worth a question
    const question = byId(page, 'confirm-dialog');

    const cases: [string, string][] = [
      ['logout-button', 'Log out?'],
      ['back-button', 'Leave this round?'],
    ];
    for (const [openerId, title] of cases) {
      const opener = byId(page, openerId);
      const closers: [string, () => Promise<unknown>][] = [
        ['Escape', () => page.keyboard.press('Escape')],
        ['Keep playing', () => byId(page, 'confirm-cancel').click()],
        ['a click outside the dialog', () => page.mouse.click(3, 3)],
      ];
      for (const [index, [how, close]] of closers.entries()) {
        await opener.focus();
        await page.keyboard.press('Enter');
        await expect(page.getByRole('dialog', { name: title })).toBeVisible();
        await expectNamedByItsHeading(question, title);
        await expect(question).toHaveAccessibleDescription("Your current round won't be saved.");
        expect(await isModal(question), `${title} is a modal dialog`).toBe(true);
        await expect(byId(page, 'confirm-cancel'), 'the safe answer has the focus').toBeFocused();
        if (index === 0) await expectFocusStaysIn(page, question, ['confirm-cancel', 'confirm-ok']);

        await close();
        await expect(question, `the question closes with ${how}`).toHaveCount(0);
        await expect(opener, `focus returns to "${openerId}" after ${how}`).toBeFocused();
        await expect(play(page)).toBeVisible(); // nothing was thrown away
        await expect(livesText(page)).toHaveText('4 lives left');
      }
    }
  });

  test('tiles describe their state in words: plain, selected, too low, too high, ruled out, suggested, the only one left, correct', async ({ page }) => {
    await startGame(page, uniqueName('Label'));
    await expect(tile(page, 7)).toHaveAccessibleName('7');

    await guess(page, 10);
    await guess(page, 18);
    await expect(byId(page, 'range-text')).toHaveText('Between 11 and 17');
    await select(page, 12);
    await expect(tile(page, 10)).toHaveAccessibleName('10, guessed, too low, the number is higher');
    await expect(tile(page, 18)).toHaveAccessibleName('18, guessed, too high, the number is lower');
    await expect(tile(page, 12)).toHaveAccessibleName('12, selected');
    await expect(tile(page, 15)).toHaveAccessibleName('15'); // still possible: nothing to say
    await expect(tile(page, 5)).toHaveAccessibleName('5, ruled out by your clues');
    await expect(tile(page, 25)).toHaveAccessibleName('25, ruled out by your clues');

    // A suggested tile says so.
    await openHints(page);
    await byId(page, 'suggest-button').click();
    await expect(byId(page, 'suggestion-chip')).toBeVisible();
    const suggested = Number(/\d+/.exec((await byId(page, 'suggestion-chip').textContent()) ?? '')?.[0]);
    expect(suggested).toBeGreaterThanOrEqual(11);
    expect(suggested).toBeLessThanOrEqual(17);
    await expect(tile(page, suggested)).toHaveAccessibleName(new RegExp(`^${suggested}, .*suggested`));

    // Narrowing the range to one number says so, on the tile and in the range text.
    await guess(page, 13);
    await guess(page, 15);
    await expect(byId(page, 'range-text')).toHaveText(`It must be ${SECRET}!`);
    await expect(tile(page, SECRET)).toHaveAccessibleName(`${SECRET}, the only number left`);

    // And the right answer is named as such once it is found.
    await winRound(page);
    await expect(tile(page, SECRET)).toHaveAccessibleName(`${SECRET}, your correct guess`);
    await expect(tile(page, 10)).toHaveAccessibleName('10, guessed, too low, the number is higher'); // the board still tells the story
  });

  test('a missed clue is named on its tile, and the spoken reaction says which earlier guess it contradicts', async ({ page }) => {
    test.skip(isDotnet, DOTNET_SKIP_REASON);
    const spoken = await listenToAnnouncements(page);
    await startGame(page, uniqueName('Missed'));
    await guess(page, 10); // too low: the number is above 10
    await select(page, 3); // so 3 cannot be it
    await expect.poll(() => spoken.polite()).toContain('3 selected. Press Guess to confirm.');
    await byId(page, 'guess-button').click();

    await expect(livesText(page)).toHaveText('3 lives left'); // a missed clue is accepted, and costs a life
    await expect(tile(page, 3)).toHaveClass(/\bis-missed\b/);
    await expect(tile(page, 3)).toHaveAccessibleName('3, guessed, too low, the number is higher, this guess was a missed clue');
    await expect(byId(page, 'reaction')).toHaveAttribute('data-kind', 'missed_clue');
    await expect(byId(page, 'reaction-line')).toContainText("higher than 10 — 3 can't be it");

    // What is spoken is what is shown, followed by the lives left.
    const headline = (await byId(page, 'reaction-headline').textContent()) ?? '';
    await expect
      .poll(async () => (await spoken.polite()).find((message) => message.startsWith(headline) && message.includes("3 can't be it")))
      .toMatch(/higher than 10 — 3 can't be it\. That one cost a heart\. 3 lives left\.$/);
  });

  test('the hearts have a text alternative that follows the lives, all the way down to "No lives left"', async ({ page }) => {
    await startGame(page, uniqueName('Hearts'));
    // The picture of the hearts is hidden from screen readers; the words carry the meaning.
    await expect(byId(page, 'hearts')).toHaveAttribute('aria-hidden', 'true');
    await expect(livesText(page)).toBeVisible();
    await expect(livesText(page)).toHaveText('5 lives left');
    await expect(byId(page, 'hearts').locator('.heart[data-state="full"]')).toHaveCount(5);

    const afterEachWrongGuess: [number, string, number][] = [
      [1, '4 lives left', 4],
      [30, '3 lives left', 3],
      [2, '2 lives left', 2],
      [29, '1 life left', 1], // the singular
      [3, 'No lives left', 0],
    ];
    for (const [wrong, words, full] of afterEachWrongGuess) {
      await guess(page, wrong);
      await expect(livesText(page)).toHaveText(words);
      await expect(byId(page, 'hearts').locator('.heart[data-state="full"]')).toHaveCount(full);
      await expect(byId(page, 'hearts')).toHaveAttribute('aria-hidden', 'true');
    }
    await expect(byId(page, 'hearts')).toHaveAttribute('data-empty', 'true');
  });

  test('the charts have text alternatives: a summary sentence, a data table and a ring summary, and the pictures are hidden', async ({ page, request }) => {
    test.skip(isDotnet, DOTNET_SKIP_REASON);
    const name = uniqueName('Chart');
    // Played oldest first: a win on the first guess, a win on the second, then a loss.
    const player = await seedPlayer(request, name, [win(), win(10), loss()]);
    await signIn(page, name);
    await expect(byId(page, 'dashboard')).toBeVisible();

    await expect(byId(page, 'points-summary')).toHaveText('Points for your last 3 games, oldest first: 2 won and 1 lost. Best game: 160 points.');
    await expect(byId(page, 'ring-summary')).toHaveText('2 wins and 1 loss: a 67% win rate.');

    // The table holds exactly what the server has, oldest game first.
    const history = (await (await request.get(`/api/players/${player.id}/history`)).json()) as { games: { result: string; points: number }[] };
    const expectedCells = [...history.games]
      .reverse()
      .flatMap((game, index) => [String(index + 1), game.result === 'win' ? 'Win' : 'Loss', String(game.points)]);
    const table = byId(page, 'points-table');
    await expect(table.locator('caption')).toHaveText('Points per game, oldest first');
    await expect(table.getByRole('columnheader')).toHaveText(['Game', 'Result', 'Points']);
    await expect(table.locator('tbody td')).toHaveText(expectedCells);
    expect(expectedCells).toHaveLength(9);

    // The drawn charts are decoration for sighted players; screen readers get the text above instead.
    await expect(page.locator('svg.chart-svg')).toHaveAttribute('aria-hidden', 'true');
    await expect(page.locator('svg.ring-svg')).toHaveAttribute('aria-hidden', 'true');
    // The numbers are a real definition list, and the sections around them are labelled.
    await expect(byId(page, 'stats').getByRole('term')).toHaveText(['Total points', 'Games played', 'Wins', 'Win rate', 'Current streak', 'Best streak']);
    await expect(byId(page, 'stats').getByRole('definition')).toHaveCount(6);
    await expect(page.getByRole('region', { name: 'Your numbers' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Recent games' })).toBeVisible();
  });
});

// ===========================================================================
// 2. Live regions
// ===========================================================================

test.describe('live regions', () => {
  test('selecting a number and guessing: the selection is announced, then the reaction with the lives left, each once', async ({ page }) => {
    const spoken = await listenToAnnouncements(page);
    await startGame(page, uniqueName('Say'));
    await expect.poll(() => spoken.polite()).toContainEqual(expect.stringMatching(ROUND_START_MESSAGE));

    // Picking a tile is announced (a little after the tap) with what to do next.
    await select(page, 10);
    await expect.poll(() => spoken.polite()).toContain('10 selected. Press Guess to confirm.');
    await byId(page, 'guess-button').click();
    await expect(livesText(page)).toHaveText('4 lives left');

    // The reaction is spoken with the words that are on screen, and ends with the lives left.
    const headline = (await byId(page, 'reaction-headline').textContent()) ?? '';
    const line = (await byId(page, 'reaction-line').textContent()) ?? '';
    await expect.poll(async () => countMatching(await spoken.polite(), /4 lives left\.$/), { message: 'the first reaction' }).toBeGreaterThan(0);
    expect(await spoken.polite()).toContain(`${headline} ${line} 4 lives left.`);

    // A second guess: its own reaction, with its own lives count, and nothing said twice.
    await select(page, 18);
    await expect.poll(() => spoken.polite()).toContain('18 selected. Press Guess to confirm.');
    await byId(page, 'guess-button').click();
    await expect(livesText(page)).toHaveText('3 lives left');
    await expect.poll(async () => countMatching(await spoken.polite(), /3 lives left\.$/)).toBeGreaterThan(0);

    const messages = await spoken.polite();
    // (The round start and the first reaction both end in a lives count; "4 lives left." belongs to guess one only.)
    expect(countMatching(messages, /4 lives left\.$/), 'the first guess is announced once').toBe(1);
    expect(countMatching(messages, /3 lives left\.$/), 'the second guess is announced once').toBe(1);
    expect(countMatching(messages, /^10 selected\./), 'the first selection is announced once').toBe(1);
    expect(countMatching(messages, /^18 selected\./), 'the second selection is announced once').toBe(1);
  });

  test('hints, suggestions and the theme switch are announced politely, once each', async ({ page }) => {
    const spoken = await listenToAnnouncements(page);
    await startGame(page, uniqueName('Hint'));

    const answer = await revealHint(page, 'parity');
    await expect.poll(() => spoken.polite()).toContain(`Hint: ${answer}.`);

    // A suggestion closes the sheet by itself and is announced with its number.
    await byId(page, 'suggest-button').click();
    await expect(byId(page, 'suggestion-chip')).toBeVisible();
    const value = /\d+/.exec((await byId(page, 'suggestion-chip').textContent()) ?? '')?.[0];
    expect(value, 'the suggestion chip says which number to try').toBeDefined();
    await expect.poll(() => spoken.polite()).toContain(`Suggested guess: ${value}.`);

    // The header's theme button says which theme it switched to.
    await byId(page, 'theme-toggle').click();
    const theme = await page.locator('html').getAttribute('data-theme');
    await expect.poll(() => spoken.polite()).toContain(theme === 'dark' ? 'Dark theme on.' : 'Light theme on.');

    // Let every message arrive, then count: each was said once, and all of them politely (nothing here is urgent).
    await expect.poll(() => spoken.polite()).toContain(`Suggested guess: ${value}.`);
    const messages = await spoken.polite();
    expect(countMatching(messages, new RegExp(`^Hint: ${answer}\\.$`)), 'the hint is announced once').toBe(1);
    expect(countMatching(messages, new RegExp(`^Suggested guess: ${value}\\.$`)), 'the suggestion is announced once').toBe(1);
    expect(await spoken.assertive(), 'nothing urgent happened').toEqual([]);
  });

  test('a finished round is announced assertively once, with the secret and the points, and focus moves to the result title', async ({ page }) => {
    const spoken = await listenToAnnouncements(page);
    await startGame(page, uniqueName('Done'));

    // A win.
    await guess(page, 10);
    await winRound(page);
    await expect(byId(page, 'result-title')).toHaveText('You won!');
    await expect(byId(page, 'result-title')).toBeFocused();
    await expect(page.getByRole('region', { name: 'You won!' }), 'the result card is a region named by its title').toBeVisible();
    await expect.poll(() => spoken.assertive()).toEqual([expect.stringMatching(/^You won! The number was 14\. \d+ points\.$/)]);
    // What is spoken is what the score on screen counts up to.
    const spokenPoints = /(\d+) points\.$/.exec((await spoken.assertive())[0] ?? '')?.[1];
    expect(spokenPoints, 'the announcement says how many points').toBeDefined();
    await expect(byId(page, 'score-total')).toHaveText(`+${spokenPoints}`);

    // Play again, then lose: a different sentence, spoken the same way.
    await byId(page, 'play-again-button').click();
    await expect(livesText(page)).toHaveText('5 lives left');
    await loseRound(page);
    await expect(byId(page, 'result-title')).toHaveText('Round over');
    await expect(byId(page, 'result-title')).toBeFocused();
    await expect
      .poll(() => spoken.assertive())
      .toEqual([expect.stringMatching(/^You won! The number was 14\. \d+ points\.$/), 'Round over. The number was 14. 5 points.']);
  });

  test('errors are alerts that are spoken at once; an offline notice is a polite status; the two live regions are set up that way', async ({ page, context }) => {
    // The two regions exist from the first load, empty, and out of sight.
    await page.goto('/');
    const polite = page.locator('#live-polite');
    const assertive = page.locator('#live-assertive');
    await expect(polite).toHaveAttribute('role', 'status');
    await expect(polite).toHaveAttribute('aria-live', 'polite');
    await expect(polite).toHaveAttribute('aria-atomic', 'true');
    await expect(assertive).toHaveAttribute('role', 'alert');
    await expect(assertive).toHaveAttribute('aria-live', 'assertive');
    await expect(assertive).toHaveAttribute('aria-atomic', 'true');
    for (const region of [polite, assertive]) {
      await expect(region).toHaveClass(/\bsr-only\b/);
      await expect(region).toBeEmpty();
      const box = await region.boundingBox();
      expect(box?.width, 'a live region takes no room').toBeLessThanOrEqual(1);
      expect(box?.height, 'a live region takes no room').toBeLessThanOrEqual(1);
    }

    // A bad name is explained in an alert, tied to the field.
    await enterName(page, 'A');
    await byId(page, 'start-button').click();
    await expect(byId(page, 'name-error')).toHaveText('Names must be 2 to 20 characters long.');
    await expect(byId(page, 'name-error')).toHaveAttribute('role', 'alert');
    await expect(byId(page, 'name-input')).toHaveAttribute('aria-invalid', 'true');
    await expect(byId(page, 'name-input')).toHaveAccessibleDescription(/Names must be 2 to 20 characters long\./);

    // A guess that cannot reach the server shows an error banner, which is an alert.
    await signIn(page, uniqueName('Alert'), { open: false });
    await startRound(page);
    await page.route('**/api/games/*/guesses', (route) => route.abort('failed'));
    await select(page, 10);
    await byId(page, 'guess-button').click();
    await expect(byId(page, 'banner')).toBeVisible();
    await expect(byId(page, 'banner')).toHaveAttribute('data-kind', 'error');
    await expect(byId(page, 'banner')).toHaveAttribute('role', 'alert');
    await expect(byId(page, 'banner-text')).toContainText('Could not reach the game server');
    await expect(byId(page, 'banner-retry')).toHaveAccessibleName('Retry');
    await expect(byId(page, 'banner-dismiss')).toHaveAccessibleName('Dismiss message');

    // Retry sends the guess once the server answers again, and the alert goes away.
    await page.unroute('**/api/games/*/guesses');
    await byId(page, 'banner-retry').click();
    await expect(byId(page, 'banner')).toBeHidden();
    await expect(livesText(page)).toHaveText('4 lives left');

    // Losing the connection is news, not an emergency: a polite status.
    await context.setOffline(true);
    await expect(byId(page, 'banner')).toBeVisible();
    await expect(byId(page, 'banner')).toHaveAttribute('data-kind', 'offline');
    await expect(byId(page, 'banner')).toHaveAttribute('role', 'status');
    await context.setOffline(false);
    await expect(byId(page, 'banner')).toBeHidden();
  });

  test('over a whole round every message is spoken exactly once, and none is repeated back to back', async ({ page }) => {
    const spoken = await listenToAnnouncements(page);
    const name = uniqueName('Once');
    await page.goto('/');
    await enterName(page, name);
    await byId(page, 'start-button').click();
    await skipCountdown(page);
    await startRound(page);

    await select(page, 10);
    await expect.poll(() => spoken.polite()).toContain('10 selected. Press Guess to confirm.');
    await byId(page, 'guess-button').click();
    await expect(livesText(page)).toHaveText('4 lives left');

    const answer = await revealHint(page, 'prime');
    await expect.poll(() => spoken.polite()).toContain(`Hint: ${answer}.`);
    await byId(page, 'suggest-button').click();
    await expect(byId(page, 'suggestion-chip')).toBeVisible();

    await select(page, SECRET);
    await expect.poll(() => spoken.polite()).toContain(`${SECRET} selected. Press Guess to confirm.`);
    await byId(page, 'guess-button').click();
    await expect(byId(page, 'result-panel')).toBeVisible();
    await expect.poll(() => spoken.assertive()).toHaveLength(1);

    const everything = (await spoken.all()).map((item) => item.text);
    expect(everything, 'no message is said twice during a round').toEqual([...new Set(everything)]);
    expect(everything.filter((message, index) => message === everything[index - 1]), 'nothing is repeated back to back').toEqual([]);
    // And the whole story is there, in the order it happened.
    expect(everything).toEqual([
      `Nice to meet you, ${name}! Get ready.`,
      expect.stringMatching(ROUND_START_MESSAGE),
      '10 selected. Press Guess to confirm.',
      expect.stringMatching(/ 4 lives left\.$/),
      `Hint: ${answer}.`,
      expect.stringMatching(/^Suggested guess: \d+\.$/),
      `${SECRET} selected. Press Guess to confirm.`,
      expect.stringMatching(/^You won! The number was 14\. \d+ points\.$/),
    ]);
  });

  // Known app issue: the "N selected" message is scheduled 350 ms after a tap or keystroke and is not cancelled
  // when the guess is sent. A player who types a number and presses Enter quickly (or taps the same tile twice)
  // hears the reaction first and then, late, "10 selected. Press Guess to confirm." about a guess that is already
  // gone (and on the last guess, after "Round over").
  test('a number confirmed quickly is not followed by a late "selected, press Guess" message', async ({ page }) => {
    const spoken = await listenToAnnouncements(page);
    await startGame(page, uniqueName('Quick'));
    await page.keyboard.type('10');
    await page.keyboard.press('Enter');
    await expect(livesText(page)).toHaveText('4 lives left');
    await expect.poll(async () => countMatching(await spoken.polite(), / 4 lives left\.$/)).toBeGreaterThan(0);

    // The page holds the selection message back for 350 ms (so fast typing says only the last number). That is
    // real time that has to pass before a stray message could show up, so this waits for it.
    await page.waitForTimeout(900);
    const messages = await spoken.polite();
    const reactionAt = messages.findIndex((message) => / 4 lives left\.$/.test(message));
    expect(messages.slice(reactionAt + 1).filter((message) => SELECTED_MESSAGE.test(message)), 'a selection message after the guess was sent').toEqual([]);
  });
});

// ===========================================================================
// 3. Focus and the keyboard
// ===========================================================================

test.describe('focus and keyboard', () => {
  test('Tab goes back, round log, hints, the board (one stop), then Guess; arrows, Home and End move inside the board', async ({ page }) => {
    await startGame(page, uniqueName('Order'));
    await expect(playHeading(page)).toBeFocused();

    // The board is a single tab stop (roving tabindex): one tile is reachable, the first one at the start.
    const tabStopTiles = page.locator('[data-testid="board"] button[tabindex="0"]');
    await expect(tabStopTiles).toHaveCount(1);
    await expect(tile(page, 1)).toHaveAttribute('tabindex', '0');
    expect(await tabStops(page, 4)).toEqual(['back-button', 'round-log-button', 'hint-button', 'tile-1']);

    // Arrow keys move the focus (and the tab stop with it) without picking anything.
    const columns = await byId(page, 'board').evaluate((board) => getComputedStyle(board).gridTemplateColumns.split(' ').filter(Boolean).length);
    expect(columns, 'the board has 5 columns on a phone and 6 on wider screens').toBeGreaterThanOrEqual(5);
    expect(columns).toBeLessThanOrEqual(6);
    const moveTo = async (key: string, value: number) => {
      await page.keyboard.press(key);
      await expect(tile(page, value), `${key} moves to tile ${value}`).toBeFocused();
      await expect(tile(page, value)).toHaveAttribute('tabindex', '0');
      await expect(tabStopTiles).toHaveCount(1); // still one stop
    };
    await moveTo('ArrowRight', 2);
    await moveTo('ArrowRight', 3);
    await moveTo('ArrowDown', 3 + columns);
    await moveTo('ArrowUp', 3);
    await moveTo('ArrowLeft', 2);
    await moveTo('End', 30);
    await moveTo('ArrowRight', 30); // the edges stop it
    await moveTo('ArrowLeft', 29);
    await moveTo('Home', 1);
    await moveTo('ArrowLeft', 1);
    await expect(tile(page, 2)).toHaveAttribute('tabindex', '-1');
    await expect(display(page)).toHaveText(NOTHING_PICKED); // moving is not choosing

    // Enter on a focused tile picks it; Enter again sends it, and the focus stays on the board.
    await moveTo('ArrowRight', 2);
    await moveTo('ArrowRight', 3);
    await page.keyboard.press('Enter');
    await expect(display(page)).toHaveText('3');
    await expect(tile(page, 3)).toHaveClass(/\bis-selected\b/);
    await page.keyboard.press('Enter');
    await expect(livesText(page)).toHaveText('4 lives left');
    await expect(tile(page, 3)).toHaveAttribute('data-guess', 'higher');
    await expect(tile(page, 3)).toBeFocused();

    // Pick a number by typing, then go through the page again from its heading: the board's one stop is now
    // the picked tile, and Guess (enabled by the pick) comes straight after it.
    await page.keyboard.type('12');
    await expect(display(page)).toHaveText('12');
    await expect(tile(page, 12)).toHaveAttribute('tabindex', '0');
    await expect(tabStopTiles).toHaveCount(1);
    await playHeading(page).focus();
    expect(await tabStops(page, 5)).toEqual(['back-button', 'round-log-button', 'hint-button', 'tile-12', 'guess-button']);
    // And the same way back.
    expect(await tabStops(page, 4, 'Shift+Tab')).toEqual(['tile-12', 'hint-button', 'round-log-button', 'back-button']);
  });

  // Known app issue: pressing Guess with the keyboard disables the button (nothing is picked any more) while it
  // has the focus, so the focus falls to <body> and the next Tab leaves the page instead of reaching the next control.
  test('after sending a guess with the Guess button from the keyboard, focus is still on a control of the page', async ({ page }) => {
    await startGame(page, uniqueName('Send'));
    expect(await tabStops(page, 4)).toEqual(['back-button', 'round-log-button', 'hint-button', 'tile-1']);
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter'); // picks tile 2
    await expect(display(page)).toHaveText('2');
    await page.keyboard.press('Tab');
    await expect(byId(page, 'guess-button')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(livesText(page)).toHaveText('4 lives left');
    await expectFocusNotOnBody(page, 'focus after sending a guess with the Guess button');
  });

  // Known app issue: the "Play again" button is removed from the page when the new round starts, and nothing
  // moves the focus, so it falls to <body>. A keyboard or screen-reader user has to start again from the top.
  test('after Play again the focus is on the new round, not on <body>', async ({ page }) => {
    await startGame(page, uniqueName('Again'));
    await guess(page, 10);
    await winRound(page);
    await expect(byId(page, 'result-title')).toBeFocused();

    await page.keyboard.press('Tab');
    await expect(byId(page, 'play-again-button')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(play(page)).toHaveAttribute('data-status', 'playing');
    await expect(livesText(page)).toHaveText('5 lives left');
    await expectFocusNotOnBody(page, 'focus after Play again');
    expect(await play(page).evaluate((screen) => screen.contains(document.activeElement)), 'focus is inside the play screen').toBe(true);
  });

  test('a whole game can be played with the keyboard alone: name, countdown, Play, digits, a hint, the win and Play again', async ({ page }) => {
    test.setTimeout(90_000);
    const name = uniqueName('Keys');
    await page.goto('/');

    // Welcome: the title has the focus; one Tab reaches the name field; Enter sends the form.
    await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(byId(page, 'name-input')).toBeFocused();
    await page.keyboard.type(name);
    await page.keyboard.press('Enter');

    // The countdown is skipped with Enter; Home greets the player and the next Tab reaches Play.
    await expect(byId(page, 'countdown')).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(home(page)).toBeVisible();
    await expect(byId(page, 'home-greeting')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(byId(page, 'play-button')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(play(page)).toBeVisible();
    await expect(playHeading(page)).toBeFocused();

    // Digits build a number, Backspace takes one off, Escape clears, Enter sends.
    await page.keyboard.type('29');
    await expect(display(page)).toHaveText('29');
    await page.keyboard.press('Backspace');
    await expect(display(page)).toHaveText('2');
    await page.keyboard.press('Escape');
    await expect(display(page)).toHaveText(NOTHING_PICKED);
    await page.keyboard.type('10');
    await expect(display(page)).toHaveText('10');
    await page.keyboard.press('Enter');
    await expect(livesText(page)).toHaveText('4 lives left');
    await expect(display(page)).toHaveText(NOTHING_PICKED);
    await expect(tile(page, 10)).toHaveAttribute('data-guess', 'higher');

    // A hint, from the keyboard: Tab to the lightbulb, Enter opens the sheet on its first card, Enter flips it.
    expect(await tabStops(page, 3)).toEqual(['back-button', 'round-log-button', 'hint-button']);
    await page.keyboard.press('Enter');
    await expect(byId(page, 'hint-sheet')).toBeVisible();
    await expect(byId(page, 'hint-card-parity')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(byId(page, 'hint-answer-parity')).not.toHaveText('');
    const answer = (await byId(page, 'hint-answer-parity').textContent()) ?? '';
    await expect(byId(page, 'hint-card-parity')).toHaveAccessibleName(`Even or odd: ${answer}`); // the card now says its answer
    await expect(byId(page, 'hint-card-parity')).toHaveAttribute('aria-disabled', 'true'); // and that it is used up
    await expect(byId(page, 'hint-button')).toHaveAccessibleName('Hints, 2 left');
    await page.keyboard.press('Escape');
    await expect(byId(page, 'hint-sheet')).toBeHidden();
    await expect(byId(page, 'hint-button')).toBeFocused();

    // On to the board: Tab lands on the tile, typing digits there still builds the number, Enter wins.
    await page.keyboard.press('Tab');
    await expect(tile(page, 1)).toBeFocused();
    await page.keyboard.type(String(SECRET));
    await expect(display(page)).toHaveText(String(SECRET));
    await page.keyboard.press('Enter');
    await expect(byId(page, 'result-title')).toHaveText('You won!');
    await expect(byId(page, 'result-secret')).toHaveText(String(SECRET));
    await expect(byId(page, 'result-title')).toBeFocused();

    // Play again is the next Tab stop, and the new round can be played straight away.
    await page.keyboard.press('Tab');
    await expect(byId(page, 'play-again-button')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(play(page)).toHaveAttribute('data-status', 'playing');
    await expect(livesText(page)).toHaveText('5 lives left');
    await page.keyboard.type('7');
    await page.keyboard.press('Enter');
    await expect(livesText(page)).toHaveText('4 lives left');
    await expect(tile(page, 7)).toHaveAttribute('data-guess', 'higher');
  });

  test('typing builds a number inside 1 to 30, and a quick burst of digits is announced as one number', async ({ page }) => {
    const spoken = await listenToAnnouncements(page);
    await startGame(page, uniqueName('Digits'));
    await expect(display(page)).toHaveText(NOTHING_PICKED);
    await expect(byId(page, 'guess-button')).toBeDisabled();

    await page.keyboard.press('1');
    await expect(display(page)).toHaveText('1');
    await expect(tile(page, 1)).toHaveClass(/\bis-selected\b/);
    await expect(byId(page, 'guess-button')).toBeEnabled();
    await page.keyboard.press('2');
    await expect(display(page)).toHaveText('12');
    await expect(tile(page, 12)).toHaveClass(/\bis-selected\b/);
    await expect(tile(page, 1)).not.toHaveClass(/\bis-selected\b/);

    await page.keyboard.press('Backspace');
    await expect(display(page)).toHaveText('1');
    await page.keyboard.press('Escape'); // clears what is typed
    await expect(display(page)).toHaveText(NOTHING_PICKED);
    await expect(byId(page, 'guess-button')).toBeDisabled();
    await page.keyboard.press('Backspace'); // nothing to take off: nothing happens
    await expect(display(page)).toHaveText(NOTHING_PICKED);

    // A lone zero is not a guess; a number that would be too big starts over with its last digit.
    await page.keyboard.press('0');
    await expect(display(page)).toHaveText(NOTHING_PICKED);
    await page.keyboard.type('35');
    await expect(display(page)).toHaveText('5');
    await page.keyboard.press('Escape');
    await page.keyboard.type('29');
    await expect(display(page)).toHaveText('29');
    await page.keyboard.press('9'); // a third digit
    await expect(display(page)).toHaveText('9');
    await page.keyboard.press('Escape');

    // Enter with nothing picked asks for a number, sends nothing and costs nothing.
    const guessRequests: string[] = [];
    page.on('request', (request) => {
      if (request.url().endsWith('/guesses')) guessRequests.push(request.url());
    });
    await page.keyboard.press('Enter');
    await expect(byId(page, 'reaction-headline')).toHaveText('Pick a number first');
    await expect(livesText(page)).toHaveText('5 lives left');
    await expect.poll(() => spoken.polite()).toContainEqual(expect.stringMatching(/^Pick a number first /));
    expect(guessRequests).toEqual([]);

    // Digits typed in one quick go are announced as the final number only ("14 selected", never "1 selected").
    const alreadySpoken = (await spoken.polite()).length;
    await page.keyboard.type('14');
    await expect(display(page)).toHaveText('14');
    await expect.poll(() => spoken.polite()).toContain('14 selected. Press Guess to confirm.');
    const selections = (await spoken.polite()).slice(alreadySpoken).filter((message) => SELECTED_MESSAGE.test(message));
    expect(selections).toEqual(['14 selected. Press Guess to confirm.']);
  });

  test('digits typed while a tile has the focus still build the number, and Enter then sends that number', async ({ page }) => {
    await startGame(page, uniqueName('OnTile'));
    expect(await tabStops(page, 4)).toEqual(['back-button', 'round-log-button', 'hint-button', 'tile-1']);

    await page.keyboard.press('1');
    await expect(display(page)).toHaveText('1');
    await expect(tile(page, 1), 'typing moves the focus off the tile, so that Enter sends the number instead of tapping the tile').not.toBeFocused();
    await page.keyboard.press('0');
    await expect(display(page)).toHaveText('10');
    await page.keyboard.press('Enter');
    await expect(livesText(page)).toHaveText('4 lives left');
    await expect(tile(page, 10)).toHaveAttribute('data-guess', 'higher');
    await expect(display(page)).toHaveText(NOTHING_PICKED);
  });

  // Known app issue: typing a number moves the focus off a tile (so Enter sends the number) but not off the other
  // buttons. The lightbulb and the round log button get the focus back when their dialogs close, so a player who
  // closes the hint sheet, types "10" and presses Enter opens the hint sheet again instead of guessing.
  test('typing a number and pressing Enter sends it even when the lightbulb has the focus', async ({ page }) => {
    await startGame(page, uniqueName('Bulb'));
    await byId(page, 'hint-button').focus();
    await page.keyboard.type('10');
    await expect(display(page)).toHaveText('10');
    await page.keyboard.press('Enter');
    await expect(byId(page, 'hint-sheet'), 'Enter should send the typed number, not open the hint sheet').toBeHidden();
    await expect(livesText(page)).toHaveText('4 lives left');
  });

  test('typing is ignored while a dialog is open or a text field has the focus, and Escape then closes only the dialog', async ({ page }) => {
    // The name field on the welcome screen: digits, Backspace and Escape are just text editing there.
    const guessRequests: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('/api/games')) guessRequests.push(request.url());
    });
    await page.goto('/');
    await expect(welcome(page)).toBeVisible();
    await byId(page, 'name-input').focus();
    await page.keyboard.type('Zed12');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Escape');
    await expect(byId(page, 'name-input')).toHaveValue('Zed1');
    await expect(welcome(page)).toBeVisible();
    await expect(byId(page, 'countdown')).toHaveCount(0);
    expect(guessRequests, 'typing a name starts no game').toEqual([]);

    // A text field on the play screen would be the same (there is none yet, so this adds one to look at the rule).
    const name = await signIn(page, uniqueName('Quiet'), { open: false });
    await startRound(page);
    await page.evaluate(() => {
      const field = document.createElement('input');
      field.type = 'text';
      field.setAttribute('data-testid', 'probe-field');
      document.querySelector('[data-testid="play-screen"]')?.append(field);
    });
    await byId(page, 'probe-field').focus();
    await page.keyboard.type('14');
    await page.keyboard.press('Enter');
    await expect(byId(page, 'probe-field')).toHaveValue('14');
    await expect(display(page)).toHaveText(NOTHING_PICKED);
    await expect(livesText(page)).toHaveText('5 lives left');
    await page.evaluate(() => document.querySelector('[data-testid="probe-field"]')?.remove());

    // Dialogs own the keyboard: with the hint sheet, the round log or a question open, keys do nothing to the number.
    await guess(page, 10); // so that leaving asks a question
    await page.keyboard.type('12');
    await expect(display(page)).toHaveText('12');

    const dialogs: [string, () => Promise<void>, Locator][] = [
      ['the hint sheet', () => byId(page, 'hint-button').click(), byId(page, 'hint-sheet')],
      ['the round log', () => byId(page, 'round-log-button').click(), byId(page, 'event-log')],
      ['the leave question', () => byId(page, 'logout-button').click(), byId(page, 'confirm-dialog')],
    ];
    for (const [which, open, dialog] of dialogs) {
      await open();
      await expect(dialog).toBeVisible();
      await page.keyboard.type('3');
      await page.keyboard.press('Backspace');
      await expect(display(page), `digits and Backspace while ${which} is open`).toHaveText('12');
      await page.keyboard.press('Escape'); // closes the dialog; it must not also clear the number behind it
      await expect(dialog).toBeHidden();
      await expect(display(page), `Escape while ${which} was open`).toHaveText('12');
    }
    await expect(livesText(page)).toHaveText('4 lives left');
    await expect(byId(page, 'player-name')).toHaveText(name);

    // With every dialog shut the same keys work again.
    await page.keyboard.press('Escape');
    await expect(display(page)).toHaveText(NOTHING_PICKED);
  });
});

// ===========================================================================
// 4. Reduced motion, and the motion a normal browser gets
// ===========================================================================

/** The durations (in seconds) of a CSS time list such as "0.22s, 0.15s" or "1e-05s". */
const seconds = (list: string) => list.split(',').map((item) => Number.parseFloat(item));

/** Names of the animations in the page that never stop (iteration count infinite). */
const endlessAnimations = (page: Page) =>
  page.evaluate(() =>
    document
      .getAnimations()
      .filter((animation) => animation.effect?.getComputedTiming().iterations === Number.POSITIVE_INFINITY)
      .map((animation) => ('animationName' in animation ? String(animation.animationName) : 'an animation')),
  );

/** A round brought to one life left, with a suggested tile: the two things that pulse forever when motion is allowed. */
async function reachOneLifeWithSuggestion(page: Page): Promise<void> {
  for (const wrong of [1, 30, 2, 29]) await guess(page, wrong);
  await expect(livesText(page)).toHaveText('1 life left');
  await openHints(page);
  await byId(page, 'suggest-button').click();
  await expect(byId(page, 'suggestion-chip')).toBeVisible();
  await expect(page.locator('.tile.is-suggested')).toHaveCount(1);
}

test.describe('reduced motion', () => {
  test.use({ reducedMotion: 'reduce' });

  test('there is no countdown and no confetti: signing in goes straight to Home and a win is calm', async ({ page }) => {
    // Watch for either appearing, even for an instant. (The welcome screen has a canvas of its own, a decorative
    // backdrop, so the confetti is told apart by its class.)
    await page.addInitScript(() => {
      const seen = { countdown: false, confetti: false };
      (window as unknown as { __seen: typeof seen }).__seen = seen;
      new MutationObserver(() => {
        if (document.querySelector('[data-testid="countdown"]')) seen.countdown = true;
        if (document.querySelector('canvas.confetti, [data-testid="confetti"]')) seen.confetti = true;
      }).observe(document, { subtree: true, childList: true });
    });
    await page.goto('/');
    await expect(welcome(page)).toBeVisible();
    await expect(page.locator('canvas.bg-canvas'), 'the backdrop is decoration, hidden from screen readers').toHaveAttribute('aria-hidden', 'true');
    const stillPicture = await backdropFingerprint(page);
    await page.waitForTimeout(450); // real time: long enough for any drifting to show in the pixels
    expect(await backdropFingerprint(page), 'the backdrop is one still picture, nothing drifts').toBe(stillPicture);
    await enterName(page, uniqueName('Calm'));
    await byId(page, 'start-button').click();
    await expect(home(page)).toBeVisible();
    await expect(byId(page, 'home-greeting')).toBeFocused();

    await startRound(page);
    await guess(page, 10);
    await winRound(page);
    await expect(byId(page, 'result-title')).toBeFocused(); // the result is fully drawn by now
    await expect(byId(page, 'confetti')).toHaveCount(0);
    const seen = await page.evaluate(() => (window as unknown as { __seen: { countdown: boolean; confetti: boolean } }).__seen);
    expect(seen, 'neither the countdown nor the confetti was ever added to the page').toEqual({ countdown: false, confetti: false });
  });

  test('animations are shortened to nothing and none runs forever, even with one life left and a suggestion', async ({ page }) => {
    await startGame(page, uniqueName('Still'));
    await reachOneLifeWithSuggestion(page);

    // Every transition and animation lasts a hundredth of a millisecond at most.
    const durations = await page.evaluate(() => {
      const read = (selector: string) => {
        const element = document.querySelector(selector);
        if (!element) return null;
        const style = getComputedStyle(element);
        return { animation: style.animationDuration, transition: style.transitionDuration, iterations: style.animationIterationCount };
      };
      return {
        tile: read('.tile'),
        guessedTile: read('.tile.is-guessed'),
        suggestedTile: read('.tile.is-suggested'),
        heart: read('.heart[data-state="full"]'),
        lostHeart: read('.heart[data-state="lost"]'),
        reaction: read('.reaction'),
        screen: read('.screen'),
      };
    });
    for (const [what, style] of Object.entries(durations)) {
      expect(style, `there is a ${what} to measure`).not.toBeNull();
      for (const value of [...seconds(style?.animation ?? '9s'), ...seconds(style?.transition ?? '9s')]) {
        expect(value, `${what}: a duration of ${value}s`).toBeLessThan(0.001);
      }
      expect(style?.iterations, `${what} repeats`).toBe('1');
    }

    // Nothing in the page animates for ever: the pulsing hearts and the suggested tile are still.
    expect(await endlessAnimations(page)).toEqual([]);

    // The end of the round: the result card and the number are still too.
    await guess(page, 3);
    await expect(byId(page, 'result-panel')).toBeVisible();
    const result = await page.evaluate(() => {
      const read = (selector: string) => {
        const style = getComputedStyle(document.querySelector(selector) as Element);
        return [style.animationDuration, style.transitionDuration].flatMap((list) => list.split(',').map((item) => Number.parseFloat(item)));
      };
      return { card: read('.result'), secret: read('.secret-number') };
    });
    for (const [what, list] of Object.entries(result)) {
      for (const value of list) expect(value, `${what}: a duration of ${value}s`).toBeLessThan(0.001);
    }
    expect(await endlessAnimations(page)).toEqual([]);
  });

  test('the app is fully usable: hints, suggestions, the result and Home are all there at once, with numbers that do not count up', async ({ page }) => {
    // Remember every value the points show (the result and the Home tile), to see whether any number counts up.
    await page.addInitScript(() => {
      const seen: Record<string, string[]> = { 'score-total': [], 'stat-points': [] };
      (window as unknown as { __numbers: typeof seen }).__numbers = seen;
      new MutationObserver(() => {
        for (const [id, values] of Object.entries(seen)) {
          const text = document.querySelector(`[data-testid="${id}"]`)?.textContent ?? '';
          if (text !== '' && values[values.length - 1] !== text) values.push(text);
        }
      }).observe(document, { subtree: true, childList: true, characterData: true });
    });
    await startGame(page, uniqueName('Usable'));
    await guess(page, 10);

    // A hint flips to its answer with no animation, and the answer can be read straight away.
    const answer = await revealHint(page, 'parity');
    await expect(byId(page, 'hint-answer-parity')).toBeVisible();
    expect(answer.length).toBeGreaterThan(0);
    await expect(byId(page, 'hint-card-parity')).toHaveAttribute('data-state', 'used');
    await byId(page, 'suggest-button').click();
    await expect(byId(page, 'suggestion-chip')).toBeVisible();
    await expect(byId(page, 'hint-sheet')).toBeHidden();

    // Tile taps, a guess and the shake-free reaction.
    await guess(page, 18);
    await expect(livesText(page)).toHaveText('3 lives left');
    await expect(byId(page, 'reaction-headline')).toBeVisible();
    await expect(byId(page, 'range-text')).toHaveText('Between 11 and 17');

    // The result: the points are final the moment they appear.
    await winRound(page);
    await expect(byId(page, 'result-title')).toHaveText('You won!');
    await expect(byId(page, 'score-total')).toHaveText(/^\+\d+$/);
    await expect(byId(page, 'streak-text')).toBeVisible();

    // Home: the numbers are final the moment they appear too, and the whole dashboard is there.
    await byId(page, 'back-home-button').click();
    await expect(byId(page, 'dashboard')).toBeVisible();
    await expect(byId(page, 'stat-games')).toHaveText('1');
    await expect(byId(page, 'game-row')).toHaveCount(1);
    await expect(byId(page, 'points-chart')).toBeVisible();
    await expect(byId(page, 'ring-chart')).toBeVisible();
    const numbers = await page.evaluate(() => (window as unknown as { __numbers: Record<string, string[]> }).__numbers);
    for (const [what, values] of Object.entries(numbers)) {
      const shown = new Set(values.filter((value) => value !== NOTHING_PICKED));
      expect(shown.size, `${what} shows one value, not a count up (saw ${JSON.stringify(values)})`).toBe(1);
    }

    // And another round starts from there.
    await startRound(page);
    await expect(livesText(page)).toHaveText('5 lives left');
  });
});

/**
 * A fingerprint of the welcome screen's backdrop picture: a hash of the whole canvas as a PNG. Two looks that give
 * the same fingerprint mean the picture did not change in between.
 *
 * It is read with toDataURL and not with getImageData: in Edge, which paints canvases on the graphics card, the
 * first getImageData call is answered with one picture and every later call with a slightly different, steady one,
 * so a picture that never changed looked like two. toDataURL (like a screenshot) gives the same answer every time.
 */
async function backdropFingerprint(page: Page): Promise<string> {
  return page.evaluate(() => {
    const canvas = document.querySelector('canvas.bg-canvas') as HTMLCanvasElement | null;
    if (!canvas) return 'no backdrop';
    const picture = canvas.toDataURL();
    let hash = 2166136261;
    for (let index = 0; index < picture.length; index++) hash = Math.imul(hash ^ picture.charCodeAt(index), 16777619);
    return `${canvas.width}x${canvas.height}:${hash >>> 0}`;
  });
}

test.describe('normal motion', () => {
  test('the welcome backdrop drifts when motion is allowed and stands still as soon as the system asks for less', async ({ page }) => {
    await page.goto('/');
    await expect(welcome(page)).toBeVisible();

    // "Is the picture changing right now?" is two looks a short moment apart. The wait is real time: it is how long
    // the slow drifting needs before it shows in the pixels.
    const isMoving = async (): Promise<boolean> => {
      const before = await backdropFingerprint(page);
      await page.waitForTimeout(450);
      return before !== (await backdropFingerprint(page));
    };

    // Motion allowed: the numbers and bokeh drift and pulse.
    expect(await isMoving(), 'with motion allowed the backdrop changes from one moment to the next').toBe(true);

    // The system setting is switched on while the page is open: the backdrop settles into one still picture and stays.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect.poll(isMoving, { message: 'the backdrop stops moving soon after the system asks for reduced motion', timeout: 5000 }).toBe(false);
    expect(await isMoving(), 'and it stays still').toBe(false);

    // Switched off again: it drifts again.
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await expect.poll(isMoving, { message: 'the backdrop drifts again once motion is allowed', timeout: 5000 }).toBe(true);
  });

  test('a win bursts confetti on a canvas that is gone within about 3 seconds; a loss has none; one life left pulses the hearts', async ({ page }) => {
    await page.addInitScript(() => {
      const log: { added: number[]; removed: number[] } = { added: [], removed: [] };
      (window as unknown as { __confetti: typeof log }).__confetti = log;
      const isConfetti = (node: Node) => node instanceof HTMLCanvasElement && node.dataset.testid === 'confetti';
      new MutationObserver((records) => {
        for (const record of records) {
          for (const node of record.addedNodes) if (isConfetti(node)) log.added.push(performance.now());
          for (const node of record.removedNodes) if (isConfetti(node)) log.removed.push(performance.now());
        }
      }).observe(document, { subtree: true, childList: true });
    });
    await startGame(page, uniqueName('Party'));
    await guess(page, 10);

    // A win: the canvas appears at once and is cleaned up again.
    await guess(page, SECRET);
    await expect(byId(page, 'result-panel')).toBeVisible();
    await expect(byId(page, 'confetti')).toBeVisible();
    await expect(byId(page, 'confetti')).toHaveAttribute('aria-hidden', 'true'); // decoration only
    await expect(byId(page, 'confetti')).toHaveCount(0, { timeout: 5000 });
    const burst = await page.evaluate(() => (window as unknown as { __confetti: { added: number[]; removed: number[] } }).__confetti);
    expect(burst.added, 'one canvas for one win').toHaveLength(1);
    expect(burst.removed, 'and it was removed').toHaveLength(1);
    const lifetime = (burst.removed[0] ?? Infinity) - (burst.added[0] ?? 0);
    expect(lifetime, 'the burst lasts a moment, not longer than about 3 seconds').toBeLessThanOrEqual(3000);
    expect(lifetime).toBeGreaterThan(0);

    // A loss: no confetti. With one life left the hearts and a suggested tile pulse (so the reduced-motion test is not vacuous).
    await byId(page, 'play-again-button').click();
    await expect(livesText(page)).toHaveText('5 lives left');
    await reachOneLifeWithSuggestion(page);
    const style = await page.evaluate(() => {
      const heart = getComputedStyle(document.querySelector('.heart[data-state="full"]') as Element);
      const tileStyle = getComputedStyle(document.querySelector('.tile') as Element);
      return { heartLoop: heart.animationIterationCount, tileTransition: tileStyle.transitionDuration };
    });
    expect(style.heartLoop).toBe('infinite');
    expect(Math.max(...seconds(style.tileTransition)), 'tiles ease between states for a real moment').toBeGreaterThan(0.1);
    expect((await endlessAnimations(page)).length, 'something pulses for ever with motion allowed').toBeGreaterThan(0);

    await guess(page, 3);
    await expect(byId(page, 'result-title')).toHaveText('Round over');
    await expect(byId(page, 'result-title')).toBeFocused();
    const afterLoss = await page.evaluate(() => (window as unknown as { __confetti: { added: number[] } }).__confetti.added.length);
    expect(afterLoss, 'a loss adds no confetti').toBe(1);
    await expect(byId(page, 'confetti')).toHaveCount(0);
  });
});

// ===========================================================================
// 5. Visible focus rings
// ===========================================================================

/**
 * How the element that has the focus is drawn. A radio button's ring is on its label and a hint card's on its
 * face, so those are read from there.
 */
async function readFocusPaint(page: Page) {
  return page.evaluate(() => {
    const element = document.activeElement as HTMLElement | null;
    if (!element || element === document.body) return null;
    const carrier = element.matches('input[type="radio"]')
      ? element.nextElementSibling
      : element.classList.contains('hint-card')
        ? element.querySelector('.hint-face')
        : element;
    const own = getComputedStyle(element);
    const ring = getComputedStyle(carrier ?? element);
    return {
      id: element.getAttribute('data-testid') || element.id || (element.classList.contains('skip-link') ? 'skip-link' : element.tagName.toLowerCase()),
      keyboardFocus: element.matches(':focus-visible'),
      outlineStyle: ring.outlineStyle,
      outlineWidth: Number.parseFloat(ring.outlineWidth),
      shadow: own.boxShadow,
    };
  });
}

/**
 * Waits for the control that has the focus to show it: an outline of some width (or, for the name field, its
 * soft box-shadow ring). The ring fades in for a moment, so this polls rather than reading once.
 */
async function expectFocusRing(page: Page, message: string): Promise<string> {
  let seenId = '';
  await expect
    .poll(
      async () => {
        const paint = await readFocusPaint(page);
        if (!paint) return 'nothing has the focus';
        seenId = paint.id;
        if (!paint.keyboardFocus) return `${paint.id}: not drawn as keyboard focus`;
        if (paint.outlineStyle !== 'none' && paint.outlineWidth > 0) return 'ring';
        if (paint.id === 'name-input' && /\s[1-9]\d*px$/.test(paint.shadow)) return 'ring'; // the name field draws a soft ring instead
        return `${paint.id}: no outline (${paint.outlineStyle}, ${paint.outlineWidth}px) and no ring`;
      },
      { message },
    )
    .toBe('ring');
  return seenId;
}

/** Tabs through the page, checks every stop that is a control, and returns the ids of the controls it stopped on. */
async function tabAndCheckRings(page: Page, presses: number, where: string): Promise<string[]> {
  const controls: string[] = [];
  for (let press = 1; press <= presses; press++) {
    await page.keyboard.press('Tab');
    if ((await focusedId(page)) === 'body') continue; // the Tab key went out to the browser and comes back
    controls.push(await expectFocusRing(page, `${where}, Tab press ${press}`));
  }
  return controls;
}

test.describe('focus rings', () => {
  test('every control a keyboard user can reach shows a ring when it has the focus, on every screen and in every dialog', async ({ page, request }) => {
    test.setTimeout(90_000);

    // Welcome: the name field, the avatar choice, the button, and (after the wrap-around) the skip link and the theme button.
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
    const onWelcome = await tabAndCheckRings(page, 8, 'welcome');
    expect(onWelcome).toEqual(expect.arrayContaining(['name-input', 'avatar-default', 'start-button', 'skip-link', 'theme-toggle']));

    // Home with games: the header, the Play button and the pager.
    const name = uniqueName('Rings');
    await seedPlayer(request, name, [win(), win(10), loss(), win(), win(), win(), win()]);
    await signIn(page, name, { open: false });
    await expect(byId(page, 'dashboard')).toBeVisible();
    await expect(byId(page, 'home-greeting')).toBeFocused();
    const onHome = await tabAndCheckRings(page, 8, 'home');
    expect(onHome).toEqual(expect.arrayContaining(['play-button', 'history-older', 'skip-link', 'logo', 'theme-toggle', 'logout-button']));

    // Play: back, round log, hints, the board and Guess.
    await startRound(page);
    await page.keyboard.type('12'); // so that Guess is enabled
    await playHeading(page).focus();
    const onPlay = await tabAndCheckRings(page, 5, 'play');
    expect(onPlay).toEqual(['back-button', 'round-log-button', 'hint-button', 'tile-12', 'guess-button']);

    // The hint sheet: the cards draw their ring on their face.
    await byId(page, 'hint-button').focus();
    await page.keyboard.press('Enter');
    await expect(byId(page, 'hint-sheet')).toBeVisible();
    await expectFocusRing(page, 'the first hint card when the sheet opens');
    const inSheet = await tabAndCheckRings(page, 5, 'the hint sheet');
    expect(inSheet).toEqual(expect.arrayContaining(['hint-card-prime', 'hint-card-divisibility', 'suggest-button', 'hint-close']));
    await page.keyboard.press('Escape');
    await expect(byId(page, 'hint-sheet')).toBeHidden();

    // The question that guards a round with guesses.
    await guess(page, 10);
    await byId(page, 'logout-button').focus();
    await page.keyboard.press('Enter');
    await expect(byId(page, 'confirm-dialog')).toBeVisible();
    await expectFocusRing(page, 'the safe answer when the question opens');
    const inQuestion = await tabAndCheckRings(page, 3, 'the question');
    expect(inQuestion).toEqual(expect.arrayContaining(['confirm-ok', 'confirm-cancel']));
  });

  test.describe('when the system forces its own colours', () => {
    test.use({ forcedColors: 'active' });

    test('outlines are kept for the controls, the name field changes its border, and a picked tile still stands out', async ({ page }) => {
      await page.goto('/');
      await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
      expect(await page.evaluate(() => window.matchMedia('(forced-colors: active)').matches), 'the browser is in forced-colours mode').toBe(true);

      // The name field has no outline of its own (it uses a coloured border and a shadow, and the shadow is
      // removed in this mode): the border has to change, or nothing would show where the focus is.
      const field = byId(page, 'name-input');
      const borderBefore = await field.evaluate((element) => getComputedStyle(element).borderTopColor);
      await page.keyboard.press('Tab');
      await expect(field).toBeFocused();
      await expect.poll(() => field.evaluate((element) => getComputedStyle(element).borderTopColor), { message: 'the name field border when focused' }).not.toBe(borderBefore);

      // The other controls keep their outline.
      const controls = await tabAndCheckRings(page, 2, 'welcome in forced colours');
      expect(controls).toEqual(['avatar-default', 'start-button']);

      // On the play screen, a picked tile gets a solid outline (colour alone would be erased), and the controls keep theirs.
      await signIn(page, uniqueName('Forced'), { open: false });
      await startRound(page);
      await page.keyboard.type('12');
      await expect(tile(page, 12)).toHaveClass(/\bis-selected\b/);
      await expect(tile(page, 12)).toHaveCSS('outline-style', 'solid');
      await expect(tile(page, 12)).toHaveCSS('outline-width', '4px');
      await expect(tile(page, 13)).toHaveCSS('outline-style', 'none');
      await playHeading(page).focus();
      expect(await tabAndCheckRings(page, 5, 'play in forced colours')).toEqual(['back-button', 'round-log-button', 'hint-button', 'tile-12', 'guess-button']);
    });
  });
});

// ===========================================================================
// 6. Console health and the Content-Security-Policy
// ===========================================================================

test.describe('console health and security headers', () => {
  test('the page is served with a strict Content-Security-Policy, and no inline script or style exists', async ({ page, request }) => {
    const response = await request.get('/');
    expect(response.ok()).toBe(true);
    const headers = response.headers();
    const policy = headers['content-security-policy'] ?? '';
    expect(policy, 'the page has a Content-Security-Policy header').not.toBe('');

    const directives = new Map<string, string[]>();
    for (const part of policy.split(';')) {
      const [name, ...values] = part.trim().split(/\s+/);
      if (name) directives.set(name, values);
    }
    expect(directives.get('script-src'), 'scripts only from this site').toEqual(["'self'"]);
    expect(directives.get('style-src'), 'styles only from this site').toEqual(["'self'"]);
    expect(directives.get('default-src'), 'everything else only from this site').toEqual(["'self'"]);
    expect(directives.get('connect-src'), 'requests only to this site').toEqual(["'self'"]);
    expect(directives.get('frame-ancestors'), 'the page cannot be framed').toEqual(["'none'"]);
    expect(policy, 'no unsafe-inline or unsafe-eval anywhere').not.toMatch(/unsafe-inline|unsafe-eval/);
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['referrer-policy']).toBe('no-referrer');

    // The HTML that is served has no inline style, no inline script and no inline event handler.
    const html = await response.text();
    expect(html, 'no style attribute').not.toMatch(/\sstyle\s*=/i);
    expect(html, 'no <style> element').not.toMatch(/<style[\s>]/i);
    expect(html, 'no inline event handler').not.toMatch(/\son[a-z]+\s*=/i);
    expect(html, 'no javascript: address').not.toMatch(/javascript:/i);
    const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
    expect(scripts.length, 'the page loads some scripts').toBeGreaterThan(0);
    for (const [, attributes = '', body = ''] of scripts) {
      expect(attributes, 'every script is loaded from a file').toMatch(/\bsrc=/);
      expect(body.trim(), 'and has no code of its own').toBe('');
    }

    // The page the browser builds from it has none either.
    await page.goto('/');
    await expect(welcome(page)).toBeVisible();
    expect(await page.evaluate(() => document.querySelectorAll('script:not([src]), style').length)).toBe(0);
  });

  for (const theme of ['dark', 'light'] as const) {
    test.describe(`in the ${theme} theme`, () => {
      test.use({ colorScheme: theme });

      test('a complete journey makes no console errors or warnings, no failed requests and no policy violations', async ({ page }) => {
        test.skip(isDotnet, DOTNET_SKIP_REASON); // the journey includes a missed clue
        test.setTimeout(120_000);

        const problems: string[] = [];
        page.on('console', (message) => {
          const text = message.text();
          if (message.type() === 'error' || message.type() === 'warning' || /content security policy/i.test(text)) {
            problems.push(`console ${message.type()}: ${text}`);
          }
        });
        page.on('pageerror', (error) => problems.push(`uncaught error: ${error.message}`));
        page.on('requestfailed', (request) => problems.push(`request failed: ${request.method()} ${request.url()} (${request.failure()?.errorText})`));
        page.on('response', (response) => {
          if (response.status() >= 400) problems.push(`HTTP ${response.status()}: ${response.request().method()} ${response.url()}`);
        });
        await page.addInitScript(() => {
          const violations: string[] = [];
          (window as unknown as { __violations: string[] }).__violations = violations;
          document.addEventListener(
            'securitypolicyviolation',
            (event) => violations.push(`${event.violatedDirective} blocked ${event.blockedURI || event.sample || 'something'}`),
            true,
          );
        });

        // Sign in, with an avatar.
        await page.goto('/');
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        await enterName(page, uniqueName('Health'));
        await byId(page, 'avatar-robot').check();
        await byId(page, 'start-button').click();
        await skipCountdown(page);
        await expect(byId(page, 'empty-state')).toBeVisible();

        // The other theme as well, for the rest of the journey.
        const other = theme === 'dark' ? 'light' : 'dark';
        await byId(page, 'theme-toggle').click();
        await expect(page.locator('html')).toHaveAttribute('data-theme', other);

        // Play: a guess, all three hints, a suggestion, a missed clue, the round log.
        await startRound(page);
        await guess(page, 10);
        await revealHint(page, 'parity');
        await revealHint(page, 'prime');
        await revealHint(page, 'divisibility');
        await byId(page, 'suggest-button').click();
        await expect(byId(page, 'suggestion-chip')).toBeVisible();
        await guess(page, 3); // outside what the clues allow: a missed clue
        await expect(byId(page, 'reaction')).toHaveAttribute('data-kind', 'missed_clue');
        await byId(page, 'round-log-button').click();
        await expect(byId(page, 'event-list')).toBeVisible();
        await byId(page, 'event-close').click();
        await expect(byId(page, 'event-log')).toBeHidden();

        // A win, then Home with a game in the history, then a round that is lost, then Play again.
        await winRound(page);
        await byId(page, 'back-home-button').click();
        await expect(byId(page, 'dashboard')).toBeVisible();
        await expect(byId(page, 'game-row')).toHaveCount(1);
        await startRound(page);
        await loseRound(page);
        await byId(page, 'play-again-button').click();
        await expect(livesText(page)).toHaveText('5 lives left');
        await guess(page, 7);

        // Logging out in the middle of a round asks first; Keep playing once, then log out.
        await byId(page, 'logout-button').click();
        await expect(byId(page, 'confirm-dialog')).toBeVisible();
        await byId(page, 'confirm-cancel').click();
        await expect(byId(page, 'confirm-dialog')).toHaveCount(0);
        await byId(page, 'logout-button').click();
        await byId(page, 'confirm-ok').click();
        await expect(welcome(page)).toBeVisible();

        // Everything the page reported along the way, and anything the policy blocked.
        const violations = await page.evaluate(() => (window as unknown as { __violations: string[] }).__violations);
        expect(violations, 'Content-Security-Policy violations').toEqual([]);
        expect(problems, 'console errors and warnings, uncaught errors, failed requests').toEqual([]);
      });
    });
  }
});
