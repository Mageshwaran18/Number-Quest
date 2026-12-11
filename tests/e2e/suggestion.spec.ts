// "Suggest Next Guess". The first group uses the real suggestion route (both the
// Node and the .NET server have it). The second group mocks the responses to
// test failures, so it does not depend on the backend.

import { expect, type Page, test } from '@playwright/test';
import { openTab } from './helpers.js';

let counter = 0;
async function startGame(page: Page) {
  counter++;
  await page.goto('/');
  await page.getByLabel('Your name').fill(`Sg${Date.now().toString(36)}${counter}`.slice(0, 20));
  await page.getByRole('button', { name: 'Start Game' }).click();
  await expect(page.locator('#attempts')).toHaveText('5');
}

async function guess(page: Page, value: string) {
  await openTab(page, 'Play');
  const input = page.getByLabel('Your guess (1–30)');
  await input.fill(value);
  await input.press('Enter');
}

const suggestButton = (page: Page) => page.getByRole('button', { name: 'Suggest Next Guess' });
const status = (page: Page) => page.locator('#suggest-status');

test.describe('with the real server', () => {
  test('shows a suggestion and uses no attempt', async ({ page }) => {
    await startGame(page);
    await openTab(page, 'Hints');
    await expect(suggestButton(page)).toBeEnabled();
    await suggestButton(page).click();
    await expect(status(page)).toHaveText('Suggested guess: 15');

    await openTab(page, 'Play');
    await expect(page.locator('#attempts')).toHaveText('5');
    await expect(page.locator('#range')).toHaveText('1–30');
    await expect(page.locator('#history li')).toHaveCount(0);
  });

  test('follows the range after a guess, and the old suggestion is cleared', async ({ page }) => {
    await startGame(page);
    await openTab(page, 'Hints');
    await suggestButton(page).click();
    await expect(status(page)).toHaveText('Suggested guess: 15');

    await guess(page, '10'); // the secret is 14, so the range is now 11-30
    await openTab(page, 'Hints');
    await expect(status(page)).toHaveText('');

    await suggestButton(page).click();
    await expect(status(page)).toHaveText('Suggested guess: 20');
  });

  test('is turned off when the round is over', async ({ page }) => {
    await startGame(page);
    await guess(page, '14');
    await expect(page.locator('#result')).toBeVisible();
    await openTab(page, 'Hints');
    await expect(suggestButton(page)).toBeDisabled();
  });
});

test.describe('when the suggestion cannot be used', () => {
  test('a failing request shows a plain message and the game carries on', async ({ page }) => {
    await startGame(page);
    await page.route('**/api/games/*/suggestion', (route) => route.abort());
    await openTab(page, 'Hints');
    await suggestButton(page).click();
    await expect(status(page)).toContainText('Suggestions are not available right now');

    // Guessing still works.
    await guess(page, '10');
    await expect(page.locator('#attempts')).toHaveText('4');
  });

  test('a request that never answers gives up after a few seconds', async ({ page }) => {
    await startGame(page);
    await page.route('**/api/games/*/suggestion', () => {}); // never answered
    await openTab(page, 'Hints');
    await suggestButton(page).click();
    await expect(status(page)).toHaveText('Thinking of a number…');
    await expect(status(page)).toContainText('Suggestions are not available right now', { timeout: 8000 });
    await expect(suggestButton(page)).toBeEnabled(); // can try again
  });

  test('a server error shows the same plain message', async ({ page }) => {
    await startGame(page);
    await page.route('**/api/games/*/suggestion', (route) =>
      route.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"boom"}' }),
    );
    await openTab(page, 'Hints');
    await suggestButton(page).click();
    await expect(status(page)).toContainText('Suggestions are not available right now');
    await expect(page.locator('#banner')).toBeHidden(); // not treated as a game error
  });

  test('a number that does not fit the game is never shown', async ({ page }) => {
    await startGame(page);
    await guess(page, '10');
    // The server (mocked) wrongly suggests 10, which was already guessed.
    await page.route('**/api/games/*/suggestion', async (route) => {
      const real = await page.request.get(route.request().url().replace('/suggestion', ''));
      const body = await real.json();
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ...body, suggestion: { value: 10, source: 'service' } }),
      });
    });
    await openTab(page, 'Hints');
    await suggestButton(page).click();
    await expect(status(page)).toContainText('Suggestions are not available right now');
    await expect(status(page)).not.toContainText('10');
  });

  test('an answer that arrives after a guess is ignored', async ({ page }) => {
    await startGame(page);
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route('**/api/games/*/suggestion', async (route) => {
      await held; // keep the answer back until after the next guess
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          accepted: true,
          sessionId: 'x',
          message: '',
          state: {
            status: 'playing', min: 1, max: 30, maxAttempts: 5, attemptsRemaining: 5, hintsRemaining: 3,
            availableHints: ['parity', 'prime', 'divisibility'], interval: { low: 1, high: 30 }, guesses: [], hints: [],
          },
          suggestion: { value: 15, source: 'service' },
        }),
      });
    });

    await openTab(page, 'Hints');
    await suggestButton(page).click();
    await expect(status(page)).toHaveText('Thinking of a number…');

    await guess(page, '10'); // the game moves on while the suggestion is still on its way
    await expect(page.locator('#attempts')).toHaveText('4');
    release();
    await page.waitForTimeout(300);
    await openTab(page, 'Hints');
    await expect(status(page)).toHaveText('');
  });
});
