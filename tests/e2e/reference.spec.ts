// The "Reference" line on banners: the server's request ID shown under the banner text when a server answer
// made something go wrong, and absent when no answer arrived.

import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { byId, enterName, uniqueName } from './helpers';

const banner = (page: Page) => byId(page, 'banner');
const reference = (page: Page) => byId(page, 'banner-reference');

async function stub503(page: Page) {
  await page.route('**/api/players', (route) =>
    route.fulfill({
      status: 503,
      contentType: 'application/json',
      headers: { 'x-request-id': 'stub-503-ref' },
      body: JSON.stringify({ accepted: false, sessionId: null, state: null, message: 'Down for now.', code: 'DATABASE_UNAVAILABLE' }),
    }),
  );
}

async function failSignIn(page: Page) {
  await page.goto('/');
  await enterName(page, uniqueName('Ref'));
  await byId(page, 'start-button').click();
  await expect(banner(page)).toBeVisible();
}

test.describe('banner reference', () => {
  test('a real server failure shows the response request id', async ({ page }) => {
    const player = { id: randomUUID(), username: uniqueName('Ghost'), createdAt: new Date().toISOString() };
    await page.addInitScript((value) => sessionStorage.setItem('numberQuest.player', value), JSON.stringify(player));
    // On start-up the page checks the saved player's history; the server has never seen this player. The page
    // may ask more than once (the controller and the Home route both load it) and only the newest answer is
    // allowed to raise the banner, so collect every answer and compare with the last one.
    const answers: { status: number; id: string | undefined }[] = [];
    page.on('response', (r) => {
      if (/\/api\/players\/[^/]+\/history$/.test(r.url())) answers.push({ status: r.status(), id: r.headers()['x-request-id'] });
    });
    await page.goto('/#/home');

    await expect(banner(page)).toHaveAttribute('data-kind', 'info');
    await expect(byId(page, 'banner-text')).toHaveText('That player could not be found. Enter your name again.');
    expect(answers.length).toBeGreaterThan(0);
    expect(answers.every((a) => a.status === 404 && Boolean(a.id))).toBe(true);
    // The line shows the ID the server sent on the answer that raised the banner (re-read until the page settles).
    await expect
      .poll(async () => (await reference(page).textContent())?.trim() === `Reference: ${answers.at(-1)?.id}`)
      .toBe(true);
  });

  test('a stubbed 503 shows its header as the reference', async ({ page }) => {
    await stub503(page);
    await failSignIn(page);
    await expect(banner(page)).toHaveAttribute('data-kind', 'error');
    await expect(byId(page, 'banner-text')).toContainText('HTTP 503');
    await expect(reference(page)).toHaveText('Reference: stub-503-ref');
  });

  test('an aborted request shows no reference', async ({ page }) => {
    await page.route('**/api/players', (route) => route.abort());
    await failSignIn(page);
    await expect(byId(page, 'banner-text')).toContainText('Could not reach the game server');
    await expect(reference(page)).toBeHidden();
  });

  test('going offline shows no reference', async ({ page, context }) => {
    await page.goto('/');
    await expect(byId(page, 'welcome-screen')).toBeVisible();
    await context.setOffline(true);
    await expect(banner(page)).toHaveAttribute('data-kind', 'offline');
    await expect(reference(page)).toBeHidden();
    await context.setOffline(false);
  });

  test('dismissing the banner hides the reference', async ({ page }) => {
    await stub503(page);
    await failSignIn(page);
    await expect(reference(page)).toBeVisible();
    await byId(page, 'banner-dismiss').click();
    await expect(banner(page)).toBeHidden();
    await expect(reference(page)).toBeHidden();
  });

  test('at 390px wide the reference causes no horizontal overflow', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await stub503(page);
    await failSignIn(page);
    await expect(reference(page)).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    const box = await banner(page).boundingBox();
    expect(box && box.x >= 0 && box.x + box.width <= 390).toBe(true);
  });
});
