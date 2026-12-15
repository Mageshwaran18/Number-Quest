// Player names, the Home dashboard and each player's game history, in the three-screen app
// (welcome, home, play).
//
// The test server uses a fixed secret of 14 and an in-memory SQLite database that lives for the whole
// run (playwright.config.ts), so every test makes its own player with uniqueName().
//
// Most dashboard tests make their players through the HTTP API (seedPlayer) instead of playing every
// round by hand. A few tests play real rounds in the page, so the whole path (play, finish, see the game
// on Home) is covered end to end.
//
// The points rule behind every expected number in this file:
//   win  = 50 + 20 x lives left + 10 x unused hints - 10 x missed clues (never under 10)
//   loss = 5
// "Lives left" is 5 minus the guesses used, counting the winning guess. There are 3 hints in all.

import { type APIRequestContext, expect, type Page, test } from '@playwright/test';
import {
  byId,
  closeHints,
  currentHash,
  DOTNET_SKIP_REASON,
  enterName,
  guess,
  isDotnet,
  logout,
  loseRound,
  loss,
  revealHint,
  type SeedRound,
  type SeededPlayer,
  seedPlayer,
  signIn,
  skipCountdown,
  startGame,
  startRound,
  tile,
  uniqueName,
  win,
  winRound,
} from './helpers.js';

// ---------------------------------------------------------------------------
// Games to seed, each with the points the rule above gives it
// ---------------------------------------------------------------------------

interface Game {
  readonly round: SeedRound;
  readonly result: 'win' | 'loss';
  /** Guesses used (the winning one counts) and hints used: what a row of the recent list says. */
  readonly tries: number;
  readonly hints: number;
  readonly points: number;
}

const WIN_IN_1: Game = { round: win(), result: 'win', tries: 1, hints: 0, points: 160 }; // 50 + 20x4 + 10x3
const WIN_IN_2: Game = { round: win(10), result: 'win', tries: 2, hints: 0, points: 140 }; // 50 + 20x3 + 10x3
const WIN_IN_3: Game = { round: win(10, 16), result: 'win', tries: 3, hints: 0, points: 120 }; // 50 + 20x2 + 10x3
const WIN_IN_4: Game = { round: win(10, 16, 12), result: 'win', tries: 4, hints: 0, points: 100 }; // 50 + 20x1 + 10x3
const WIN_IN_5: Game = { round: win(10, 16, 12, 13), result: 'win', tries: 5, hints: 0, points: 80 }; // 50 + 20x0 + 10x3
const WIN_IN_2_WITH_A_HINT: Game = { round: win({ hint: 'parity' }, 10), result: 'win', tries: 2, hints: 1, points: 130 }; // 50 + 20x3 + 10x2
const LOSS: Game = { round: loss(), result: 'loss', tries: 5, hints: 0, points: 5 };

/** What a row of the recent list shows. A seeded Game has all of it; a round played in the page is written as a row(). */
type Row = Pick<Game, 'result' | 'tries' | 'hints' | 'points'>;
const row = (result: Row['result'], tries: number, hints: number, points: number): Row => ({ result, tries, hints, points });

const MIDDLE_DOT = '·';
const EN_DASH = '–';

/** What a row of the recent list says under the number, e.g. "2 of 5 tries · 1 hint". */
function detailOf(game: Row): string {
  const hints = game.hints === 0 ? 'No hints' : game.hints === 1 ? '1 hint' : `${game.hints} hints`;
  return `${game.tries} of 5 tries ${MIDDLE_DOT} ${hints}`;
}

/** The pager text, e.g. "6–10 of 15". */
const span = (from: number, to: number, total: number): string => `${from}${EN_DASH}${to} of ${total}`;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Makes the player and plays the games, oldest first.
 *
 * seedPlayer plays its rounds back to back, and the server stamps each finished game with the
 * millisecond it ended (ties are settled by a random id). Two quick rounds can end in the same
 * millisecond and swap places in "newest first", which would make streaks and the list order random.
 * One round per call with a short pause between keeps the order written down here.
 */
async function seedInOrder(request: APIRequestContext, name: string, games: readonly Game[]): Promise<SeededPlayer> {
  let player = await seedPlayer(request, name, []);
  for (const game of games) {
    await sleep(5);
    player = await seedPlayer(request, name, [game.round]);
  }
  return player;
}

// ---------------------------------------------------------------------------
// What Home should show
// ---------------------------------------------------------------------------

interface Tiles {
  readonly points: string;
  readonly games: string;
  readonly wins: string;
  readonly rate: string;
  readonly streak: string;
  readonly best: string;
}

/** The six tile values for games listed oldest first. */
function tilesFor(games: readonly Game[]): Tiles {
  const wins = games.filter((game) => game.result === 'win').length;
  const rate = Math.round((wins / games.length) * 1000) / 10;
  let streak = 0;
  for (let i = games.length - 1; i >= 0 && games[i]?.result === 'win'; i -= 1) streak += 1;
  let best = 0;
  let run = 0;
  for (const game of games) {
    run = game.result === 'win' ? run + 1 : 0;
    best = Math.max(best, run);
  }
  return {
    points: games.reduce((sum, game) => sum + game.points, 0).toLocaleString('en-US'),
    games: String(games.length),
    wins: String(wins),
    rate: `${Number.isInteger(rate) ? rate : rate.toFixed(1)}%`,
    streak: String(streak),
    best: String(best),
  };
}

/** The numbers count up for about a second, so give them time to settle on the final values. */
const SETTLE = { timeout: 15_000 };

/** Games played, wins and win rate: the tiles that mean the same on every backend. */
async function expectCounts(page: Page, tiles: Pick<Tiles, 'games' | 'wins' | 'rate'>): Promise<void> {
  await expect(byId(page, 'stat-games')).toHaveText(tiles.games, SETTLE);
  await expect(byId(page, 'stat-wins')).toHaveText(tiles.wins, SETTLE);
  await expect(byId(page, 'stat-rate')).toHaveText(tiles.rate, SETTLE);
}

/** All six tiles. Points and streaks are worked out by the Node server, so only Node tests use this. */
async function expectTiles(page: Page, tiles: Tiles): Promise<void> {
  await expectCounts(page, tiles);
  await expect(byId(page, 'stat-points')).toHaveText(tiles.points, SETTLE);
  await expect(byId(page, 'stat-streak')).toHaveText(tiles.streak, SETTLE);
  await expect(byId(page, 'stat-best')).toHaveText(tiles.best, SETTLE);
}

/** One stat tile, found by its label (to check the small note under its number). */
const tileLabelled = (page: Page, label: string) => byId(page, 'stats').locator('.stat', { hasText: label });

/** The rows currently shown in the recent list, newest first. Points are checked only when asked. */
async function expectRows(page: Page, shown: readonly Row[], { points = false }: { points?: boolean } = {}): Promise<void> {
  const rows = byId(page, 'game-row');
  await expect(rows).toHaveCount(shown.length);
  await expect(rows).toContainText(shown.map((game) => (game.result === 'win' ? 'Win' : 'Loss')));
  await expect(rows).toContainText(shown.map(detailOf));
  if (points) await expect(byId(page, 'game-points')).toHaveText(shown.map((game) => `+${game.points} pts`));
}

/**
 * Taps an avatar on the welcome screen. The radio is stretched invisibly over its tile (opacity 0, same
 * size), so a finger lands on the radio itself, not on the label: clicking the label is always blocked by it.
 */
async function chooseAvatar(page: Page, avatar: string): Promise<void> {
  await byId(page, `avatar-${avatar}`).check();
}

/** Types a name, presses "Let's play" and reads what the countdown greets the player with. Ends on Home. */
async function signInReadingGreeting(page: Page, name: string, { open = true }: { open?: boolean } = {}): Promise<string> {
  if (open) await page.goto('/');
  await expect(byId(page, 'welcome-screen')).toBeVisible();
  await enterName(page, name);
  await byId(page, 'start-button').click();
  const greeting = byId(page, 'countdown-greeting');
  await expect(greeting).toBeVisible();
  const text = (await greeting.textContent()) ?? '';
  await skipCountdown(page);
  return text;
}

// ---------------------------------------------------------------------------
// Making the history request misbehave
// ---------------------------------------------------------------------------

interface HistoryTap {
  /** How many history requests the page has made so far. */
  requests(): number;
  /** From now on answer history requests with this failure. */
  fail(kind: 'server-error' | 'connection'): void;
  /** From now on let history requests through to the real server. */
  recover(): void;
}

async function watchHistory(page: Page): Promise<HistoryTap> {
  let mode: 'pass' | 'server-error' | 'connection' = 'pass';
  let requests = 0;
  await page.route('**/api/players/*/history', async (route) => {
    requests += 1;
    if (mode === 'server-error') {
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({
          accepted: false,
          sessionId: null,
          state: null,
          message: 'Game history could not be saved or loaded right now. Nothing was lost; please try again.',
          code: 'DATABASE_UNAVAILABLE',
        }),
      });
    } else if (mode === 'connection') {
      await route.abort('connectionfailed');
    } else {
      await route.continue();
    }
  });
  return {
    requests: () => requests,
    fail: (kind) => {
      mode = kind;
    },
    recover: () => {
      mode = 'pass';
    },
  };
}

// ===========================================================================
// Names on the welcome screen
// ===========================================================================

test.describe('names', () => {
  test('a name is required and validated before a game starts', async ({ page }) => {
    // Every POST the page makes. None may leave while the name is still wrong.
    const posted: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST') posted.push(request.url());
    });

    await page.goto('/');
    const input = byId(page, 'name-input');
    const error = byId(page, 'name-error');
    const stillOnWelcome = async () => {
      await expect(byId(page, 'welcome-screen')).toBeVisible();
      await expect(byId(page, 'countdown')).toHaveCount(0);
      expect(await currentHash(page)).toBe('#/');
    };

    // Nothing typed: a friendly message, the field marked invalid and focused, and no way forward.
    await byId(page, 'start-button').click();
    await expect(error).toHaveText('Enter a name to play.');
    await expect(input).toHaveAttribute('aria-invalid', 'true');
    await expect(input).toBeFocused();
    await stillOnWelcome();

    // Only spaces is the same as nothing.
    await enterName(page, '    ');
    await byId(page, 'start-button').click();
    await expect(error).toHaveText('Enter a name to play.');
    await stillOnWelcome();

    // A character the rules do not allow.
    await enterName(page, 'Bob!');
    await byId(page, 'start-button').click();
    await expect(error).toContainText('letters, numbers');
    await expect(input).toHaveAttribute('aria-invalid', 'true');
    await stillOnWelcome();

    // One letter is too short; twenty-one is too long.
    for (const name of ['A', 'A'.repeat(21)]) {
      await enterName(page, name);
      await byId(page, 'start-button').click();
      await expect(error).toHaveText('Names must be 2 to 20 characters long.');
      await expect(input).toHaveAttribute('aria-invalid', 'true');
      await stillOnWelcome();
    }

    // None of those attempts reached the server.
    expect(posted).toEqual([]);

    // A good name clears the message and carries on to the countdown and Home.
    await enterName(page, uniqueName('V'));
    await byId(page, 'start-button').click();
    await expect(error).toHaveText('');
    await expect(input).toHaveAttribute('aria-invalid', 'false');
    await skipCountdown(page);
    expect(await currentHash(page)).toBe('#/home');
  });

  test('extra spaces around and inside a name are tidied before it is used', async ({ page }) => {
    const base = uniqueName('Sp');
    const first = base.slice(0, 6);
    const second = base.slice(6);

    await signIn(page, `   ${first}    ${second}  `);

    await expect(byId(page, 'player-name')).toHaveText(`${first} ${second}`);
    await expect(byId(page, 'home-greeting')).toHaveText(`Welcome, ${first} ${second}!`);
  });
});

// ===========================================================================
// A player's games and numbers after real rounds
// ===========================================================================

test.describe('history after real rounds', () => {
  test('finished games and statistics show up on Home after real rounds', async ({ page }) => {
    test.slow(); // two whole rounds with hints, played through the page
    const name = uniqueName('H');
    await signIn(page, name);

    // Nobody has played under this name yet: a friendly message instead of empty numbers.
    await expect(byId(page, 'empty-state')).toContainText('Your story starts with one guess');
    await expect(byId(page, 'dashboard')).toBeHidden();
    await expect(byId(page, 'recent-section')).toBeHidden();
    await expect(byId(page, 'game-row')).toHaveCount(0);

    // Round 1 is won: 10, a hint, 16, a hint, then 14.
    await startRound(page);
    await guess(page, 10);
    expect(await revealHint(page, 'parity')).toBe('Even');
    await closeHints(page);
    await guess(page, 16);
    expect(await revealHint(page, 'prime')).toBe('Not prime');
    await closeHints(page);
    await winRound(page);
    await expect(byId(page, 'result-title')).toHaveText('You won!');

    // The finished game is on Home straight away, and the empty state is gone.
    await byId(page, 'back-home-button').click();
    await expect(byId(page, 'dashboard')).toBeVisible();
    await expect(byId(page, 'empty-state')).toBeHidden();
    await expectCounts(page, { games: '1', wins: '1', rate: '100%' });
    const wonWithTwoHints = row('win', 3, 2, 100); // 50 + 20x2 + 10x1; the points are checked in the next test
    await expectRows(page, [wonWithTwoHints]);
    await expect(byId(page, 'game-row')).toContainText('Number 14');

    // Round 2, started from Home, is lost. The list now has both, newest first.
    await startRound(page);
    await loseRound(page);
    await expect(byId(page, 'result-title')).toHaveText('Round over');
    await byId(page, 'back-home-button').click();
    await expectCounts(page, { games: '2', wins: '1', rate: '50%' });
    await expectRows(page, [LOSS, wonWithTwoHints]);
    await expect(byId(page, 'ring-wins')).toHaveText('1 win');
    await expect(byId(page, 'ring-losses')).toHaveText('1 loss');
  });

  test('points from real rounds add up on Home, and a missed clue costs 10', async ({ page }) => {
    test.skip(isDotnet, DOTNET_SKIP_REASON);
    test.slow(); // three whole rounds, played through the page
    await startGame(page, uniqueName('Pts'));

    // Round 1: the first guess wins. 50 + 20x4 + 10x3 = 160.
    await winRound(page);
    await expect(byId(page, 'score-total')).toHaveText('+160');

    // Round 2: five wrong guesses. A lost round is worth 5.
    await byId(page, 'play-again-button').click();
    await expect(byId(page, 'lives-text')).toHaveText('5 lives left');
    await loseRound(page);
    await expect(byId(page, 'score-total')).toHaveText('+5');

    // Round 3: 10 says "higher", so 5 contradicts a clue the player already had. It is accepted and
    // costs a life, but the range stays put. Winning on the third guess: 50 + 20x2 + 10x3 - 10 = 110.
    await byId(page, 'play-again-button').click();
    await expect(byId(page, 'lives-text')).toHaveText('5 lives left');
    await guess(page, 10);
    await guess(page, 5);
    await expect(byId(page, 'lives-text')).toHaveText('3 lives left');
    await expect(byId(page, 'range-text')).toHaveText('Between 11 and 30');
    await winRound(page);
    await expect(byId(page, 'score-total')).toHaveText('+110');

    // Home: 160 + 5 + 110 = 275 points over 3 games, 2 of them wins. The newest game was a win after a loss.
    await byId(page, 'back-home-button').click();
    await expectTiles(page, { points: '275', games: '3', wins: '2', rate: '66.7%', streak: '1', best: '1' });
    await expectRows(page, [row('win', 3, 0, 110), LOSS, WIN_IN_1], { points: true });
  });

  test('a returning player in a new browser session is welcomed back with their history', async ({ browser }) => {
    const name = uniqueName('R');

    // Day one: a round is won, then the whole browser goes away.
    const first = await browser.newContext();
    try {
      const earlier = await first.newPage();
      await startGame(earlier, name);
      await winRound(earlier);
    } finally {
      await first.close();
    }

    // Another day: a new browser remembers nothing, so the form is empty. The name matches in any case.
    const second = await browser.newContext();
    try {
      const later = await second.newPage();
      await later.goto('/');
      await expect(byId(later, 'name-input')).toHaveValue('');
      const greeting = await signInReadingGreeting(later, name.toUpperCase(), { open: false });
      expect(greeting).toBe(`Welcome back, ${name}!`);

      await expect(byId(later, 'home-greeting')).toHaveText(`Welcome back, ${name}!`);
      await expect(byId(later, 'player-name')).toHaveText(name);
      await expectCounts(later, { games: '1', wins: '1', rate: '100%' });
      await expectRows(later, [row('win', 1, 0, 160)]);
    } finally {
      await second.close();
    }
  });

  test('a name nobody has used gets the empty state, not an error', async ({ page }) => {
    const name = uniqueName('U');

    const greeting = await signInReadingGreeting(page, name);
    expect(greeting).toBe(`Nice to meet you, ${name}!`);

    await expect(byId(page, 'home-greeting')).toHaveText(`Welcome, ${name}!`);
    await expect(byId(page, 'empty-state')).toBeVisible();
    await expect(byId(page, 'empty-state')).toContainText('Your story starts with one guess');
    await expect(byId(page, 'dashboard')).toBeHidden();
    await expect(byId(page, 'stats')).toBeHidden();
    await expect(byId(page, 'recent-section')).toBeHidden();
    await expect(byId(page, 'banner')).toBeHidden();
    // With no games yet, Play is the thing to press.
    await expect(byId(page, 'play-button')).toHaveAttribute('data-highlight', 'true');
  });

  test('Play again starts a fresh round for the same player, without reloading the page', async ({ page }) => {
    const name = await startGame(page, uniqueName('PA'));
    await guess(page, 10);
    await winRound(page);
    await expect(byId(page, 'play-screen')).toHaveAttribute('data-status', 'won');

    // A real reload would throw this mark away.
    await page.evaluate(() => ((window as unknown as { marker?: string }).marker = 'before'));
    await byId(page, 'play-again-button').click();

    await expect(byId(page, 'play-screen')).toHaveAttribute('data-status', 'playing');
    await expect(byId(page, 'result-panel')).toHaveCount(0);
    await expect(byId(page, 'lives-text')).toHaveText('5 lives left');
    await expect(tile(page, 10)).not.toHaveClass(/is-guessed/);
    await expect(byId(page, 'player-name')).toHaveText(name);
    expect(await page.evaluate(() => (window as unknown as { marker?: string }).marker)).toBe('before');
    expect(await currentHash(page)).toBe('#/play');

    // The finished round is already in the history; the new one has not been played yet.
    await byId(page, 'back-button').click(); // no guesses yet, so nothing to confirm
    await expect(byId(page, 'home-screen')).toBeVisible();
    await expect(byId(page, 'stat-games')).toHaveText('1', SETTLE);
    await expectRows(page, [row('win', 2, 0, 140)]);
  });

  test('a round that was left unfinished never shows up in the history', async ({ page }) => {
    await startGame(page, uniqueName('Ab'));
    await guess(page, 10);

    // Leaving after a guess asks first, and the round is not kept.
    await byId(page, 'back-button').click();
    await expect(byId(page, 'confirm-dialog')).toContainText('Leave this round?');
    await byId(page, 'confirm-ok').click();
    await expect(byId(page, 'home-screen')).toBeVisible();
    await expect(byId(page, 'empty-state')).toBeVisible();
    await expect(byId(page, 'game-row')).toHaveCount(0);

    // A reload does not bring it back, and the address bar cannot take the player back into it.
    await page.reload();
    await expect(byId(page, 'home-screen')).toBeVisible();
    await expect(byId(page, 'empty-state')).toBeVisible();
    await page.evaluate(() => {
      window.location.hash = '#/play';
    });
    await expect.poll(() => currentHash(page)).toBe('#/home');
  });

  test('history stays after logging out and signing in again', async ({ page }) => {
    const name = await startGame(page, uniqueName('LO'));
    await winRound(page);
    await byId(page, 'back-home-button').click();
    await expect(byId(page, 'stat-games')).toHaveText('1', SETTLE);

    await logout(page);
    await expect(byId(page, 'welcome-screen')).toBeVisible();

    const greeting = await signInReadingGreeting(page, name, { open: false });
    expect(greeting).toBe(`Welcome back, ${name}!`);
    await expect(byId(page, 'stat-games')).toHaveText('1', SETTLE);
    await expectRows(page, [row('win', 1, 0, 160)]);

    // New games add to the old one.
    await startRound(page);
    await loseRound(page);
    await byId(page, 'back-home-button').click();
    await expect(byId(page, 'stat-games')).toHaveText('2', SETTLE);
    await expect(byId(page, 'stat-wins')).toHaveText('1', SETTLE);
  });
});

// ===========================================================================
// Who is signed in: per tab, per player
// ===========================================================================

test.describe('sessions', () => {
  test('the signed-in player belongs to the tab: a new tab starts at the welcome screen with the last name filled in', async ({ context }) => {
    const name = uniqueName('T');
    const first = await context.newPage();
    await first.goto('/');
    await chooseAvatar(first, 'fox');
    await signIn(first, name, { open: false });
    await expect(byId(first, 'home-screen')).toBeVisible();

    // Same browser, new tab: sessionStorage is empty, so nobody is signed in.
    const second = await context.newPage();
    await second.goto('/');
    await expect(byId(second, 'welcome-screen')).toBeVisible();
    expect(await second.evaluate(() => sessionStorage.getItem('numberQuest.player'))).toBeNull();

    // The last name and avatar are remembered by the browser (localStorage) to save typing.
    await expect(byId(second, 'name-input')).toHaveValue(name);
    await expect(byId(second, 'avatar-fox')).toBeChecked();
    const remembered = await second.evaluate(() => localStorage.getItem('numberQuest.lastPlayer'));
    expect(JSON.parse(remembered ?? 'null')).toMatchObject({ name, avatar: 'fox' });

    // No history is shown until a name is entered: the Home address goes back to the welcome screen.
    await second.evaluate(() => {
      window.location.hash = '#/home';
    });
    await expect.poll(() => currentHash(second)).toBe('#/');
    await expect(byId(second, 'home-screen')).toHaveCount(0);
    await expect(byId(second, 'game-row')).toHaveCount(0);

    // The first tab keeps its own player and screen.
    await expect(byId(first, 'home-screen')).toBeVisible();
    await expect(byId(first, 'player-name')).toHaveText(name);

    // One press of "Let's play" in the new tab signs the same player in again.
    await byId(second, 'start-button').click();
    await expect(byId(second, 'countdown-greeting')).toHaveText(`Welcome back, ${name}!`);
    await skipCountdown(second);
    await expect(byId(second, 'player-name')).toHaveText(name);
  });

  test('logging out hands the screen to the next player, who sees none of the last one\'s games', async ({ page }) => {
    const earlier = await startGame(page, uniqueName('LA'));
    await winRound(page);
    await byId(page, 'back-home-button').click();
    await expect(byId(page, 'stat-games')).toHaveText('1', SETTLE);

    await logout(page);
    await expect(byId(page, 'welcome-screen')).toBeVisible();
    expect(await currentHash(page)).toBe('#/');
    // The tab no longer knows who was signed in; the name is only offered again for convenience.
    expect(await page.evaluate(() => JSON.stringify(sessionStorage))).not.toContain(earlier);
    await expect(byId(page, 'name-input')).toHaveValue(earlier);

    // Typing the Home address does not bring the last player's numbers back.
    await page.evaluate(() => {
      window.location.hash = '#/home';
    });
    await expect.poll(() => currentHash(page)).toBe('#/');
    await expect(byId(page, 'home-screen')).toHaveCount(0);

    // The next person enters their own name and starts clean.
    const next = uniqueName('LB');
    const greeting = await signInReadingGreeting(page, next, { open: false });
    expect(greeting).toBe(`Nice to meet you, ${next}!`);
    await expect(byId(page, 'player-name')).toHaveText(next);
    await expect(byId(page, 'home-greeting')).toHaveText(`Welcome, ${next}!`);
    await expect(byId(page, 'empty-state')).toBeVisible();
    await expect(byId(page, 'game-row')).toHaveCount(0);
  });

  test('reloading the page in the middle of a round resumes it', async ({ page }) => {
    // The player and the open round are kept for the tab, so an accidental refresh loses nothing.
    const name = await startGame(page, uniqueName('M'));
    await guess(page, 10);

    await page.reload();

    await expect(byId(page, 'play-screen')).toBeVisible();
    expect(await currentHash(page)).toBe('#/play');
    await expect(byId(page, 'lives-text')).toHaveText('4 lives left');
    await expect(tile(page, 10)).toHaveClass(/is-guessed/);
    await expect(byId(page, 'player-name')).toHaveText(name);

    // And the round carries on from where it was.
    await guess(page, 16);
    await expect(byId(page, 'lives-text')).toHaveText('3 lives left');
  });

  test('reloading Home keeps the player signed in and brings the numbers back', async ({ page, request }) => {
    const name = uniqueName('RH');
    await seedInOrder(request, name, [WIN_IN_3, LOSS]);
    await signIn(page, name);
    await expect(byId(page, 'stat-games')).toHaveText('2', SETTLE);

    await page.reload();

    await expect(byId(page, 'home-screen')).toBeVisible();
    expect(await currentHash(page)).toBe('#/home');
    await expect(byId(page, 'player-name')).toHaveText(name);
    await expect(byId(page, 'stat-games')).toHaveText('2', SETTLE);
    await expectRows(page, [LOSS, WIN_IN_3]);
  });

  test('a name typed in another capitalisation finds the same player and history', async ({ page, request }) => {
    const stored = uniqueName('Cap'); // mixed case, so lower and upper case both differ from it
    await seedInOrder(request, stored, [WIN_IN_3, LOSS]);

    // Lower case. The countdown and Home use the spelling the player was created with.
    const greeting = await signInReadingGreeting(page, stored.toLowerCase());
    expect(greeting).toBe(`Welcome back, ${stored}!`);
    await expect(byId(page, 'player-name')).toHaveText(stored);
    await expect(byId(page, 'stat-games')).toHaveText('2', SETTLE);
    await expectRows(page, [LOSS, WIN_IN_3]);

    // Upper case reaches the very same history.
    await logout(page);
    await signIn(page, stored.toUpperCase(), { open: false });
    await expect(byId(page, 'player-name')).toHaveText(stored);
    await expect(byId(page, 'home-greeting')).toHaveText(`Welcome back, ${stored}!`);
    await expect(byId(page, 'stat-games')).toHaveText('2', SETTLE);
    await expectRows(page, [LOSS, WIN_IN_3]);
  });

  test('two players never see each other\'s games', async ({ page, request }) => {
    const alice = uniqueName('PA');
    const bob = uniqueName('PB');
    await seedInOrder(request, alice, [WIN_IN_1, WIN_IN_3]); // two wins
    await seedInOrder(request, bob, [LOSS]); // one loss

    await signIn(page, alice);
    await expect(byId(page, 'stat-games')).toHaveText('2', SETTLE);
    await expect(byId(page, 'stat-wins')).toHaveText('2', SETTLE);
    await expectRows(page, [WIN_IN_3, WIN_IN_1]);

    await logout(page);
    await signIn(page, bob, { open: false });
    await expect(byId(page, 'stat-games')).toHaveText('1', SETTLE);
    await expect(byId(page, 'stat-wins')).toHaveText('0', SETTLE);
    await expectRows(page, [LOSS]);
    await expect(byId(page, 'recent-games')).not.toContainText('Win');

    // Going back to the first player: the second one's loss never got mixed in.
    await logout(page);
    await signIn(page, alice, { open: false });
    await expect(byId(page, 'stat-games')).toHaveText('2', SETTLE);
    await expect(byId(page, 'stat-wins')).toHaveText('2', SETTLE);
    await expect(byId(page, 'recent-games')).not.toContainText('Loss');
  });
});

// ===========================================================================
// When the history cannot be loaded, or is slow
// ===========================================================================

test.describe('history that fails or is slow', () => {
  test('a history request that fails is reported on Home and does not stop play', async ({ page, request }) => {
    const name = uniqueName('F');
    await seedInOrder(request, name, [WIN_IN_3, LOSS]);
    const history = await watchHistory(page);
    history.fail('server-error');

    await signIn(page, name);

    // The failure is explained next to the list, with a way to try again. It is not a game-stopping error.
    await expect(byId(page, 'history-retry')).toBeVisible();
    await expect(byId(page, 'history-status')).toContainText('Game history could not be saved or loaded right now.');
    await expect(byId(page, 'history-status')).toContainText('Your current game is not affected.');
    await expect(byId(page, 'banner')).toBeHidden();
    // We do not claim "no games yet" when the games simply could not be loaded.
    await expect(byId(page, 'dashboard')).toBeHidden();
    await expect(byId(page, 'empty-state')).toBeHidden();

    // Play works as usual, and a round can be finished while the history is down.
    await expect(byId(page, 'play-button')).toBeEnabled();
    await startRound(page);
    await guess(page, 10);
    await expect(byId(page, 'lives-text')).toHaveText('4 lives left');
    await winRound(page);
    await expect(byId(page, 'result-title')).toHaveText('You won!');
  });

  test('Try again after a dropped connection brings the numbers back', async ({ page, request }) => {
    const name = uniqueName('Rt');
    await seedInOrder(request, name, [WIN_IN_3, LOSS]);
    const history = await watchHistory(page);
    history.fail('connection');

    await signIn(page, name);
    await expect(byId(page, 'history-retry')).toBeVisible();
    await expect(byId(page, 'history-status')).toContainText('Could not reach the game server.');
    await expect(byId(page, 'history-status')).toContainText('Your current game is not affected.');
    await expect(byId(page, 'dashboard')).toBeHidden();

    // Trying while the connection is still down asks again, and the message stays.
    const before = history.requests();
    await byId(page, 'history-retry').click();
    await expect.poll(() => history.requests()).toBeGreaterThan(before);
    await expect(byId(page, 'history-retry')).toBeVisible();
    await expect(byId(page, 'dashboard')).toBeHidden();

    // Once the connection is back, Try again loads the games and the message goes away.
    history.recover();
    await byId(page, 'history-retry').click();
    await expect(byId(page, 'dashboard')).toBeVisible();
    await expect(byId(page, 'history-retry')).toBeHidden();
    await expect(byId(page, 'history-status')).toBeHidden();
    await expectCounts(page, tilesFor([WIN_IN_3, LOSS]));
    await expectRows(page, [LOSS, WIN_IN_3]);
  });

  test('a failed refresh keeps the numbers already on Home and offers Try again', async ({ page, request }) => {
    const name = uniqueName('Kp');
    await seedInOrder(request, name, [WIN_IN_3, LOSS]);
    const history = await watchHistory(page);

    await signIn(page, name);
    await expect(byId(page, 'stat-games')).toHaveText('2', SETTLE);

    // Home asks again every time it is opened. This time the server cannot answer.
    history.fail('server-error');
    await startRound(page);
    await byId(page, 'back-button').click(); // no guesses yet, so nothing to confirm
    await expect(byId(page, 'home-screen')).toBeVisible();
    await expect(byId(page, 'history-retry')).toBeVisible();
    await expect(byId(page, 'history-status')).toContainText('Your current game is not affected.');
    // What was loaded before is still there to look at.
    await expect(byId(page, 'dashboard')).toBeVisible();
    await expect(byId(page, 'stat-games')).toHaveText('2', SETTLE);
    await expectRows(page, [LOSS, WIN_IN_3]);

    history.recover();
    await byId(page, 'history-retry').click();
    await expect(byId(page, 'history-retry')).toBeHidden();
    await expect(byId(page, 'history-status')).toBeHidden();
    await expect(byId(page, 'stat-games')).toHaveText('2', SETTLE);
  });

  test('Home says the history is loading, and Play can already be pressed', async ({ page, request }) => {
    const name = uniqueName('Ld');
    await seedInOrder(request, name, [WIN_IN_1]);

    // Hold every history answer back until the test lets go.
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route('**/api/players/*/history', async (route) => {
      await gate;
      await route.continue();
    });

    try {
      await signIn(page, name);
      await expect(byId(page, 'history-loading')).toHaveText('Loading your game history…');
      await expect(byId(page, 'dashboard')).toBeHidden();
      await expect(byId(page, 'empty-state')).toBeHidden();

      // A round can be started while the history is still on its way.
      await startRound(page);
    } finally {
      release();
    }

    await byId(page, 'back-button').click(); // no guesses yet, so nothing to confirm
    await expect(byId(page, 'dashboard')).toBeVisible();
    await expect(byId(page, 'history-loading')).toBeHidden();
    await expect(byId(page, 'stat-games')).toHaveText('1', SETTLE);
  });
});

// ===========================================================================
// The Home dashboard, with players made through the API
// ===========================================================================

test.describe('Home dashboard', () => {
  test('the six stat tiles and the recent list show the right numbers', async ({ page, request }) => {
    test.skip(isDotnet, DOTNET_SKIP_REASON);
    const name = uniqueName('Tl');
    // Oldest first. 120 + 160 + 140 + 5 + 130 = 555 points over 5 games, 4 of them wins.
    const games = [WIN_IN_3, WIN_IN_1, WIN_IN_2, LOSS, WIN_IN_2_WITH_A_HINT];
    await seedInOrder(request, name, games);

    await signIn(page, name);

    await expect(byId(page, 'dashboard')).toBeVisible();
    await expect(byId(page, 'stats').locator('dt')).toHaveText([
      'Total points',
      'Games played',
      'Wins',
      'Win rate',
      'Current streak',
      'Best streak',
    ]);
    // 555 points over 5 games, 4 wins (80%). The newest game is a win after a loss, so the streak is 1,
    // and the best run was the three wins at the start (120, 160, 140).
    await expectTiles(page, { points: '555', games: '5', wins: '4', rate: '80%', streak: '1', best: '3' });

    // The small notes under the numbers.
    await expect(tileLabelled(page, 'Total points')).toContainText('111 per game');
    await expect(tileLabelled(page, 'Games played')).toContainText('1 loss');
    await expect(tileLabelled(page, 'Current streak')).toContainText('1 win');
    await expect(tileLabelled(page, 'Best streak')).toContainText('Your record');

    // The list shows every game, newest first, with the points each one earned. Five fit on one page.
    await expectRows(page, [...games].reverse(), { points: true });
    await expect(byId(page, 'history-older')).toBeHidden();
    await expect(byId(page, 'history-newer')).toBeHidden();
  });

  test('the current streak counts wins since the last loss, and the best streak remembers the longest run', async ({ page, request }) => {
    test.skip(isDotnet, DOTNET_SKIP_REASON);
    const name = uniqueName('St');
    // Oldest first: a loss, a run of three, a loss, then a new run of two.
    const games = [LOSS, WIN_IN_1, WIN_IN_1, WIN_IN_1, LOSS, WIN_IN_1, WIN_IN_1];
    await seedInOrder(request, name, games);

    await signIn(page, name);

    await expect(byId(page, 'stat-streak')).toHaveText('2', SETTLE);
    await expect(byId(page, 'stat-best')).toHaveText('3', SETTLE);
    await expect(tileLabelled(page, 'Current streak')).toContainText('2 wins in a row');
    await expect(tileLabelled(page, 'Best streak')).toContainText('Your record');
  });

  test('a loss as the newest game ends the current streak but not the best one', async ({ page, request }) => {
    test.skip(isDotnet, DOTNET_SKIP_REASON);
    const name = uniqueName('St');
    const games = [WIN_IN_1, WIN_IN_1, LOSS]; // oldest first
    await seedInOrder(request, name, games);

    await signIn(page, name);

    await expect(byId(page, 'stat-streak')).toHaveText('0', SETTLE);
    await expect(byId(page, 'stat-best')).toHaveText('2', SETTLE);
    await expect(tileLabelled(page, 'Current streak')).toContainText('No streak yet');
    await expect(tileLabelled(page, 'Best streak')).toContainText('Your record');
  });

  test('the points chart draws one bar per game for the last 15 games, and tells screen readers the same', async ({ page, request }) => {
    test.skip(isDotnet, DOTNET_SKIP_REASON);
    const name = uniqueName('Ch');
    // The newest 15 games, oldest first: wins in 1, 2 and 3 guesses with a loss after each trio (three losses).
    const lastFifteen = [
      WIN_IN_1, WIN_IN_2, WIN_IN_3, LOSS,
      WIN_IN_1, WIN_IN_2, WIN_IN_3, LOSS,
      WIN_IN_1, WIN_IN_2, WIN_IN_3, LOSS,
      WIN_IN_1, WIN_IN_2, WIN_IN_3,
    ];
    // Two older games that fall off the chart (but still count in the numbers).
    await seedInOrder(request, name, [LOSS, WIN_IN_5, ...lastFifteen]);

    await signIn(page, name);

    const chart = byId(page, 'points-chart');
    await expect(chart).toBeVisible();
    await expect(chart).toContainText('Last 15 games, oldest to newest');
    await expect(byId(page, 'stat-games')).toHaveText('17', SETTLE);

    // 15 bars (not 17): 12 wins and 3 losses.
    await expect(chart.locator('.bar')).toHaveCount(15);
    await expect(chart.locator('.bar-win')).toHaveCount(12);
    await expect(chart.locator('.bar-loss')).toHaveCount(3);

    // A loss is not told apart by colour alone: its bar is hatched, a win's is solid, and a loss is short.
    const fills = (selector: string) => chart.locator(selector).evaluateAll((shapes) => shapes.map((shape) => shape.getAttribute('fill')));
    const heights = (selector: string) => chart.locator(selector).evaluateAll((shapes) => shapes.map((shape) => Number(shape.getAttribute('height'))));
    expect(await fills('.bar-loss .bar-shape')).toEqual(['url(#loss-hatch)', 'url(#loss-hatch)', 'url(#loss-hatch)']);
    expect(new Set(await fills('.bar-win .bar-shape'))).toEqual(new Set(['currentColor']));
    expect(Math.max(...(await heights('.bar-loss .bar-shape')))).toBeLessThan(Math.min(...(await heights('.bar-win .bar-shape'))));
    await expect(chart.locator('.bar-glyph')).toHaveCount(15); // a tick or a cross under every bar
    await expect(chart.locator('.chart-legend')).toContainText('Win');
    await expect(chart.locator('.chart-legend')).toContainText('Loss');

    // Screen readers get a sentence and a table instead of the picture.
    await expect(byId(page, 'points-summary')).toHaveText(
      'Points for your last 15 games, oldest first: 12 won and 3 lost. Best game: 160 points.',
    );
    const table = byId(page, 'points-table');
    await expect(table.locator('th')).toHaveText(['Game', 'Result', 'Points']);
    await expect(table.locator('tbody tr')).toHaveCount(15);
    const cells = await table.locator('tbody tr').evaluateAll((rows) => rows.map((row) => [...row.querySelectorAll('td')].map((cell) => cell.textContent)));
    expect(cells).toEqual(lastFifteen.map((game, index) => [String(index + 1), game.result === 'win' ? 'Win' : 'Loss', String(game.points)]));
  });

  test('the ring and the win rate agree, with a decimal when the rate is not whole', async ({ page, request }) => {
    const name = uniqueName('Rn');
    await seedInOrder(request, name, [WIN_IN_1, LOSS, WIN_IN_3]); // 2 wins and 1 loss

    await signIn(page, name);

    await expect(byId(page, 'stat-rate')).toHaveText('66.7%', SETTLE);
    await expect(byId(page, 'ring-rate')).toHaveText('66.7%');
    await expect(byId(page, 'ring-wins')).toHaveText('2 wins');
    await expect(byId(page, 'ring-losses')).toHaveText('1 loss');
    await expect(byId(page, 'ring-summary')).toHaveText('2 wins and 1 loss: a 67% win rate.');
    await expect(byId(page, 'stat-wins')).toHaveText('2', SETTLE);
    await expect(byId(page, 'stat-games')).toHaveText('3', SETTLE);
  });

  test('a player with no wins yet sees 0% and a ring that is all losses', async ({ page, request }) => {
    const name = uniqueName('Nw');
    await seedInOrder(request, name, [LOSS]);

    await signIn(page, name);

    await expect(byId(page, 'stat-rate')).toHaveText('0%', SETTLE);
    await expect(byId(page, 'ring-rate')).toHaveText('0%');
    await expect(byId(page, 'ring-wins')).toHaveText('0 wins');
    await expect(byId(page, 'ring-losses')).toHaveText('1 loss');
    await expect(byId(page, 'ring-summary')).toHaveText('0 wins and 1 loss: a 0% win rate.');
    await expect(byId(page, 'stat-wins')).toHaveText('0', SETTLE);
    await expectRows(page, [LOSS]);
  });

  test('the recent list pages five games at a time, newest first, with Older and Newer', async ({ page, request }) => {
    const name = uniqueName('Pg');
    // Oldest first: fifteen games, three full pages, a different mix on each.
    const oldestFirst = [
      LOSS, WIN_IN_5, WIN_IN_4, WIN_IN_3, WIN_IN_2,
      WIN_IN_1, LOSS, WIN_IN_5, WIN_IN_4, WIN_IN_3,
      WIN_IN_2, WIN_IN_1, LOSS, WIN_IN_5, WIN_IN_4,
    ];
    await seedInOrder(request, name, oldestFirst);
    const newestFirst = [...oldestFirst].reverse();

    await signIn(page, name);

    const label = byId(page, 'history-page');
    const older = byId(page, 'history-older');
    const newer = byId(page, 'history-newer');

    // First page: the five newest. Nothing newer to go to.
    await expect(label).toHaveText(span(1, 5, 15));
    await expect(newer).toBeDisabled();
    await expect(older).toBeEnabled();
    await expectRows(page, newestFirst.slice(0, 5));

    await older.click();
    await expect(label).toHaveText(span(6, 10, 15));
    await expect(newer).toBeEnabled();
    await expect(older).toBeEnabled();
    await expectRows(page, newestFirst.slice(5, 10));

    // Last page: the five oldest. Nothing older to go to.
    await older.click();
    await expect(label).toHaveText(span(11, 15, 15));
    await expect(newer).toBeEnabled();
    await expect(older).toBeDisabled();
    await expectRows(page, newestFirst.slice(10, 15));

    // And back again.
    await newer.click();
    await newer.click();
    await expect(label).toHaveText(span(1, 5, 15));
    await expect(newer).toBeDisabled();
    await expectRows(page, newestFirst.slice(0, 5));
  });

  test('the server sends at most the 50 newest games, and Home says so', async ({ page, request }) => {
    const name = uniqueName('Cp');
    // 52 games, oldest first: two losses, then 50 wins. The two losses are the ones that fall off the list.
    const games = [LOSS, LOSS, ...Array.from({ length: 50 }, () => WIN_IN_1)];
    await seedInOrder(request, name, games);

    await signIn(page, name);

    // The numbers still count every game...
    await expect(byId(page, 'stat-games')).toHaveText('52', SETTLE);
    await expect(byId(page, 'stat-wins')).toHaveText('50', SETTLE);
    await expect(byId(page, 'stat-rate')).toHaveText('96.2%', SETTLE);
    await expect(byId(page, 'ring-wins')).toHaveText('50 wins');
    await expect(byId(page, 'ring-losses')).toHaveText('2 losses');

    // ...but the list holds only the newest 50, and says so.
    await expect(byId(page, 'history-status')).toHaveText('Showing the 50 most recent of 52 games.');
    await expect(byId(page, 'history-page')).toHaveText(span(1, 5, 50));
    for (let step = 0; step < 9; step += 1) await byId(page, 'history-older').click();
    await expect(byId(page, 'history-page')).toHaveText(span(46, 50, 50));
    await expect(byId(page, 'history-older')).toBeDisabled();
    // The oldest page is all wins: the two early losses are not in the list.
    await expectRows(page, Array.from({ length: 5 }, () => WIN_IN_1));
    await expect(byId(page, 'recent-games')).not.toContainText('Loss');

    // The chart shows the newest 15 of those.
    await expect(byId(page, 'points-chart').locator('.bar')).toHaveCount(15);
  });

  test('the points total and the streaks count every game, not only the 50 that are listed', async ({ page, request }) => {
    test.skip(isDotnet, DOTNET_SKIP_REASON);
    const name = uniqueName('Cq');
    // 2 x 5 + 50 x 160 = 8,010 points; the 50 wins in a row are the newest games.
    const games = [LOSS, LOSS, ...Array.from({ length: 50 }, () => WIN_IN_1)];
    await seedInOrder(request, name, games);

    await signIn(page, name);

    await expect(byId(page, 'stat-points')).toHaveText('8,010', SETTLE);
    await expect(byId(page, 'stat-streak')).toHaveText('50', SETTLE);
    await expect(byId(page, 'stat-best')).toHaveText('50', SETTLE);
  });

  test('hovering a bar or an arc shows its details (mouse only)', async ({ page, request, isMobile }) => {
    test.skip(isMobile, 'Hover needs a mouse. The next test covers tapping on touch screens.');
    test.skip(isDotnet, DOTNET_SKIP_REASON);
    const name = uniqueName('Hv');
    // Oldest first: 2 wins and 1 loss, so both arcs of the ring exist.
    await seedInOrder(request, name, [WIN_IN_3, LOSS, WIN_IN_1]);

    await signIn(page, name);
    await expect(byId(page, 'stat-points')).toHaveText('285', SETTLE); // 120 + 5 + 160: the animations are over

    // A bar: game number, result and points, then tries and hints.
    const chart = byId(page, 'points-chart');
    const barTip = chart.getByTestId('chart-tooltip');
    await expect(barTip).toBeHidden();
    const hoverBar = async (index: number, ...lines: string[]) => {
      // Moving away first makes every attempt a fresh "mouse enters the bar".
      await expect(async () => {
        await page.mouse.move(0, 0);
        await chart.locator('.bar').nth(index).hover();
        await expect(barTip).toBeVisible({ timeout: 1000 });
      }).toPass({ timeout: 10_000 });
      for (const line of lines) await expect(barTip).toContainText(line);
    };
    await hoverBar(1, 'Game 2 · Loss · 5 points', '5 of 5 tries · No hints');
    await hoverBar(2, 'Game 3 · Win · 160 points', '1 of 5 tries · No hints');
    await hoverBar(0, 'Game 1 · Win · 120 points', '3 of 5 tries · No hints');
    await page.mouse.move(0, 0);
    await expect(barTip).toBeHidden();

    // The ring: hover the winning arc (3 o'clock) and the losing arc (9 o'clock).
    const ring = byId(page, 'ring-chart');
    const ringTip = ring.getByTestId('chart-tooltip');
    await expect(ringTip).toBeHidden();
    const hoverRing = async (clock: 'wins' | 'losses', text: string) => {
      await expect(async () => {
        await ring.scrollIntoViewIfNeeded();
        const box = await ring.locator('.ring-svg').boundingBox();
        if (!box) throw new Error('The ring is not on screen.');
        // The circle has radius 46 in a 120 x 120 picture, so its right edge is at 106 and its left at 14.
        const x = box.x + (box.width * (clock === 'wins' ? 106 : 14)) / 120;
        await page.mouse.move(0, 0);
        await page.mouse.move(x, box.y + box.height / 2);
        await expect(ringTip).toBeVisible({ timeout: 1000 });
      }).toPass({ timeout: 10_000 });
      await expect(ringTip).toHaveText(text);
    };
    await hoverRing('wins', '2 wins · 67%');
    await hoverRing('losses', '1 loss · 33%');
    await page.mouse.move(0, 0);
    await expect(ringTip).toBeHidden();
  });

  test('tapping a bar shows its details, tapping another moves them, and tapping elsewhere closes them', async ({ page, request, isMobile }) => {
    const name = uniqueName('Tp');
    await seedInOrder(request, name, [WIN_IN_3, LOSS, WIN_IN_1]);

    await signIn(page, name);
    await expect(byId(page, 'stat-games')).toHaveText('3', SETTLE);

    const chart = byId(page, 'points-chart');
    const tip = chart.getByTestId('chart-tooltip');
    const press = (index: number) => (isMobile ? chart.locator('.bar').nth(index).tap() : chart.locator('.bar').nth(index).click());
    await expect(tip).toBeHidden();

    await press(1);
    await expect(tip).toBeVisible();
    await expect(tip).toContainText('Game 2 · Loss');

    await press(2);
    await expect(tip).toContainText('Game 3 · Win');
    await expect(tip).not.toContainText('Game 2');

    // Tapping anywhere else puts the details away.
    if (isMobile) await byId(page, 'home-greeting').tap();
    else await byId(page, 'home-greeting').click();
    await expect(tip).toBeHidden();
  });
});
