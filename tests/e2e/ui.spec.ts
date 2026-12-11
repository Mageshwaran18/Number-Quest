// The Sumi Ink redesign (docs/ui-design.md): header, attempt dots, hint cards,
// result details, New Game and layout. The server uses a fixed secret of 14.

import { expect, type Page, test } from '@playwright/test';
import { openTab } from './helpers.js';

let counter = 0;
const uniqueName = (prefix: string) => `${prefix}${Date.now().toString(36)}${++counter}`.slice(0, 20);

async function start(page: Page, name = uniqueName('UI')) {
  await page.goto('/');
  await page.getByLabel('Your name').fill(name);
  await page.getByRole('button', { name: 'Start Game' }).click();
  await expect(page.locator('#game')).toBeVisible();
  await expect(page.locator('#attempts')).toHaveText('5');
  return name;
}

async function guess(page: Page, value: string) {
  await openTab(page, 'Play');
  await page.getByLabel('Your guess (1–30)').fill(value);
  await page.getByLabel('Your guess (1–30)').press('Enter');
}

const header = (page: Page) => page.getByRole('banner');

test('the header shows the player, a Game History link and New Game once a round exists', async ({ page }) => {
  await page.goto('/');
  await expect(header(page).getByRole('heading', { name: 'Number Quest' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'New Game' })).toBeHidden();
  await expect(page.getByRole('link', { name: 'Game History' })).toBeHidden();

  const name = await start(page);
  await expect(header(page).locator('#playing-as')).toHaveText(`Playing as ${name}`);
  await expect(page.getByRole('button', { name: 'New Game' })).toBeVisible();
  const link = page.getByRole('link', { name: 'Game History' });
  await expect(link).toHaveAttribute('href', '#my-history');
  await link.click();
  await expect(page.getByRole('region', { name: 'My Game History' })).toBeInViewport();
});

test('the description, attempt dots and counts follow the game config', async ({ page }) => {
  await start(page);
  await expect(page.locator('#game-description')).toHaveText('Find the hidden number between 1 and 30 within five attempts.');
  const dots = page.locator('#attempt-dots .dot');
  await expect(dots).toHaveCount(5);
  await expect(page.locator('#attempt-dots .dot-used')).toHaveCount(0);
  await expect(page.locator('#attempts-of')).toHaveText(' of 5');

  await guess(page, '10');
  await expect(page.locator('#attempts')).toHaveText('4');
  await expect(page.locator('#attempt-dots .dot-used')).toHaveCount(1);
  // The dots are decoration; the number is what assistive technology reads.
  await expect(page.locator('#attempt-dots')).toHaveAttribute('aria-hidden', 'true');
});

test('hint cards show a name, description, Use Hint button, then the result', async ({ page }) => {
  await start(page);
  await openTab(page, 'Hints');
  const cards = page.locator('#hint-list .hint-card');
  await expect(cards).toHaveCount(3);
  await expect(cards.locator('.hint-title')).toHaveText(['Even or odd', 'Prime check', 'Divisibility']);
  await expect(cards.locator('.hint-description')).toHaveText([/./, /./, /./]);
  await expect(cards.locator('.hint-button')).toHaveText(['Use Hint', 'Use Hint', 'Use Hint']);
  await expect(cards.nth(1).locator('.hint-button')).toHaveAccessibleName('Use Hint: Prime check');

  // Each button's accessible name includes the hint, even though the visible text is the same.
  const parity = page.getByRole('button', { name: 'Use Hint: Even or odd' });
  await parity.click();
  await expect(cards.nth(0)).toHaveAttribute('data-state', 'used');
  await expect(page.locator('#hint-parity-result')).toHaveText('Even');
  await expect(parity).toBeDisabled();
  await expect(cards.nth(1)).toHaveAttribute('data-state', 'available');
});

test('guesses appear as badges with the attempt number and direction', async ({ page }) => {
  await start(page);
  await guess(page, '10');
  await guess(page, '16');
  const badges = page.locator('#history .guess-badge');
  await expect(badges).toHaveCount(2);
  await expect(badges.nth(0).locator('.guess-attempt')).toHaveText('Attempt 1');
  await expect(badges.nth(0).locator('.guess-value')).toHaveText('10');
  await expect(badges.nth(0).locator('.guess-feedback')).toHaveText('↑ Too low — try higher');
  await expect(badges.nth(1).locator('.guess-feedback')).toHaveText('↓ Too high — try lower');
});

test('an invalid guess is explained under the input', async ({ page }) => {
  await start(page);
  await guess(page, '31');
  await expect(page.locator('#notice')).toHaveText(/^Invalid input: .*from 1 to 30.*No attempt was used\.$/);
  await expect(page.getByLabel('Your guess (1–30)')).toHaveAttribute('aria-describedby', 'notice');
});

test('the win screen shows the number, attempts used and hints used', async ({ page }) => {
  await start(page);
  await guess(page, '10');
  await openTab(page, 'Hints');
  await page.getByRole('button', { name: 'Even or odd' }).click();
  await expect(page.locator('#hint-parity-result')).toHaveText('Even');
  await guess(page, '14');
  const result = page.getByRole('region', { name: 'Congratulations! You Won!' });
  await expect(result).toBeVisible();
  await expect(result).toBeFocused();
  await expect(page.locator('#feedback')).toHaveText('✓ Correct: Congratulations! You found the number.');
  await expect(page.locator('#result-text')).toHaveText('The number was 14. You found it in 2 guesses.');
  await expect(page.locator('#result-details dt')).toHaveText(['Attempts used', 'Hints used']);
  await expect(page.locator('#result-details dd')).toHaveText(['2 of 5', '1']);
  await expect(result.getByRole('button', { name: 'Play Again' })).toBeEnabled();
});

test('the lose screen shows Game Over, the number and attempts used', async ({ page }) => {
  await start(page);
  for (const value of ['1', '30', '2', '29', '13']) await guess(page, value);
  await expect(page.getByRole('heading', { name: 'Game Over' })).toBeVisible();
  await expect(page.locator('#feedback')).toHaveText('✗ Game Over: The number was 14.');
  await expect(page.locator('#result-details dd')).toHaveText(['5 of 5']);
});

test('New Game asks before abandoning a round in progress', async ({ page }) => {
  const name = await start(page);
  await guess(page, '10');

  // Cancelling keeps the round exactly as it was.
  page.once('dialog', (dialog) => void dialog.dismiss());
  await page.getByRole('button', { name: 'New Game' }).click();
  await expect(page.locator('#attempts')).toHaveText('4');
  await expect(page.locator('#playing-as')).toHaveText(`Playing as ${name}`);

  // Accepting reloads to the name screen, like Play Again.
  let message = '';
  page.once('dialog', (dialog) => {
    message = dialog.message();
    void dialog.accept();
  });
  await page.getByRole('button', { name: 'New Game' }).click();
  await expect(page.locator('#player-prompt')).toHaveText("Who's playing next? Enter your name to start a new game.");
  expect(message).toContain('will not be saved');
  await expect(page.getByLabel('Your name')).toHaveValue('');
  await expect(page.locator('#game')).toBeHidden();
});

test('New Game does not ask when no guess has been made yet', async ({ page }) => {
  await start(page);
  let asked = false;
  page.on('dialog', (dialog) => {
    asked = true;
    void dialog.dismiss();
  });
  await page.getByRole('button', { name: 'New Game' }).click();
  await expect(page.locator('#player-prompt')).not.toBeEmpty();
  expect(asked).toBe(false);
});

test('no horizontal scrolling and history rows stay readable at this viewport', async ({ page }) => {
  await start(page);
  await guess(page, '14');
  await expect(page.locator('#my-history-rows tr')).toHaveCount(1);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  // Cells carry their column name so the stacked mobile cards stay labelled.
  await expect(page.locator('#my-history-rows td').nth(3)).toHaveAttribute('data-label', 'Attempts used');
});

test('the main controls are at least 44px tall', async ({ page }) => {
  await start(page);
  const tall = async (locator: ReturnType<Page['locator']>) => expect((await locator.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await tall(page.getByRole('button', { name: 'Submit Guess' }));
  await tall(page.getByLabel('Your guess (1–30)'));
  await tall(page.getByRole('button', { name: 'New Game' }));
  await openTab(page, 'Hints');
  await tall(page.getByRole('button', { name: 'Even or odd' }));
});

test('keyboard focus is clearly visible on the guess input', async ({ page }) => {
  await start(page);
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(page.getByLabel('Your guess (1–30)')).toBeFocused();
  const outline = await page.getByLabel('Your guess (1–30)').evaluate((el) => getComputedStyle(el).outlineStyle);
  expect(outline).toBe('solid');
});

test('reduced motion turns animations off', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await start(page);
  const duration = await page.locator('.panel-play').evaluate((el) => getComputedStyle(el).animationDuration);
  expect(parseFloat(duration)).toBeLessThan(0.001);
});
