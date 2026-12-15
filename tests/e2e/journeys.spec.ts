// Whole journeys through the three screens (welcome, home, play), against the real server.
//
// The test server always picks the secret 14 (playwright.config.ts), so every journey knows which
// guesses are too low (below 14), too high (above 14) or right. Its in-memory database lives for
// the whole run, so every test makes its own player with uniqueName().
//
// Facts about the page that these tests lean on:
//   - tapping a tile selects it; tapping the same tile again, or pressing Guess, confirms it;
//   - a refused or failed guess leaves the tile selected, so the player can simply try again
//     (the shared guess() helper taps the tile first, so after a refusal it is not used again for
//     the same number: it would confirm on the first tap);
//   - the page only ever sends 1 to 30, so a refused guess is made by swapping what the page sends on
//     its way to the REAL server (see sendInstead), never by faking the answer.

import { expect, type Locator, type Page, test } from '@playwright/test';
import {
  byId,
  closeHints,
  DOTNET_SKIP_REASON,
  enterName,
  guess,
  isDotnet,
  loseRound,
  openHints,
  revealHint,
  SECRET,
  select,
  signIn,
  skipCountdown,
  startGame,
  tile,
  uniqueName,
  winRound,
} from './helpers.js';

// ---------------------------------------------------------------------------
// What the page says
// ---------------------------------------------------------------------------

const MAX_LIVES = 5;
const FULL_RANGE = 'Anywhere from 1 to 30';
/** What the page shows for "nothing selected" (an en dash). */
const NOTHING = '–';

/** The wordings the page picks from at random for each kind of answer (src/client/game/reactions.ts). */
const TOO_LOW_HEADLINES = ['Too low!', 'Aim higher!', 'Climb a little!', 'Up we go!'];
const TOO_HIGH_HEADLINES = ['Too high!', 'Come down a bit!', 'Aim lower!', 'Down we go!'];
const MISSED_CLUE_HEADLINES = ['Hold on!', 'Wait a moment!', 'Oops, you knew that one!'];

const KEY_PLAYER = 'numberQuest.player';
const KEY_SESSION = 'numberQuest.sessionId';
const KEY_ROUND = 'numberQuest.lastState';

/** Every guess request of the page, whichever round it belongs to. */
const GUESS_URL = '**/api/games/*/guesses';
/** Reading one round from the server (and nothing under it, such as /events or /guesses). */
const ROUND_URL = /\/api\/games\/[0-9a-f-]+$/;

/** What the server sends when it has no such round (src/server/app.ts, notFound()). */
const SESSION_NOT_FOUND = {
  accepted: false,
  sessionId: null,
  state: null,
  message: 'That game session does not exist. Start a new game.',
  code: 'SESSION_NOT_FOUND',
};

// ---------------------------------------------------------------------------
// Small helpers that only these journeys need
// ---------------------------------------------------------------------------

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A pattern that accepts exactly one of the given texts. */
const oneOf = (texts: readonly string[]): RegExp => new RegExp(`^(?:${texts.map(escapeRegExp).join('|')})$`);

const livesText = (left: number): string => (left <= 0 ? 'No lives left' : left === 1 ? '1 life left' : `${left} lives left`);

/** Tiles that carry a guess marker (data-guess), in any direction. */
const guessedTiles = (page: Page): Locator => page.locator('[data-testid^="tile-"][data-guess]');

const sessionValue = (page: Page, key: string): Promise<string | null> => page.evaluate((k) => window.sessionStorage.getItem(k), key);

/** The words say how many lives are left, and so do the hearts. */
async function expectLives(page: Page, left: number): Promise<void> {
  await expect(byId(page, 'lives-text')).toHaveText(livesText(left));
  await expect(byId(page, 'hearts').locator('[data-state="full"]')).toHaveCount(left);
  await expect(byId(page, 'hearts').locator('[data-state="lost"]')).toHaveCount(MAX_LIVES - left);
}

/** The reaction card for a guess below the secret ("higher" means: the number is higher than the guess). */
async function expectTooLow(page: Page, guessed: number): Promise<void> {
  await expect(byId(page, 'reaction')).toHaveAttribute('data-kind', 'higher');
  await expect(byId(page, 'reaction')).toHaveAttribute('data-tone', 'cool');
  await expect(byId(page, 'reaction-headline')).toHaveText(oneOf(TOO_LOW_HEADLINES));
  await expect(byId(page, 'reaction-line')).toContainText(String(guessed));
}

/** The reaction card for a guess above the secret. */
async function expectTooHigh(page: Page, guessed: number): Promise<void> {
  await expect(byId(page, 'reaction')).toHaveAttribute('data-kind', 'lower');
  await expect(byId(page, 'reaction')).toHaveAttribute('data-tone', 'warm');
  await expect(byId(page, 'reaction-headline')).toHaveText(oneOf(TOO_HIGH_HEADLINES));
  await expect(byId(page, 'reaction-line')).toContainText(String(guessed));
}

/** A round nobody has touched: five lives, three hints, the whole range, no guesses, nothing selected. */
async function expectFreshRound(page: Page): Promise<void> {
  await expect(byId(page, 'play-screen')).toHaveAttribute('data-status', 'playing');
  await expectLives(page, MAX_LIVES);
  await expect(byId(page, 'hint-badge')).toHaveText('3');
  await expect(byId(page, 'range-text')).toHaveText(FULL_RANGE);
  await expect(byId(page, 'reaction-headline')).toHaveText('Pick a number from 1 to 30');
  await expect(page.locator('[data-testid^="tile-"]')).toHaveCount(30);
  await expect(guessedTiles(page)).toHaveCount(0);
  await expect(page.locator('[data-testid^="tile-"].is-ruled-out')).toHaveCount(0);
  await expect(byId(page, 'selection-display')).toHaveText(NOTHING);
  await expect(byId(page, 'guess-button')).toBeDisabled();
  await expect(byId(page, 'result-panel')).toHaveCount(0);
}

/**
 * The page only offers 1 to 30, so a refused guess cannot be typed. This swaps what the page sends
 * for `raw` on its way to the real server and hands the server's own answer back to the page.
 */
async function sendInstead(page: Page, raw: string): Promise<void> {
  await page.route(GUESS_URL, async (route) => {
    const real = await route.fetch({ postData: JSON.stringify({ guess: raw }) });
    await route.fulfill({ response: real });
  });
}

interface GuessAnswer {
  readonly status: number;
  readonly accepted: boolean;
  readonly code: string | undefined;
}

/** Presses Guess, then returns what the server answered once the page has finished with the answer. */
async function pressGuess(page: Page): Promise<GuessAnswer> {
  const answered = page.waitForResponse((res) => res.request().method() === 'POST' && /\/api\/games\/[^/]+\/guesses$/.test(res.url()));
  await byId(page, 'guess-button').click();
  const response = await answered;
  const body = (await response.json()) as { accepted: boolean; code?: string };
  await expect(byId(page, 'guess-button')).toHaveAttribute('data-busy', 'false');
  return { status: response.status(), accepted: body.accepted, code: body.code };
}

/** Presses Tab until the element with this test id has the focus, the way a keyboard player would get there. */
async function tabTo(page: Page, testId: string, limit = 10): Promise<void> {
  const target = byId(page, testId);
  for (let presses = 0; presses < limit; presses++) {
    await page.keyboard.press('Tab');
    if (await target.evaluate((el) => el === document.activeElement)) return;
  }
  throw new Error(`The keyboard did not reach ${testId} within ${limit} presses`);
}

async function openRoundLog(page: Page): Promise<void> {
  await byId(page, 'round-log-button').click();
  await expect(byId(page, 'event-log')).toBeVisible();
}

const eventLines = (page: Page): Locator => byId(page, 'event-list').locator('li');

// ---------------------------------------------------------------------------
// A new player
// ---------------------------------------------------------------------------

test.describe('a new player', () => {
  // Protects the whole first-time path: the welcome form, the countdown that carries on by itself,
  // Home for somebody with no games, and a round that starts untouched under the player's own name.
  test('goes from the welcome screen through the countdown and Home to a fresh round', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' }); // the countdown is skipped for people who ask for less motion
    const name = uniqueName('New');

    await page.goto('/');
    await expect(byId(page, 'welcome-screen')).toBeVisible();
    await expect(page).toHaveURL(/#\/$/);
    await expect(page).toHaveTitle('Number Quest');
    await expect(byId(page, 'app-header')).toBeHidden(); // nobody is signed in yet
    await expect(byId(page, 'welcome-description')).toHaveText('Find the hidden number between 1 and 30 within five attempts.');

    await enterName(page, name);
    await byId(page, 'start-button').click();

    // The 3-2-1-GO lead-in greets the player by name and ends on its own: nothing is pressed here.
    await expect(byId(page, 'countdown')).toBeVisible();
    await expect(byId(page, 'countdown-greeting')).toHaveText(`Nice to meet you, ${name}!`);
    await expect(byId(page, 'countdown-step')).toHaveText(/^(3|2|1|GO!)$/);
    await expect(byId(page, 'home-screen')).toBeVisible({ timeout: 10_000 });
    await expect(byId(page, 'countdown')).toHaveCount(0);

    // Home for a player with no games yet.
    await expect(page).toHaveURL(/#\/home$/);
    await expect(page).toHaveTitle('Home · Number Quest');
    await expect(byId(page, 'home-greeting')).toHaveText(`Welcome, ${name}!`);
    await expect(byId(page, 'empty-state')).toBeVisible();
    await expect(byId(page, 'empty-state')).toContainText('Your story starts with one guess');
    await expect(byId(page, 'player-name')).toBeVisible();
    await expect(byId(page, 'player-name')).toHaveText(name);

    // Play ends on a fresh board, with the player's name still in the header.
    await byId(page, 'play-button').click();
    await expect(byId(page, 'play-screen')).toBeVisible();
    await expect(page).toHaveURL(/#\/play$/);
    await expect(page).toHaveTitle('Play · Number Quest');
    await expectFreshRound(page);
    await expect(byId(page, 'player-name')).toBeVisible();
    await expect(byId(page, 'player-name')).toHaveText(name);
  });
});

// ---------------------------------------------------------------------------
// Winning and losing
// ---------------------------------------------------------------------------

test.describe('winning and losing', () => {
  // Protects the example playthrough: clues narrow the range, hints are free, the right guess ends the
  // round, the board keeps the trail, everything is switched off afterwards, and Play again starts over.
  test('win journey: the example playthrough from the brief', async ({ page }) => {
    const name = await startGame(page, uniqueName('Win'));

    // Guess 10: too low. It costs a life and the range moves up.
    await guess(page, 10);
    await expectTooLow(page, 10);
    await expectLives(page, 4);
    await expect(byId(page, 'range-text')).toHaveText('Between 11 and 30');
    await expect(tile(page, 10)).toHaveAttribute('data-guess', 'higher');
    await expect(byId(page, 'warm-chip')).toBeHidden(); // 10 is 4 away from 14: not warm yet

    // The even/odd hint is free: the lives stay put and the badge counts down.
    expect(await revealHint(page, 'parity')).toBe('Even');
    await expect(byId(page, 'hint-card-parity')).toHaveAttribute('data-state', 'used');
    await closeHints(page);
    await expectLives(page, 4);
    await expect(byId(page, 'hint-badge')).toHaveText('2');
    await expect(byId(page, 'range-text')).toHaveText('Between 11 and 30');

    // Guess 16: too high. The range closes in from above.
    await guess(page, 16);
    await expectTooHigh(page, 16);
    await expectLives(page, 3);
    await expect(byId(page, 'range-text')).toHaveText('Between 11 and 15');
    await expect(tile(page, 16)).toHaveAttribute('data-guess', 'lower');
    await expect(byId(page, 'warm-chip')).toBeVisible(); // 16 is within 3 of 14

    // The prime hint: another free clue.
    expect(await revealHint(page, 'prime')).toBe('Not prime');
    await closeHints(page);
    await expectLives(page, 3);
    await expect(byId(page, 'hint-badge')).toHaveText('1');

    // Guess 14: the round is won, in three guesses.
    await guess(page, SECRET);
    await expect(byId(page, 'result-panel')).toBeVisible();
    await expect(byId(page, 'play-screen')).toHaveAttribute('data-status', 'won');
    await expect(byId(page, 'result-title')).toHaveText('You won!');
    await expect(byId(page, 'result-secret')).toHaveText(String(SECRET));
    await expect(byId(page, 'result-line')).toHaveText('You found it in 3 guesses.');
    await expectLives(page, 2);

    // The board stays on screen and marks the three guesses.
    await expect(tile(page, 10)).toHaveAttribute('data-guess', 'higher');
    await expect(tile(page, 16)).toHaveAttribute('data-guess', 'lower');
    await expect(tile(page, SECRET)).toHaveAttribute('data-guess', 'correct');
    await expect(guessedTiles(page)).toHaveCount(3);

    // Terminal state: guessing and hints are off, and the hint results that were earned stay.
    await expect(byId(page, 'guess-button')).toBeHidden();
    await expect(byId(page, 'guess-button')).toBeDisabled();
    await expect(tile(page, 3)).toBeDisabled();
    await expect(byId(page, 'board')).toHaveAttribute('data-disabled', 'true');
    await page.keyboard.press('5'); // typing a number no longer selects anything
    await expect(tile(page, 5)).not.toHaveClass(/is-selected/);
    await expect(byId(page, 'hint-button')).toBeDisabled();
    await expect(byId(page, 'hint-card-divisibility')).toHaveAttribute('data-state', 'locked');
    await expect(byId(page, 'hint-card-parity')).toHaveAttribute('data-state', 'used');
    await expect(byId(page, 'hint-answer-parity')).toHaveText('Even');
    await expect(byId(page, 'hint-answer-prime')).toHaveText('Not prime');

    // Play again: a fresh round at once for the same player, without reloading the page or asking the name.
    const playerBefore = await sessionValue(page, KEY_PLAYER);
    await page.evaluate(() => {
      (window as unknown as { __sameDocument?: boolean }).__sameDocument = true;
    });
    await expect(byId(page, 'play-again-button')).toBeEnabled();
    await byId(page, 'play-again-button').click();
    await expect(byId(page, 'result-panel')).toHaveCount(0);
    await expectFreshRound(page);
    await expect(byId(page, 'hint-button')).toBeEnabled();
    await expect(byId(page, 'hint-card-parity')).toHaveAttribute('data-state', 'available');
    await expect(byId(page, 'hint-answer-parity')).toHaveText('');
    await expect(byId(page, 'player-name')).toHaveText(name);
    await expect(page).toHaveURL(/#\/play$/);
    expect(await sessionValue(page, KEY_PLAYER)).toBe(playerBefore);
    expect(await sessionValue(page, KEY_SESSION)).toMatch(/^[0-9a-f-]{36}$/);
    expect(await page.evaluate(() => (window as unknown as { __sameDocument?: boolean }).__sameDocument === true)).toBe(true);
  });

  // Protects the loss path: five wrong guesses use up the hearts one by one, the secret is revealed with
  // what the clues had narrowed it down to, and the round is closed to guesses and hints.
  test('loss journey: five wrong guesses reveal the secret', async ({ page }) => {
    await startGame(page, uniqueName('Loss'));

    // 1, 30, 2 and 29 are all wrong and all inside the range the clues allow, so each costs one life.
    for (const [index, wrong] of [1, 30, 2, 29].entries()) {
      await guess(page, wrong);
      await expectLives(page, 4 - index);
    }
    await expect(byId(page, 'lives-text')).toHaveText('1 life left'); // the singular
    await expect(byId(page, 'range-text')).toHaveText('Between 3 and 28');

    // 13 is the fifth wrong guess, still below 14.
    await guess(page, 13);
    await expect(byId(page, 'result-panel')).toBeVisible();
    await expect(byId(page, 'play-screen')).toHaveAttribute('data-status', 'lost');
    await expect(byId(page, 'result-title')).toHaveText('Round over');
    await expect(byId(page, 'result-secret')).toHaveText(String(SECRET));
    await expect(byId(page, 'needed-line')).toContainText("This is what you'd have needed: 14.");
    await expect(byId(page, 'needed-line')).toContainText('between 14 and 28'); // 3-28 narrowed by 13
    await expectLives(page, 0);
    await expect(byId(page, 'lives-text')).toHaveText('No lives left');

    // Guessing and hints are off, but Play again is ready.
    await expect(byId(page, 'guess-button')).toBeHidden();
    await expect(byId(page, 'guess-button')).toBeDisabled();
    await expect(tile(page, 20)).toBeDisabled();
    await expect(byId(page, 'hint-button')).toBeDisabled();
    for (const type of ['parity', 'prime', 'divisibility']) {
      await expect(byId(page, `hint-card-${type}`)).toHaveAttribute('data-state', 'locked');
    }
    await expect(byId(page, 'play-again-button')).toBeEnabled();
    await expect(byId(page, 'back-home-button')).toBeEnabled();
  });

  // Protects the way back: "Back to home" after a finished round needs no question, lands on Home, and
  // the lost game is already in the recent list.
  test('after a loss, Back to home lands on Home with the lost game in the recent list', async ({ page }) => {
    const name = await startGame(page, uniqueName('Back'));
    await loseRound(page);
    await expect(byId(page, 'result-title')).toHaveText('Round over');

    await byId(page, 'back-home-button').click();
    await expect(byId(page, 'home-screen')).toBeVisible();
    await expect(page).toHaveURL(/#\/home$/);
    await expect(byId(page, 'confirm-dialog')).toHaveCount(0); // a finished round is not worth a warning
    await expect(byId(page, 'play-screen')).toHaveCount(0);
    await expect(byId(page, 'player-name')).toHaveText(name);

    // One game now, so the dashboard replaces the empty state, and the greeting knows the player.
    await expect(byId(page, 'game-row')).toHaveCount(1);
    await expect(byId(page, 'game-row')).toHaveAttribute('data-result', 'loss');
    await expect(byId(page, 'game-row')).toContainText('Loss');
    await expect(byId(page, 'game-row')).toContainText(`Number ${SECRET}`);
    await expect(byId(page, 'empty-state')).toBeHidden();
    await expect(byId(page, 'dashboard')).toBeVisible();
    await expect(byId(page, 'home-greeting')).toHaveText(`Welcome back, ${name}!`);
    await expect(byId(page, 'stat-games')).toHaveText('1');
    await expect(byId(page, 'stat-wins')).toHaveText('0');
  });

  // Protects the scoring a player sees across several rounds, from the result panel to Home:
  //   win = 50 + 20 x lives left + 10 x unused hints, loss = 5, and a streak is wins in a row.
  test('points and the streak add up across three rounds', async ({ page }) => {
    test.skip(isDotnet, DOTNET_SKIP_REASON);
    await startGame(page, uniqueName('Pts'));

    // Round 1: one wrong guess and one hint, then the win. 2 guesses used = 3 lives left, 2 hints unused.
    await guess(page, 10);
    await revealHint(page, 'parity');
    await closeHints(page);
    await winRound(page);
    await expect(byId(page, 'score-total')).toHaveText('+130'); // 50 + 3 x 20 + 2 x 10, counted up on screen
    await expect(byId(page, 'score-breakdown').locator('li')).toHaveText([
      /Base for winning\s*\+50/,
      /Lives left \(3 × 20\)\s*\+60/,
      /Hints not used \(2 × 10\)\s*\+20/,
    ]);
    await expect(byId(page, 'streak-text')).toHaveText('Streak: 1 win');

    // Round 2: right first time. 4 lives left, 3 hints unused.
    await byId(page, 'play-again-button').click();
    await expectFreshRound(page);
    await winRound(page);
    await expect(byId(page, 'result-line')).toHaveText('You found it with your very first guess!');
    await expect(byId(page, 'score-total')).toHaveText('+160'); // 50 + 4 x 20 + 3 x 10
    await expect(byId(page, 'streak-text')).toHaveText('Streak: 2 wins in a row');

    // Round 3: a loss is worth 5 and ends the streak.
    await byId(page, 'play-again-button').click();
    await expectFreshRound(page);
    await loseRound(page);
    await expect(byId(page, 'score-total')).toHaveText('+5');
    await expect(byId(page, 'streak-text')).toHaveText('Streak reset. Next win starts a new one.');

    // Home adds it all up: 130 + 160 + 5 points, newest game first.
    await byId(page, 'back-home-button').click();
    const rows = byId(page, 'game-row');
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toHaveAttribute('data-result', 'loss');
    await expect(rows.nth(1)).toHaveAttribute('data-result', 'win');
    await expect(rows.nth(2)).toHaveAttribute('data-result', 'win');
    await expect(byId(page, 'game-points')).toHaveText(['+5 pts', '+160 pts', '+130 pts']);
    await expect(byId(page, 'stat-points')).toHaveText('295');
    await expect(byId(page, 'stat-games')).toHaveText('3');
    await expect(byId(page, 'stat-wins')).toHaveText('2');
    await expect(byId(page, 'stat-rate')).toHaveText('66.7%');
    await expect(byId(page, 'stat-streak')).toHaveText('0');
    await expect(byId(page, 'stat-best')).toHaveText('2');
  });
});

// ---------------------------------------------------------------------------
// What the board does with a guess
// ---------------------------------------------------------------------------

test.describe('guesses on the board', () => {
  // Protects the one rule that is not "refused": a valid new guess outside the range the clues allow IS
  // accepted. It costs a life, the range does not move, it points at the clue it ignored, and it costs
  // 10 points if the round is won.
  test('a guess the clues had already ruled out is accepted, costs a life and does not move the range', async ({ page }) => {
    test.skip(isDotnet, DOTNET_SKIP_REASON);
    await startGame(page, uniqueName('Missed'));

    await guess(page, 10);
    await expect(byId(page, 'range-text')).toHaveText('Between 11 and 30');
    // Tile 3 is faded as ruled out, but it can still be tapped.
    await expect(tile(page, 3)).toHaveClass(/is-ruled-out/);
    await expect(tile(page, 3)).toBeEnabled();

    await guess(page, 3);
    await expectLives(page, 3);
    await expect(byId(page, 'range-text')).toHaveText('Between 11 and 30'); // unchanged: 3 taught nothing new
    await expect(byId(page, 'reaction')).toHaveAttribute('data-kind', 'missed_clue');
    await expect(byId(page, 'reaction-headline')).toHaveText(oneOf(MISSED_CLUE_HEADLINES));
    await expect(byId(page, 'reaction-line')).toContainText("it's higher than 10");
    await expect(byId(page, 'reaction-line')).toContainText("3 can't be it");
    await expect(tile(page, 3)).toHaveClass(/is-missed/);
    await expect(tile(page, 3)).toHaveAttribute('data-guess', 'higher');
    await expect(tile(page, 3)).toHaveAttribute('aria-label', /this guess was a missed clue/);

    // Winning after a missed clue: 50 + 2 lives x 20 + 3 hints x 10 - 1 missed clue x 10 = 110.
    await winRound(page);
    await expect(byId(page, 'score-total')).toHaveText('+110');
    await expect(byId(page, 'score-breakdown')).toContainText(/Missed clues \(1 × 10\)\s*−10/);
  });

  // Protects the last step of narrowing down: when the clues leave one number, the page says so in words
  // and points at its tile, and that number then wins the round.
  test('when the clues leave a single number, the page says so and points at its tile', async ({ page }) => {
    await startGame(page, uniqueName('Only'));

    await guess(page, 13); // too low: 14 to 30 is left
    await expect(byId(page, 'range-text')).toHaveText('Between 14 and 30');
    await expect(tile(page, SECRET)).not.toHaveClass(/is-only/);

    await guess(page, 15); // too high: only 14 is left
    await expectLives(page, 3);
    await expect(byId(page, 'range-text')).toHaveText(`It must be ${SECRET}!`);
    await expect(tile(page, SECRET)).toHaveClass(/is-only/);
    await expect(tile(page, SECRET)).toHaveAttribute('aria-label', /the only number left/);
    await expect(byId(page, 'warm-chip')).toBeVisible(); // 15 is next door to 14

    await winRound(page);
    await expect(byId(page, 'result-line')).toHaveText('You found it in 3 guesses.');
  });

  // Protects "refused input never costs a life": for each kind of refusal the page explains it kindly and
  // nothing moves (lives, range, tiles), and the player can carry on with the same pick.
  test('input the server refuses never costs a life, and the page explains it kindly', async ({ page }) => {
    const refusals = [
      { raw: '', code: 'EMPTY_GUESS', headline: 'Pick a number first', line: 'Tap a tile or type a number from 1 to 30.' },
      { raw: '10abc', code: 'NOT_A_NUMBER', headline: 'Whole numbers only', line: 'Use a number from 1 to 30. No heart lost.' },
      { raw: '7.5', code: 'NOT_INTEGER', headline: 'Whole numbers only', line: 'Use a number from 1 to 30. No heart lost.' },
      { raw: '31', code: 'OUT_OF_RANGE', headline: 'Out of range', line: 'Choose a number from 1 to 30. No heart lost.' },
      { raw: '0', code: 'OUT_OF_RANGE', headline: 'Out of range', line: 'Choose a number from 1 to 30. No heart lost.' },
    ];
    await startGame(page, uniqueName('Refuse'));
    await guess(page, 10);
    await expectLives(page, 4);
    await select(page, 12); // stays selected through every refusal below

    for (const refusal of refusals) {
      await test.step(`the server refuses ${JSON.stringify(refusal.raw)} as ${refusal.code}`, async () => {
        await sendInstead(page, refusal.raw);
        const answer = await pressGuess(page);
        await page.unroute(GUESS_URL);

        expect(answer.accepted).toBe(false);
        expect(answer.code).toBe(refusal.code);
        await expect(byId(page, 'reaction')).toHaveAttribute('data-kind', 'invalid');
        await expect(byId(page, 'reaction-headline')).toHaveText(refusal.headline);
        await expect(byId(page, 'reaction-line')).toHaveText(refusal.line);
        // Nothing moved: same lives, same range, only the earlier guess on the board.
        await expectLives(page, 4);
        await expect(byId(page, 'range-text')).toHaveText('Between 11 and 30');
        await expect(guessedTiles(page)).toHaveCount(1);
        await expect(tile(page, 10)).toHaveAttribute('data-guess', 'higher');
        // The pick is kept, so the player does not have to choose again.
        await expect(byId(page, 'selection-display')).toHaveText('12');
        await expect(byId(page, 'guess-button')).toBeEnabled();
      });
    }

    // A real guess then goes through and the explanation gives way to the normal answer.
    const real = await pressGuess(page);
    expect(real.accepted).toBe(true);
    await expectLives(page, 3);
    await expect(byId(page, 'range-text')).toHaveText('Between 13 and 30');
    await expectTooLow(page, 12);
    await expect(tile(page, 12)).toHaveAttribute('data-guess', 'higher');
  });

  // Protects the real "repeated guess" rule, through both ways of confirming a tile: pressing Guess, and
  // tapping the tile a second time.
  test('a repeated guess is refused with "Already tried!" and costs nothing', async ({ page }) => {
    await startGame(page, uniqueName('Again'));
    await guess(page, 10);
    await expectLives(page, 4);

    // Pick 10 again and press Guess.
    await select(page, 10);
    const first = await pressGuess(page);
    expect(first.accepted).toBe(false);
    expect(first.code).toBe('DUPLICATE_GUESS');
    await expect(byId(page, 'reaction')).toHaveAttribute('data-kind', 'duplicate');
    await expect(byId(page, 'reaction-headline')).toHaveText('Already tried!');
    await expect(byId(page, 'reaction-line')).toHaveText('You tried 10 already. It was too low. No heart lost.');
    await expectLives(page, 4);
    await expect(byId(page, 'range-text')).toHaveText('Between 11 and 30');
    await expect(guessedTiles(page)).toHaveCount(1);
    await expect(byId(page, 'selection-display')).toHaveText(NOTHING); // the repeated pick is cleared

    // A new guess changes the card, so the second refusal below is plainly a new one.
    await guess(page, 16);
    await expectTooHigh(page, 16);
    await expectLives(page, 3);

    // Tapping the guessed tile twice (select, then confirm) is refused the same way.
    await select(page, 16);
    await select(page, 16);
    await expect(byId(page, 'reaction')).toHaveAttribute('data-kind', 'duplicate');
    await expect(byId(page, 'reaction-line')).toHaveText('You tried 16 already. It was too high. No heart lost.');
    await expect(byId(page, 'guess-button')).toHaveAttribute('data-busy', 'false');
    await expectLives(page, 3);
    await expect(byId(page, 'range-text')).toHaveText('Between 11 and 15');
    await expect(guessedTiles(page)).toHaveCount(2);
  });

  // Protects "nothing selected": Guess is disabled, Enter only nudges the player and sends nothing, and
  // Esc takes a selection back.
  test('with nothing selected, Guess is disabled and Enter sends nothing', async ({ page }) => {
    const sent: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && request.url().endsWith('/guesses')) sent.push(request.url());
    });
    await startGame(page, uniqueName('Empty'));

    await expect(byId(page, 'selection-display')).toHaveText(NOTHING);
    await expect(byId(page, 'guess-button')).toBeDisabled();

    // Enter with nothing picked: a gentle nudge, no request, no life lost.
    await page.keyboard.press('Enter');
    await expect(byId(page, 'reaction')).toHaveAttribute('data-kind', 'invalid');
    await expect(byId(page, 'reaction-headline')).toHaveText('Pick a number first');
    await expectLives(page, MAX_LIVES);
    await expect(guessedTiles(page)).toHaveCount(0);
    await page.evaluate(() => 0); // a round trip to the page, so a request sent by that Enter would have been seen by now
    expect(sent).toHaveLength(0);

    // Picking a tile enables Guess; Esc takes the pick back and disables it again.
    await select(page, 7);
    await expect(byId(page, 'selection-display')).toHaveText('7');
    await expect(byId(page, 'guess-button')).toBeEnabled();
    await page.keyboard.press('Escape');
    await expect(byId(page, 'selection-display')).toHaveText(NOTHING);
    await expect(byId(page, 'guess-button')).toBeDisabled();
    await expect(tile(page, 7)).not.toHaveClass(/is-selected/);
    expect(sent).toHaveLength(0);
  });

  // Protects the typing shortcut that replaced the old guess field: digits build a number that is always
  // a possible guess (so 31 and 0 can never be sent), Backspace and Esc edit it, Enter confirms it.
  test('typed digits stay inside 1 to 30, and Backspace and Esc edit them', async ({ page }) => {
    await startGame(page, uniqueName('Digits'));
    const shown = byId(page, 'selection-display');
    await expect(shown).toHaveText(NOTHING);

    await page.keyboard.press('0'); // 0 is not a guess
    await expect(shown).toHaveText(NOTHING);

    await page.keyboard.press('3');
    await page.keyboard.press('0'); // 30 is the top of the range
    await expect(shown).toHaveText('30');
    await expect(tile(page, 30)).toHaveClass(/is-selected/); // the typed number lights its tile

    await page.keyboard.press('Backspace');
    await expect(shown).toHaveText('3');
    await page.keyboard.press('1'); // 31 would be too big, so the number starts over with 1
    await expect(shown).toHaveText('1');
    await page.keyboard.press('7');
    await expect(shown).toHaveText('17');
    await page.keyboard.press('2'); // a third digit starts over too
    await expect(shown).toHaveText('2');

    await page.keyboard.press('Escape');
    await expect(shown).toHaveText(NOTHING);
    await page.keyboard.press('Backspace'); // nothing left to delete
    await expect(shown).toHaveText(NOTHING);

    // Enter confirms exactly what is on the display.
    await page.keyboard.type('12');
    await expect(shown).toHaveText('12');
    await page.keyboard.press('Enter');
    await expectLives(page, 4);
    await expect(tile(page, 12)).toHaveAttribute('data-guess', 'higher');
    await expect(shown).toHaveText(NOTHING);
  });
});

// ---------------------------------------------------------------------------
// The secret
// ---------------------------------------------------------------------------

test.describe('the secret', () => {
  // Protects the one thing the game depends on: the number is not sent to the browser, stored by it or
  // drawn on the page while the round is open, and is shown (only) once the round has ended.
  test('is not exposed while playing, and is shown once the round ends', async ({ page }) => {
    const bodies: Promise<string>[] = [];
    page.on('response', (response) => {
      if (response.url().includes('/api/games')) bodies.push(response.text().catch(() => ''));
    });

    await startGame(page, uniqueName('Hush'));
    await guess(page, 10);
    expect(await revealHint(page, 'divisibility')).toBe('Not divisible by 3; not divisible by 5');
    await closeHints(page);

    // The round log and a reload both ask the server about the round, so they are covered as well.
    await openRoundLog(page);
    await expect(eventLines(page)).toHaveCount(3);
    await byId(page, 'event-close').click();
    await expect(byId(page, 'event-log')).toBeHidden();
    await page.reload();
    await expect(byId(page, 'play-screen')).toBeVisible();
    await expectLives(page, 4);

    // Still playing: nothing the server said, nothing in storage, nothing on the page.
    const whileOpen = await Promise.all(bodies);
    expect(whileOpen.length).toBeGreaterThanOrEqual(5); // start, guess, hint, events, reload
    for (const body of whileOpen) expect(body).not.toContain('"secret"');
    const storage = await page.evaluate(() => JSON.stringify({ session: { ...window.sessionStorage }, local: { ...window.localStorage } }));
    expect(storage).not.toContain('secret');
    await expect(byId(page, 'result-panel')).toHaveCount(0);
    await expect(byId(page, 'result-secret')).toHaveCount(0);
    expect(await page.content()).not.toContain('secret');

    // Once the round ends the server shows it, and so does the page.
    await winRound(page);
    await expect(byId(page, 'result-secret')).toHaveText(String(SECRET));
    const all = await Promise.all(bodies);
    expect(all.slice(whileOpen.length).some((body) => body.includes(`"secret":${SECRET}`))).toBe(true);
    // A finished round is not kept in the tab.
    expect(await sessionValue(page, KEY_SESSION)).toBeNull();
    expect(await sessionValue(page, KEY_ROUND)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The round log
// ---------------------------------------------------------------------------

test.describe('the round log', () => {
  // Protects the log as a faithful record: what the player did, in order, in the server's own words,
  // including a refused guess, and a fresh list each time it is opened.
  test('lists what was done, in order, in the words the server gives', async ({ page }) => {
    await startGame(page, uniqueName('Log'));
    await guess(page, 10);
    await revealHint(page, 'parity');
    await closeHints(page);

    // A refused guess: the server sees "nope" and says NOT_A_NUMBER.
    await select(page, 12);
    await sendInstead(page, 'nope');
    const refused = await pressGuess(page);
    await page.unroute(GUESS_URL);
    expect(refused.code).toBe('NOT_A_NUMBER');
    await expectLives(page, 4);

    await openRoundLog(page);
    await expect(byId(page, 'event-status')).toHaveText('4 events recorded.');
    await expect(eventLines(page)).toHaveText([
      '#1 start: accepted → playing, 5 attempts, 3 hints, range 1–30',
      '#2 guess "10": accepted → playing, 4 attempts, 3 hints, range 11–30',
      '#3 hint "parity": accepted → playing, 4 attempts, 2 hints, range 11–30',
      '#4 guess "nope": rejected (NOT_A_NUMBER) → playing, 4 attempts, 2 hints, range 11–30',
    ]);
    await byId(page, 'event-close').click();
    await expect(byId(page, 'event-log')).toBeHidden();

    // More happens (a repeat, then a real guess); opening the log again shows the new entries after the old ones.
    await select(page, 10);
    await pressGuess(page); // DUPLICATE_GUESS
    await guess(page, 12);
    await openRoundLog(page);
    await expect(byId(page, 'event-status')).toHaveText('6 events recorded.');
    await expect(eventLines(page)).toHaveText([
      '#1 start: accepted → playing, 5 attempts, 3 hints, range 1–30',
      '#2 guess "10": accepted → playing, 4 attempts, 3 hints, range 11–30',
      '#3 hint "parity": accepted → playing, 4 attempts, 2 hints, range 11–30',
      '#4 guess "nope": rejected (NOT_A_NUMBER) → playing, 4 attempts, 2 hints, range 11–30',
      '#5 guess "10": rejected (DUPLICATE_GUESS) → playing, 4 attempts, 2 hints, range 11–30',
      '#6 guess "12": accepted → playing, 3 attempts, 2 hints, range 13–30',
    ]);
  });

  // Protects the dialog manners: it closes with its button or with Esc, and the focus goes back to the
  // button that opened it, so a keyboard player is not lost.
  test('closes with its button or with Esc, and focus goes back to the log button', async ({ page }) => {
    await startGame(page, uniqueName('LogKeys'));
    const trigger = byId(page, 'round-log-button');

    await openRoundLog(page);
    await byId(page, 'event-close').click();
    await expect(byId(page, 'event-log')).toBeHidden();
    await expect(trigger).toBeFocused();

    await openRoundLog(page);
    await page.keyboard.press('Escape');
    await expect(byId(page, 'event-log')).toBeHidden();
    await expect(trigger).toBeFocused();
  });
});

// ---------------------------------------------------------------------------
// Keyboard only
// ---------------------------------------------------------------------------

test.describe('keyboard only', () => {
  // Protects the whole route in without a mouse: Tab to the name, Enter to submit, Enter to skip the
  // countdown, Tab and Enter to start the round, then type a number and press Enter to guess it.
  test('type the name, skip the countdown, reach Play and guess with digits', async ({ page }) => {
    const name = uniqueName('Keys');
    await page.goto('/');
    await expect(byId(page, 'welcome-screen')).toBeVisible();

    // The page puts the focus on its title (so a phone keyboard does not pop up); one Tab reaches the name field.
    await page.keyboard.press('Tab');
    await expect(byId(page, 'name-input')).toBeFocused();
    await page.keyboard.type(name);
    await page.keyboard.press('Enter'); // Enter in the name field submits the form

    await expect(byId(page, 'countdown')).toBeVisible();
    await page.keyboard.press('Enter'); // Enter skips the countdown
    await expect(byId(page, 'home-screen')).toBeVisible();
    await expect(byId(page, 'home-greeting')).toBeFocused(); // the page moved the focus onto the new screen

    await page.keyboard.press('Tab');
    await expect(byId(page, 'play-button')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(byId(page, 'play-screen')).toBeVisible();
    await expectFreshRound(page);

    await page.keyboard.type('10');
    await expect(byId(page, 'selection-display')).toHaveText('10');
    await page.keyboard.press('Enter');
    await expectLives(page, 4);
    await expectTooLow(page, 10);
    await expect(tile(page, 10)).toHaveAttribute('data-guess', 'higher');
  });

  // Protects moving around the board by arrow keys, and confirming with Enter (first Enter selects, the
  // second confirms). The number of tiles per row depends on the screen, so it is read from the page.
  test('arrow keys move between tiles, and Enter selects and then confirms', async ({ page }) => {
    await startGame(page, uniqueName('Arrows'));
    await tabTo(page, 'tile-1');
    const columns = await byId(page, 'board').evaluate((board) => getComputedStyle(board).gridTemplateColumns.split(' ').length);

    await page.keyboard.press('ArrowRight');
    await expect(tile(page, 2)).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(tile(page, 2 + columns)).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(tile(page, 1 + columns)).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(tile(page, 1)).toBeFocused();
    await page.keyboard.press('End');
    await expect(tile(page, 30)).toBeFocused();
    await page.keyboard.press('Home');
    await expect(tile(page, 1)).toBeFocused();
    await page.keyboard.press('ArrowLeft'); // already at the start: stays put
    await expect(tile(page, 1)).toBeFocused();

    // Walk to tile 2, press Enter to select it, press Enter again to guess it.
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await expect(byId(page, 'selection-display')).toHaveText('2');
    await expect(tile(page, 2)).toHaveClass(/is-selected/);
    await expectLives(page, MAX_LIVES);
    await page.keyboard.press('Enter');
    await expectLives(page, 4);
    await expect(tile(page, 2)).toHaveAttribute('data-guess', 'higher');
  });

  // Protects the hint sheet for keyboard players: the lightbulb opens it, the first card is ready to flip
  // with Enter, Space flips the next, and Esc closes it with the focus back on the lightbulb.
  test('the hint sheet opens, a card flips with Enter, and Esc closes it with the focus back on the lightbulb', async ({ page }) => {
    await startGame(page, uniqueName('HintKeys'));
    await tabTo(page, 'hint-button');
    await page.keyboard.press('Enter');
    await expect(byId(page, 'hint-sheet')).toBeVisible();
    await expect(byId(page, 'hint-card-parity')).toBeFocused();

    await page.keyboard.press('Enter');
    await expect(byId(page, 'hint-answer-parity')).toHaveText('Even');
    await expect(byId(page, 'hint-badge')).toHaveText('2');
    await page.keyboard.press('Tab');
    await expect(byId(page, 'hint-card-prime')).toBeFocused();
    await page.keyboard.press('Space');
    await expect(byId(page, 'hint-answer-prime')).toHaveText('Not prime');

    await page.keyboard.press('Escape');
    await expect(byId(page, 'hint-sheet')).toBeHidden();
    await expect(byId(page, 'hint-button')).toBeFocused();
    await expect(byId(page, 'hint-badge')).toHaveText('1');
    await expectLives(page, MAX_LIVES); // hints are free
  });
});

// ---------------------------------------------------------------------------
// When something goes wrong
// ---------------------------------------------------------------------------

test.describe('failure handling', () => {
  // Protects the start-up screen: a server error is reported plainly, nothing pretends to be playable, and
  // "Try again" gets the game going once the server is back.
  test('configuration HTTP failure shows a message and recovers on retry', async ({ page }) => {
    await page.route('**/api/game-config', (route) => route.fulfill({ status: 503, body: 'down' }));
    await page.goto('/');
    await expect(byId(page, 'boot-failed')).toBeVisible();
    await expect(byId(page, 'boot-text')).toHaveText('Could not load the game settings (HTTP 503).');
    // No round exists yet, so the message must not claim any progress was kept.
    await expect(byId(page, 'boot-text')).not.toContainText('round');
    await expect(byId(page, 'boot-text')).not.toContainText('progress');
    await expect(byId(page, 'welcome-screen')).toHaveCount(0);
    await expect(byId(page, 'start-button')).toHaveCount(0);

    await page.unroute('**/api/game-config');
    await byId(page, 'boot-retry').click();
    await expect(byId(page, 'welcome-screen')).toBeVisible();
    await expect(byId(page, 'start-button')).toBeEnabled();
    await expect(byId(page, 'boot-failed')).toHaveCount(0);
  });

  // Protects against a server that answers with something that is not JSON.
  test('malformed configuration JSON is reported', async ({ page }) => {
    await page.route('**/api/game-config', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"min": 1,' }));
    await page.goto('/');
    await expect(byId(page, 'boot-failed')).toBeVisible();
    await expect(byId(page, 'boot-text')).toContainText('could not read');
    await expect(byId(page, 'boot-retry')).toBeVisible();
    await expect(byId(page, 'welcome-screen')).toHaveCount(0);
  });

  // Protects against a server whose rules differ from the ones the page was built for (here 1 to 100).
  test('unexpected configuration is reported', async ({ page }) => {
    await page.route('**/api/game-config', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ min: 1, max: 100, maxAttempts: 5, hints: [] }) }),
    );
    await page.goto('/');
    await expect(byId(page, 'boot-failed')).toBeVisible();
    await expect(byId(page, 'boot-text')).toContainText('not what this page expects');
    await expect(byId(page, 'boot-retry')).toBeVisible();
    await expect(byId(page, 'welcome-screen')).toHaveCount(0);
  });

  // Protects the waiting state: while the settings load the page says so, and the welcome screen follows.
  test('loading state is shown while the settings load', async ({ page }) => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    await page.route('**/api/game-config', async (route) => {
      await gate;
      await route.continue();
    });
    await page.goto('/');
    await expect(byId(page, 'boot-text')).toHaveText('Loading game settings…');
    await expect(byId(page, 'welcome-screen')).toHaveCount(0);

    release();
    await expect(byId(page, 'welcome-screen')).toBeVisible();
    await expect(byId(page, 'boot')).toHaveCount(0);
  });

  // Protects the round when the connection drops mid-guess: the round on screen is exactly what the server
  // last confirmed, the banner says so, and Retry sends the same guess again.
  test('a failed guess request keeps the round on screen, and Retry sends it again', async ({ page }) => {
    await startGame(page, uniqueName('Net'));
    await guess(page, 10);
    await expectLives(page, 4);

    await page.route('**/guesses', (route) => route.abort('failed'));
    await guess(page, 16); // the request fails; the helper returns once the page is no longer busy
    await expect(byId(page, 'banner')).toBeVisible();
    await expect(byId(page, 'banner')).toHaveAttribute('data-kind', 'error');
    await expect(byId(page, 'banner-text')).toContainText('Could not reach the game server');
    await expect(byId(page, 'banner-text')).toContainText('Your round is safe on screen');
    await expect(byId(page, 'banner-retry')).toBeVisible();
    // Nothing changed, and the pick is still there to send again.
    await expectLives(page, 4);
    await expect(byId(page, 'range-text')).toHaveText('Between 11 and 30');
    await expect(guessedTiles(page)).toHaveCount(1);
    await expect(byId(page, 'selection-display')).toHaveText('16');
    await expect(byId(page, 'guess-button')).toBeEnabled();

    await page.unroute('**/guesses');
    await byId(page, 'banner-retry').click();
    await expect(byId(page, 'banner')).toBeHidden();
    await expectLives(page, 3);
    await expect(byId(page, 'range-text')).toHaveText('Between 11 and 15');
    await expect(tile(page, 16)).toHaveAttribute('data-guess', 'lower');
    await expectTooHigh(page, 16);
  });

  // Protects the banner's close button: dismissing the message does not touch the round, the player's pick
  // is still there, and pressing Guess again works once the connection is back.
  test('dismissing the banner keeps the round, and Guess works again once the connection is back', async ({ page }) => {
    await startGame(page, uniqueName('Dismiss'));
    await guess(page, 10);

    await page.route('**/guesses', (route) => route.abort('failed'));
    await guess(page, 16);
    await expect(byId(page, 'banner')).toBeVisible();

    await byId(page, 'banner-dismiss').click();
    await expect(byId(page, 'banner')).toBeHidden();
    await expectLives(page, 4);
    await expect(byId(page, 'range-text')).toHaveText('Between 11 and 30');
    await expect(byId(page, 'selection-display')).toHaveText('16');

    await page.unroute('**/guesses');
    const answer = await pressGuess(page);
    expect(answer.accepted).toBe(true);
    await expectLives(page, 3);
    await expect(tile(page, 16)).toHaveAttribute('data-guess', 'lower');
  });

  // Protects a hint that fails to arrive: nothing is spent or flipped, the banner explains, and Retry reveals
  // the hint after all. (The open sheet is modal, so the banner is reached once the sheet is closed.)
  test('a failed hint request spends nothing, and Retry reveals the hint afterwards', async ({ page }) => {
    await startGame(page, uniqueName('HintNet'));
    await openHints(page);

    await page.route('**/hints', (route) => route.abort('failed'));
    await byId(page, 'hint-card-parity').click();
    await expect(byId(page, 'banner-text')).toContainText('Could not reach the game server');
    await expect(byId(page, 'hint-card-parity')).toHaveAttribute('data-state', 'available');
    await expect(byId(page, 'hint-answer-parity')).toHaveText('');
    await expect(byId(page, 'hint-badge')).toHaveText('3');
    await expectLives(page, MAX_LIVES);

    await closeHints(page);
    await page.unroute('**/hints');
    await byId(page, 'banner-retry').click();
    await expect(byId(page, 'banner')).toBeHidden();
    await expect(byId(page, 'hint-badge')).toHaveText('2');
    await expect(byId(page, 'hint-card-parity')).toHaveAttribute('data-state', 'used');
    await expect(byId(page, 'hint-answer-parity')).toHaveText('Even');
    await expectLives(page, MAX_LIVES); // the hint was free
  });

  // Protects the open hint sheet: it is modal, so the page banner is out of reach (and not announced) while it is
  // open. The sheet says what went wrong itself, and its own Retry reveals the hint without closing it first.
  test('a failed hint request is explained inside the open hint sheet, and the sheet\'s Retry reveals the hint', async ({ page }) => {
    await startGame(page, uniqueName('HintNote'));
    await openHints(page);
    await expect(byId(page, 'hint-notice')).toBeHidden(); // nothing is wrong yet

    await page.route('**/hints', (route) => route.abort('failed'));
    await byId(page, 'hint-card-parity').click();
    await expect(byId(page, 'hint-notice')).toBeVisible();
    await expect(byId(page, 'hint-notice')).toHaveAttribute('role', 'alert');
    await expect(byId(page, 'hint-notice-text')).toContainText('Could not reach the game server');
    await expect(byId(page, 'hint-notice-retry')).toBeVisible();
    await expect(byId(page, 'hint-card-parity')).toHaveAttribute('data-state', 'available');
    await expect(byId(page, 'hint-badge')).toHaveText('3');

    await page.unroute('**/hints');
    await byId(page, 'hint-notice-retry').click();
    await expect(byId(page, 'hint-answer-parity')).toHaveText('Even');
    await expect(byId(page, 'hint-card-parity')).toHaveAttribute('data-state', 'used');
    await expect(byId(page, 'hint-notice')).toBeHidden();
    await expect(byId(page, 'banner')).toBeHidden();
    await expect(byId(page, 'hint-badge')).toHaveText('2');
    await expectLives(page, MAX_LIVES); // the hint was free
  });

  // Protects a reload while the server cannot be reached: the round is shown as last saved (lives, range,
  // the hint that was used), the banner offers Retry, and after Retry the round carries on to the end.
  test('a failed reload keeps the last confirmed state, then resumes after Retry', async ({ page }) => {
    await startGame(page, uniqueName('Reload'));
    await guess(page, 10);
    await revealHint(page, 'parity');
    await closeHints(page);

    // Fail only reading the round (GET /api/games/<id>); everything else still works.
    await page.route(ROUND_URL, (route) => route.abort('failed'));
    await page.reload();
    await expect(byId(page, 'banner')).toBeVisible();
    await expect(byId(page, 'banner-text')).toContainText('Could not reach the game server');
    await expect(byId(page, 'banner-text')).toContainText('Your round is safe on screen');
    await expect(byId(page, 'play-screen')).toBeVisible();
    await expect(page).toHaveURL(/#\/play$/);
    await expectLives(page, 4);
    await expect(byId(page, 'range-text')).toHaveText('Between 11 and 30');
    await expect(byId(page, 'hint-badge')).toHaveText('2');
    await expect(byId(page, 'hint-answer-parity')).toHaveText('Even');
    await expect(tile(page, 10)).toHaveAttribute('data-guess', 'higher');

    await page.unroute(ROUND_URL);
    await byId(page, 'banner-retry').click();
    await expect(byId(page, 'banner')).toBeHidden();
    await expectLives(page, 4);
    await winRound(page);
    await expect(byId(page, 'result-title')).toHaveText('You won!');
  });

  // Protects a reload after the server has forgotten the round (a restart, say): the page does not get
  // stuck or show a dead board. It forgets the round too, returns to Home still signed in, and Play starts a
  // fresh round. (The page shows no message on this path, as tests/unit/client-controller.test.ts expects;
  // the next test covers the friendly message for the same problem found while guessing.)
  test('a reload of a round the server no longer has ends on Home, and a fresh round can be started', async ({ page }) => {
    const name = await startGame(page, uniqueName('Gone'));
    await guess(page, 10);

    await page.route(ROUND_URL, (route) => route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify(SESSION_NOT_FOUND) }));
    await page.reload();
    await expect(byId(page, 'home-screen')).toBeVisible();
    await expect(page).toHaveURL(/#\/home$/);
    await expect(byId(page, 'play-screen')).toHaveCount(0);
    await expect(byId(page, 'banner')).toBeHidden();
    await expect(byId(page, 'player-name')).toHaveText(name);
    expect(await sessionValue(page, KEY_SESSION)).toBeNull();
    expect(await sessionValue(page, KEY_ROUND)).toBeNull();

    await page.unroute(ROUND_URL);
    await byId(page, 'play-button').click();
    await expect(byId(page, 'play-screen')).toBeVisible();
    await expectFreshRound(page);
  });

  // Protects the friendly message for the same problem found while playing: a guess the server cannot match
  // to a round says so in plain words, takes the player Home, and a fresh round can be started from there.
  test('a guess for a round the server lost shows a friendly message, and a fresh round can be started', async ({ page }) => {
    await startGame(page, uniqueName('Lost'));
    await guess(page, 10);

    await page.route(GUESS_URL, (route) => route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify(SESSION_NOT_FOUND) }));
    // Not the guess() helper: it waits on the Guess button, and the board is gone by the time the answer is in.
    await select(page, 16);
    await byId(page, 'guess-button').click();
    await expect(byId(page, 'banner')).toBeVisible();
    await expect(byId(page, 'banner')).toHaveAttribute('data-kind', 'info');
    await expect(byId(page, 'banner-text')).toHaveText('Your previous round could not be found, so a new one is needed.');
    await expect(byId(page, 'banner-retry')).toBeHidden(); // sending the same guess again would not help
    await expect(byId(page, 'home-screen')).toBeVisible();
    await expect(page).toHaveURL(/#\/home$/);
    expect(await sessionValue(page, KEY_SESSION)).toBeNull();

    await page.unroute(GUESS_URL);
    await byId(page, 'play-button').click();
    await expect(byId(page, 'play-screen')).toBeVisible();
    await expectFreshRound(page);
    await expect(byId(page, 'banner')).toBeHidden(); // starting a round clears the message
  });

  // Protects the Play button when the server cannot be reached: the player stays on Home with a banner, and
  // Retry carries on to the board (not just to a round the player cannot see).
  test('a failed start of a round shows the banner, and Retry takes the player to the board', async ({ page }) => {
    await signIn(page, uniqueName('Start'));

    await page.route('**/api/games', (route) => route.abort('failed')); // only POST /api/games (starting a round)
    await byId(page, 'play-button').click();
    await expect(byId(page, 'banner')).toBeVisible();
    await expect(byId(page, 'banner-text')).toContainText('Could not reach the game server');
    await expect(byId(page, 'banner-text')).not.toContainText('Your round is safe'); // there is no round yet
    await expect(byId(page, 'home-screen')).toBeVisible();
    await expect(byId(page, 'play-button')).toBeEnabled();

    await page.unroute('**/api/games');
    await byId(page, 'banner-retry').click();
    await expect(byId(page, 'play-screen')).toBeVisible();
    await expect(page).toHaveURL(/#\/play$/);
    await expectFreshRound(page);
    await expect(byId(page, 'banner')).toBeHidden();
  });

  // Protects the name form when the server cannot be reached: the form stays, a banner explains, and Retry
  // carries on as if the button had worked (the countdown, then Home).
  test('a failed sign-in shows the banner, and Retry carries on to Home', async ({ page }) => {
    const name = uniqueName('Join');
    await page.goto('/');
    await expect(byId(page, 'welcome-screen')).toBeVisible();
    await enterName(page, name);

    await page.route('**/api/players', (route) => route.abort('failed'));
    await byId(page, 'start-button').click();
    await expect(byId(page, 'banner')).toBeVisible();
    await expect(byId(page, 'banner-text')).toContainText('Could not reach the game server');
    await expect(byId(page, 'welcome-screen')).toBeVisible();
    await expect(byId(page, 'name-input')).toHaveValue(name); // what was typed is not lost
    await expect(byId(page, 'start-button')).toBeEnabled();

    await page.unroute('**/api/players');
    await byId(page, 'banner-retry').click();
    await skipCountdown(page); // waits for the countdown (or Home, when motion is reduced) and clicks through
    await expect(byId(page, 'home-screen')).toBeVisible();
    await expect(byId(page, 'player-name')).toHaveText(name);
    await expect(byId(page, 'banner')).toBeHidden();
  });
});

// ---------------------------------------------------------------------------
// Coming back and leaving
// ---------------------------------------------------------------------------

test.describe('resuming and leaving a round', () => {
  // Protects the refresh: a reload in the middle of a round brings back the same round from the server, with
  // a friendly "welcome back" instead of the start-of-round words.
  test('reloading in the middle of a round resumes the same round', async ({ page }) => {
    const name = await startGame(page, uniqueName('Resume'));
    await guess(page, 10);
    expect(await revealHint(page, 'parity')).toBe('Even');
    await closeHints(page);

    await page.reload();
    await expect(byId(page, 'play-screen')).toBeVisible();
    await expect(page).toHaveURL(/#\/play$/);
    await expectLives(page, 4);
    await expect(byId(page, 'range-text')).toHaveText('Between 11 and 30');
    await expect(byId(page, 'hint-badge')).toHaveText('2');
    await expect(byId(page, 'hint-answer-parity')).toHaveText('Even');
    await expect(tile(page, 10)).toHaveAttribute('data-guess', 'higher');
    await expect(byId(page, 'reaction')).toHaveAttribute('data-kind', 'resume');
    await expect(byId(page, 'reaction-headline')).toHaveText('Welcome back!');
    await expect(byId(page, 'reaction-line')).toHaveText('Your last guess, 10, was too low.');
    await expect(byId(page, 'player-name')).toHaveText(name);

    // It is still the same round on the server, so the secret has not changed.
    await winRound(page);
    await expect(byId(page, 'result-secret')).toHaveText(String(SECRET));
  });

  // Protects the "Leave this round?" question: an untouched round is dropped silently, one with guesses asks
  // first, "Keep playing" stays exactly where the player was, and "Leave round" goes Home and forgets it.
  test('leaving a round asks only once a guess has been made', async ({ page }) => {
    await startGame(page, uniqueName('Leave'));

    // No guesses yet: nothing to lose, so Back goes straight Home.
    await byId(page, 'back-button').click();
    await expect(byId(page, 'home-screen')).toBeVisible();
    await expect(byId(page, 'confirm-dialog')).toHaveCount(0);

    await byId(page, 'play-button').click();
    await expect(byId(page, 'play-screen')).toBeVisible();
    await guess(page, 10);
    await expectLives(page, 4);

    // With a guess made, Back asks. "Keep playing" changes nothing.
    await byId(page, 'back-button').click();
    await expect(byId(page, 'confirm-dialog')).toBeVisible();
    await expect(byId(page, 'confirm-dialog')).toContainText('Leave this round?');
    await expect(byId(page, 'confirm-dialog')).toContainText("Your current round won't be saved.");
    await expect(byId(page, 'confirm-cancel')).toHaveText('Keep playing');
    await expect(byId(page, 'confirm-ok')).toHaveText('Leave round');
    await byId(page, 'confirm-cancel').click();
    await expect(byId(page, 'confirm-dialog')).toHaveCount(0);
    await expect(page).toHaveURL(/#\/play$/);
    await expectLives(page, 4);
    await expect(tile(page, 10)).toHaveAttribute('data-guess', 'higher');

    // "Leave round" goes Home and the round is gone for good.
    await byId(page, 'back-button').click();
    await byId(page, 'confirm-ok').click();
    await expect(byId(page, 'home-screen')).toBeVisible();
    await expect(page).toHaveURL(/#\/home$/);
    await expect(byId(page, 'confirm-dialog')).toHaveCount(0);
    expect(await sessionValue(page, KEY_SESSION)).toBeNull();
    expect(await sessionValue(page, KEY_ROUND)).toBeNull();

    await byId(page, 'play-button').click();
    await expect(byId(page, 'play-screen')).toBeVisible();
    await expectFreshRound(page);
  });
});
