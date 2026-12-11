// The three-panel, no-scrolling layout from the layout brief (docs/ui-design.md).
// These tests set their own viewport sizes, so they run once (desktop project).
// The server uses a fixed secret of 14 and an in-memory database.

import { type APIRequestContext, expect, type Page, test } from '@playwright/test';

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'sets its own viewports, so one project is enough');
});

const SIZES = [
  { width: 1920, height: 1080 },
  { width: 1366, height: 768 },
  { width: 1280, height: 720 },
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
];

let counter = 0;
const uniqueName = (prefix: string) => `${prefix}${Date.now().toString(36)}${++counter}`.slice(0, 20);

/** Gives a player finished games through the API (alternating win and loss), for history paging. */
async function seed(request: APIRequestContext, username: string, games: number) {
  const { player } = await (await request.post('/api/players', { data: { username } })).json();
  for (let i = 0; i < games; i++) {
    const { sessionId } = await (await request.post('/api/games', { data: { playerId: player.id } })).json();
    for (const guess of i % 2 === 0 ? ['14'] : ['1', '2', '3', '4', '5']) {
      await request.post(`/api/games/${sessionId}/guesses`, { data: { guess } });
    }
  }
}

/** Everything the brief forbids: page scroll, panel overflow, and any element that scrolls. */
async function layoutProblems(page: Page): Promise<string[]> {
  await page.waitForTimeout(250); // entry animations are at most 220 ms
  return page.evaluate(() => {
    const problems: string[] = [];
    const doc = document.documentElement;
    if (doc.scrollHeight > window.innerHeight + 1) problems.push(`page scrolls vertically (${doc.scrollHeight}px > ${window.innerHeight}px)`);
    if (doc.scrollWidth > window.innerWidth + 1) problems.push('page scrolls horizontally');
    const shown = (el: Element) => el.getClientRects().length > 0;
    for (const panel of document.querySelectorAll<HTMLElement>('.panel')) {
      if (!shown(panel)) continue;
      if (panel.scrollHeight > panel.clientHeight + 1) problems.push(`#${panel.id} overflows by ${panel.scrollHeight - panel.clientHeight}px`);
      if (panel.scrollWidth > panel.clientWidth + 1) problems.push(`#${panel.id} overflows sideways`);
    }
    for (const el of document.querySelectorAll<HTMLElement>('body *')) {
      if (!shown(el)) continue;
      const style = getComputedStyle(el);
      if (/(auto|scroll)/.test(style.overflowY + style.overflowX) && (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1)) {
        problems.push(`scroll container ${el.tagName}#${el.id}`);
      }
    }
    return problems;
  });
}

const tabbed = (width: number) => width <= 700;

async function expectFits(page: Page, width: number) {
  if (!tabbed(width)) {
    expect(await layoutProblems(page)).toEqual([]);
    return;
  }
  for (const name of ['Play', 'Hints', 'History'] as const) {
    await page.getByRole('tab', { name }).click();
    expect(await layoutProblems(page), `${name} tab`).toEqual([]);
  }
  await page.getByRole('tab', { name: 'Play' }).click();
}

for (const size of SIZES) {
  test(`${size.width}×${size.height}: every game state fits without scrolling`, async ({ page, request }) => {
    await page.setViewportSize(size);
    const name = uniqueName(`L${size.width}`);
    await seed(request, name, 7);
    const play = () => (tabbed(size.width) ? page.getByRole('tab', { name: 'Play' }).click() : Promise.resolve());
    const hints = () => (tabbed(size.width) ? page.getByRole('tab', { name: 'Hints' }).click() : Promise.resolve());
    const guess = async (value: string) => {
      await play();
      await page.getByLabel('Your guess (1–30)').fill(value);
      await page.getByLabel('Your guess (1–30)').press('Enter');
    };

    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Start Game' })).toBeVisible();
    await expectFits(page, size.width);

    await page.getByLabel('Your name').fill(name);
    await page.getByRole('button', { name: 'Start Game' }).click();
    await expect(page.locator('#attempts')).toHaveText('5');
    for (const value of ['10', '16', '12', '13']) await guess(value);
    for (const hint of ['Even or odd', 'Prime check', 'Divisibility']) {
      await hints();
      await page.getByRole('button', { name: hint }).click();
    }
    await expect(page.locator('#hints-left')).toHaveText('0');
    await guess('16'); // rejected, so the notice under the input is showing too
    await expect(page.locator('#notice')).toContainText('already guessed');
    await expectFits(page, size.width);

    await guess('14');
    await expect(page.getByRole('heading', { name: 'You Won' })).toBeVisible();
    await expect(page.locator('#stat-played')).toHaveText('8');
    await expectFits(page, size.width);

    await page.getByRole('button', { name: 'Play Again' }).click();
    await page.getByLabel('Your name').fill(name);
    await page.getByRole('button', { name: 'Start Game' }).click();
    await expect(page.locator('#attempts')).toHaveText('5');
    for (const value of ['1', '30', '2', '29', '13']) await guess(value);
    await expect(page.getByRole('heading', { name: 'Game Over' })).toBeVisible();
    await expectFits(page, size.width);
  });
}

test('wide screens follow the drawing: play on the left, hints above history on the right', async ({ page }) => {
  for (const size of SIZES.filter((s) => !tabbed(s.width))) {
    await page.setViewportSize(size);
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Start Game' })).toBeVisible();
    await expect(page.getByRole('tablist')).toBeHidden();
    await page.waitForTimeout(250); // let the 220 ms entry slide finish before measuring
    const box = async (id: string) => (await page.locator(`#${id}`).boundingBox())!;
    const header = (await page.locator('.site-header').boundingBox())!;
    const play = await box('panel-play');
    const hints = await box('panel-hints');
    const history = await box('panel-history');
    expect(play.y).toBeGreaterThanOrEqual(header.y + header.height);
    expect(play.x + play.width).toBeLessThanOrEqual(hints.x);
    expect(hints.x).toBeCloseTo(history.x, 0);
    expect(hints.y + hints.height).toBeLessThanOrEqual(history.y);
    expect(play.y).toBeCloseTo(hints.y, 0);
    expect(play.y + play.height).toBeCloseTo(history.y + history.height, 0);
    // All three sections are on screen at once.
    for (const id of ['panel-play', 'panel-hints', 'panel-history']) await expect(page.locator(`#${id}`)).toBeInViewport({ ratio: 1 });
  }
});

test('small screens use accessible tabs, and the header link opens History', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const tabs = page.getByRole('tab');
  await expect(tabs).toHaveText(['Play', 'Hints', 'History']);
  await expect(page.getByRole('tab', { name: 'Play' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tabpanel')).toHaveCount(1);
  await expect(page.locator('#panel-play')).toHaveAttribute('role', 'tabpanel');

  // Arrow keys move between tabs, as in the ARIA tabs pattern.
  await page.getByRole('tab', { name: 'Play' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: 'Hints' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#panel-hints')).toBeVisible();
  await expect(page.locator('#panel-play')).toBeHidden();
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#panel-play')).toBeVisible();

  await page.getByLabel('Your name').fill(uniqueName('T'));
  await page.getByRole('button', { name: 'Start Game' }).click();
  await expect(page.locator('#attempts')).toHaveText('5');
  await page.getByRole('link', { name: 'Game History' }).click();
  await expect(page.getByRole('tab', { name: 'History' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('region', { name: 'My Game History' })).toBeVisible();

  // Wide screens drop the tab semantics again.
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(page.getByRole('tablist')).toBeHidden();
  await expect(page.locator('#panel-play')).not.toHaveAttribute('role', 'tabpanel');
  await expect(page.locator('#panel-play')).toBeVisible();
});

test('game history is paged, never scrolled', async ({ page, request }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const name = uniqueName('P');
  await seed(request, name, 9);
  await page.goto('/');
  await page.getByLabel('Your name').fill(name);
  await page.getByRole('button', { name: 'View my history' }).click();
  await expect(page.locator('#stat-played')).toHaveText('9');

  const rows = page.locator('#my-history-rows tr');
  const status = page.locator('#history-page');
  await expect(status).toHaveText(/^1–\d of 9$/);
  const perPage = await rows.count();
  expect(perPage).toBeGreaterThanOrEqual(2);
  expect(perPage).toBeLessThan(9);
  await expect(page.getByRole('button', { name: 'Newer' })).toBeDisabled();

  // Page through to the end; every game appears exactly once.
  const seen: string[] = [];
  for (;;) {
    for (const text of await rows.allTextContents()) seen.push(text);
    const older = page.getByRole('button', { name: 'Older' });
    if (await older.isDisabled()) break;
    await older.click();
    expect(await layoutProblems(page)).toEqual([]);
  }
  expect(seen).toHaveLength(9);
  await page.getByRole('button', { name: 'Newer' }).click();
  await expect(status).not.toHaveText(/^1–/);
});

test('the event log opens in a dialog with pages and closes again', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/');
  await page.getByLabel('Your name').fill(uniqueName('E'));
  await page.getByRole('button', { name: 'Start Game' }).click();
  // 1 start + 9 rejected guesses = 10 events, more than one page of 8.
  for (let i = 0; i < 9; i++) {
    await page.getByLabel('Your guess (1–30)').fill('x');
    await page.getByLabel('Your guess (1–30)').press('Enter');
    await expect(page.locator('#notice')).toContainText('No attempt was used');
  }
  await page.getByRole('button', { name: 'Event log' }).click();
  const dialog = page.getByRole('dialog', { name: 'Round events' });
  await expect(dialog).toBeVisible();
  await expect(page.locator('#event-status')).toHaveText('10 events recorded.');
  // Opens on the latest page.
  await expect(page.locator('#event-page')).toHaveText('Page 2 of 2');
  await expect(page.locator('#event-list li')).toHaveCount(2);
  await page.getByRole('button', { name: 'Earlier' }).click();
  await expect(page.locator('#event-list li')).toHaveCount(8);
  await expect(page.locator('#event-list li').first()).toContainText('#1 start');
  expect(await layoutProblems(page)).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('an error banner floats over the panels instead of pushing them off screen', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/');
  await page.getByLabel('Your name').fill(uniqueName('B'));
  await page.getByRole('button', { name: 'Start Game' }).click();
  await expect(page.locator('#attempts')).toHaveText('5');
  const before = await page.locator('#panel-play').boundingBox();
  await page.route('**/guesses', (route) => route.abort('failed'));
  await page.getByLabel('Your guess (1–30)').fill('10');
  await page.getByLabel('Your guess (1–30)').press('Enter');
  await expect(page.getByRole('alert')).toContainText('Could not reach the game server');
  expect(await page.locator('#panel-play').boundingBox()).toEqual(before);
  expect(await layoutProblems(page)).toEqual([]);
});
