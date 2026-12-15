// "Suggest next guess". The button lives at the bottom of the hint sheet; an idea shows up as a
// "Try N" chip under the clues and as a marked tile on the board.
//
// The first group uses the real suggestion route (the Node and the .NET server both have it).
// The second group mocks the answers to test failures and slow or stale answers, so it does not
// depend on how the backend behaves. The secret is always 14, so the first idea is always 15
// (the middle of 1-30) and, after a guess of 10, 20 (the middle of 11-30).

import { expect, type Page, type Route, test } from '@playwright/test';
import { byId, closeHints, guess, openHints, startGame, tile, winRound } from './helpers.js';

const SUGGESTION_URL = '**/api/games/*/suggestion';
const NOT_AVAILABLE = 'Suggestions are not available right now.';
const THINKING = 'Thinking of a number…';

const suggestButton = (page: Page) => byId(page, 'suggest-button');
const status = (page: Page) => byId(page, 'suggest-status');
const chip = (page: Page) => byId(page, 'suggestion-chip');
const lives = (page: Page) => byId(page, 'lives-text');
/** Every tile that currently carries the "suggested" marker. */
const markedTiles = (page: Page) => page.locator('[data-testid^="tile-"].is-suggested');

/** Open the hint sheet (if it is closed) and press "Suggest next guess". */
async function askForSuggestion(page: Page): Promise<void> {
  await openHints(page);
  await suggestButton(page).click();
}

/** The round this tab has open. It is only kept in the tab while the round is being played. */
async function currentSessionId(page: Page): Promise<string> {
  const id = await page.evaluate(() => window.sessionStorage.getItem('numberQuest.sessionId'));
  expect(id, 'the open round is saved in this tab').not.toBeNull();
  return id ?? '';
}

/** Two animation frames: enough for the page to act on an answer that has just arrived. */
async function letPageCatchUp(page: Page): Promise<void> {
  await page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );
}

interface SuggestionAnswer {
  accepted: boolean;
  sessionId: string;
  message: string;
  state: unknown;
  suggestion: { value: number; source: string };
}

/** The real server works the answer out; the test then changes it before the page sees it. */
async function alterSuggestion(page: Page, change: (real: SuggestionAnswer) => SuggestionAnswer): Promise<void> {
  await page.route(SUGGESTION_URL, async (route) => {
    const response = await route.fetch();
    const real = (await response.json()) as SuggestionAnswer;
    await route.fulfill({ response, json: change(real) });
  });
}

/**
 * Keeps every suggestion request back until `release()` is called, then lets it through to the real
 * server (which therefore answers for the round as it is at that moment).
 */
async function holdSuggestions(page: Page): Promise<{ release: () => void; asked: () => number }> {
  let open: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  let asked = 0;
  await page.route(SUGGESTION_URL, async (route) => {
    asked += 1;
    await gate;
    await route.continue().catch(() => undefined); // the page may be gone if a test failed early
  });
  return { release: () => open(), asked: () => asked };
}

// ---------------------------------------------------------------------------------------------
// With the real server
// ---------------------------------------------------------------------------------------------

test.describe('with the real server', () => {
  test('shows a suggestion, closes the sheet, and uses no life, no hint and no guess', async ({ page, request }) => {
    await startGame(page);
    const sessionId = await currentSessionId(page);
    await expect(chip(page)).toBeHidden(); // nothing is suggested until it is asked for

    await askForSuggestion(page);

    // The sheet gets out of the way by itself, and the idea shows on the board.
    await expect(byId(page, 'hint-sheet')).toBeHidden();
    await expect(chip(page)).toHaveText('Try 15');
    await expect(markedTiles(page)).toHaveCount(1);
    await expect(tile(page, 15)).toHaveClass(/is-suggested/);
    await expect(tile(page, 15)).toHaveAccessibleName('15, suggested');

    // The words stay in the sheet for anyone who opens it again.
    await openHints(page);
    await expect(status(page)).toBeVisible();
    await expect(status(page)).toHaveText('Suggested guess: 15');
    await closeHints(page);

    // An idea is free: same lives, same hints, same range, no guess on the board.
    await expect(lives(page)).toHaveText('5 lives left');
    await expect(byId(page, 'hint-badge')).toHaveText('3');
    await expect(byId(page, 'range-text')).toHaveText('Anywhere from 1 to 30');
    await expect(page.locator('[data-testid^="tile-"].is-guessed')).toHaveCount(0);

    // The server agrees: nothing was recorded for the round except its start.
    const view = (await (await request.get(`/api/games/${sessionId}`)).json()) as {
      state: { attemptsRemaining: number; hintsRemaining: number; guesses: unknown[]; hints: unknown[] };
    };
    expect(view.state.attemptsRemaining).toBe(5);
    expect(view.state.hintsRemaining).toBe(3);
    expect(view.state.guesses).toHaveLength(0);
    expect(view.state.hints).toHaveLength(0);
    const log = (await (await request.get(`/api/games/${sessionId}/events`)).json()) as { events: unknown[] };
    expect(log.events).toHaveLength(1);
  });

  test('tapping the chip picks that tile, and Guess then plays it', async ({ page }) => {
    await startGame(page);
    await askForSuggestion(page);
    await expect(chip(page)).toHaveText('Try 15');

    await chip(page).click();
    await expect(tile(page, 15)).toHaveClass(/is-selected/);
    await expect(byId(page, 'selection-display')).toHaveText('15');
    await expect(byId(page, 'guess-button')).toBeEnabled();
    await expect(lives(page)).toHaveText('5 lives left'); // picking is not playing

    await byId(page, 'guess-button').click();
    await expect(byId(page, 'guess-button')).toHaveAttribute('data-busy', 'false');
    // 15 is above the secret (14), so the page now knows the number is lower.
    await expect(tile(page, 15)).toHaveAttribute('data-guess', 'lower');
    await expect(lives(page)).toHaveText('4 lives left');
    await expect(byId(page, 'range-text')).toHaveText('Between 1 and 14');
    // The idea was used up: the chip and the marker are gone.
    await expect(chip(page)).toBeHidden();
    await expect(markedTiles(page)).toHaveCount(0);
  });

  test('the suggestion is announced to screen readers', async ({ page }) => {
    await startGame(page);
    await askForSuggestion(page);
    // The sheet closes at the same moment, so the announcement is what a screen reader user gets.
    await expect(page.locator('#live-polite')).toHaveText('Suggested guess: 15.');
  });

  test('after a guess the old suggestion is cleared and the next one follows the range', async ({ page }) => {
    await startGame(page);
    await askForSuggestion(page);
    await expect(chip(page)).toHaveText('Try 15');

    await guess(page, 10); // the secret is 14, so the range is now 11-30
    await expect(byId(page, 'range-text')).toHaveText('Between 11 and 30');
    await expect(chip(page)).toBeHidden();
    await expect(markedTiles(page)).toHaveCount(0);
    await openHints(page);
    await expect(status(page)).toHaveText('');
    await expect(suggestButton(page)).toBeEnabled();

    await suggestButton(page).click();
    await expect(chip(page)).toHaveText('Try 20');
    await expect(tile(page, 20)).toHaveClass(/is-suggested/);
    await openHints(page);
    await expect(status(page)).toHaveText('Suggested guess: 20');
  });

  test('is switched off when the round is over', async ({ page, request }) => {
    await startGame(page);
    const sessionId = await currentSessionId(page);
    await askForSuggestion(page);
    await expect(chip(page)).toBeVisible();

    await winRound(page);

    // The idea goes away with the clues, and nothing can be asked for any more.
    await expect(chip(page)).toBeHidden();
    await expect(markedTiles(page)).toHaveCount(0);
    await expect(suggestButton(page)).toBeDisabled();
    await expect(byId(page, 'hint-button')).toBeDisabled(); // the sheet cannot even be opened

    // The server refuses as well, so a stray request cannot sneak one through.
    const refused = await request.get(`/api/games/${sessionId}/suggestion`);
    expect(refused.status()).toBe(409);
    expect(((await refused.json()) as { code: string }).code).toBe('GAME_OVER');
  });
});

// ---------------------------------------------------------------------------------------------
// When the answer is slow, missing, wrong or old (mocked)
// ---------------------------------------------------------------------------------------------

test.describe('when the suggestion cannot be used', () => {
  test('while it waits, the button is off and the sheet says it is thinking', async ({ page }) => {
    await startGame(page);
    const held = await holdSuggestions(page);
    try {
      await openHints(page);
      await suggestButton(page).click();

      await expect(status(page)).toHaveText(THINKING);
      await expect(status(page)).toHaveAttribute('role', 'status'); // so it is read out
      await expect(suggestButton(page)).toBeDisabled(); // no second question while one is open
      await expect(byId(page, 'hint-sheet')).toBeVisible(); // the player waits in the sheet
      await expect(chip(page)).toBeHidden();
      expect(held.asked()).toBe(1);

      held.release();
      await expect(byId(page, 'hint-sheet')).toBeHidden();
      await expect(chip(page)).toHaveText('Try 15');
      expect(held.asked()).toBe(1); // one question, one answer
    } finally {
      held.release();
    }
  });

  test('the basic fallback suggestion is labelled as such but is used in the same way', async ({ page }) => {
    await startGame(page);
    // The server's simple backup picks the lowest number still possible.
    await alterSuggestion(page, (real) => ({ ...real, suggestion: { value: 1, source: 'fallback' } }));
    await askForSuggestion(page);

    await expect(byId(page, 'hint-sheet')).toBeHidden();
    await expect(chip(page)).toHaveText('Try 1');
    await expect(tile(page, 1)).toHaveClass(/is-suggested/);
    await openHints(page);
    await expect(status(page)).toHaveText('Suggested guess: 1 (basic suggestion)');
    await closeHints(page);

    await chip(page).click();
    await expect(byId(page, 'selection-display')).toHaveText('1');
  });

  test('a failing request or a server error gives one plain message, and the game carries on', async ({ page }) => {
    await startGame(page);
    const failures: Array<{ title: string; respond: (route: Route) => Promise<void> }> = [
      { title: 'the connection fails', respond: (route) => route.abort() },
      {
        title: 'the server answers with an error',
        respond: (route) =>
          route.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"boom"}' }),
      },
    ];

    for (const failure of failures) {
      await test.step(failure.title, async () => {
        await page.route(SUGGESTION_URL, failure.respond);
        await askForSuggestion(page);
        await expect(status(page)).toHaveText(NOT_AVAILABLE);
        await expect(status(page)).not.toContainText('boom'); // the server's own words are never shown
        await expect(byId(page, 'hint-sheet')).toBeVisible(); // stays open, so the message is seen
        await expect(chip(page)).toBeHidden();
        await expect(byId(page, 'banner')).toBeHidden(); // a note in the sheet, not a game error
        await expect(suggestButton(page)).toBeEnabled(); // it can be tried again
        await page.unroute(SUGGESTION_URL);
      });
    }

    // The round was not touched: guessing still works.
    await closeHints(page);
    await guess(page, 10);
    await expect(lives(page)).toHaveText('4 lives left');

    // And once the service is back, the next idea follows the new range.
    await openHints(page);
    await expect(status(page)).toHaveText(''); // the old message went away with the guess
    await suggestButton(page).click();
    await expect(chip(page)).toHaveText('Try 20');
  });

  test('a request that never answers gives up after a few seconds and can be tried again', async ({ page }) => {
    await startGame(page);
    await page.route(SUGGESTION_URL, () => undefined); // never answered
    await askForSuggestion(page);

    await expect(status(page)).toHaveText(THINKING);
    await expect(suggestButton(page)).toBeDisabled();
    // The page stops waiting after four seconds (the allowance leaves room for a busy machine).
    await expect(status(page)).toHaveText(NOT_AVAILABLE, { timeout: 15_000 });
    await expect(suggestButton(page)).toBeEnabled();
    await expect(chip(page)).toBeHidden();
    await expect(byId(page, 'banner')).toBeHidden();

    await page.unroute(SUGGESTION_URL);
    await suggestButton(page).click();
    await expect(chip(page)).toHaveText('Try 15');
  });

  test('a number that does not fit the game is never shown', async ({ page }) => {
    await startGame(page);
    await guess(page, 10); // the secret is 14: the clues now say 11 to 30, and 10 has been tried

    const unfit: Array<{ title: string; suggestion: SuggestionAnswer['suggestion'] }> = [
      { title: 'a number that was already guessed', suggestion: { value: 10, source: 'service' } },
      { title: 'a number the clues have ruled out', suggestion: { value: 5, source: 'service' } },
      { title: 'a number that is not on the board', suggestion: { value: 31, source: 'service' } },
      { title: 'an answer from a source the page does not know', suggestion: { value: 20, source: 'oracle' } },
    ];

    for (const { title, suggestion } of unfit) {
      await test.step(title, async () => {
        await page.unroute(SUGGESTION_URL);
        await alterSuggestion(page, (real) => ({ ...real, suggestion }));
        await askForSuggestion(page);
        // Pressing the button shows "thinking" straight away, so this can only pass once the answer was dealt with.
        await expect(status(page)).toHaveText(NOT_AVAILABLE);
        await expect(status(page)).not.toContainText(String(suggestion.value));
        await expect(chip(page)).toBeHidden();
        await expect(markedTiles(page)).toHaveCount(0);
        await expect(suggestButton(page)).toBeEnabled();
      });
    }
  });

  test('an answer worked out for an earlier state of the round is dropped', async ({ page, request }) => {
    await startGame(page);
    const sessionId = await currentSessionId(page);
    // The round before any guess: a slow service might still be answering for that.
    const earlier = ((await (await request.get(`/api/games/${sessionId}`)).json()) as { state: unknown }).state;
    await guess(page, 10); // the clues now say 11 to 30

    const stale = [
      { title: 'a number that still fits the range (but was worked out before the guess)', value: 15 },
      { title: 'a number the clues have ruled out since', value: 5 },
    ];

    for (const { title, value } of stale) {
      await test.step(title, async () => {
        await page.unroute(SUGGESTION_URL);
        await page.route(SUGGESTION_URL, (route) =>
          route.fulfill({
            json: { accepted: true, sessionId, message: '', state: earlier, suggestion: { value, source: 'service' } },
          }),
        );
        await askForSuggestion(page);
        await expect(status(page)).toHaveText(NOT_AVAILABLE);
        await expect(chip(page)).toBeHidden();
        await expect(markedTiles(page)).toHaveCount(0);
      });
    }
  });

  test('an answer that arrives after a guess is ignored', async ({ page }) => {
    await startGame(page);
    const held = await holdSuggestions(page);
    try {
      await askForSuggestion(page);
      await expect(status(page)).toHaveText(THINKING);

      // The player gets on with the game while the idea is on its way.
      await closeHints(page);
      await guess(page, 10); // the clues now say 11 to 30
      await expect(lives(page)).toHaveText('4 lives left');

      // The server now answers for the new state (it would say 20, which fits), but the page has moved on.
      const answered = page.waitForResponse((response) => response.url().endsWith('/suggestion'));
      held.release();
      await (await answered).finished();
      await letPageCatchUp(page);

      await expect(chip(page)).toBeHidden();
      await expect(markedTiles(page)).toHaveCount(0);
      await openHints(page);
      await expect(status(page)).toHaveText('');
      await expect(suggestButton(page)).toBeEnabled();
    } finally {
      held.release();
    }
  });
});
