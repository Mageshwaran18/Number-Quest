// The shortest possible walk through the new screens; it also proves the shared helpers work.

import { expect, test } from '@playwright/test';
import { byId, guess, livesLeft, SECRET, signIn, startRound, uniqueName, winRound } from './helpers.js';

test('a new player signs in, starts a round, and wins with the secret', async ({ page }) => {
  const name = uniqueName('Smoke');
  await signIn(page, name);
  await expect(byId(page, 'home-greeting')).toContainText(name);
  await expect(byId(page, 'empty-state')).toBeVisible();

  await startRound(page);
  expect(await livesLeft(page)).toBe(5);

  await guess(page, 10);
  await expect(byId(page, 'lives-text')).toContainText('4 lives left');

  await winRound(page);
  await expect(byId(page, 'result-secret')).toHaveText(String(SECRET));
});
