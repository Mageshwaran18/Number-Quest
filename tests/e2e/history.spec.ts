// Player names and "My Game History" in the browser. The test server uses a
// fixed secret of 14 and an in-memory SQLite database (playwright.config.ts).

import { expect, type Page, test } from '@playwright/test';
import { openTab } from './helpers.js';

let counter = 0;
function uniqueName(prefix: string) {
  counter++;
  return `${prefix}${Date.now().toString(36)}${counter}`.slice(0, 20);
}

async function guess(page: Page, value: string) {
  await openTab(page, 'Play');
  const input = page.getByLabel('Your guess (1–30)');
  await input.fill(value);
  await input.press('Enter');
}

async function startAs(page: Page, name: string) {
  await page.goto('/');
  await page.getByLabel('Your name').fill(name);
  await page.getByRole('button', { name: 'Start Game' }).click();
  await expect(page.locator('#game')).toBeVisible();
  await expect(page.locator('#attempts')).toHaveText('5');
}

const historySection = (page: Page) => page.getByRole('region', { name: 'My Game History' });

async function expectStats(page: Page, played: string, wins: string, losses: string, rate: string) {
  await expect(page.locator('#stat-played')).toHaveText(played);
  await expect(page.locator('#stat-wins')).toHaveText(wins);
  await expect(page.locator('#stat-losses')).toHaveText(losses);
  await expect(page.locator('#stat-rate')).toHaveText(rate);
}

test('a name is required and validated before a game starts', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Start Game' }).click();
  await expect(page.locator('#player-notice')).toHaveText('Enter a name to play.');
  await expect(page.locator('#game')).toBeHidden();

  await page.getByLabel('Your name').fill('Bob!');
  await page.getByRole('button', { name: 'Start Game' }).click();
  await expect(page.locator('#player-notice')).toContainText('letters, numbers');
  await expect(page.getByLabel('Your name')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#game')).toBeHidden();
});

test('finished games appear in My Game History with statistics', async ({ page }) => {
  const name = uniqueName('H');
  await startAs(page, name);
  await openTab(page, 'History');
  await expect(historySection(page)).toBeVisible();
  await expect(page.locator('#my-history-status')).toHaveText('No completed games yet. Finish a round to see it here.');
  await expectStats(page, '0', '0', '0', '–');

  // Win: 10, hint, 16, hint, 14.
  await guess(page, '10');
  await openTab(page, 'Hints');
  await page.getByRole('button', { name: 'Even or odd' }).click();
  await expect(page.locator('#hint-parity-result')).toHaveText('Even');
  await guess(page, '16');
  await openTab(page, 'Hints');
  await page.getByRole('button', { name: 'Prime check' }).click();
  await expect(page.locator('#hint-prime-result')).toHaveText('Not prime');
  // While playing, the history must not show the secret or the active game.
  await expect(page.locator('#my-history-rows tr')).toHaveCount(0);
  await guess(page, '14');
  await expect(page.getByRole('heading', { name: 'You won!' })).toBeVisible();

  await expectStats(page, '1', '1', '0', '100%');
  const rows = page.locator('#my-history-rows tr');
  await expect(rows).toHaveCount(1);
  await expect(rows.nth(0).locator('td')).toHaveText([/./, '✓ Win', '14', '3', '10, 16, 14', '2']);

  // Loss: 1, 30, 2, 29, 13. Play Again asks for a name; the same player returns.
  await openTab(page, 'Play');
  await page.getByRole('button', { name: 'Play Again' }).click();
  await expect(page.getByLabel('Your name')).toHaveValue('');
  await page.getByLabel('Your name').fill(name);
  await page.getByRole('button', { name: 'Start Game' }).click();
  await expect(page.locator('#feedback')).toContainText(`Welcome back, ${name}!`);
  await expect(page.locator('#attempts')).toHaveText('5');
  for (const value of ['1', '30', '2', '29', '13']) await guess(page, value);
  // Wording set by the UI redesign brief (docs/ui-design.md).
  await expect(page.getByRole('heading', { name: 'Game Over' })).toBeVisible();

  await expectStats(page, '2', '1', '1', '50%');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0).locator('td')).toHaveText([/./, '✗ Loss', '14', '5', '1, 30, 2, 29, 13', '0']);
  await expect(rows.nth(1).locator('td').nth(1)).toHaveText('✓ Win');
});

test('a returning player sees their history in a new browser session', async ({ browser }) => {
  const name = uniqueName('R');

  const first = await browser.newContext();
  const page1 = await first.newPage();
  await startAs(page1, name);
  await guess(page1, '14');
  await expect(page1.getByRole('heading', { name: 'You won!' })).toBeVisible();
  await first.close();

  // A new context has empty sessionStorage, like coming back another day.
  const second = await browser.newContext();
  const page2 = await second.newPage();
  await page2.goto('/');
  await openTab(page2, 'History');
  await expect(historySection(page2)).toBeHidden();
  await openTab(page2, 'Play');
  await page2.getByLabel('Your name').fill(name.toUpperCase()); // names match in any case
  await page2.getByRole('button', { name: 'View my history' }).click();
  await expect(historySection(page2)).toBeVisible();
  await expectStats(page2, '1', '1', '0', '100%');
  await expect(page2.locator('#my-history-player')).toHaveText(`Completed games for ${name}.`);

  await openTab(page2, 'Play');
  await page2.getByRole('button', { name: 'Start Game' }).click();
  await expect(page2.locator('#feedback')).toContainText(`Welcome back, ${name}!`);
  await second.close();
});

test('View my history with an unknown name explains that nothing is stored', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Your name').fill(uniqueName('U'));
  await page.getByRole('button', { name: 'View my history' }).click();
  await expect(page.locator('#player-notice')).toHaveText('No games have been played under that name yet.');
  await openTab(page, 'History');
  await expect(historySection(page)).toBeHidden();
});

test('a history failure is reported in the panel and does not stop play', async ({ page }) => {
  await page.route('**/history', (route) =>
    route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({
        accepted: false,
        sessionId: null,
        state: null,
        message: 'Game history could not be saved or loaded right now. Nothing was lost; please try again.',
        code: 'DATABASE_UNAVAILABLE',
      }),
    }),
  );
  await startAs(page, uniqueName('F'));
  await expect(page.locator('#my-history-status')).toContainText('Your current game is not affected.');
  await expect(page.getByRole('alert')).toBeHidden();
  await guess(page, '10');
  await expect(page.locator('#attempts')).toHaveText('4');
});

test('history is not shown to the next person after the tab is closed', async ({ browser }) => {
  // The player is remembered per tab (sessionStorage), not across browsers.
  const context = await browser.newContext();
  const page = await context.newPage();
  await startAs(page, uniqueName('S'));
  await page.close();
  const next = await context.newPage();
  await next.goto('/');
  await expect(next.getByLabel('Your name')).toHaveValue('');
  await openTab(next, 'History');
  await expect(historySection(next)).toBeHidden();
  await context.close();
});

test('Play Again reloads the page and asks the next player for their name', async ({ page }) => {
  const first = uniqueName('A');
  await startAs(page, first);
  await guess(page, '14');
  await expect(page.getByRole('heading', { name: 'You won!' })).toBeVisible();
  await openTab(page, 'History');
  await expect(historySection(page)).toBeVisible();
  await openTab(page, 'Play');

  // Mark the page; a real reload throws the mark away.
  await page.evaluate(() => ((window as unknown as { marker?: string }).marker = 'before'));
  await page.getByRole('button', { name: 'Play Again' }).click();
  await page.waitForLoadState('load');
  await expect(page.getByLabel('Your name')).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { marker?: string }).marker)).toBeUndefined();

  // Fresh start screen: empty name, a prompt, focus in the name box, nothing from the last player.
  await expect(page.locator('#player-prompt')).toHaveText("Who's playing next? Enter your name to start a new game.");
  await expect(page.getByLabel('Your name')).toHaveValue('');
  await expect(page.getByLabel('Your name')).toBeFocused();
  await expect(page.locator('#game')).toBeHidden();
  await openTab(page, 'History');
  await expect(historySection(page)).toBeHidden();
  await openTab(page, 'Play');
  const storage = await page.evaluate(() => JSON.stringify(sessionStorage));
  expect(storage).not.toContain(first);

  // A different person plays next and sees only their own (empty) history.
  const second = uniqueName('B');
  await page.getByLabel('Your name').fill(second);
  await page.getByRole('button', { name: 'Start Game' }).click();
  await expect(page.locator('#playing-as')).toHaveText(`Playing as ${second}`);
  await expect(page.locator('#attempts')).toHaveText('5');
  await expect(page.locator('#my-history-player')).toHaveText(`Completed games for ${second}.`);
  await expectStats(page, '0', '0', '0', '–');
  await expect(page.locator('#feedback')).not.toContainText('Welcome back');
});

test('reloading the page in the middle of a round still resumes it', async ({ page }) => {
  // Only Play Again forgets the player; an accidental refresh keeps the round.
  const name = uniqueName('M');
  await startAs(page, name);
  await guess(page, '10');
  await page.reload();
  await expect(page.locator('#game')).toBeVisible();
  await expect(page.locator('#attempts')).toHaveText('4');
  await expect(page.locator('#playing-as')).toHaveText(`Playing as ${name}`);
});
