// Browser journeys against the real server, which runs with a fixed secret
// of 14 (see playwright.config.ts). Every journey starts from the public page.

import { expect, type Page, test } from '@playwright/test';
import { openTab } from './helpers.js';

/**
 * A player name unique to this test run. The test server's database lives in
 * memory for the whole run, so a fresh name means a fresh, empty history.
 */
let nameCounter = 0;
export function uniqueName(prefix = 'P') {
  nameCounter++;
  return `${prefix}${Date.now().toString(36)}${nameCounter}`.slice(0, 20);
}

async function enterName(page: Page, name = uniqueName()) {
  await page.getByLabel('Your name').fill(name);
  return name;
}

async function startGame(page: Page, name?: string) {
  await page.goto('/');
  await enterName(page, name);
  await page.getByRole('button', { name: 'Start Game' }).click();
  // Wait for the server's response to be rendered (the game section starts hidden).
  await expect(page.locator('#game')).toBeVisible();
  await expect(page.locator('#attempts')).toHaveText('5');
}

async function guess(page: Page, value: string) {
  await openTab(page, 'Play');
  const input = page.getByLabel('Your guess (1–30)');
  await input.fill(value);
  await input.press('Enter');
}

const attempts = (page: Page) => page.locator('#attempts');
const range = (page: Page) => page.locator('#range');
const feedback = (page: Page) => page.locator('#feedback');
const notice = (page: Page) => page.locator('#notice');

test('welcome screen explains the game and starts a fresh round', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'How to play' })).toBeVisible();
  await expect(page.locator('#welcome')).toContainText('A whole number from 1 to 30 is hidden.');
  await expect(page.locator('#welcome')).toContainText('You have 5 guesses.');
  const name = await enterName(page);
  await page.getByRole('button', { name: 'Start Game' }).click();
  await expect(page.locator('#playing-as')).toHaveText(`Playing as ${name}`);
  await expect(attempts(page)).toHaveText('5');
  await expect(page.locator('#hints-left')).toHaveText('3');
  await expect(range(page)).toHaveText('1–30');
  await expect(page.locator('#history li')).toHaveCount(0);
  await expect(page.getByText('No guesses yet.')).toBeVisible();
});

test('win journey: the example playthrough from the brief', async ({ page }) => {
  await startGame(page);

  await guess(page, '10');
  // Wording set by the UI redesign brief (docs/ui-design.md).
  await expect(feedback(page)).toHaveText('↑ Too Low: Try a higher number.');
  await expect(attempts(page)).toHaveText('4');
  await expect(range(page)).toHaveText('11–30');

  await openTab(page, 'Hints');
  await page.getByRole('button', { name: 'Even or odd' }).click();
  await expect(page.locator('#hint-parity-result')).toHaveText('Even');
  await expect(page.locator('#hint-parity-state')).toHaveText('Used');
  await expect(page.getByRole('button', { name: 'Even or odd' })).toBeDisabled();
  await expect(attempts(page)).toHaveText('4');
  await expect(page.locator('#hints-left')).toHaveText('2');

  await guess(page, '16');
  await expect(feedback(page)).toHaveText('↓ Too High: Try a lower number.');
  await expect(attempts(page)).toHaveText('3');
  await expect(range(page)).toHaveText('11–15');

  await openTab(page, 'Hints');
  await page.getByRole('button', { name: 'Prime check' }).click();
  await expect(page.locator('#hint-prime-result')).toHaveText('Not prime');
  await expect(attempts(page)).toHaveText('3');

  await guess(page, '14');
  await expect(page.getByRole('heading', { name: 'You won!' })).toBeVisible();
  await expect(page.locator('#result-text')).toHaveText('The number was 14. You found it in 3 guesses.');
  await expect(attempts(page)).toHaveText('2');
  await expect(page.locator('#history li')).toHaveText([/10.*try higher/, /16.*try lower/, /14.*Correct/]);

  // Terminal state: guessing and hints are off, used hint results stay visible.
  // Layout brief: the result replaces the guess form when the round ends, so the form is
  // hidden as well as disabled. Located by id because getByRole skips hidden elements.
  await expect(page.locator('#guess-submit')).toBeHidden();
  await expect(page.locator('#guess-submit')).toBeDisabled();
  await expect(page.locator('#guess-input')).toBeDisabled();
  await openTab(page, 'Hints');
  await expect(page.getByRole('button', { name: 'Divisibility' })).toBeDisabled();
  await expect(page.locator('#hint-divisibility-state')).toHaveText('Unavailable — round over');
  await expect(page.locator('#hint-parity-result')).toHaveText('Even');

  // Play Again goes back to the name screen; the next round starts fresh.
  await openTab(page, 'Play');
  await page.getByRole('button', { name: 'Play Again' }).click();
  await expect(page.getByLabel('Your name')).toHaveValue('');
  await enterName(page);
  await page.getByRole('button', { name: 'Start Game' }).click();
  await expect(page.locator('#game')).toBeVisible();
  await expect(attempts(page)).toHaveText('5');
  await expect(page.locator('#hints-left')).toHaveText('3');
  await expect(range(page)).toHaveText('1–30');
  await expect(page.locator('#history li')).toHaveCount(0);
  await expect(page.locator('#hint-parity-result')).toHaveText('');
  await openTab(page, 'Hints');
  await expect(page.getByRole('button', { name: 'Even or odd' })).toBeEnabled();
  await openTab(page, 'Play');
  await expect(page.locator('#result')).toBeHidden();
});

test('loss journey: five wrong guesses reveal the secret', async ({ page }) => {
  await startGame(page);
  for (const [i, value] of ['1', '30', '2', '29'].entries()) {
    await guess(page, value);
    await expect(attempts(page)).toHaveText(String(4 - i));
  }
  await guess(page, '13');
  // Wording set by the UI redesign brief (docs/ui-design.md).
  await expect(page.getByRole('heading', { name: 'Game Over' })).toBeVisible();
  await expect(page.locator('#result-text')).toContainText('The number was 14.');
  await expect(feedback(page)).toContainText('The number was 14');
  await expect(attempts(page)).toHaveText('0');
  // 1,30,2,29 leave 3–28; 13 is below 14, so the final range is 14–28.
  await expect(range(page)).toHaveText('14–28');
  // Layout brief: the result replaces the guess form when the round ends, so the form is
  // hidden as well as disabled. Located by id because getByRole skips hidden elements.
  await expect(page.locator('#guess-submit')).toBeHidden();
  await expect(page.locator('#guess-submit')).toBeDisabled();
  await openTab(page, 'Hints');
  for (const name of ['Even or odd', 'Prime check', 'Divisibility']) {
    await expect(page.getByRole('button', { name })).toBeDisabled();
  }
  await openTab(page, 'Play');
  await expect(page.getByRole('button', { name: 'Play Again' })).toBeEnabled();
});

test('invalid guesses are explained and never spend an attempt', async ({ page }) => {
  await startGame(page);
  await guess(page, '10');
  await expect(attempts(page)).toHaveText('4');

  const bad: [string, RegExp][] = [
    ['', /Enter a number/],
    ['10abc', /is not a whole number/],
    ['7.5', /whole number, not a decimal/],
    ['31', /from 1 to 30/],
    ['0', /from 1 to 30/],
    ['10', /already guessed 10/],
  ];
  for (const [value, message] of bad) {
    await guess(page, value);
    await expect(notice(page)).toContainText(message);
    await expect(notice(page)).toContainText('No attempt was used');
    await expect(attempts(page)).toHaveText('4');
    await expect(range(page)).toHaveText('11–30');
    await expect(page.locator('#history li')).toHaveCount(1);
  }
  // The earlier valid feedback is still shown; a rejected guess is not celebrated.
  // Wording set by the UI redesign brief (docs/ui-design.md).
  await expect(feedback(page)).toHaveText('↑ Too Low: Try a higher number.');
  await expect(page.getByLabel('Your guess (1–30)')).toHaveAttribute('aria-invalid', 'true');

  // Whitespace around a valid number is fine and clears the notice.
  await guess(page, '  12  ');
  await expect(attempts(page)).toHaveText('3');
  await expect(notice(page)).toHaveText('');
});

test('the secret is not exposed in the page or browser storage while playing', async ({ page }) => {
  const responses: string[] = [];
  page.on('response', async (res) => {
    if (res.url().includes('/api/games')) responses.push(await res.text());
  });
  await startGame(page);
  await guess(page, '10');
  await openTab(page, 'Hints');
  await page.getByRole('button', { name: 'Divisibility' }).click();
  await expect(page.locator('#hint-divisibility-result')).not.toHaveText('');

  const storage = await page.evaluate(() => JSON.stringify(sessionStorage));
  expect(storage).not.toContain('secret');
  for (const body of responses) expect(body).not.toContain('"secret"');
  expect(await page.content()).not.toContain('secret');
});

test('event log matches the visible state', async ({ page }) => {
  await startGame(page);
  await guess(page, '10');
  await guess(page, 'nope');
  await page.getByText('Event log').click();
  const items = page.locator('#event-list li');
  await expect(items).toHaveCount(3);
  await expect(items.nth(0)).toContainText('#1 start: accepted → playing, 5 attempts, 3 hints, range 1–30');
  await expect(items.nth(1)).toContainText('#2 guess "10": accepted → playing, 4 attempts, 3 hints, range 11–30');
  await expect(items.nth(2)).toContainText('#3 guess "nope": rejected (NOT_A_NUMBER) → playing, 4 attempts');
  await expect(attempts(page)).toHaveText('4');
  await expect(range(page)).toHaveText('11–30');
});

test('keyboard only: start, guess with Enter, and use a hint', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Your name').focus();
  await page.keyboard.type(uniqueName('K'));
  await page.keyboard.press('Enter'); // Enter in the name field submits the form
  await expect(page.getByLabel('Your guess (1–30)')).toBeFocused();
  await page.keyboard.type('10');
  await page.keyboard.press('Enter');
  await expect(attempts(page)).toHaveText('4');
  // Small screens: move to the Hints tab with the arrow key (tab pattern), still keyboard only.
  const playTab = page.getByRole('tab', { name: 'Play' });
  if (await playTab.isVisible()) {
    await playTab.focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('tab', { name: 'Hints' })).toBeFocused();
  }
  await page.getByRole('button', { name: 'Even or odd' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#hint-parity-result')).toHaveText('Even');
});

test.describe('failure handling', () => {
  test('configuration HTTP failure shows a message and recovers on retry', async ({ page }) => {
    await page.route('**/api/game-config', (route) => route.fulfill({ status: 503, body: 'down' }));
    await page.goto('/');
    await expect(page.getByRole('alert')).toContainText('Could not load the game settings (HTTP 503)');
    // No round exists yet, so the message must not claim progress was kept.
    await expect(page.getByRole('alert')).not.toContainText('progress');
    await expect(page.getByRole('button', { name: 'Start Game' })).toBeHidden();

    await page.unroute('**/api/game-config');
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('button', { name: 'Start Game' })).toBeEnabled();
    await expect(page.getByRole('alert')).toBeHidden();
  });

  test('malformed configuration JSON is reported', async ({ page }) => {
    await page.route('**/api/game-config', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '{"min": 1,' }),
    );
    await page.goto('/');
    await expect(page.getByRole('alert')).toContainText('could not read');
  });

  test('unexpected configuration is reported', async ({ page }) => {
    await page.route('**/api/game-config', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ min: 1, max: 100, maxAttempts: 5, hints: [] }),
      }),
    );
    await page.goto('/');
    await expect(page.getByRole('alert')).toContainText('not what this page expects');
  });

  test('loading state is shown while settings load', async ({ page }) => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    await page.route('**/api/game-config', async (route) => {
      await gate;
      await route.continue();
    });
    await page.goto('/');
    await expect(page.locator('#loading')).toHaveText('Loading game settings…');
    release();
    await expect(page.getByRole('button', { name: 'Start Game' })).toBeVisible();
  });

  test('a failed guess request keeps progress and can be retried', async ({ page }) => {
    await startGame(page);
    await guess(page, '10');
    await expect(attempts(page)).toHaveText('4');

    await page.route('**/guesses', (route) => route.abort('failed'));
    await guess(page, '16');
    await expect(page.getByRole('alert')).toContainText('Could not reach the game server');
    await expect(attempts(page)).toHaveText('4');
    await expect(range(page)).toHaveText('11–30');
    await expect(page.locator('#history li')).toHaveCount(1);

    await page.unroute('**/guesses');
    await guess(page, '16');
    await expect(attempts(page)).toHaveText('3');
    await expect(page.getByRole('alert')).toBeHidden();
  });

  test('a failed reload keeps the last confirmed state, then resumes', async ({ page }) => {
    await startGame(page);
    await guess(page, '10');
    await openTab(page, 'Hints');
    await page.getByRole('button', { name: 'Even or odd' }).click();
    await expect(page.locator('#hint-parity-result')).toHaveText('Even');

    // Fail only the state reload (GET /api/games/<id>), not config.
    await page.route(/\/api\/games\/[0-9a-f-]+$/, (route) => route.abort('failed'));
    await page.reload();
    await expect(page.getByRole('alert')).toContainText('Could not reach the game server');
    await expect(page.getByRole('alert')).toContainText('progress so far has been kept');
    await expect(attempts(page)).toHaveText('4');
    await expect(range(page)).toHaveText('11–30');
    await expect(page.locator('#hint-parity-result')).toHaveText('Even');

    await page.unroute(/\/api\/games\/[0-9a-f-]+$/);
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('alert')).toBeHidden();
    await guess(page, '14');
    await expect(page.getByRole('heading', { name: 'You won!' })).toBeVisible();
  });

  test('a reload of a session the server no longer has returns to the welcome screen', async ({ page }) => {
    await startGame(page);
    await page.route(/\/api\/games\/[0-9a-f-]+$/, (route) =>
      route.fulfill({
        status: 404,
        contentType: 'application/json',
        body: JSON.stringify({ accepted: false, sessionId: null, state: null, message: 'gone', code: 'SESSION_NOT_FOUND' }),
      }),
    );
    await page.reload();
    await expect(page.getByRole('alert')).toContainText('could not be found');
    await expect(page.getByRole('button', { name: 'Start Game' })).toBeVisible();
  });
});
