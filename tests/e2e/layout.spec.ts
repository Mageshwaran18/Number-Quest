// Layout and responsive-design checks for the three-screen app (welcome, home, play).
//
// What this file protects:
//   * no screen or state ever scrolls sideways, at the five supported window sizes and at 320 px
//   * on phones, tablets and laptops the play screen fits the window height; on a laptop so does the end of a
//     round, and on every device the end-of-round buttons can always be reached
//   * the board is 6 columns x 5 rows on wide screens and 5 columns x 6 rows on phones, and everything a
//     finger has to hit is at least 44 x 44 px
//   * the hint sheet is a popover under the bulb on wide screens and a bottom sheet on phones
//   * the error banner floats: it never moves the board or the Guess button
//   * long, wide and stacked-mark (Thai, Vietnamese) names do not break the header, the greeting or the page
//   * the welcome card fits a laptop window and scrolls (is not cut off) in a short one
//   * recent games are paged, and the round log is a dialog that fits the window
//
// The tests set their own window size (page.setViewportSize), so the device the project emulates does not
// decide the size. They run on both projects: the touch project proves that nothing here depends on a mouse.
// "The window" below means documentElement.clientWidth/clientHeight (see pageMetrics), because a phone makes
// window.innerWidth grow to fit a page that is too wide, which would hide the very problem being looked for.
// The server uses a fixed secret of 14 and an in-memory database that every test of a run shares.

import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  byId,
  closeHints,
  enterName,
  guess,
  isDotnet,
  loseRound,
  logout,
  loss,
  openHints,
  revealHint,
  seedPlayer,
  select,
  signIn,
  skipCountdown,
  startGame,
  startRound,
  uniqueName,
  win,
  winRound,
  type SeedRound,
} from './helpers.js';

// ---------------------------------------------------------------------------------------------
// Window sizes
// ---------------------------------------------------------------------------------------------

interface Size {
  readonly width: number;
  readonly height: number;
}

const TINY_320: Size = { width: 320, height: 568 };
const PHONE_360: Size = { width: 360, height: 740 };
const PHONE_390: Size = { width: 390, height: 844 };
const TABLET_768: Size = { width: 768, height: 1024 };
const SMALL_LAPTOP_1280: Size = { width: 1280, height: 720 };
const LAPTOP_1366: Size = { width: 1366, height: 768 };
const DESKTOP_1920: Size = { width: 1920, height: 1080 };

/** The five sizes the project supports (the order is smallest to largest). */
const SIZES: readonly Size[] = [PHONE_360, PHONE_390, TABLET_768, LAPTOP_1366, DESKTOP_1920];
const PHONES: readonly Size[] = [PHONE_360, PHONE_390];

/** The stylesheet switches to its phone rules (bottom sheet, 5-column board, lighter header) below this width. */
const PHONE_BELOW = 560;

const label = (size: Size): string => `${size.width}x${size.height}`;

/** Every control a finger has to hit must be at least this many CSS pixels in both directions. */
const MIN_TARGET = 44;

/** Layout sizes are fractional; one pixel of rounding is allowed when comparing a page height to the window. */
const ROUNDING = 1;

/** Eight finished rounds: two pages of recent games, wins and losses, hints used. */
const HISTORY_ROUNDS: SeedRound[] = [
  win(),
  loss(),
  win(10),
  win(10, 20, { hint: 'parity' }),
  loss(),
  win(1),
  win(30, { hint: 'prime' }),
  loss(),
];

// ---------------------------------------------------------------------------------------------
// Measuring tools (all local to this file)
// ---------------------------------------------------------------------------------------------

interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const rightOf = (r: Rect): number => r.x + r.width;
const bottomOf = (r: Rect): number => r.y + r.height;
const overlaps = (a: Rect, b: Rect): boolean => a.x < rightOf(b) && rightOf(a) > b.x && a.y < bottomOf(b) && bottomOf(a) > b.y;
const round1 = (n: number): number => Math.round(n * 10) / 10;

/** The element's box in window coordinates. Throws when the element is not on screen. */
async function rectOf(target: Locator, what: string): Promise<Rect> {
  const found = await target.boundingBox();
  if (found === null) throw new Error(`${what} is not on screen`);
  return found;
}

/** The box of the one visible element with this test id, or null (a test id can be shared with a hidden twin). */
async function visibleRect(page: Page, id: string): Promise<Rect | null> {
  const visible = byId(page, id).filter({ visible: true });
  return (await visible.count()) === 0 ? null : visible.first().boundingBox();
}

async function rectsOf(page: Page, ids: readonly string[]): Promise<Record<string, Rect>> {
  const out: Record<string, Rect> = {};
  for (const id of ids) out[id] = await rectOf(byId(page, id), id);
  return out;
}

/**
 * The first of these test ids that is on screen right now. A plain `or()` stops with a "strict mode" error when two
 * of them are in the page at once (the empty name-error paragraph, for one, is always there but hidden).
 */
function shown(page: Page, ...ids: string[]): Locator {
  return ids
    .map((id) => byId(page, id))
    .reduce((all, one) => all.or(one))
    .filter({ visible: true })
    .first();
}

/**
 * Waits until every CSS animation and transition that has an end is over (entry slides, pops, flips, dialog
 * grow-ins), then two paint frames. Endless ones (the pulsing Play button, spinners) are ignored. Without this a
 * measurement could catch a box in the middle of a 220 ms slide.
 */
async function settle(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const running = () =>
      document.getAnimations().filter((animation) => {
        const end = Number(animation.effect?.getComputedTiming().endTime ?? 0);
        return Number.isFinite(end) && animation.playState === 'running';
      });
    const giveUp = performance.now() + 5000;
    while (running().length > 0 && performance.now() < giveUp) {
      await Promise.race([Promise.allSettled(running().map((animation) => animation.finished)), new Promise((resolve) => setTimeout(resolve, 300))]);
    }
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
}

/**
 * What these checks call "the window" is the page area a visitor sees: documentElement.clientWidth/clientHeight.
 * They are not window.innerWidth/innerHeight: on a phone (touch emulation) the browser makes those grow to fit a
 * page that is too wide (up to four times the real width), and the page would then pass its own width check.
 */
interface PageMetrics {
  readonly scrollWidth: number;
  readonly bodyScrollWidth: number;
  readonly scrollHeight: number;
  readonly windowWidth: number;
  readonly windowHeight: number;
  /** Visible controls and dialogs that stick out past the left or right edge of the window. */
  readonly offscreen: readonly string[];
}

async function pageMetrics(page: Page): Promise<PageMetrics> {
  return page.evaluate(() => {
    const doc = document.documentElement;
    const offscreen: string[] = [];
    const candidates = document.querySelectorAll('button, a[href], input, label.avatar-option, dialog[open], [data-testid="banner"]');
    for (const el of candidates) {
      if (el.closest('.sr-only, .skip-link') || el.getClientRects().length === 0) continue;
      if (getComputedStyle(el).visibility === 'hidden') continue;
      const box = el.getBoundingClientRect();
      if (box.left < -1 || box.right > doc.clientWidth + 1) {
        const id = el.getAttribute('data-testid') ?? el.getAttribute('class') ?? el.tagName.toLowerCase();
        offscreen.push(`${id} spans ${Math.round(box.left)} to ${Math.round(box.right)} in a ${doc.clientWidth}px window`);
      }
    }
    return {
      scrollWidth: doc.scrollWidth,
      bodyScrollWidth: document.body.scrollWidth,
      scrollHeight: doc.scrollHeight,
      windowWidth: doc.clientWidth,
      windowHeight: doc.clientHeight,
      offscreen,
    };
  });
}

/**
 * The page must not scroll sideways, and no control may be cut off at the left or right edge. Soft, so a run
 * through many states reports every state that is wrong instead of stopping at the first.
 */
async function expectNoSidewaysScroll(page: Page, where: string, { wait = true }: { wait?: boolean } = {}): Promise<void> {
  if (wait) await settle(page);
  const m = await pageMetrics(page);
  expect.soft(m.scrollWidth, `${where}: the page is ${m.scrollWidth}px wide in a ${m.windowWidth}px window`).toBeLessThanOrEqual(m.windowWidth);
  expect.soft(m.bodyScrollWidth, `${where}: the body is ${m.bodyScrollWidth}px wide in a ${m.windowWidth}px window`).toBeLessThanOrEqual(m.windowWidth);
  expect.soft(m.offscreen, `${where}: controls cut off at the window edge`).toEqual([]);
}

/** The whole page fits the window height, so nothing scrolls vertically. */
async function expectFitsHeight(page: Page, where: string): Promise<void> {
  await settle(page);
  const m = await pageMetrics(page);
  expect.soft(m.scrollHeight, `${where}: the page is ${m.scrollHeight}px tall in a ${m.windowHeight}px window`).toBeLessThanOrEqual(m.windowHeight + ROUNDING);
}

/** Runs `body` once per size, resizing the open page (the layout answers live), one report step per size. */
async function inEachSize(page: Page, sizes: readonly Size[], body: (size: Size) => Promise<void>): Promise<void> {
  for (const size of sizes) {
    await test.step(label(size), async () => {
      await page.setViewportSize(size);
      await settle(page);
      await body(size);
    });
  }
}

// ---- the board ----

interface TileBox {
  readonly value: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

async function tileBoxes(page: Page): Promise<{ tiles: TileBox[]; windowWidth: number }> {
  return page.evaluate(() => ({
    windowWidth: document.documentElement.clientWidth,
    tiles: Array.from(document.querySelectorAll<HTMLElement>('[data-testid="board"] [data-testid^="tile-"]')).map((el) => {
      const box = el.getBoundingClientRect();
      return { value: Number(el.dataset.value), x: box.left, y: box.top, width: box.width, height: box.height };
    }),
  }));
}

/** Groups positions that differ by a few pixels (a hovered tile lifts by 2 px) and returns one value per group. */
function clusters(values: readonly number[], tolerance = 4): number[] {
  const out: number[] = [];
  for (const value of [...values].sort((a, b) => a - b)) {
    const last = out[out.length - 1];
    if (last === undefined || value - last > tolerance) out.push(value);
  }
  return out;
}

/** Compares real tile positions: how many columns and rows, and that tile n sits where reading order says. */
async function expectBoardGrid(page: Page, columns: number, rows: number, where: string): Promise<void> {
  await settle(page);
  await page.mouse.move(0, 0); // a hovered tile lifts a little; keep the mouse away from the board
  const { tiles, windowWidth } = await tileBoxes(page);
  expect.soft(tiles, `${where}: the board has 30 tiles`).toHaveLength(30);
  const xs = clusters(tiles.map((t) => t.x));
  const ys = clusters(tiles.map((t) => t.y));
  expect.soft(xs.length, `${where}: number of columns (x positions ${xs.map(Math.round).join(', ')})`).toBe(columns);
  expect.soft(ys.length, `${where}: number of rows (y positions ${ys.map(Math.round).join(', ')})`).toBe(rows);

  const near = (list: readonly number[], value: number) => list.findIndex((candidate) => Math.abs(value - candidate) <= 4);
  const misplaced: string[] = [];
  for (const t of tiles) {
    const column = near(xs, t.x);
    const row = near(ys, t.y);
    const wantColumn = (t.value - 1) % columns;
    const wantRow = Math.floor((t.value - 1) / columns);
    if (column !== wantColumn || row !== wantRow) misplaced.push(`tile ${t.value} is in column ${column + 1}, row ${row + 1} (reading order says column ${wantColumn + 1}, row ${wantRow + 1})`);
    if (t.x < -0.5 || t.x + t.width > windowWidth + 0.5) misplaced.push(`tile ${t.value} sticks out of the window (${Math.round(t.x)} to ${Math.round(t.x + t.width)})`);
  }
  expect.soft(misplaced, `${where}: where the tiles are`).toEqual([]);

  const widths = tiles.map((t) => t.width);
  const heights = tiles.map((t) => t.height);
  expect.soft(Math.max(...widths) - Math.min(...widths), `${where}: tiles differ in width`).toBeLessThanOrEqual(1);
  expect.soft(Math.max(...heights) - Math.min(...heights), `${where}: tiles differ in height`).toBeLessThanOrEqual(1);
  // No two tiles overlap: neighbours in a row are at least one tile width apart, rows at least one tile height.
  const tileWidth = Math.min(...widths);
  const tileHeight = Math.min(...heights);
  const columnGaps = xs.slice(1).map((x, i) => x - (xs[i] ?? 0));
  const rowGaps = ys.slice(1).map((y, i) => y - (ys[i] ?? 0));
  expect.soft(Math.min(...columnGaps), `${where}: columns overlap`).toBeGreaterThanOrEqual(tileWidth - 0.5);
  expect.soft(Math.min(...rowGaps), `${where}: rows overlap`).toBeGreaterThanOrEqual(tileHeight - 0.5);
}

// ---- touch targets ----

/** Every visible control (button, link, field, avatar choice, tab stop) that is smaller than 44 x 44 px. */
async function undersizedControls(page: Page): Promise<string[]> {
  return page.evaluate((min) => {
    const small: string[] = [];
    const selector = 'button, a[href], input, select, textarea, summary, label.avatar-option, [role="button"], [tabindex]:not([tabindex="-1"])';
    for (const el of document.querySelectorAll<HTMLElement>(selector)) {
      if (el.closest('.sr-only, .skip-link') || el.getClientRects().length === 0) continue;
      if (getComputedStyle(el).visibility === 'hidden') continue;
      const box = el.getBoundingClientRect();
      if (box.width < min - 0.01 || box.height < min - 0.01) {
        const id = el.dataset.testid ?? el.getAttribute('class') ?? el.tagName.toLowerCase();
        small.push(`${id} is ${box.width.toFixed(1)}x${box.height.toFixed(1)}`);
      }
    }
    return small;
  }, MIN_TARGET);
}

/**
 * The named controls are on screen and at least 44 x 44 px (their real boxes), and so is every other control
 * the page shows at that moment.
 */
async function expectBigEnough(page: Page, where: string, ids: readonly string[]): Promise<void> {
  await settle(page);
  const problems: string[] = [];
  for (const id of ids) {
    const box = await visibleRect(page, id);
    if (box === null) problems.push(`${id} is not on screen`);
    else if (box.width < MIN_TARGET - 0.01 || box.height < MIN_TARGET - 0.01) problems.push(`${id} is ${round1(box.width)}x${round1(box.height)}`);
  }
  expect.soft(problems, `${where}: named controls below ${MIN_TARGET}x${MIN_TARGET}`).toEqual([]);
  expect.soft(await undersizedControls(page), `${where}: any control on screen below ${MIN_TARGET}x${MIN_TARGET}`).toEqual([]);
}

// ---- end of round ----

/** What sits on top of the button's centre or edges (so a tap would hit it instead), or null when nothing does. */
async function coveredBy(button: Locator): Promise<string | null> {
  return button.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const points: Array<[number, number]> = [
      [box.left + box.width / 2, box.top + box.height / 2],
      [box.left + box.width / 2, box.top + 4],
      [box.left + box.width / 2, box.bottom - 4],
      [box.left + 14, box.top + box.height / 2],
      [box.right - 14, box.top + box.height / 2],
    ];
    for (const [x, y] of points) {
      const hit = document.elementFromPoint(x, y);
      if (!hit || !el.contains(hit)) return hit ? `${hit.tagName.toLowerCase()}.${hit.getAttribute('class') ?? ''}` : 'nothing';
    }
    return null;
  });
}

/** Scrolls the button into view when needed, then checks it is shown in full and that nothing covers it. */
async function expectReachable(page: Page, id: string, where: string): Promise<void> {
  const button = byId(page, id);
  await button.scrollIntoViewIfNeeded();
  await expect.soft(button, `${where}: ${id} is visible`).toBeVisible();
  await expect.soft(button, `${where}: ${id} is inside the window`).toBeInViewport({ ratio: 1 });
  expect.soft(await coveredBy(button), `${where}: what covers ${id}`).toBeNull();
}

/** On a laptop the page does not scroll and the result panel, with both of its buttons, is on screen as it is. */
async function expectResultOnScreen(page: Page, where: string): Promise<void> {
  await expectFitsHeight(page, where);
  for (const id of ['result-panel', 'play-again-button', 'back-home-button']) {
    await expect.soft(byId(page, id), `${where}: ${id} is inside the window`).toBeInViewport({ ratio: 1 });
  }
  for (const id of ['play-again-button', 'back-home-button']) {
    expect.soft(await coveredBy(byId(page, id)), `${where}: what covers ${id}`).toBeNull();
  }
}

// ---- the header ----

/** The header holds together: nothing sticks out, nothing overlaps, it does not grow, and the whole name is kept. */
async function expectHeaderTidy(page: Page, size: Size, name: string, where: string): Promise<void> {
  await settle(page);
  const header = await rectOf(byId(page, 'app-header'), 'the header');
  const parts = ['logo', 'player-chip', 'theme-toggle', 'logout-button'] as const;
  const boxes = await Promise.all(parts.map((id) => rectOf(byId(page, id), id)));
  const problems: string[] = [];
  parts.forEach((id, index) => {
    const box = boxes[index];
    if (!box) return;
    if (box.x < -0.5 || rightOf(box) > size.width + 0.5) problems.push(`${id} sticks out of the window (${Math.round(box.x)} to ${Math.round(rightOf(box))})`);
    if (box.y < header.y - 0.5 || bottomOf(box) > bottomOf(header) + 0.5) problems.push(`${id} sticks out of the header`);
    const before = boxes[index - 1];
    if (before && rightOf(before) > box.x + 0.5) problems.push(`${parts[index - 1]} overlaps ${id}`);
  });
  if (header.height > 64) problems.push(`the header grew to ${round1(header.height)}px`);
  expect.soft(problems, `${where}: header`).toEqual([]);
  // The chip shortens a long name with an ellipsis; the page still holds all of it (and the tooltip has it).
  await expect.soft(byId(page, 'player-name'), `${where}: the whole name is kept in the page`).toHaveText(name);
  await expect.soft(byId(page, 'player-chip'), `${where}: the tooltip holds the whole name`).toHaveAttribute('title', name);
  await expectNoSidewaysScroll(page, where, { wait: false });
}

/** 20 characters of the widest Latin capital, with a short unique tail (names are unique per run). */
function wideLatinName(): string {
  return `${'W'.repeat(16)}${uniqueName('').slice(-4).toUpperCase()}`;
}

/** 20 full-width characters (each about as wide as the text is tall), with a short unique tail. */
function wideCjkName(): string {
  return `${'\u6F22\u5B57'.repeat(8)}${uniqueName('').slice(-4).toUpperCase()}`;
}

// ---------------------------------------------------------------------------------------------
// (a) Nothing scrolls sideways
// ---------------------------------------------------------------------------------------------

test.describe('sideways scrolling', () => {
  // The page hides sideways overflow with overflow-x on the body, so first prove the measurement is not blind. A
  // phone shows the problem least: when a page is too wide, the browser stretches window.innerWidth to fit it, so
  // only a measurement of the real window (clientWidth) can see a page that is just 40 px too wide.
  test('the sideways-scroll measurement really sees a page that is too wide', async ({ page }) => {
    await page.setViewportSize(PHONE_360);
    await page.goto('/');
    await expect(byId(page, 'welcome-screen')).toBeVisible();
    await settle(page);
    const before = await pageMetrics(page);
    expect(before.windowWidth, 'the window is as wide as the one that was asked for').toBe(PHONE_360.width);
    expect(before.scrollWidth).toBeLessThanOrEqual(before.windowWidth);
    expect(before.offscreen).toEqual([]);

    await page.evaluate(() => {
      const width = document.documentElement.clientWidth;
      const wide = document.createElement('div');
      wide.style.cssText = `position:absolute;left:0;top:0;width:${width + 40}px;height:1px`;
      const stray = document.createElement('button');
      stray.textContent = 'stray';
      stray.style.cssText = `position:absolute;top:0;left:${width + 20}px;width:60px;height:44px`;
      document.body.append(wide, stray);
    });
    const after = await pageMetrics(page);
    expect(after.windowWidth, 'the window itself did not grow').toBe(before.windowWidth);
    expect(after.scrollWidth, 'a page 40px too wide must show up in scrollWidth').toBeGreaterThan(after.windowWidth);
    expect(after.offscreen.length, 'a button past the right edge must be reported').toBe(1);
  });

  for (const size of SIZES) {
    // One journey per size: every screen and state the old page had (welcome, error, home, play, hints,
    // dialogs, banner, both results) plus the returning player's dashboard, with a soft check at each stop.
    test(`${label(size)}: no screen or state scrolls sideways`, async ({ page, request }) => {
      test.setTimeout(180_000);
      await page.setViewportSize(size);
      const returning = await seedPlayer(request, uniqueName('Hist'), HISTORY_ROUNDS);
      const name = uniqueName('Walk');
      const check = (where: string, wait = true) => expectNoSidewaysScroll(page, where, { wait });

      await test.step('welcome screen', async () => {
        await page.goto('/');
        await expect(byId(page, 'welcome-screen')).toBeVisible();
        await check('welcome');
      });

      await test.step('welcome screen with the longest validation message', async () => {
        await enterName(page, 'a!');
        await byId(page, 'start-button').click();
        await expect(byId(page, 'name-error')).toContainText('letters');
        await check('welcome with a validation error');
      });

      await test.step('3-2-1 countdown, then an empty home', async () => {
        await enterName(page, name);
        await byId(page, 'start-button').click();
        await expect(shown(page, 'countdown', 'home-screen')).toBeVisible();
        if (await byId(page, 'countdown').isVisible()) await check('countdown', false);
        await skipCountdown(page);
        await expect(byId(page, 'empty-state')).toBeVisible();
        await check('home, no games yet');
      });

      await test.step('play: the start, then clues of every kind', async () => {
        await startRound(page);
        await expect(byId(page, 'lives-text')).toHaveText('5 lives left');
        await check('play, at the start');
        await guess(page, 10);
        await guess(page, 20);
        await guess(page, 16); // within 3 of the number: the "Warm" chip shows
        await guess(page, 10); // a repeat: "Already tried!"
        await guess(page, 5); // contradicts an earlier clue: the longest message
        await select(page, 30); // a selected tile on the last row grows a little
        await check('play, with clues and a tile selected');
      });

      await test.step('hint sheet with every card flipped', async () => {
        await revealHint(page, 'parity');
        await revealHint(page, 'prime');
        await revealHint(page, 'divisibility');
        await check('hint sheet open');
        await closeHints(page);
      });

      await test.step('round log dialog', async () => {
        await byId(page, 'round-log-button').click();
        await expect(byId(page, 'event-log')).toBeVisible();
        await expect(byId(page, 'event-status')).toContainText('events recorded');
        await check('round log');
        await byId(page, 'event-close').click();
        await expect(byId(page, 'event-log')).toBeHidden();
      });

      await test.step('"Leave this round?" question', async () => {
        await byId(page, 'back-button').click();
        await expect(byId(page, 'confirm-dialog')).toBeVisible();
        await check('leave-round question');
        await byId(page, 'confirm-cancel').click();
        await expect(byId(page, 'confirm-dialog')).toHaveCount(0);
      });

      await test.step('error banner', async () => {
        await page.route('**/guesses', (route) => route.abort('failed'));
        await select(page, 12);
        await byId(page, 'guess-button').click();
        await expect(byId(page, 'banner')).toBeVisible();
        await check('error banner');
        await page.unroute('**/guesses');
        await byId(page, 'banner-dismiss').click();
        await expect(byId(page, 'banner')).toBeHidden();
      });

      await test.step('result: won', async () => {
        await winRound(page);
        await check('result, won');
      });

      await test.step('result: lost', async () => {
        await byId(page, 'play-again-button').click();
        await expect(byId(page, 'result-panel')).toHaveCount(0);
        await loseRound(page);
        await check('result, lost');
      });

      await test.step('home of a returning player, both pages of games', async () => {
        await logout(page);
        await signIn(page, returning.username, { open: false });
        await expect(byId(page, 'dashboard')).toBeVisible();
        await expect(byId(page, 'stat-games')).toHaveText('8');
        await check('home with history, first page');
        await byId(page, 'history-older').click();
        await expect(byId(page, 'history-page')).toHaveText('6\u20138 of 8');
        await check('home with history, second page');
      });
    });
  }
});

// ---------------------------------------------------------------------------------------------
// (g) 320 px wide
// ---------------------------------------------------------------------------------------------

test.describe('320 px wide windows', () => {
  test('320px: the welcome screen does not scroll sideways', async ({ page }) => {
    await page.setViewportSize(TINY_320);
    await page.goto('/');
    await expect(byId(page, 'welcome-screen')).toBeVisible();
    await expectNoSidewaysScroll(page, 'welcome');

    await enterName(page, 'a!');
    await byId(page, 'start-button').click();
    await expect(byId(page, 'name-error')).toBeVisible();
    await expectNoSidewaysScroll(page, 'welcome with a validation error');

    await enterName(page, wideLatinName());
    await expect(byId(page, 'name-error')).toBeHidden();
    await expectNoSidewaysScroll(page, 'welcome with the widest 20-letter name typed');
  });

  test('320px: the home screen does not scroll sideways, for a new and for a returning player', async ({ page, request }) => {
    test.setTimeout(120_000);
    const returning = await seedPlayer(request, uniqueName('Hist'), HISTORY_ROUNDS);
    await page.setViewportSize(TINY_320);
    await signIn(page, uniqueName('Tiny'));
    await expect(byId(page, 'empty-state')).toBeVisible();
    await expectNoSidewaysScroll(page, 'home, no games yet');

    await logout(page);
    await signIn(page, returning.username, { open: false });
    await expect(byId(page, 'stat-games')).toHaveText('8');
    await expectNoSidewaysScroll(page, 'home with history, first page');
    await byId(page, 'history-older').click();
    await expect(byId(page, 'history-page')).toHaveText('6\u20138 of 8');
    await expectNoSidewaysScroll(page, 'home with history, second page');
  });

  test('320px: the play screen does not scroll sideways, in any state', async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize(TINY_320);
    await startGame(page);
    await expectNoSidewaysScroll(page, 'play, at the start');
    for (const value of [10, 16, 10, 5]) await guess(page, value);
    await expectNoSidewaysScroll(page, 'play, with clues');

    await revealHint(page, 'divisibility');
    await expectNoSidewaysScroll(page, 'hint sheet');
    await closeHints(page);

    await byId(page, 'round-log-button').click();
    await expect(byId(page, 'event-log')).toBeVisible();
    await expectNoSidewaysScroll(page, 'round log');
    await byId(page, 'event-close').click();
    await expect(byId(page, 'event-log')).toBeHidden();

    await byId(page, 'back-button').click();
    await expect(byId(page, 'confirm-dialog')).toBeVisible();
    await expectNoSidewaysScroll(page, 'leave-round question');
    await byId(page, 'confirm-cancel').click();
    await expect(byId(page, 'confirm-dialog')).toHaveCount(0);

    await winRound(page);
    await expectNoSidewaysScroll(page, 'result, won');
  });
});

// ---------------------------------------------------------------------------------------------
// (b) The play screen on a phone, and the end of a round
// ---------------------------------------------------------------------------------------------

test.describe('the play screen height', () => {
  for (const size of PHONES) {
    // The board's tile height is worked out from the window height, so the whole screen fits. A missed clue
    // has the longest sentence in the answer card, so it is part of the walk.
    test(`${label(size)}: the play screen fits the window height at the start and after several guesses`, async ({ page }) => {
      test.setTimeout(120_000);
      await page.setViewportSize(size);
      await startGame(page);
      await expectFitsHeight(page, 'at the start');

      await guess(page, 10);
      await expectFitsHeight(page, 'after a guess that is too low');
      await guess(page, 20);
      await expectFitsHeight(page, 'after a guess that is too high');
      await guess(page, 10);
      await expect(byId(page, 'reaction-headline')).toHaveText('Already tried!');
      await expectFitsHeight(page, 'after a repeated guess ("Already tried!")');
      await guess(page, 5);
      if (!isDotnet) await expect(byId(page, 'reaction')).toHaveAttribute('data-kind', 'missed_clue');
      await expectFitsHeight(page, 'after a guess that contradicts an earlier clue (the longest answer)');
    });

    // A guess within 3 of the number adds a "Warm" chip to the answer card. It sits beside the headline, so the
    // card should not grow, but it is a state of its own and has to fit.
    test(`${label(size)}: the play screen still fits the window height when the Warm chip shows`, async ({ page }) => {
      await page.setViewportSize(size);
      await startGame(page);
      await guess(page, 16); // 2 away from the secret 14
      await expect(byId(page, 'warm-chip')).toBeVisible();
      await expectFitsHeight(page, 'after a guess within 3 of the number');
      await guess(page, 12); // warm from below as well
      await expect(byId(page, 'warm-chip')).toBeVisible();
      await expectFitsHeight(page, 'after a second close guess');
    });

    // "Try 15" sits beside "Your guess", so a suggestion must not add a row. It has to fit with the tallest
    // answer card, and with the Warm chip showing as well.
    test(`${label(size)}: the play screen still fits the window height when a suggestion shows`, async ({ page }) => {
      test.setTimeout(120_000);
      await page.setViewportSize(size);
      await startGame(page);
      await guess(page, 10);
      await guess(page, 5); // contradicts the guess of 10: the longest answer
      await openHints(page);
      await byId(page, 'suggest-button').click();
      await expect(byId(page, 'suggestion-chip')).toBeVisible();
      await closeHints(page);
      await expectFitsHeight(page, 'with a suggestion and the longest answer');
      await guess(page, 16); // 2 away from the secret 14
      await expect(byId(page, 'warm-chip')).toBeVisible();
      await openHints(page);
      await byId(page, 'suggest-button').click();
      await expect(byId(page, 'suggestion-chip')).toBeVisible();
      await closeHints(page);
      await expectFitsHeight(page, 'with a suggestion and the Warm chip');
    });

    // The board is what a thumb is aimed at, so it must not slide when the card changes: not for a longer
    // answer, a repeated guess, a clue that was missed, or the Warm chip.
    test(`${label(size)}: the card for the answer keeps its height from one guess to the next`, async ({ page }) => {
      test.setTimeout(120_000);
      await page.setViewportSize(size);
      await startGame(page);
      const boardTop = async () => Math.round((await byId(page, 'board').boundingBox())?.y ?? -1);
      await settle(page); // the screen slides in when it opens
      const atStart = await boardTop();
      for (const value of [10, 10, 5, 16]) {
        await guess(page, value);
        await settle(page);
        expect(await boardTop(), `the board moved after guessing ${value}`).toBe(atStart);
      }
      await expect(byId(page, 'warm-chip')).toBeVisible(); // the last guess, 16, was within 3 of the number
    });
  }

  // Tablets, laptops and desktops have room to spare, and the laptop layout puts the clues beside the board, so
  // the same states fit there too (the old page promised "no scrolling in any state").
  for (const size of [TABLET_768, SMALL_LAPTOP_1280, LAPTOP_1366, DESKTOP_1920]) {
    test(`${label(size)}: the play screen fits the window height at the start and after several guesses`, async ({ page }) => {
      test.setTimeout(120_000);
      await page.setViewportSize(size);
      await startGame(page);
      await expectFitsHeight(page, 'at the start');
      await guess(page, 10);
      await expectFitsHeight(page, 'after a guess that is too low');
      await guess(page, 20);
      await expectFitsHeight(page, 'after a guess that is too high');
      await guess(page, 16);
      await expect(byId(page, 'warm-chip')).toBeVisible();
      await expectFitsHeight(page, 'after a guess within 3 of the number (the "Warm" chip shows)');
      await guess(page, 10);
      await expect(byId(page, 'reaction-headline')).toHaveText('Already tried!');
      await expectFitsHeight(page, 'after a repeated guess ("Already tried!")');
      await guess(page, 5);
      if (!isDotnet) await expect(byId(page, 'reaction')).toHaveAttribute('data-kind', 'missed_clue');
      await expectFitsHeight(page, 'after a guess that contradicts an earlier clue (the longest answer)');
    });
  }

  // On a laptop the end of the round is part of the one-screen layout: the panel and both buttons are on screen
  // without any scrolling (a phone or tablet may scroll, as the test below allows).
  for (const size of [SMALL_LAPTOP_1280, LAPTOP_1366, DESKTOP_1920]) {
    test(`${label(size)}: the end-of-round panel and both buttons are on screen without scrolling`, async ({ page }) => {
      test.setTimeout(120_000);
      await page.setViewportSize(size);
      await startGame(page);
      await winRound(page);
      await expectResultOnScreen(page, 'won');

      await byId(page, 'play-again-button').click();
      await expect(byId(page, 'result-panel')).toHaveCount(0);
      await loseRound(page);
      await expectResultOnScreen(page, 'lost');
    });
  }

  // The Guess button is sticky on phones: when the window is too short for the whole screen, it stays in reach.
  test('on a short phone (320x568) the Guess button stays on screen while the page scrolls', async ({ page }) => {
    await page.setViewportSize(TINY_320);
    await startGame(page);
    await select(page, 12);
    const guessButton = byId(page, 'guess-button');
    await expect(guessButton).toBeInViewport({ ratio: 1 });
    await page.evaluate(() => window.scrollTo(0, 60));
    await expect(guessButton).toBeInViewport({ ratio: 1 });
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect(guessButton).toBeInViewport({ ratio: 1 });
    await guessButton.click();
    await expect(byId(page, 'lives-text')).toHaveText('4 lives left');
  });

  // The result panels may make the page scroll, but both buttons must always be reachable and uncovered.
  test('at every size the end-of-round buttons can be reached and nothing covers them', async ({ page }) => {
    test.setTimeout(150_000);
    await startGame(page);
    await winRound(page);
    await inEachSize(page, SIZES, async (size) => {
      for (const id of ['play-again-button', 'back-home-button']) await expectReachable(page, id, `won, ${label(size)}`);
    });

    await byId(page, 'play-again-button').click();
    await expect(byId(page, 'result-panel')).toHaveCount(0);
    await loseRound(page);
    await inEachSize(page, SIZES, async (size) => {
      for (const id of ['play-again-button', 'back-home-button']) await expectReachable(page, id, `lost, ${label(size)}`);
    });

    // Not only reachable on paper: the button really works from where the page left it.
    await byId(page, 'back-home-button').click();
    await expect(byId(page, 'home-screen')).toBeVisible();
  });
});

// ---------------------------------------------------------------------------------------------
// (c) The board and the size of everything a finger hits
// ---------------------------------------------------------------------------------------------

test.describe('the board', () => {
  test('on wide screens the board is 6 columns by 5 rows', async ({ page }) => {
    await startGame(page);
    // 560 is the narrowest window that gets the wide layout.
    const sizes: Size[] = [{ width: PHONE_BELOW, height: 900 }, TABLET_768, LAPTOP_1366, DESKTOP_1920];
    await inEachSize(page, sizes, (size) => expectBoardGrid(page, 6, 5, label(size)));
  });

  test('on phones the board is 5 columns by 6 rows', async ({ page }) => {
    await startGame(page);
    // 559 is the widest window that still gets the phone layout.
    const sizes: Size[] = [TINY_320, PHONE_360, PHONE_390, { width: PHONE_BELOW - 1, height: 900 }];
    await inEachSize(page, sizes, (size) => expectBoardGrid(page, 5, 6, label(size)));
  });

  test('laptops put the clues beside the board; tablets and phones stack everything in one column', async ({ page }) => {
    await startGame(page);
    await guess(page, 10);
    const ids = ['range-bar', 'reaction', 'display', 'board', 'guess-button'] as const;

    await inEachSize(page, [LAPTOP_1366, DESKTOP_1920], async (size) => {
      const r = await rectsOf(page, ids);
      const [range, reaction, display, board, guessButton] = ids.map((id) => r[id]!);
      const problems: string[] = [];
      for (const [id, box] of [['range-bar', range], ['reaction', reaction], ['display', display]] as const) {
        if (box && board && rightOf(box) > board.x) problems.push(`${id} is not to the left of the board`);
      }
      if (range && reaction && display && !(range.y < reaction.y && reaction.y < display.y)) problems.push('the clues are not stacked range, answer, number');
      if (board && guessButton && guessButton.y < bottomOf(board)) problems.push('the Guess button is not under the board');
      if (board && guessButton && (guessButton.x < board.x - 1 || rightOf(guessButton) > rightOf(board) + 1)) problems.push('the Guess button is not in the board column');
      expect.soft(problems, `${label(size)}: two-column layout`).toEqual([]);
    });

    await inEachSize(page, [TABLET_768, PHONE_390, PHONE_360], async (size) => {
      const r = await rectsOf(page, ids);
      const order = ids.map((id) => r[id]!);
      const problems: string[] = [];
      order.forEach((box, index) => {
        const above = order[index - 1];
        if (above && box.y < bottomOf(above) - 1) problems.push(`${ids[index]} is not below ${ids[index - 1]}`);
      });
      expect.soft(problems, `${label(size)}: one-column layout`).toEqual([]);
    });
  });
});

test.describe('touch targets', () => {
  test('welcome: the name field, avatars, theme button and Start button are at least 44x44', async ({ page }) => {
    await page.goto('/');
    await expect(byId(page, 'welcome-screen')).toBeVisible();
    const avatars = ['default', 'fox', 'owl', 'cat', 'bear', 'robot', 'alien', 'astronaut', 'dino'].map((id) => `avatar-${id}`);
    await inEachSize(page, SIZES, async (size) => {
      await expectBigEnough(page, `welcome, ${label(size)}`, ['name-input', 'start-button', ...avatars]);
      // The welcome screen has its own theme button; the header's twin is hidden.
      const toggle = await rectOf(byId(page, 'welcome-screen').getByTestId('theme-toggle'), 'the welcome theme button');
      expect.soft(Math.min(toggle.width, toggle.height), `welcome, ${label(size)}: theme button`).toBeGreaterThanOrEqual(MIN_TARGET);
    });
    await enterName(page, 'a!');
    await byId(page, 'start-button').click();
    await expect(byId(page, 'name-error')).toBeVisible();
    await inEachSize(page, SIZES, (size) => expectBigEnough(page, `welcome with an error, ${label(size)}`, ['name-input', 'start-button']));
  });

  test('home: the header buttons, Play and the pager buttons are at least 44x44', async ({ page, request }) => {
    test.setTimeout(120_000);
    const returning = await seedPlayer(request, uniqueName('Hist'), HISTORY_ROUNDS);
    await signIn(page, returning.username);
    await expect(byId(page, 'stat-games')).toHaveText('8');
    await inEachSize(page, SIZES, (size) =>
      expectBigEnough(page, `home, ${label(size)}`, ['logo', 'theme-toggle', 'logout-button', 'play-button', 'history-newer', 'history-older']),
    );

    // The "Try again" button of a failed history load shares the small-button style with the pager.
    await page.route('**/api/players/*/history', (route) => route.abort('failed'));
    await page.reload();
    await expect(byId(page, 'history-retry')).toBeVisible();
    await inEachSize(page, SIZES, (size) => expectBigEnough(page, `home with a failed history, ${label(size)}`, ['history-retry', 'play-button']));
  });

  test('play: every tile, Guess, Hint, Round log, Back and the header buttons are at least 44x44', async ({ page }) => {
    test.setTimeout(120_000);
    await startGame(page);
    const named = ['logo', 'theme-toggle', 'logout-button', 'back-button', 'round-log-button', 'hint-button', 'guess-button', 'tile-1', 'tile-5', 'tile-6', 'tile-30'];
    await inEachSize(page, SIZES, (size) => expectBigEnough(page, `play at the start, ${label(size)}`, named));

    await guess(page, 10);
    await guess(page, 16);
    await select(page, 12);
    await inEachSize(page, SIZES, (size) => expectBigEnough(page, `play with clues and a tile selected, ${label(size)}`, named));
  });

  test('dialogs: hint sheet, round log and leave-round question have big enough buttons', async ({ page, request }) => {
    test.setTimeout(150_000);
    await startGame(page);
    await guess(page, 10);
    // Ten log entries (start, a guess and eight refused ones) make the log run to two pages, so its pager shows.
    const sessionId = await page.evaluate(() => window.sessionStorage.getItem('numberQuest.sessionId'));
    expect(sessionId).not.toBeNull();
    for (let i = 0; i < 8; i++) await request.post(`/api/games/${sessionId}/guesses`, { data: { guess: 'x' } });

    await openHints(page);
    await inEachSize(page, SIZES, (size) =>
      expectBigEnough(page, `hint sheet, ${label(size)}`, ['hint-close', 'suggest-button', 'hint-card-parity', 'hint-card-prime', 'hint-card-divisibility']),
    );
    await closeHints(page);

    await byId(page, 'round-log-button').click();
    await expect(byId(page, 'event-status')).toHaveText('10 events recorded.');
    await inEachSize(page, SIZES, (size) =>
      expectBigEnough(page, `round log, ${label(size)}`, ['event-close', 'event-refresh', 'event-prev', 'event-next']),
    );
    await byId(page, 'event-close').click();
    await expect(byId(page, 'event-log')).toBeHidden();

    await byId(page, 'back-button').click();
    await expect(byId(page, 'confirm-dialog')).toBeVisible();
    await inEachSize(page, SIZES, (size) => expectBigEnough(page, `leave-round question, ${label(size)}`, ['confirm-ok', 'confirm-cancel']));
  });

  test('banner and result: Retry, Dismiss, Play again and Back to home are at least 44x44', async ({ page }) => {
    test.setTimeout(120_000);
    await startGame(page);
    await page.route('**/guesses', (route) => route.abort('failed'));
    await select(page, 12);
    await byId(page, 'guess-button').click();
    await expect(byId(page, 'banner-retry')).toBeVisible();
    await inEachSize(page, SIZES, (size) => expectBigEnough(page, `banner, ${label(size)}`, ['banner-retry', 'banner-dismiss']));
    await page.unroute('**/guesses');
    await byId(page, 'banner-dismiss').click();

    await winRound(page);
    await inEachSize(page, SIZES, (size) => expectBigEnough(page, `result, ${label(size)}`, ['play-again-button', 'back-home-button']));
  });
});

// ---------------------------------------------------------------------------------------------
// (d) The hint sheet: a popover on wide screens, a bottom sheet on phones
// ---------------------------------------------------------------------------------------------

test.describe('the hint sheet', () => {
  test('on wide screens the hint sheet is a popover that opens right under the bulb', async ({ page }) => {
    await startGame(page);
    // 560 is the narrowest window that still gets the popover.
    const sizes: Size[] = [{ width: PHONE_BELOW, height: 900 }, TABLET_768, LAPTOP_1366, DESKTOP_1920];
    await inEachSize(page, sizes, async (size) => {
      const bulb = await rectOf(byId(page, 'hint-button'), 'the hint button');
      await openHints(page);
      await settle(page);
      const sheet = await rectOf(byId(page, 'hint-sheet'), 'the hint sheet');
      const problems: string[] = [];
      if (sheet.width >= size.width) problems.push(`it is as wide as the window (${round1(sheet.width)}px)`);
      if (sheet.width > 440) problems.push(`it is wider than a popover (${round1(sheet.width)}px)`);
      if (Math.abs(rightOf(sheet) - rightOf(bulb)) > 2) problems.push(`its right edge (${round1(rightOf(sheet))}) is not under the bulb's (${round1(rightOf(bulb))})`);
      if (sheet.y < bottomOf(bulb) - 1 || sheet.y - bottomOf(bulb) > 24) problems.push(`it does not start right under the bulb (bulb bottom ${round1(bottomOf(bulb))}, sheet top ${round1(sheet.y)})`);
      if (bottomOf(sheet) >= size.height - 1) problems.push(`it reaches the bottom edge (${round1(bottomOf(sheet))} of ${size.height})`);
      if (sheet.x < 0 || rightOf(sheet) > size.width) problems.push('it sticks out of the window');
      expect.soft(problems, `${label(size)}: popover`).toEqual([]);
      await expect.soft(byId(page, 'hint-close'), `${label(size)}: the close button is visible`).toBeInViewport({ ratio: 1 });
      await closeHints(page);
    });
  });

  test('on phones the hint sheet is a bottom sheet: full width, touching the bottom edge', async ({ page }) => {
    await startGame(page);
    // 559 is the widest window that still gets the bottom sheet.
    const sizes: Size[] = [TINY_320, PHONE_360, PHONE_390, { width: PHONE_BELOW - 1, height: 900 }];
    await inEachSize(page, sizes, async (size) => {
      await openHints(page);
      await settle(page);
      const sheet = await rectOf(byId(page, 'hint-sheet'), 'the hint sheet');
      const problems: string[] = [];
      if (Math.abs(sheet.x) > 1) problems.push(`it does not start at the left edge (x ${round1(sheet.x)})`);
      if (Math.abs(sheet.width - size.width) > 1) problems.push(`it is not full width (${round1(sheet.width)}px of ${size.width})`);
      if (Math.abs(bottomOf(sheet) - size.height) > 1) problems.push(`it does not touch the bottom edge (bottom ${round1(bottomOf(sheet))} of ${size.height})`);
      if (sheet.y <= 0) problems.push('it fills the whole window height');
      expect.soft(problems, `${label(size)}: bottom sheet`).toEqual([]);
      await expect.soft(byId(page, 'hint-close'), `${label(size)}: the close button is visible`).toBeInViewport({ ratio: 1 });
      await closeHints(page);
    });
  });
});

// ---------------------------------------------------------------------------------------------
// (e) The error banner floats
// ---------------------------------------------------------------------------------------------

test.describe('the error banner', () => {
  for (const size of [PHONE_360, LAPTOP_1366]) {
    test(`${label(size)}: an error banner floats over the page and moves nothing`, async ({ page }) => {
      await page.setViewportSize(size);
      await startGame(page);
      await guess(page, 10); // real words in the answer card
      await select(page, 12);
      await page.mouse.move(0, 0);
      await settle(page);
      const parts = ['app-header', 'play-screen', 'range-bar', 'reaction', 'display', 'board', 'guess-button', 'tile-1', 'tile-30'];
      const before = await rectsOf(page, parts);
      const pageBefore = await pageMetrics(page);

      // The next guess cannot reach the server, so the page shows its banner.
      await page.route('**/guesses', (route) => route.abort('failed'));
      await byId(page, 'guess-button').click();
      await expect(byId(page, 'banner')).toBeVisible();
      await expect(byId(page, 'banner-text')).toContainText('Could not reach the game server');
      // The pointer is still on the Guess button, and a hovered button lifts by a pixel. Take it away first, so the
      // comparison sees the banner's effect and nothing else.
      await page.mouse.move(0, 0);
      await settle(page);

      expect(await rectsOf(page, parts), 'nothing on the play screen moved when the banner appeared').toEqual(before);
      expect((await pageMetrics(page)).scrollHeight, 'the page did not grow').toBe(pageBefore.scrollHeight);
      const banner = await rectOf(byId(page, 'banner'), 'the banner');
      expect(await byId(page, 'banner').evaluate((el) => getComputedStyle(el).position), 'the banner is taken out of the layout').toBe('fixed');
      const header = before['app-header']!;
      expect(banner.x, 'the banner starts inside the window').toBeGreaterThanOrEqual(0);
      expect(rightOf(banner), 'the banner ends inside the window').toBeLessThanOrEqual(size.width);
      expect(banner.y, 'the banner sits under the header').toBeGreaterThanOrEqual(bottomOf(header) - 1);
      expect(overlaps(banner, before['play-screen']!), 'the banner lies over the play screen').toBe(true);
      expect(overlaps(banner, before['guess-button']!), 'the banner does not cover the Guess button').toBe(false);

      await page.unroute('**/guesses');
      await byId(page, 'banner-dismiss').click();
      await expect(byId(page, 'banner')).toBeHidden();
      await page.mouse.move(0, 0);
      await settle(page);
      expect(await rectsOf(page, parts), 'nothing moved when the banner went away').toEqual(before);
    });
  }
});

// ---------------------------------------------------------------------------------------------
// The header
// ---------------------------------------------------------------------------------------------

test.describe('the header', () => {
  // Phones have no room for the words, so the header shows only the logo there. The link is still named for a
  // screen reader and still leads home at every size.
  test('the words "Number Quest" show from 560 px up; phones show only the logo', async ({ page }) => {
    test.setTimeout(90_000);
    const name = await signIn(page, uniqueName('Brand'));
    const logo = byId(page, 'logo');
    const words = logo.getByText('Number Quest', { exact: true });
    const sizes: Size[] = [TINY_320, PHONE_360, PHONE_390, { width: PHONE_BELOW - 1, height: 900 }, { width: PHONE_BELOW, height: 900 }, TABLET_768, LAPTOP_1366, DESKTOP_1920];
    await inEachSize(page, sizes, async (size) => {
      const where = label(size);
      const wide = size.width >= PHONE_BELOW;
      await expect.soft(logo, `${where}: the logo link keeps its name`).toHaveAccessibleName('Number Quest, go to home');
      await expect.soft(logo, `${where}: the logo link leads home`).toHaveAttribute('href', '#/home');
      if (wide) await expect.soft(words, `${where}: the words are shown`).toBeVisible();
      else await expect.soft(words, `${where}: only the logo is shown`).toBeHidden();
      const box = await rectOf(logo, 'the logo link');
      expect.soft(box.height, `${where}: the logo link is tall enough to tap`).toBeGreaterThanOrEqual(MIN_TARGET);
      expect.soft(box.width, `${where}: the logo link is wide enough to tap`).toBeGreaterThanOrEqual(MIN_TARGET);
      if (wide) expect.soft(box.width, `${where}: the logo link holds the words as well`).toBeGreaterThan(100);
      await expectHeaderTidy(page, size, name, `home, ${where}`);
    });
  });
});

// ---------------------------------------------------------------------------------------------
// (f) Long, wide and stacked-mark names
// ---------------------------------------------------------------------------------------------

test.describe('names', () => {
  const NAME_SIZES: readonly Size[] = [TINY_320, PHONE_360, PHONE_390, TABLET_768, LAPTOP_1366];

  test('wide names of 20 characters (wide Latin capitals, then full-width characters) keep the header and greeting tidy', async ({ page }) => {
    test.setTimeout(150_000);
    for (const [kind, name] of [['wide Latin letters', wideLatinName()], ['full-width characters', wideCjkName()]] as const) {
      expect([...name], `${kind} name has 20 characters`).toHaveLength(20);
      await page.setViewportSize(PHONE_360);
      if (kind === 'wide Latin letters') await signIn(page, name);
      else {
        await logout(page);
        await signIn(page, name, { open: false });
      }
      await expect(byId(page, 'home-greeting')).toContainText(name);
      await inEachSize(page, NAME_SIZES, async (size) => {
        await expectHeaderTidy(page, size, name, `home, ${kind}, ${label(size)}`);
        const greeting = await byId(page, 'home-greeting').evaluate((el) => ({ left: el.getBoundingClientRect().left, right: el.getBoundingClientRect().right, overflow: el.scrollWidth - el.clientWidth }));
        expect.soft(greeting.left, `home, ${kind}, ${label(size)}: greeting starts inside the window`).toBeGreaterThanOrEqual(0);
        expect.soft(greeting.right, `home, ${kind}, ${label(size)}: greeting ends inside the window`).toBeLessThanOrEqual(size.width);
        expect.soft(greeting.overflow, `home, ${kind}, ${label(size)}: the greeting text overflows its box`).toBeLessThanOrEqual(1);
      });

      await startRound(page);
      await inEachSize(page, NAME_SIZES, (size) => expectHeaderTidy(page, size, name, `play, ${kind}, ${label(size)}`));
      await byId(page, 'back-button').click();
      await expect(byId(page, 'home-screen')).toBeVisible();
    }
  });

  // From 560 px the header also shows the words "Number Quest". Next to a very wide name there is hardly room for
  // both, and the words must not wrap onto a second line: that would make the header taller than the sticky
  // offsets and every other screen expect.
  test('560 to 600 px wide: a 20-letter wide name does not make the header taller (the words stay on one line)', async ({ page }) => {
    test.setTimeout(90_000);
    const name = await signIn(page, wideLatinName());
    const sizes: Size[] = [{ width: PHONE_BELOW, height: 900 }, { width: 600, height: 900 }];
    await inEachSize(page, sizes, async (size) => {
      await expectHeaderTidy(page, size, name, `home, wide letters, ${label(size)}`);
      const logo = await rectOf(byId(page, 'logo'), 'the logo link');
      expect.soft(logo.height, `${label(size)}: the logo link is ${round1(logo.height)}px tall, so the words wrap onto a second line`).toBeLessThanOrEqual(MIN_TARGET + ROUNDING);
    });
  });

  // Names may hold letters and digits from any script together with their combining marks. Thai and Vietnamese
  // stack marks above and below the letters, which makes the glyphs taller than a line of Latin text, so the header is
  // measured with them as well. What is measured is the boxes: the header must not grow and no part may stick out; a
  // mark cut off inside the name chip would not show in them. (An emoji name cannot be tried: the rules refuse it,
  // which the unit tests check.)
  test('names with stacked marks (Thai, Vietnamese) keep the header tidy', async ({ page }) => {
    test.setTimeout(120_000);
    const tail = () => uniqueName('').slice(-4).toUpperCase();
    const names = [
      ['Thai', `\u0E17\u0E35\u0E48\u0E23\u0E31\u0E01\u0E1C\u0E39\u0E49${tail()}`], // a tone mark over a vowel mark, a vowel mark under a letter with a tone mark over it
      ['Vietnamese', `Nguy\u1EC5n H\u1EB1ng${tail()}`],
    ] as const;
    for (const [kind, name] of names) {
      expect([...name].length, `the ${kind} name is within 20 characters`).toBeLessThanOrEqual(20);
      await page.setViewportSize(PHONE_360);
      if (kind === 'Thai') await signIn(page, name);
      else {
        await logout(page);
        await signIn(page, name, { open: false });
      }
      await inEachSize(page, NAME_SIZES, (size) => expectHeaderTidy(page, size, name, `home, ${kind} name, ${label(size)}`));
      await startRound(page);
      await inEachSize(page, NAME_SIZES, (size) => expectHeaderTidy(page, size, name, `play, ${kind} name, ${label(size)}`));
      await byId(page, 'back-button').click();
      await expect(byId(page, 'home-screen')).toBeVisible();
    }
  });

  // The 3-2-1 screen greets the player by name. A 20-letter wide name is one long word with no place to wrap.
  test('the 3-2-1 greeting for a 20-letter wide name stays inside the window', async ({ page }) => {
    test.setTimeout(120_000);
    for (const size of [TINY_320, PHONE_360, PHONE_390, TABLET_768]) {
      await test.step(label(size), async () => {
        await page.setViewportSize(size);
        await page.goto('/');
        await expect(byId(page, 'welcome-screen')).toBeVisible();
        await enterName(page, wideLatinName());
        await byId(page, 'start-button').click();
        await expect(byId(page, 'countdown')).toBeVisible();
        const text = await byId(page, 'countdown-greeting').evaluate((el) => {
          const range = document.createRange();
          range.selectNodeContents(el);
          const box = range.getBoundingClientRect();
          return { left: box.left, right: box.right };
        });
        expect.soft(text.left, `${label(size)}: the greeting starts inside the window`).toBeGreaterThanOrEqual(0);
        expect.soft(text.right, `${label(size)}: the greeting ends inside the window (it runs to ${Math.round(text.right)})`).toBeLessThanOrEqual(size.width);
        await skipCountdown(page);
      });
    }
  });
});

// ---------------------------------------------------------------------------------------------
// (h) The welcome card
// ---------------------------------------------------------------------------------------------

test.describe('the welcome card', () => {
  const welcomeCard = (page: Page): Locator => byId(page, 'welcome-form').locator('xpath=..');

  test('the welcome card fits the window height at 1366x768', async ({ page }) => {
    await page.setViewportSize(LAPTOP_1366);
    await page.goto('/');
    await expect(byId(page, 'welcome-screen')).toBeVisible();
    await settle(page);
    const card = await rectOf(welcomeCard(page), 'the welcome card');
    expect(card.y, 'the card starts inside the window').toBeGreaterThanOrEqual(0);
    expect(bottomOf(card), 'the card ends inside the window').toBeLessThanOrEqual(LAPTOP_1366.height);
    // Everything a new player needs is on screen without scrolling.
    await expect(byId(page, 'welcome-screen').getByRole('heading', { level: 1 })).toBeInViewport({ ratio: 1 });
    for (const id of ['name-input', 'avatar-default', 'avatar-dino', 'start-button']) await expect(byId(page, id)).toBeInViewport({ ratio: 1 });
  });

  test('the welcome page needs no scrolling at 1366x768', async ({ page }) => {
    await page.setViewportSize(LAPTOP_1366);
    await page.goto('/');
    await expect(byId(page, 'welcome-screen')).toBeVisible();
    await expectFitsHeight(page, 'welcome at 1366x768');
  });

  test('in a short window (360x500) the welcome card scrolls instead of being cut off', async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 360, height: 500 });
    await page.goto('/');
    await expect(byId(page, 'welcome-screen')).toBeVisible();
    await settle(page);
    const m = await pageMetrics(page);
    expect(m.scrollHeight, 'the card is taller than the window, so the page has to scroll').toBeGreaterThan(m.windowHeight);
    const welcome = byId(page, 'welcome-screen');
    const hiddenBelow = await welcome.evaluate((el) => el.scrollHeight - el.clientHeight);
    expect(hiddenBelow, 'the welcome area grows with the card, so nothing is clipped inside it').toBeLessThanOrEqual(1);

    // The top of the card is reachable...
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(welcome.getByRole('heading', { level: 1 })).toBeInViewport({ ratio: 1 });
    await expect(byId(page, 'name-input')).toBeInViewport({ ratio: 1 });
    // ...and so is the bottom of it.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect(byId(page, 'start-button')).toBeInViewport({ ratio: 1 });
    const card = await rectOf(welcomeCard(page), 'the welcome card');
    expect(bottomOf(card), 'the card ends inside the window once scrolled to the bottom').toBeLessThanOrEqual(500);

    // Reachable in practice: pick the last buddy down there and start. (The radio input sits right on top of its
    // picture, so that is what a finger lands on; clicking the label would wait for a hit that never comes.)
    await byId(page, 'avatar-dino').check();
    await expect(byId(page, 'avatar-dino')).toBeChecked();
    await enterName(page, uniqueName('Short'));
    await byId(page, 'start-button').click();
    await skipCountdown(page);
    await expect(byId(page, 'home-screen')).toBeVisible();
  });

  // When the card is taller than the window it starts at the top of the page, where the theme button lives.
  for (const size of [{ width: 360, height: 500 }, { width: 360, height: 640 }]) {
    test(`in a short window (${label(size)}) the theme button does not sit on top of the welcome title`, async ({ page }) => {
      await page.setViewportSize(size);
      await page.goto('/');
      await expect(byId(page, 'welcome-screen')).toBeVisible();
      await settle(page);
      await page.evaluate(() => window.scrollTo(0, 0));
      const toggle = await rectOf(byId(page, 'welcome-screen').getByTestId('theme-toggle'), 'the theme button');
      const title = await rectOf(byId(page, 'welcome-screen').getByRole('heading', { level: 1 }), 'the title');
      expect(overlaps(toggle, title), `the theme button (${Math.round(toggle.x)}..${Math.round(rightOf(toggle))}, ${Math.round(toggle.y)}..${Math.round(bottomOf(toggle))}) covers the title (${Math.round(title.x)}..${Math.round(rightOf(title))}, ${Math.round(title.y)}..${Math.round(bottomOf(title))})`).toBe(false);
    });
  }
});

// ---------------------------------------------------------------------------------------------
// Recent games and the round log
// ---------------------------------------------------------------------------------------------

test.describe('recent games and the round log', () => {
  /**
   * The y of an element measured from the top of the document, so scrolling does not change it. It waits for the
   * entry animations first: a section that is still sliding into place is a few pixels off its final position.
   */
  const documentTop = async (page: Page, id: string): Promise<number> => {
    await settle(page);
    return byId(page, id).evaluate((el) => el.getBoundingClientRect().top + window.scrollY);
  };

  test('recent games are paged five to a page and paging never breaks the layout', async ({ page, request }) => {
    test.setTimeout(150_000);
    const nine: SeedRound[] = Array.from({ length: 9 }, (_, i) => (i % 2 === 0 ? win() : loss()));
    const player = await seedPlayer(request, uniqueName('Pg'), nine);
    await page.setViewportSize(LAPTOP_1366);
    await signIn(page, player.username);
    await expect(byId(page, 'dashboard')).toBeVisible();
    await expect(byId(page, 'stat-games')).toHaveText('9');

    const rows = byId(page, 'game-row');
    const status = byId(page, 'history-page');
    const newer = byId(page, 'history-newer');
    const older = byId(page, 'history-older');

    // The pager is one tidy row (Newer, the page text, Older), inside the window, and the rows are not cut off.
    const expectPageTidy = async (where: string, size: Size) => {
      await settle(page);
      const [n, s, o] = [await rectOf(newer, 'Newer'), await rectOf(status, 'the page text'), await rectOf(older, 'Older')];
      const problems: string[] = [];
      if (!(rightOf(n) <= s.x + 1 && rightOf(s) <= o.x + 1)) problems.push('the pager is not Newer, page text, Older from left to right');
      if (Math.abs(n.y - o.y) > 4) problems.push('the pager buttons are not on one row');
      if (n.x < 0 || rightOf(o) > size.width) problems.push('the pager sticks out of the window');
      expect.soft(problems, `${where}: pager`).toEqual([]);
      const cutOff = await rows.evaluateAll((els) => els.filter((el) => el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().right > document.documentElement.clientWidth).length);
      expect.soft(cutOff, `${where}: rows that are cut off`).toBe(0);
      await expectNoSidewaysScroll(page, where, { wait: false });
    };

    for (const size of [LAPTOP_1366, PHONE_360]) {
      await test.step(label(size), async () => {
        await page.setViewportSize(size);
        await expect(rows).toHaveCount(5);
        await expect(status).toHaveText('1\u20135 of 9');
        await expect(newer).toBeDisabled();
        await expect(older).toBeEnabled();
        const listTop = await documentTop(page, 'recent-section');
        await expectPageTidy(`first page, ${label(size)}`, size);

        await older.click();
        await expect(status).toHaveText('6\u20139 of 9');
        await expect(rows).toHaveCount(4); // 5 + 4: every one of the nine games appears exactly once
        await expect(older).toBeDisabled();
        await expect(newer).toBeEnabled();
        expect(await documentTop(page, 'recent-section'), 'the list does not jump when the page changes').toBeCloseTo(listTop, 0);
        await expectPageTidy(`last page, ${label(size)}`, size);

        await newer.click();
        await expect(status).toHaveText('1\u20135 of 9');
        await expect(rows).toHaveCount(5);
      });
    }
  });

  test('the round log opens in a dialog with pages, fits the window, and closes with Escape', async ({ page, request }) => {
    test.setTimeout(120_000);
    await startGame(page);
    await guess(page, 10);
    // 1 start + 1 guess + 8 refused guesses = 10 events, more than the 8 that fit on a page.
    const sessionId = await page.evaluate(() => window.sessionStorage.getItem('numberQuest.sessionId'));
    expect(sessionId).not.toBeNull();
    for (let i = 0; i < 8; i++) await request.post(`/api/games/${sessionId}/guesses`, { data: { guess: 'x' } });

    await byId(page, 'round-log-button').click();
    const dialog = byId(page, 'event-log');
    const items = byId(page, 'event-list').locator('li');
    await expect(dialog).toBeVisible();
    await expect(byId(page, 'event-status')).toHaveText('10 events recorded.');
    // It opens on the newest page.
    await expect(byId(page, 'event-page')).toHaveText('Page 2 of 2');
    await expect(items).toHaveCount(2);
    await expect(byId(page, 'event-next')).toBeDisabled();

    const expectDialogFits = async (size: Size, where: string) => {
      await settle(page);
      const box = await rectOf(dialog, 'the round log');
      const problems: string[] = [];
      if (box.x < 0 || rightOf(box) > size.width) problems.push(`it sticks out sideways (${Math.round(box.x)} to ${Math.round(rightOf(box))} of ${size.width})`);
      if (box.y < 0 || bottomOf(box) > size.height) problems.push(`it sticks out at the top or bottom (${Math.round(box.y)} to ${Math.round(bottomOf(box))} of ${size.height})`);
      expect.soft(problems, `${where}: dialog box`).toEqual([]);
      const wide = await dialog.evaluate((el) => el.scrollWidth - el.clientWidth);
      expect.soft(wide, `${where}: the dialog's content is wider than the dialog`).toBeLessThanOrEqual(1);
      await expectNoSidewaysScroll(page, where, { wait: false });
    };
    await inEachSize(page, [PHONE_360, LAPTOP_1366], (size) => expectDialogFits(size, `round log, newest page, ${label(size)}`));

    await byId(page, 'event-prev').click();
    await expect(byId(page, 'event-page')).toHaveText('Page 1 of 2');
    await expect(items).toHaveCount(8);
    await expect(items.first()).toContainText('#1 start');
    // A full page of eight entries is the tallest the dialog gets.
    await inEachSize(page, [PHONE_360, LAPTOP_1366], (size) => expectDialogFits(size, `round log, full page, ${label(size)}`));

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });
});
