// Small interaction details that are easy to break and hard to notice, each one a thing a player would
// feel as "something is off" without being able to say why:
//
//   1. Where the keyboard focus goes when the control that had it disappears or switches itself off:
//      the buttons of the connection banner, the paging buttons of the recent games and of the round log.
//   2. The "Pick a number first" nudge giving way once a number is picked.
//   3. A lost heart keeping its break animation instead of having it cancelled by the next redraw.
//   4. Alt, Ctrl, Shift and Meta with an arrow key being left to the browser (Alt+Left is "Back").
//   5. The numbers on Home counting up when it appears, and not being cut short by the redraw that follows.
//   6. The browser's Back button after "Home" inside the app: one press leaves the app, there is no dead entry.
//   7. An answer in the hint sheet being spoken from inside the sheet, which covers the rest of the page.
//   8. The still welcome backdrop being painted again in the colours of the new theme, and being one picture from the
//      moment it appears.
//   9. A server that no longer knows the player: the app signs out and says why.
//
// The test server always picks 14 and keeps one in-memory database for the whole run, so every test makes
// its own player with uniqueName(). Every test also fails if the page throws an error nobody caught.

import { expect, type Page, test as base } from '@playwright/test';
import {
  byId,
  closeHints,
  currentHash,
  DOTNET_SKIP_REASON,
  enterName,
  guess,
  isDotnet,
  revealHint,
  seedPlayer,
  select,
  signIn,
  skipCountdown,
  startGame,
  startRound,
  tile,
  uniqueName,
  win,
} from './helpers.js';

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

const lives = (page: Page) => byId(page, 'lives-text');
const headline = (page: Page) => byId(page, 'reaction-headline');
const main = (page: Page) => page.locator('#main');

/** True while the focus is on the page itself (where it falls when whatever had it disappears). */
const focusIsOnBody = (page: Page) => page.evaluate(() => document.activeElement === document.body || document.activeElement === document.documentElement);

/** A round whose guess cannot reach the server: the banner offers Retry. Returns once the banner is up. */
async function breakTheConnection(page: Page): Promise<void> {
  await page.route('**/api/games/*/guesses', (route) => route.abort('failed'));
  await select(page, 10);
  await byId(page, 'guess-button').click();
  await expect(byId(page, 'banner')).toBeVisible();
  await expect(byId(page, 'banner')).toHaveAttribute('data-kind', 'error');
}

// ===========================================================================
// 1. Focus when a control goes away
// ===========================================================================

test.describe('focus when a control goes away', () => {
  test('Dismiss on the banner hands the focus to the main area instead of dropping it on the page', async ({ page }) => {
    await startGame(page, uniqueName('Dis'));
    await breakTheConnection(page);

    const dismiss = byId(page, 'banner-dismiss');
    await dismiss.focus();
    await expect(dismiss).toBeFocused();
    await page.keyboard.press('Enter');

    await expect(byId(page, 'banner')).toBeHidden();
    await expect(main(page)).toBeFocused();
    expect(await focusIsOnBody(page), 'the focus fell to <body>').toBe(false);
  });

  test('Retry on the banner sends the guess again and the focus is not left on the page itself', async ({ page }) => {
    await startGame(page, uniqueName('Ret'));
    await breakTheConnection(page);
    await page.unroute('**/api/games/*/guesses');

    const retry = byId(page, 'banner-retry');
    await retry.focus();
    await expect(retry).toBeFocused();
    await page.keyboard.press('Enter');

    await expect(byId(page, 'banner')).toBeHidden();
    await expect(lives(page)).toHaveText('4 lives left'); // the guess went through this time
    expect(await focusIsOnBody(page), 'the focus fell to <body>').toBe(false);
  });

  test('the recent games: the button that switches itself off passes the focus to the other one', async ({ page, request }) => {
    const name = uniqueName('Pgf');
    // Seven games are two pages: five, then two.
    await seedPlayer(request, name, Array.from({ length: 7 }, () => win()));
    await signIn(page, name);

    const older = byId(page, 'history-older');
    const newer = byId(page, 'history-newer');
    await expect(older).toBeEnabled();
    await expect(newer).toBeDisabled();

    await older.focus();
    await page.keyboard.press('Enter');
    await expect(older).toBeDisabled(); // the last page
    await expect(newer).toBeFocused();

    await page.keyboard.press('Enter');
    await expect(newer).toBeDisabled(); // the first page again
    await expect(older).toBeFocused();
  });

  test('the round log: Previous and Next pass the focus on when one of them switches itself off', async ({ page, request }) => {
    await startGame(page, uniqueName('Evf'));
    await guess(page, 10);
    // 1 start + 1 guess + 8 refused guesses = 10 events, more than the 8 that fit on a page.
    const sessionId = await page.evaluate(() => window.sessionStorage.getItem('numberQuest.sessionId'));
    expect(sessionId).not.toBeNull();
    for (let i = 0; i < 8; i++) await request.post(`/api/games/${sessionId}/guesses`, { data: { guess: 'x' } });

    await byId(page, 'round-log-button').click();
    await expect(byId(page, 'event-page')).toHaveText('Page 2 of 2'); // it opens on the newest page
    const previous = byId(page, 'event-prev');
    const next = byId(page, 'event-next');
    await expect(next).toBeDisabled();

    await previous.focus();
    await page.keyboard.press('Enter');
    await expect(byId(page, 'event-page')).toHaveText('Page 1 of 2');
    await expect(previous).toBeDisabled();
    await expect(next).toBeFocused();

    await page.keyboard.press('Enter');
    await expect(byId(page, 'event-page')).toHaveText('Page 2 of 2');
    await expect(next).toBeDisabled();
    await expect(previous).toBeFocused();
  });
});

// ===========================================================================
// 2. The nudge
// ===========================================================================

test.describe('"Pick a number first"', () => {
  test('is replaced by the card it covered as soon as a number is picked (before any guess)', async ({ page }) => {
    await startGame(page, uniqueName('Nu1'));
    const opening = (await headline(page).textContent()) ?? '';
    expect(opening).not.toBe('');

    await page.keyboard.press('Enter');
    await expect(headline(page)).toHaveText('Pick a number first');
    await expect(byId(page, 'reaction')).toHaveAttribute('data-kind', 'invalid');

    await select(page, 20);
    await expect(headline(page)).toHaveText(opening);
    await expect(byId(page, 'reaction')).not.toHaveAttribute('data-kind', 'invalid');
  });

  test('is replaced by the answer to the last guess when a number is typed', async ({ page }) => {
    await startGame(page, uniqueName('Nu2'));
    await guess(page, 10);
    await expect(byId(page, 'selection-display')).toHaveText('–');
    const lastAnswer = (await headline(page).textContent()) ?? '';
    expect(lastAnswer).not.toBe('Pick a number first');

    // After a guess the focus rests on the tile that was sent, and Enter on a tile belongs to the tile. Enter
    // with the focus anywhere else is the page's own "send what is picked", which has nothing to send.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('Enter');
    await expect(headline(page)).toHaveText('Pick a number first');

    await page.keyboard.type('2');
    await expect(byId(page, 'selection-display')).toHaveText('2');
    await expect(headline(page)).toHaveText(lastAnswer);
    await expect(byId(page, 'reaction')).not.toHaveAttribute('data-kind', 'invalid');
  });
});

// ===========================================================================
// 3. The hearts
// ===========================================================================

test('a lost heart plays its break animation and keeps it; a reload does not play it again', async ({ page }) => {
  await startGame(page, uniqueName('Hrt'));
  const broken = page.locator('[data-testid="hearts"] .heart.is-breaking');
  await expect(broken).toHaveCount(0);

  await guess(page, 10);
  await expect(lives(page)).toHaveText('4 lives left');
  // The answer redraws the hearts twice in a row (the new lives, then the end of the request). A class that
  // came off again at the second redraw would cancel the animation before the browser had shown a frame of it.
  await expect(broken).toHaveCount(1);
  const animations = await broken.first().evaluate((heart) => heart.getAnimations().map((animation) => (animation as CSSAnimation).animationName));
  expect(animations, 'the break animation is attached to the heart that was lost').toContain('heart-break');

  await guess(page, 11);
  await expect(lives(page)).toHaveText('3 lives left');
  await expect(broken).toHaveCount(2);

  // The round survives a reload; the two hearts that were lost earlier are simply empty, and nothing replays.
  await page.reload();
  await expect(byId(page, 'play-screen')).toBeVisible();
  await expect(lives(page)).toHaveText('3 lives left');
  await expect(page.locator('[data-testid="hearts"] .heart[data-state="lost"]')).toHaveCount(2);
  await expect(broken).toHaveCount(0);
});

// ===========================================================================
// 4. Keys with a modifier
// ===========================================================================

test('Alt, Ctrl, Shift and Meta with an arrow, Home or End key are left to the browser; the bare keys move between tiles', async ({ page }) => {
  await startGame(page, uniqueName('Mod'));
  // A listener on the page records whether anything had already taken the key by the time it bubbled up.
  await page.evaluate(() => {
    const taken: { key: string; prevented: boolean }[] = [];
    (window as unknown as { __taken: typeof taken }).__taken = taken;
    document.addEventListener('keydown', (event) => taken.push({ key: event.key, prevented: event.defaultPrevented }));
  });

  await tile(page, 15).focus();
  await expect(tile(page, 15)).toBeFocused();
  for (const combination of ['Alt+ArrowLeft', 'Alt+ArrowRight', 'Control+ArrowDown', 'Shift+ArrowUp', 'Shift+ArrowRight', 'Control+End', 'Meta+Home', 'Alt+End']) {
    await page.keyboard.press(combination);
    await expect(tile(page, 15), `${combination} moved the focus`).toBeFocused();
  }
  const ignored = await page.evaluate(() => (window as unknown as { __taken: { key: string; prevented: boolean }[] }).__taken);
  expect(ignored.length, 'every combination reached the page').toBeGreaterThanOrEqual(8);
  expect(ignored.filter((entry) => entry.prevented), 'a combination the board took for itself').toEqual([]);

  // The bare keys still work.
  await page.keyboard.press('ArrowRight');
  await expect(tile(page, 16)).toBeFocused();
  await page.keyboard.press('Home');
  await expect(tile(page, 1)).toBeFocused();
  await page.keyboard.press('End');
  await expect(tile(page, 30)).toBeFocused();
});

// ===========================================================================
// 5. The numbers on Home
// ===========================================================================

test('the total points count up when Home appears and are not cut short by the redraw that follows', async ({ page, request }) => {
  test.skip(isDotnet, DOTNET_SKIP_REASON);
  const name = uniqueName('Cnt');
  await seedPlayer(request, name, [win(), win(), win(), win()]); // four wins in one go: 4 x 160 = 640 points

  // Write down every text the tile has ever shown.
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { __seenPoints: string[] }).__seenPoints = seen;
    new MutationObserver(() => {
      const text = document.querySelector('[data-testid="stat-points"]')?.textContent;
      if (typeof text === 'string' && seen[seen.length - 1] !== text) seen.push(text);
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });

  await signIn(page, name);
  await expect(byId(page, 'stat-points')).toHaveText('640', { timeout: 15_000 });

  const seen = await page.evaluate(() => (window as unknown as { __seenPoints: string[] }).__seenPoints);
  const numbers = seen.filter((text) => /\d/.test(text)).map((text) => Number(text.replace(/[^\d]/g, '')));
  const onTheWay = new Set(numbers.filter((value) => value > 0 && value < 640));
  expect(onTheWay.size, `the tile only showed ${JSON.stringify(seen)}`).toBeGreaterThanOrEqual(5);
  expect(numbers[numbers.length - 1]).toBe(640);
  // And the numbers only go up on the way.
  expect(numbers, 'the count went backwards').toEqual([...numbers].sort((a, b) => a - b));
});

// ===========================================================================
// 6. The browser's Back button
// ===========================================================================

test.describe('the browser Back button after "Home" inside the app', () => {
  test('one press leaves the app: Home, Play and Home again leave no dead entry behind', async ({ page }) => {
    await startGame(page, uniqueName('Bk1'));
    expect(await currentHash(page)).toBe('#/play');

    await byId(page, 'back-button').click();
    await expect(byId(page, 'home-screen')).toBeVisible();
    expect(await currentHash(page)).toBe('#/home');

    await page.goBack();
    await expect(page).toHaveURL('about:blank');
  });

  test('the same holds after leaving a round that had guesses, once the player says yes', async ({ page }) => {
    await startGame(page, uniqueName('Bk2'));
    await guess(page, 10);

    await byId(page, 'back-button').click();
    await expect(byId(page, 'confirm-dialog')).toBeVisible();
    await byId(page, 'confirm-ok').click();
    await expect(byId(page, 'home-screen')).toBeVisible();
    expect(await currentHash(page)).toBe('#/home');

    await page.goBack();
    await expect(page).toHaveURL('about:blank');
  });

  test('the same holds after the Back button of the browser was answered with Keep playing', async ({ page }) => {
    await startGame(page, uniqueName('Bk4'));
    await guess(page, 10);

    await page.goBack(); // the browser's own button asks first, and the player keeps playing
    await expect(byId(page, 'confirm-dialog')).toBeVisible();
    await byId(page, 'confirm-cancel').click();
    await expect(byId(page, 'confirm-dialog')).toHaveCount(0); // gone, so that the next question is a new one
    await expect(byId(page, 'play-screen')).toBeVisible();
    expect(await currentHash(page)).toBe('#/play');

    await byId(page, 'back-button').click(); // then the Home button, and this time the player leaves
    await expect(byId(page, 'confirm-dialog')).toBeVisible();
    await byId(page, 'confirm-ok').click();
    await expect(byId(page, 'home-screen')).toBeVisible();
    expect(await currentHash(page)).toBe('#/home');

    await page.goBack(); // still one press: the history is as it would have been without the first question
    await expect(page).toHaveURL('about:blank');
  });

  test('a second round can be started and left the same way', async ({ page }) => {
    await startGame(page, uniqueName('Bk3'));
    await byId(page, 'back-button').click();
    await expect(byId(page, 'home-screen')).toBeVisible();

    await startRound(page);
    expect(await currentHash(page)).toBe('#/play');
    await byId(page, 'back-button').click();
    await expect(byId(page, 'home-screen')).toBeVisible();
    expect(await currentHash(page)).toBe('#/home');

    await page.goBack();
    await expect(page).toHaveURL('about:blank');
  });
});

// ===========================================================================
// 7. The hint sheet
// ===========================================================================

test('an answer revealed in the hint sheet is also spoken from inside the sheet', async ({ page }) => {
  await startGame(page, uniqueName('Hnt'));
  const status = byId(page, 'hint-status');
  await expect(status).toHaveAttribute('role', 'status');
  await expect(status).toHaveClass(/\bsr-only\b/);

  const parity = await revealHint(page, 'parity'); // leaves the sheet open
  await expect(status).toHaveText(`Hint: ${parity}.`);
  // It is inside the dialog: the page behind a modal dialog is out of reach of a screen reader.
  expect(await status.evaluate((node) => node.closest('dialog') !== null)).toBe(true);

  const prime = await revealHint(page, 'prime');
  await expect(status).toHaveText(`Hint: ${prime}.`);

  await closeHints(page);
});

// ===========================================================================
// 8. The welcome backdrop
// ===========================================================================

test.describe('the welcome backdrop', () => {
  // With reduced motion the backdrop is one still picture, so it can only change if it is painted again.
  test.use({ reducedMotion: 'reduce' });

  test('is painted again in the colours of the new theme when the theme is switched', async ({ page }) => {
    await page.goto('/');
    await expect(byId(page, 'welcome-screen')).toBeVisible();

    const colours = () =>
      page.evaluate(() => {
        const canvas = document.querySelector<HTMLCanvasElement>('.bg-canvas');
        const context = canvas?.getContext('2d');
        if (!canvas || !context) return null;
        const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
        let red = 0;
        let green = 0;
        let blue = 0;
        let weight = 0;
        for (let i = 0; i < data.length; i += 4) {
          const alpha = data[i + 3] ?? 0;
          red += (data[i] ?? 0) * alpha;
          green += (data[i + 1] ?? 0) * alpha;
          blue += (data[i + 2] ?? 0) * alpha;
          weight += alpha;
        }
        return weight === 0 ? null : { red: red / weight, green: green / weight, blue: blue / weight };
      });
    const apart = (a: { red: number; green: number; blue: number } | null, b: { red: number; green: number; blue: number } | null) =>
      a === null || b === null ? 0 : Math.max(Math.abs(a.red - b.red), Math.abs(a.green - b.green), Math.abs(a.blue - b.blue));

    const before = await colours();
    expect(before, 'something is painted on the backdrop').not.toBeNull();

    const toggle = byId(page, 'welcome-screen').getByTestId('theme-toggle');
    const themeBefore = await page.evaluate(() => document.documentElement.dataset.theme);
    await toggle.click();
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).not.toBe(themeBefore);

    // The glowing digits are drawn once with the colours of the theme, so the picture only follows the theme if
    // it is drawn again; a stale one would be the same as before.
    await expect.poll(async () => apart(before, await colours()), { message: 'the backdrop kept the colours of the old theme' }).toBeGreaterThan(8);

    await toggle.click();
    await expect.poll(async () => apart(before, await colours()), { message: 'the backdrop did not come back with the theme' }).toBeLessThan(2);
  });

  // The size observer reports once as soon as it starts watching, with the size the backdrop was made for. Laying
  // the numbers out again for that report changed the still picture a frame or two after it had appeared, so a
  // picture looked at twice in that moment (as the reduced-motion test does) could be two different ones.
  // The picture is read with toDataURL: in Edge, which paints canvases on the graphics card, the first
  // getImageData call is answered with one picture and every later call with a slightly different, steady one.
  test('is one picture from the moment it is added: nothing is laid out again in the frames after', async ({ page }) => {
    type Looks = { __looks: string[] };
    await page.addInitScript(() => {
      const looks: string[] = [];
      (window as unknown as Looks).__looks = looks;
      const look = () => {
        const canvas = document.querySelector<HTMLCanvasElement>('canvas.bg-canvas');
        if (!canvas) return;
        const picture = canvas.toDataURL();
        let hash = 2166136261;
        for (let index = 0; index < picture.length; index++) hash = Math.imul(hash ^ picture.charCodeAt(index), 16777619);
        looks.push(`${canvas.width}x${canvas.height}:${hash >>> 0}`);
      };
      new MutationObserver((_records, observer) => {
        if (!document.querySelector('canvas.bg-canvas')) return;
        observer.disconnect();
        look(); // the moment it is added
        let frames = 0;
        const next = () => {
          look();
          if (++frames < 12) requestAnimationFrame(next);
        };
        requestAnimationFrame(next);
      }).observe(document, { subtree: true, childList: true });
    });
    await page.goto('/');
    await expect(byId(page, 'welcome-screen')).toBeVisible();

    await expect.poll(() => page.evaluate(() => (window as unknown as Looks).__looks.length), { message: 'twelve frames were looked at' }).toBe(13);
    const looks = await page.evaluate(() => (window as unknown as Looks).__looks);
    expect(new Set(looks).size, `the picture changed after it was added: ${looks.join(' ')}`).toBe(1);
  });
});

// ===========================================================================
// 9. A server that no longer knows the player
// ===========================================================================

test('when the server no longer knows the player, the app signs out, says why and lets the name be entered again', async ({ page }) => {
  const name = uniqueName('Gone');
  await signIn(page, name);

  // As if the database had been replaced while this tab was open.
  await page.route('**/api/games', (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({
          status: 404,
          contentType: 'application/json',
          body: JSON.stringify({ accepted: false, sessionId: null, state: null, message: 'That player could not be found.', code: 'PLAYER_NOT_FOUND' }),
        })
      : route.fallback(),
  );
  await byId(page, 'play-button').click();

  await expect(byId(page, 'welcome-screen')).toBeVisible();
  expect(await currentHash(page)).toBe('#/');
  await expect(byId(page, 'banner')).toBeVisible();
  await expect(byId(page, 'banner')).toHaveAttribute('data-kind', 'info');
  await expect(byId(page, 'banner-text')).toHaveText('That player could not be found. Enter your name again.');
  await expect(byId(page, 'banner-retry')).toBeHidden(); // there is nothing to retry: the name has to be entered again

  // The name can be entered again (the server does know it) and a round starts.
  await page.unroute('**/api/games');
  await enterName(page, name);
  await byId(page, 'start-button').click();
  await skipCountdown(page);
  await startRound(page);
  await expect(lives(page)).toHaveText('5 lives left');
});
