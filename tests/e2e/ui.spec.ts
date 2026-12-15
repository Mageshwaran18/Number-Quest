// The three-screen app, one concern at a time: the header, the lives and the board, the words the game
// answers with, the end-of-round panels, leaving a round, layout, keyboard focus, reduced motion and the
// hint sheet. The test server always picks the secret 14.
//
// Suggestions have their own file (suggestion.spec.ts); the welcome screen, history and the long journeys
// are in the other specs.

import { expect, type Locator, type Page, test } from '@playwright/test';
import {
  byId,
  closeHints,
  currentHash,
  DOTNET_SKIP_REASON,
  enterName,
  guess,
  isDotnet,
  loseRound,
  loss,
  openHints,
  revealHint,
  SECRET,
  seedPlayer,
  select,
  signIn,
  startGame,
  startRound,
  tile,
  uniqueName,
  win,
  winRound,
} from './helpers.js';

const lives = (page: Page) => byId(page, 'lives-text');
const headline = (page: Page) => byId(page, 'reaction-headline');
const line = (page: Page) => byId(page, 'reaction-line');
const allTiles = (page: Page) => page.locator('[data-testid^="tile-"]');
const guessedTiles = (page: Page) => page.locator('[data-testid^="tile-"].is-guessed');

/** What each hint card says about the secret (14), in the order of the game settings. */
const CARDS = [
  { type: 'parity', name: 'Even or odd', description: 'Tells you whether the number is even or odd.', answer: 'Even' },
  { type: 'prime', name: 'Prime check', description: 'Tells you whether the number is prime.', answer: 'Not prime' },
  {
    type: 'divisibility',
    name: 'Divisibility',
    description: 'Tells you whether the number is divisible by 3 and by 5.',
    answer: 'Not divisible by 3; not divisible by 5',
  },
] as const;

/** The round this tab has open. It is only kept in the tab while the round is being played. */
async function currentSessionId(page: Page): Promise<string> {
  const id = await page.evaluate(() => window.sessionStorage.getItem('numberQuest.sessionId'));
  expect(id, 'the open round is saved in this tab').not.toBeNull();
  return id ?? '';
}

/** Two animation frames: enough for the page to act on something that has just happened. */
async function letPageCatchUp(page: Page): Promise<void> {
  await page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );
}

/** Remembers whether a confetti canvas was ever added (the burst itself is gone after 1.5 seconds). */
async function watchConfetti(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const seen = window as unknown as { __confettiSeen: boolean };
    seen.__confettiSeen = false;
    new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node instanceof HTMLElement && node.dataset.testid === 'confetti') seen.__confettiSeen = true;
        }
      }
    }).observe(document, { childList: true, subtree: true });
  });
}

const confettiSeen = (page: Page): Promise<boolean> =>
  page.evaluate(() => (window as unknown as { __confettiSeen: boolean }).__confettiSeen);

async function expectNoSideScroll(page: Page, where: string): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, `${where} does not scroll sideways`).toBeLessThanOrEqual(0);
}

/**
 * A control a thumb can hit: 44 CSS pixels each way (with a hair of room for rounding). The size is read
 * again until it settles, because a dialog or chip that is still growing into place is smaller for a moment.
 */
async function expectTapTarget(locator: Locator, what: string): Promise<void> {
  const size = async (side: 'width' | 'height') => (await locator.boundingBox())?.[side] ?? 0;
  await expect.poll(() => size('height'), { message: `${what} is tall enough` }).toBeGreaterThanOrEqual(43.9);
  await expect.poll(() => size('width'), { message: `${what} is wide enough` }).toBeGreaterThanOrEqual(43.9);
}

/** Seconds, as the browser reports them: "0.22s" is 0.22 and "1e-05s" is 0.00001. */
async function seconds(locator: Locator, property: 'animationDuration' | 'transitionDuration'): Promise<number> {
  return locator.first().evaluate((el, name) => parseFloat(getComputedStyle(el)[name]), property);
}

// ---------------------------------------------------------------------------------------------
// The header
// ---------------------------------------------------------------------------------------------

test('the header appears once someone is signed in: logo, player, theme switch and log out', async ({ page }) => {
  // Nobody is signed in on the welcome screen, so there is no header there.
  await page.goto('/');
  await expect(byId(page, 'welcome-screen')).toBeVisible();
  await expect(byId(page, 'app-header')).toBeHidden();

  const name = await signIn(page, uniqueName('Ui'), { open: false });
  await expect(byId(page, 'app-header')).toBeVisible();
  await expect(byId(page, 'player-name')).toHaveText(name);
  // Screen readers get a whole sentence, not just a name.
  await expect(byId(page, 'player-chip')).toHaveText(`Playing as ${name}`);
  await expect(byId(page, 'logo')).toHaveAccessibleName('Number Quest, go to home');
  await expect(byId(page, 'logo')).toHaveAttribute('href', '#/home');
  await expect(byId(page, 'logout-button')).toHaveAccessibleName('Log out');

  // It stays while a round is played, with the way back to Home next to the lives.
  await startRound(page);
  await expect(byId(page, 'app-header')).toBeVisible();
  await expect(byId(page, 'player-name')).toHaveText(name);
  await expect(byId(page, 'back-button')).toHaveAccessibleName('Home');

  // The theme switch names the theme it will switch to, changes the page and remembers the choice.
  const html = page.locator('html');
  const before = (await html.getAttribute('data-theme')) === 'dark' ? 'dark' : 'light';
  const after = before === 'dark' ? 'light' : 'dark';
  await expect(byId(page, 'theme-toggle')).toHaveAccessibleName(`Switch to ${after} theme`);
  await byId(page, 'theme-toggle').click();
  await expect(html).toHaveAttribute('data-theme', after);
  await expect(byId(page, 'theme-toggle')).toHaveAccessibleName(`Switch to ${before} theme`);
  expect(await page.evaluate(() => window.localStorage.getItem('numberQuest.theme'))).toBe(after);

  // The logo is the way home. No guess has been made, so nothing is lost and nothing is asked.
  await byId(page, 'logo').click();
  await expect(byId(page, 'home-screen')).toBeVisible();
  expect(await currentHash(page)).toBe('#/home');
});

// ---------------------------------------------------------------------------------------------
// Lives, range and board
// ---------------------------------------------------------------------------------------------

test('the lives, the range and the board follow the game settings', async ({ page }) => {
  await page.goto('/');
  // The one-line description is made from the settings, not written into the page.
  await expect(byId(page, 'welcome-description')).toHaveText(
    'Find the hidden number between 1 and 30 within five attempts.',
  );
  await signIn(page, uniqueName('Ui'), { open: false });
  await expect(byId(page, 'hero-sub')).toHaveText(
    'Find the hidden number between 1 and 30 within five attempts. Hints never cost a life.',
  );

  await startRound(page);
  await expect(lives(page)).toHaveText('5 lives left');
  await expect(byId(page, 'hearts').locator('.heart')).toHaveCount(5);
  await expect(byId(page, 'hearts').locator('.heart[data-state="full"]')).toHaveCount(5);
  // The hearts are decoration; the sentence beside them is what assistive technology reads.
  await expect(byId(page, 'hearts')).toHaveAttribute('aria-hidden', 'true');
  await expect(lives(page)).not.toHaveAttribute('aria-hidden', 'true');
  await expect(byId(page, 'range-text')).toHaveText('Anywhere from 1 to 30');
  await expect(headline(page)).toHaveText('Pick a number from 1 to 30');
  await expect(line(page)).toHaveText('You have 5 lives. Tap a tile or type a number.');
  await expect(byId(page, 'board')).toHaveAccessibleName('Number board, 1 to 30');
  await expect(allTiles(page)).toHaveCount(30);
  await expect(byId(page, 'hint-badge')).toHaveText('3');

  // One wrong guess: one heart breaks and the sentence follows.
  await guess(page, 10);
  await expect(lives(page)).toHaveText('4 lives left');
  await expect(byId(page, 'hearts').locator('.heart[data-state="full"]')).toHaveCount(4);
  await expect(byId(page, 'hearts').locator('.heart[data-state="lost"]')).toHaveCount(1);
});

// ---------------------------------------------------------------------------------------------
// What each guess leaves behind
// ---------------------------------------------------------------------------------------------

test('each guess is marked on its tile with its direction, and the card, the range and the voice agree', async ({
  page,
}) => {
  await startGame(page);
  const live = page.locator('#live-polite');

  await test.step('picking a tile is announced, and Guess plays it', async () => {
    await select(page, 10);
    await expect(live).toHaveText('10 selected. Press Guess to confirm.');
    await byId(page, 'guess-button').click();
    await expect(byId(page, 'guess-button')).toHaveAttribute('data-busy', 'false');
  });

  await test.step('10 is below the secret: the tile points up and the card says "too low"', async () => {
    await expect(tile(page, 10)).toHaveAttribute('data-guess', 'higher');
    await expect(tile(page, 10)).toHaveClass(/is-guessed/);
    await expect(tile(page, 10)).toContainText('↑');
    await expect(tile(page, 10)).toHaveAccessibleName('10, guessed, too low, the number is higher');
    await expect(byId(page, 'reaction')).toHaveAttribute('data-kind', 'higher');
    await expect(byId(page, 'reaction')).toHaveAttribute('data-tone', 'cool');
    await expect(headline(page)).toHaveText(/^(Too low!|Aim higher!|Climb a little!|Up we go!)$/);
    await expect(line(page)).toContainText('10');
    await expect(byId(page, 'range-text')).toHaveText('Between 11 and 30');
    await expect(lives(page)).toHaveText('4 lives left');
    // Numbers the clue has ruled out fade, with the reason in their name; the rest are untouched.
    await expect(tile(page, 5)).toHaveClass(/is-ruled-out/);
    await expect(tile(page, 5)).toHaveAccessibleName('5, ruled out by your clues');
    await expect(tile(page, 12)).not.toHaveClass(/is-ruled-out/);
    // What a screen reader heard: the words, then the lives.
    await expect(live).toContainText('4 lives left.');
    await expect(live).toContainText(await headline(page).innerText());
  });

  await test.step('16 is above the secret: the tile points down and the card says "too high"', async () => {
    await guess(page, 16);
    await expect(tile(page, 16)).toHaveAttribute('data-guess', 'lower');
    await expect(tile(page, 16)).toContainText('↓');
    await expect(tile(page, 16)).toHaveAccessibleName('16, guessed, too high, the number is lower');
    await expect(byId(page, 'reaction')).toHaveAttribute('data-kind', 'lower');
    await expect(byId(page, 'reaction')).toHaveAttribute('data-tone', 'warm');
    await expect(headline(page)).toHaveText(/^(Too high!|Come down a bit!|Aim lower!|Down we go!)$/);
    await expect(line(page)).toContainText('16');
    await expect(byId(page, 'range-text')).toHaveText('Between 11 and 15');
    await expect(lives(page)).toHaveText('3 lives left');
    await expect(tile(page, 20)).toHaveClass(/is-ruled-out/);
  });

  await test.step('two more guesses leave one number: the page says so', async () => {
    await guess(page, 13);
    await expect(byId(page, 'range-text')).toHaveText('Between 14 and 15');
    await guess(page, 15);
    await expect(byId(page, 'range-text')).toHaveText('It must be 14!');
    await expect(tile(page, 14)).toHaveClass(/is-only/);
    await expect(tile(page, 14)).toHaveAccessibleName('14, the only number left');
    await expect(lives(page)).toHaveText('1 life left'); // singular
    await expect(byId(page, 'hearts')).toHaveAttribute('data-low', 'true');
  });
});

test('the result of a quick guess is the last thing announced, not an old "selected" prompt', async ({ page }) => {
  await startGame(page);
  // Pick a tile and play it in one go, the way a quick player does.
  await page.evaluate(() => {
    document.querySelector<HTMLElement>('[data-testid="tile-10"]')?.click();
    document.querySelector<HTMLElement>('[data-testid="guess-button"]')?.click();
  });
  await expect(lives(page)).toHaveText('4 lives left');

  // The page prepares its "10 selected" prompt 350 ms after a tap. That is a real timer inside the page, not
  // an animation, so the only way to see what it does is to let it run.
  await page.waitForTimeout(800);
  await expect(page.locator('#live-polite')).toContainText('4 lives left.');
  await expect(page.locator('#live-polite')).not.toContainText('selected');
});

test('the round log numbers every action the server recorded, accepted or not', async ({ page }) => {
  await startGame(page);
  await guess(page, 10);
  await guess(page, 10); // a repeat: refused, but still on the record
  await revealHint(page, 'parity');
  await closeHints(page);
  await guess(page, 16);

  await byId(page, 'round-log-button').click();
  await expect(byId(page, 'event-log')).toBeVisible();
  await expect(byId(page, 'event-status')).toHaveText('5 events recorded.');
  const entries = byId(page, 'event-list').locator('li');
  await expect(entries).toHaveCount(5);
  await expect(entries.nth(0)).toHaveText(/^#1 start: accepted/);
  await expect(entries.nth(1)).toHaveText(/^#2 guess "10": accepted.* 4 attempts, 3 hints, range 11–30$/);
  await expect(entries.nth(2)).toHaveText(/^#3 guess "10": rejected \(DUPLICATE_GUESS\)/);
  await expect(entries.nth(3)).toHaveText(/^#4 hint "parity": accepted.* 4 attempts, 2 hints/);
  await expect(entries.nth(4)).toHaveText(/^#5 guess "16": accepted.* 3 attempts, 2 hints, range 11–15$/);

  // Reading the log changes nothing.
  await byId(page, 'event-close').click();
  await expect(byId(page, 'event-log')).toBeHidden();
  await expect(lives(page)).toHaveText('3 lives left');
});

// ---------------------------------------------------------------------------------------------
// Input that cannot be a guess
// ---------------------------------------------------------------------------------------------

test('input that cannot be a guess is explained in plain words and costs nothing', async ({ page }) => {
  await startGame(page);

  await test.step('Guess waits for a number, and Enter with nothing picked says what to do', async () => {
    await expect(byId(page, 'guess-button')).toBeDisabled();
    await expect(byId(page, 'selection-display')).toHaveText('–');
    await page.keyboard.press('Enter');
    await expect(headline(page)).toHaveText('Pick a number first');
    await expect(line(page)).toHaveText('Tap a tile or type a number from 1 to 30.');
    await expect(byId(page, 'reaction')).toHaveAttribute('data-kind', 'invalid');
    await expect(page.locator('#live-polite')).toContainText('Pick a number first');
    await expect(lives(page)).toHaveText('5 lives left');
  });

  await test.step('typed digits are kept inside 1 to 30', async () => {
    // 31 is too big, so the second digit starts over; a lone 0 is not a guess.
    await page.keyboard.press('3');
    await expect(byId(page, 'selection-display')).toHaveText('3');
    await page.keyboard.press('1');
    await expect(byId(page, 'selection-display')).toHaveText('1');
    await page.keyboard.press('Escape');
    await expect(byId(page, 'selection-display')).toHaveText('–');
    await page.keyboard.press('0');
    await expect(byId(page, 'selection-display')).toHaveText('–');
    await page.keyboard.press('9');
    await page.keyboard.press('9');
    await expect(byId(page, 'selection-display')).toHaveText('9');
    await page.keyboard.press('Backspace');
    await expect(byId(page, 'selection-display')).toHaveText('–');
    await expect(lives(page)).toHaveText('5 lives left'); // none of that was a guess
  });

  await test.step('a typed number is played with Enter', async () => {
    await page.keyboard.press('1');
    await page.keyboard.press('0');
    await expect(byId(page, 'selection-display')).toHaveText('10');
    await page.keyboard.press('Enter');
    await expect(lives(page)).toHaveText('4 lives left');
    await expect(tile(page, 10)).toHaveAttribute('data-guess', 'higher');
  });

  await test.step('a repeat is refused, and no heart is lost', async () => {
    await page.keyboard.press('1');
    await page.keyboard.press('0');
    await page.keyboard.press('Enter');
    await expect(headline(page)).toHaveText('Already tried!');
    await expect(line(page)).toHaveText('You tried 10 already. It was too low. No heart lost.');
    await expect(byId(page, 'reaction')).toHaveAttribute('data-kind', 'duplicate');
    await expect(lives(page)).toHaveText('4 lives left');
    await expect(guessedTiles(page)).toHaveCount(1);
  });
});

test('a guess the server refuses is explained in friendly words and costs nothing', async ({ page }) => {
  await startGame(page);
  // The page itself only ever sends 1 to 30, so the test swaps what goes over the wire and the real server says no.
  const refused = [
    { sent: '31', words: 'Out of range', detail: 'Choose a number from 1 to 30. No heart lost.' },
    { sent: 'abc', words: 'Whole numbers only', detail: 'Use a number from 1 to 30. No heart lost.' },
    { sent: '0', words: 'Out of range', detail: 'Choose a number from 1 to 30. No heart lost.' },
    { sent: '2.5', words: 'Whole numbers only', detail: 'Use a number from 1 to 30. No heart lost.' },
  ];
  await select(page, 10); // the pick stays after a refusal, so Guess can simply be pressed again

  for (const { sent, words, detail } of refused) {
    await test.step(`the server is sent "${sent}"`, async () => {
      await page.route('**/api/games/*/guesses', (route) =>
        route.continue({ postData: JSON.stringify({ guess: sent }) }),
      );
      await byId(page, 'guess-button').click();
      await expect(byId(page, 'guess-button')).toHaveAttribute('data-busy', 'false');
      await expect(headline(page)).toHaveText(words);
      await expect(line(page)).toHaveText(detail);
      await expect(byId(page, 'reaction')).toHaveAttribute('data-kind', 'invalid');
      await expect(lives(page)).toHaveText('5 lives left');
      await expect(byId(page, 'banner')).toBeHidden(); // a refused guess is not a connection problem
      await page.unroute('**/api/games/*/guesses');
    });
  }

  // Nothing was spent: the same pick still plays.
  await byId(page, 'guess-button').click();
  await expect(byId(page, 'guess-button')).toHaveAttribute('data-busy', 'false');
  await expect(lives(page)).toHaveText('4 lives left');
  await expect(tile(page, 10)).toHaveAttribute('data-guess', 'higher');
});

// ---------------------------------------------------------------------------------------------
// The end of a round
// ---------------------------------------------------------------------------------------------

test('winning shows the number and how it went, with the clues out of the way and a way on', async ({ page }) => {
  await watchConfetti(page);
  await startGame(page);
  await guess(page, 10);
  await revealHint(page, 'parity');
  await closeHints(page);
  await winRound(page);

  const panel = byId(page, 'result-panel');
  await expect(byId(page, 'play-screen')).toHaveAttribute('data-status', 'won');
  await expect(panel).toHaveAttribute('data-outcome', 'won');
  await expect(panel).toHaveAccessibleName('You won!');
  await expect(byId(page, 'result-title')).toHaveText('You won!');
  await expect(byId(page, 'result-title')).toBeFocused(); // the focus moves here so a screen reader starts at the result
  await expect(byId(page, 'result-secret')).toHaveText(String(SECRET));
  await expect(byId(page, 'result-line')).toHaveText('You found it in 2 guesses.');
  await expect(lives(page)).toHaveText('3 lives left'); // 2 of the 5 attempts were used
  await expect(page.locator('#live-assertive')).toContainText(`You won! The number was ${SECRET}.`);

  // The clues give way to the result; the board stays on show but cannot be played.
  await expect(byId(page, 'range-bar')).toBeHidden();
  await expect(byId(page, 'reaction')).toBeHidden();
  await expect(byId(page, 'selection-display')).toBeHidden();
  await expect(byId(page, 'guess-button')).toBeHidden();
  await expect(byId(page, 'board')).toHaveAttribute('data-disabled', 'true');
  await expect(tile(page, 14)).toBeDisabled();
  await expect(tile(page, 14)).toHaveAttribute('data-guess', 'correct');
  await expect(tile(page, 14)).toHaveAccessibleName('14, your correct guess');
  await expect(byId(page, 'play-again-button')).toBeEnabled();
  await expect(byId(page, 'back-home-button')).toBeEnabled();

  // A win is celebrated with a short burst of confetti that clears itself away.
  expect(await confettiSeen(page)).toBe(true);
  await expect(byId(page, 'confetti')).toHaveCount(0);
});

test('losing shows what the number was and how close the clues had got, without a celebration', async ({ page }) => {
  await watchConfetti(page);
  await startGame(page);
  await loseRound(page);

  const panel = byId(page, 'result-panel');
  await expect(byId(page, 'play-screen')).toHaveAttribute('data-status', 'lost');
  await expect(panel).toHaveAttribute('data-outcome', 'lost');
  await expect(panel).toHaveAccessibleName('Round over');
  await expect(byId(page, 'result-title')).toHaveText('Round over');
  await expect(byId(page, 'result-title')).toBeFocused();
  await expect(byId(page, 'result-secret')).toHaveText(String(SECRET));
  await expect(byId(page, 'needed-line')).toContainText(`This is what you'd have needed: ${SECRET}.`);
  await expect(byId(page, 'needed-line')).toContainText('between 4 and 28'); // after 1, 30, 2, 29 and 3
  await expect(lives(page)).toHaveText('No lives left');
  await expect(byId(page, 'hearts')).toHaveAttribute('data-empty', 'true');
  await expect(byId(page, 'hearts').locator('.heart[data-state="lost"]')).toHaveCount(5);
  await expect(page.locator('#live-assertive')).toContainText(`Round over. The number was ${SECRET}.`);
  await expect(byId(page, 'board')).toHaveAttribute('data-disabled', 'true');
  await expect(tile(page, 5)).toBeDisabled();
  await expect(byId(page, 'guess-button')).toBeHidden();
  expect(await confettiSeen(page)).toBe(false);

  // Play again gives a fresh round: all lives, all hints, an open board.
  await byId(page, 'play-again-button').click();
  await expect(panel).toHaveCount(0);
  await expect(byId(page, 'play-screen')).toHaveAttribute('data-status', 'playing');
  await expect(lives(page)).toHaveText('5 lives left');
  await expect(byId(page, 'hint-badge')).toHaveText('3');
  await expect(tile(page, 5)).toBeEnabled();
  await expect(guessedTiles(page)).toHaveCount(0);
});

test('Node-only rules: a close guess is warm, a missed clue is called out, and the points add up', async ({
  page,
}) => {
  test.skip(isDotnet, DOTNET_SKIP_REASON);
  await startGame(page);

  await test.step('a wrong guess within three of the number is flagged as warm', async () => {
    await guess(page, 16); // two away from 14
    await expect(byId(page, 'warm-chip')).toBeVisible();
    await expect(byId(page, 'warm-chip')).toHaveText('Warm: within 3!');
    // What can be seen: a phone has room for "Warm" beside the headline, a wider screen has room for all of it.
    const roomForAll = (page.viewportSize()?.width ?? 0) >= 560;
    await expect(byId(page, 'warm-chip')).toHaveText(roomForAll ? 'Warm: within 3!' : 'Warm', { useInnerText: true });
    await expect(byId(page, 'range-text')).toHaveText('Between 1 and 15');
    await guess(page, 10); // four away
    await expect(byId(page, 'warm-chip')).toBeHidden();
    await expect(byId(page, 'range-text')).toHaveText('Between 11 and 15');
  });

  await test.step('a guess the clues had already ruled out is accepted, costs a life and changes nothing else', async () => {
    await guess(page, 5); // the clues already said it is above 10
    await expect(lives(page)).toHaveText('2 lives left');
    await expect(byId(page, 'range-text')).toHaveText('Between 11 and 15');
    await expect(byId(page, 'reaction')).toHaveAttribute('data-kind', 'missed_clue');
    await expect(byId(page, 'reaction')).toHaveAttribute('data-tone', 'warning');
    await expect(headline(page)).toHaveText(/^(Hold on!|Wait a moment!|Oops, you knew that one!)$/);
    await expect(line(page)).toHaveText(
      "You already learned it's higher than 10 — 5 can't be it. That one cost a heart.",
    );
    await expect(tile(page, 5)).toHaveClass(/is-missed/);
    await expect(tile(page, 5)).toHaveAccessibleName(
      '5, guessed, too low, the number is higher, this guess was a missed clue',
    );
  });

  await test.step('a win adds lives and unused hints and takes off the missed clue', async () => {
    await revealHint(page, 'parity');
    await closeHints(page);
    await winRound(page); // 4 guesses: 1 life left, 2 hints unused, 1 missed clue
    await expect(byId(page, 'score-total')).toHaveText('+80');
    await expect(byId(page, 'score-breakdown').locator('li')).toHaveText([
      'Base for winning+50',
      'Lives left (1 × 20)+20',
      'Hints not used (2 × 10)+20',
      'Missed clues (1 × 10)−10',
    ]);
    await expect(byId(page, 'streak-text')).toHaveText('Streak: 1 win');
  });

  await test.step('a loss earns 5 points and ends the streak', async () => {
    await byId(page, 'play-again-button').click();
    await expect(byId(page, 'play-screen')).toHaveAttribute('data-status', 'playing');
    await loseRound(page);
    await expect(byId(page, 'score-total')).toHaveText('+5');
    await expect(byId(page, 'score-breakdown')).toHaveCount(0);
    await expect(byId(page, 'streak-text')).toHaveText('Streak reset. Next win starts a new one.');
  });
});

// ---------------------------------------------------------------------------------------------
// Leaving a round
// ---------------------------------------------------------------------------------------------

test('leaving a round that has a guess asks first; keeping it changes nothing and leaving drops it', async ({ page }) => {
  await startGame(page);
  await guess(page, 10);
  const dialog = byId(page, 'confirm-dialog');

  await byId(page, 'back-button').click();
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Leave this round?');
  await expect(dialog).toContainText("Your current round won't be saved.");
  await expect(byId(page, 'confirm-ok')).toHaveText('Leave round');
  await expect(byId(page, 'confirm-cancel')).toHaveText('Keep playing');
  await expect(byId(page, 'confirm-cancel')).toBeFocused(); // the safe choice has the focus

  // Keeping the round leaves it exactly as it was.
  await byId(page, 'confirm-cancel').click();
  await expect(dialog).toHaveCount(0);
  expect(await currentHash(page)).toBe('#/play');
  await expect(lives(page)).toHaveText('4 lives left');
  await expect(tile(page, 10)).toHaveAttribute('data-guess', 'higher');

  // Escape is "keep playing" too.
  await byId(page, 'back-button').click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  expect(await currentHash(page)).toBe('#/play');

  // Leaving takes the player home, and the round is gone: it was never finished, so it is not in the history either.
  await byId(page, 'back-button').click();
  await byId(page, 'confirm-ok').click();
  await expect(byId(page, 'home-screen')).toBeVisible();
  expect(await currentHash(page)).toBe('#/home');
  await expect(byId(page, 'empty-state')).toBeVisible();
  expect(await page.evaluate(() => window.sessionStorage.getItem('numberQuest.sessionId'))).toBeNull();
});

test('leaving before the first guess does not ask', async ({ page }) => {
  await startGame(page);
  await select(page, 7); // a tile that was picked but never played is not progress
  await byId(page, 'back-button').click();

  // The question would have kept the player here until it was answered.
  await expect(byId(page, 'home-screen')).toBeVisible();
  await expect(byId(page, 'confirm-dialog')).toHaveCount(0);
  expect(await currentHash(page)).toBe('#/home');
});

// ---------------------------------------------------------------------------------------------
// Layout, focus and motion
// ---------------------------------------------------------------------------------------------

test('there is no sideways scrolling at this viewport, and recent games stay inside it', async ({ page, request }) => {
  const name = uniqueName('Ui');
  // Six finished games: more than one page of "Recent games", oldest first here, newest last.
  await seedPlayer(request, name, [win(10), loss(), win(), win(20, 30), loss(), win(5)]);

  await page.goto('/');
  await expectNoSideScroll(page, 'the welcome screen');
  await signIn(page, name, { open: false });

  const rows = byId(page, 'game-row');
  await expect(rows).toHaveCount(5); // five to a page
  await expect(byId(page, 'history-page')).toHaveText('1–5 of 6');
  await expectNoSideScroll(page, 'Home');
  const width = page.viewportSize()?.width ?? 0;
  for (let index = 0; index < 5; index++) {
    const box = await rows.nth(index).boundingBox();
    expect(box, `row ${index + 1} is on screen`).not.toBeNull();
    expect(box?.x ?? -1, `row ${index + 1} starts inside the viewport`).toBeGreaterThanOrEqual(0);
    expect((box?.x ?? 0) + (box?.width ?? 0), `row ${index + 1} ends inside the viewport`).toBeLessThanOrEqual(width + 0.5);
  }
  // Each row says what it is in words: the newest game first (a win on the second guess, with no hints).
  await expect(rows.first()).toContainText('Win');
  await expect(rows.first()).toContainText('Number 14');
  await expect(rows.first()).toContainText('2 of 5 tries');
  await expect(rows.first()).toContainText('No hints');
  await expect(rows.first().getByTestId('game-points')).toHaveText(/^\+\d+ pts$/);

  await startRound(page);
  await expectNoSideScroll(page, 'the play screen');
  await winRound(page);
  await expectNoSideScroll(page, 'the result panel');
});

test('the main controls are big enough to tap', async ({ page }) => {
  await page.goto('/');
  await expectTapTarget(byId(page, 'name-input'), 'the name field');
  await expectTapTarget(byId(page, 'start-button'), "the Let's play button");

  await signIn(page, uniqueName('Ui'), { open: false });
  for (const [id, what] of [
    ['play-button', 'Play'],
    ['logo', 'the logo'],
    ['theme-toggle', 'the theme switch'],
    ['logout-button', 'log out'],
  ] as const) {
    await expectTapTarget(byId(page, id), what);
  }

  await startRound(page);
  for (const [id, what] of [
    ['back-button', 'the back button'],
    ['round-log-button', 'the round log button'],
    ['hint-button', 'the lightbulb'],
    ['guess-button', 'the Guess button'],
  ] as const) {
    await expectTapTarget(byId(page, id), what);
  }
  await expectTapTarget(tile(page, 1), 'a tile');
  await expectTapTarget(tile(page, 30), 'the last tile');

  // The hint sheet grows out of the lightbulb on a wide screen, so it is measured again until it has settled.
  await openHints(page);
  for (const card of CARDS) await expectTapTarget(byId(page, `hint-card-${card.type}`), `the ${card.name} card`);
  await expectTapTarget(byId(page, 'hint-close'), 'the close button of the sheet');
  await expectTapTarget(byId(page, 'suggest-button'), 'Suggest next guess');
  await byId(page, 'suggest-button').click();
  await expect(byId(page, 'suggestion-chip')).toBeVisible();
  await expectTapTarget(byId(page, 'suggestion-chip'), 'the suggestion chip');

  // And the two answers to "Leave this round?".
  await guess(page, 10);
  await byId(page, 'back-button').click();
  await expectTapTarget(byId(page, 'confirm-ok'), 'Leave round');
  await expectTapTarget(byId(page, 'confirm-cancel'), 'Keep playing');
});

test('keyboard focus is clearly visible on every control the Tab key reaches', async ({ page }) => {
  await startGame(page);

  // A new screen puts the focus on its heading; each Tab then moves on to the next control. The whole board is
  // one tab stop (the arrow keys move inside it), and Guess is skipped while it is disabled.
  const stops = [byId(page, 'back-button'), byId(page, 'round-log-button'), byId(page, 'hint-button'), tile(page, 1)];
  for (const stop of stops) {
    await page.keyboard.press('Tab');
    await expect(stop).toBeFocused();
    await expect(stop).toHaveCSS('outline-style', 'solid');
    const width = await stop.evaluate((el) => parseFloat(getComputedStyle(el).outlineWidth));
    expect(width).toBeGreaterThanOrEqual(2);
  }

  // Back on the lightbulb, Enter opens the sheet and the first card is the one that shows the ring.
  await byId(page, 'hint-button').focus();
  await page.keyboard.press('Enter');
  await expect(byId(page, 'hint-sheet')).toBeVisible();
  await expect(byId(page, 'hint-card-parity')).toBeFocused();
  await expect(byId(page, 'hint-card-parity').locator('.hint-front')).toHaveCSS('outline-style', 'solid');

  // Escape closes the sheet and the focus (and its ring) comes back to the lightbulb.
  await page.keyboard.press('Escape');
  await expect(byId(page, 'hint-sheet')).toBeHidden();
  await expect(byId(page, 'hint-button')).toBeFocused();
  await expect(byId(page, 'hint-button')).toHaveCSS('outline-style', 'solid');

  // The arrow keys move between tiles.
  await tile(page, 1).focus();
  await page.keyboard.press('ArrowRight');
  await expect(tile(page, 2)).toBeFocused();
  await page.keyboard.press('End');
  await expect(tile(page, 30)).toBeFocused();
  await page.keyboard.press('Home');
  await expect(tile(page, 1)).toBeFocused();
});

test('with "reduce motion" on there is no countdown, nothing animates and the score shows at once', async ({
  page,
}) => {
  await watchConfetti(page);
  await page.goto('/');
  const screen = page.locator('.screen');

  await test.step('with motion allowed the screen slides in (so the check below means something)', async () => {
    expect(await seconds(screen, 'animationDuration')).toBeGreaterThan(0.1);
  });

  await test.step('asking for reduced motion cuts the animations to almost nothing', async () => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    expect(await seconds(screen, 'animationDuration')).toBeLessThan(0.001);
  });

  await test.step('signing in goes straight to Home: the countdown is left out', async () => {
    await enterName(page, uniqueName('Ui'));
    await byId(page, 'start-button').click();
    // The countdown takes two and a half seconds; arriving sooner, without a tap, shows it was skipped.
    await expect(byId(page, 'home-screen')).toBeVisible({ timeout: 2000 });
    await expect(byId(page, 'countdown')).toHaveCount(0);
  });

  await test.step('the board and the screens do not move, and a win shows its final score straight away', async () => {
    await startRound(page);
    expect(await seconds(byId(page, 'play-screen'), 'animationDuration')).toBeLessThan(0.001);
    expect(await seconds(tile(page, 1), 'transitionDuration')).toBeLessThan(0.001);
    await guess(page, 10);
    await winRound(page);
    // 2 guesses leave 3 lives (+60) and no hint was used (+30): 50 + 60 + 30. A count-up would still be near 0 here.
    expect(await byId(page, 'score-total').textContent()).toBe('+140');
    expect(await confettiSeen(page)).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------
// The hint sheet
// ---------------------------------------------------------------------------------------------

test.describe('the hint sheet', () => {
  test('the lightbulb opens a sheet of three cards, and it closes with the button, Escape or a tap outside', async ({
    page,
  }) => {
    await startGame(page);
    const trigger = byId(page, 'hint-button');
    const sheet = byId(page, 'hint-sheet');

    await expect(trigger).toHaveAttribute('aria-haspopup', 'dialog');
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await expect(trigger).toHaveAccessibleName('Hints, 3 left');
    await expect(sheet).toBeHidden();

    await trigger.click();
    await expect(sheet).toBeVisible();
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    await expect(sheet).toHaveAccessibleName('Hints');
    await expect(sheet).toContainText('Hints never cost a life.');

    // Three cards, in the order of the game settings, each with a name, what it tells you and how to use it.
    await expect(page.locator('[data-testid^="hint-card-"]')).toHaveCount(3);
    for (const card of CARDS) {
      const button = byId(page, `hint-card-${card.type}`);
      await expect(button).toHaveAttribute('data-state', 'available');
      await expect(button).toContainText(card.name);
      await expect(button).toContainText(card.description);
      await expect(button).toContainText('Tap to reveal');
      await expect(button).toHaveAccessibleName(`${card.name}. ${card.description} Tap to reveal.`);
      await expect(byId(page, `hint-answer-${card.type}`)).toHaveText('');
    }
    // The first card has the focus, so a keyboard player can flip it straight away.
    await expect(byId(page, 'hint-card-parity')).toBeFocused();

    // Three ways out, and each hands the focus back to the lightbulb.
    await byId(page, 'hint-close').click();
    await expect(sheet).toBeHidden();
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await expect(trigger).toBeFocused();

    await trigger.click();
    await expect(sheet).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await expect(trigger).toBeFocused();

    await trigger.click();
    await expect(sheet).toBeVisible();
    await page.mouse.click(5, 5); // the dimmed page behind the sheet
    await expect(sheet).toBeHidden();
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await expect(trigger).toBeFocused();
  });

  test('each card reveals its answer once; the card then shows it and stops being an action', async ({ page }) => {
    await startGame(page);
    const hintRequests: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && request.url().endsWith('/hints')) hintRequests.push(request.postData() ?? '');
    });

    await openHints(page);
    for (const card of CARDS) {
      await test.step(card.name, async () => {
        const button = byId(page, `hint-card-${card.type}`);
        await expect(button).toBeEnabled();
        await button.click();

        // The card flips: it shows what was found out, says so in its name, and can no longer be used.
        await expect(byId(page, `hint-answer-${card.type}`)).toHaveText(card.answer);
        await expect(button).toHaveAttribute('data-state', 'used');
        await expect(button).toHaveClass(/is-flipped/);
        await expect(button).toHaveAccessibleName(`${card.name}: ${card.answer}`);
        await expect(button).toBeDisabled();
        await expect(page.locator('#live-polite')).toHaveText(`Hint: ${card.answer}.`);

        // Tapping it again does nothing.
        await button.click({ force: true });
      });
    }

    await letPageCatchUp(page);
    expect(hintRequests, 'one request per hint, none for the second taps').toEqual([
      '{"type":"parity"}',
      '{"type":"prime"}',
      '{"type":"divisibility"}',
    ]);
  });

  test('the badge on the lightbulb counts down as hints are used, by tap, Enter or Space', async ({ page }) => {
    await startGame(page);
    const trigger = byId(page, 'hint-button');
    const badge = byId(page, 'hint-badge');
    await expect(badge).toHaveText('3');
    await expect(trigger).toHaveAccessibleName('Hints, 3 left');
    await expect(trigger).toHaveAttribute('data-empty', 'false');

    await openHints(page);
    await expect(byId(page, 'hint-card-parity')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(byId(page, 'hint-answer-parity')).toHaveText('Even');
    await expect(badge).toHaveText('2');
    await expect(trigger).toHaveAccessibleName('Hints, 2 left');

    await byId(page, 'hint-card-prime').focus();
    await page.keyboard.press('Space');
    await expect(byId(page, 'hint-answer-prime')).toHaveText('Not prime');
    await expect(badge).toHaveText('1');
    await expect(trigger).toHaveAccessibleName('Hints, 1 left');

    await byId(page, 'hint-card-divisibility').click();
    await expect(byId(page, 'hint-answer-divisibility')).toHaveText('Not divisible by 3; not divisible by 5');
    await expect(badge).toHaveText('0');
    await expect(trigger).toHaveAccessibleName('Hints, 0 left');
    await expect(trigger).toHaveAttribute('data-empty', 'true');

    // Nothing left to use, but the lightbulb still opens the sheet to read what was found out.
    await closeHints(page);
    await expect(trigger).toBeEnabled();
    await openHints(page);
    await expect(byId(page, 'hint-answer-parity')).toHaveText('Even');
  });

  test('a used hint stays visible when the sheet is opened again, and after a reload', async ({ page }) => {
    await startGame(page);
    expect(await revealHint(page, 'prime')).toBe('Not prime');
    await closeHints(page);

    await openHints(page);
    await expect(byId(page, 'hint-card-prime')).toHaveAttribute('data-state', 'used');
    await expect(byId(page, 'hint-answer-prime')).toHaveText('Not prime');
    await expect(byId(page, 'hint-card-parity')).toHaveAttribute('data-state', 'available');
    await closeHints(page);

    // The round is kept on the server, so the answer is still there after a reload.
    await page.reload();
    await expect(byId(page, 'play-screen')).toBeVisible();
    await expect(tile(page, 1)).toBeVisible();
    await expect(byId(page, 'hint-badge')).toHaveText('2');
    await openHints(page);
    await expect(byId(page, 'hint-card-prime')).toHaveAttribute('data-state', 'used');
    await expect(byId(page, 'hint-card-prime')).toHaveClass(/is-flipped/);
    await expect(byId(page, 'hint-answer-prime')).toHaveText('Not prime');
    await expect(byId(page, 'hint-card-parity')).toHaveAttribute('data-state', 'available');
    await expect(byId(page, 'hint-card-parity')).toBeEnabled();
  });

  test('hints never change the lives, the range or the guesses', async ({ page, request }) => {
    await startGame(page);
    const sessionId = await currentSessionId(page);
    await guess(page, 10);
    const words = await headline(page).innerText();
    await expect(lives(page)).toHaveText('4 lives left');

    for (const card of CARDS) await revealHint(page, card.type);
    await closeHints(page);

    await expect(lives(page)).toHaveText('4 lives left');
    await expect(byId(page, 'hearts').locator('.heart[data-state="full"]')).toHaveCount(4);
    await expect(byId(page, 'range-text')).toHaveText('Between 11 and 30');
    await expect(guessedTiles(page)).toHaveCount(1);
    await expect(headline(page)).toHaveText(words); // a hint does not answer a guess, so the card stays as it was
    await expect(byId(page, 'hint-badge')).toHaveText('0');

    // The server agrees.
    const view = (await (await request.get(`/api/games/${sessionId}`)).json()) as {
      state: { status: string; attemptsRemaining: number; guesses: unknown[]; hints: unknown[] };
    };
    expect(view.state.status).toBe('playing');
    expect(view.state.attemptsRemaining).toBe(4);
    expect(view.state.guesses).toHaveLength(1);
    expect(view.state.hints).toHaveLength(3);
  });

  test('once the round is over the lightbulb is off, the cards are locked and the server refuses a hint', async ({
    page,
    request,
  }) => {
    await startGame(page);
    const sessionId = await currentSessionId(page);
    await revealHint(page, 'parity');
    await closeHints(page);
    await winRound(page);

    // The lightbulb is switched off, so the sheet cannot be opened (even by force).
    const trigger = byId(page, 'hint-button');
    await expect(trigger).toBeDisabled();
    await expect(trigger).toHaveAccessibleName('Hints, round over');
    await expect(byId(page, 'hint-badge')).toBeHidden();
    await trigger.click({ force: true });
    await expect(byId(page, 'hint-sheet')).toBeHidden();

    // Behind it, the used card keeps its answer and the others are locked.
    await expect(byId(page, 'hint-card-parity')).toHaveAttribute('data-state', 'used');
    await expect(byId(page, 'hint-answer-parity')).toHaveText('Even');
    for (const type of ['prime', 'divisibility'] as const) {
      await expect(byId(page, `hint-card-${type}`)).toHaveAttribute('data-state', 'locked');
      await expect(byId(page, `hint-card-${type}`)).toBeDisabled();
      await expect(byId(page, `hint-card-${type}`)).toHaveAttribute('aria-label', /Not available, the round is over\.$/);
    }

    // A request made without the page is refused as well, and nothing is added to the round.
    const refused = await request.post(`/api/games/${sessionId}/hints`, { data: { type: 'prime' } });
    expect(refused.status()).toBe(409);
    const body = (await refused.json()) as { accepted: boolean; code: string; state: { status: string; hints: unknown[] } };
    expect(body.accepted).toBe(false);
    expect(body.code).toBe('GAME_OVER');
    expect(body.state.status).toBe('won');
    expect(body.state.hints).toHaveLength(1);

    // The next round starts with all three hints again.
    await byId(page, 'play-again-button').click();
    await expect(byId(page, 'play-screen')).toHaveAttribute('data-status', 'playing');
    await expect(trigger).toBeEnabled();
    await expect(trigger).toHaveAccessibleName('Hints, 3 left');
    await openHints(page);
    for (const card of CARDS) {
      await expect(byId(page, `hint-card-${card.type}`)).toHaveAttribute('data-state', 'available');
      await expect(byId(page, `hint-answer-${card.type}`)).toHaveText('');
    }
  });

  // Closing the sheet hands the focus back to the lightbulb, so a keyboard player who types a number straight
  // afterwards has a button focused. Enter must still play the number, not press that button again.
  test('after the sheet closes, a typed number is still played with Enter', async ({ page }) => {
    await startGame(page);
    await openHints(page);
    await page.keyboard.press('Escape'); // the focus goes back to the lightbulb
    await expect(byId(page, 'hint-sheet')).toBeHidden();
    await expect(byId(page, 'hint-button')).toBeFocused();

    await page.keyboard.press('1');
    await page.keyboard.press('0');
    await expect(byId(page, 'selection-display')).toHaveText('10');
    await page.keyboard.press('Enter');
    await expect(lives(page)).toHaveText('4 lives left');
    await expect(tile(page, 10)).toHaveAttribute('data-guess', 'higher');
    await expect(byId(page, 'hint-sheet')).toBeHidden();
  });
});
