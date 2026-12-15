// The rules and the edge cases, seen through the browser (and, where the page cannot show it, through the API).
//
//   - a missed clue (a guess that the earlier clues had already ruled out) and a repeated guess
//   - the points and the streak on the result panel, checked against what the server stores
//   - the very first and the very last number (secret 1 and secret 30 run on two extra servers)
//   - double clicks and double Enter presses
//   - a round that is already over, and a second tab that still shows the old round
//   - "reduce motion" does not change any result
//
// The main test server always picks 14 (see playwright.config.ts). Every test makes its own player.

import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import {
  byId,
  closeHints,
  DOTNET_SKIP_REASON,
  guess,
  type HintType,
  isDotnet,
  loseRound,
  loss,
  revealHint,
  SECRET,
  seedPlayer,
  select,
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
// What the API sends back (only the parts these tests read)
// ---------------------------------------------------------------------------

interface GuessRecord {
  value: number;
  feedback: 'correct' | 'higher' | 'lower';
  missedClue?: { contradicts: number };
}

interface RoundView {
  status: 'playing' | 'won' | 'lost';
  attemptsRemaining: number;
  hintsRemaining: number;
  interval: { low: number; high: number };
  guesses: GuessRecord[];
  hints: Array<{ type: string; text: string }>;
  secret?: number;
}

interface Envelope {
  accepted: boolean;
  sessionId: string | null;
  state: RoundView | null;
  message: string;
  code?: string;
}

interface StoredGame {
  result: 'win' | 'loss';
  attemptsUsed: number;
  guesses: number[];
  hintsUsed: number;
  points: number;
}

interface History {
  stats: { gamesPlayed: number; wins: number; losses: number; totalPoints: number; currentStreak: number; bestStreak: number };
  games: StoredGame[];
}

interface RoundEvent {
  action: string;
  input: string | null;
  accepted: boolean;
  code: string | null;
}

// ---------------------------------------------------------------------------
// API helpers. `origin` is empty for the main test server (the configured baseURL).
// ---------------------------------------------------------------------------

async function createPlayer(request: APIRequestContext, name: string, origin = ''): Promise<string> {
  const response = await request.post(`${origin}/api/players`, { data: { username: name } });
  expect(response.ok(), `creating ${name}`).toBe(true);
  return ((await response.json()) as { player: { id: string } }).player.id;
}

/** A new player with a fresh round, made without the page. */
async function startViaApi(request: APIRequestContext, name: string, origin = ''): Promise<{ playerId: string; sessionId: string }> {
  const playerId = await createPlayer(request, name, origin);
  const started = await request.post(`${origin}/api/games`, { data: { playerId } });
  expect(started.status()).toBe(201);
  const sessionId = ((await started.json()) as Envelope).sessionId;
  expect(sessionId).toBeTruthy();
  return { playerId, sessionId: sessionId ?? '' };
}

async function apiGuess(request: APIRequestContext, sessionId: string, value: unknown): Promise<{ status: number; body: Envelope }> {
  const response = await request.post(`/api/games/${sessionId}/guesses`, { data: { guess: value } });
  return { status: response.status(), body: (await response.json()) as Envelope };
}

async function apiHint(request: APIRequestContext, sessionId: string, type: HintType): Promise<{ status: number; body: Envelope }> {
  const response = await request.post(`/api/games/${sessionId}/hints`, { data: { type } });
  return { status: response.status(), body: (await response.json()) as Envelope };
}

/** The round exactly as the server holds it. */
async function apiView(request: APIRequestContext, sessionId: string): Promise<RoundView> {
  const response = await request.get(`/api/games/${sessionId}`);
  expect(response.ok(), 'reading the round').toBe(true);
  const state = ((await response.json()) as Envelope).state;
  expect(state).not.toBeNull();
  return state as RoundView;
}

/** What the server recorded for the round: every guess and hint, accepted or not. */
async function apiEvents(request: APIRequestContext, sessionId: string): Promise<RoundEvent[]> {
  const response = await request.get(`/api/games/${sessionId}/events`);
  expect(response.ok(), 'reading the round log').toBe(true);
  return ((await response.json()) as { events: RoundEvent[] }).events;
}

/** The stored history of a player, looked up by name (entering a known name only finds the player). */
async function apiHistory(request: APIRequestContext, name: string, origin = ''): Promise<History> {
  const playerId = await createPlayer(request, name, origin);
  const response = await request.get(`${origin}/api/players/${playerId}/history`);
  expect(response.ok(), 'reading the history').toBe(true);
  return (await response.json()) as History;
}

/** The server stored exactly these games (newest first) and reports the matching total. */
async function expectServerAgrees(
  request: APIRequestContext,
  name: string,
  expected: Array<{ result: 'win' | 'loss'; points: number }>,
  origin = '',
): Promise<void> {
  const history = await apiHistory(request, name, origin);
  expect(history.games.map(({ result, points }) => ({ result, points }))).toEqual(expected);
  expect(history.stats.totalPoints).toBe(expected.reduce((sum, game) => sum + game.points, 0));
}

// ---------------------------------------------------------------------------
// Page helpers
// ---------------------------------------------------------------------------

const lives = (page: Page): Locator => byId(page, 'lives-text');
const rangeText = (page: Page): Locator => byId(page, 'range-text');

/** The three headlines the page picks from when a guess was a missed clue. */
const MISSED_HEADLINE = /^(Hold on!|Wait a moment!|Oops, you knew that one!)$/;

async function guessAll(page: Page, values: number[]): Promise<void> {
  for (const value of values) await guess(page, value);
}

/** Flip each hint card, then close the sheet so the board can be tapped again. */
async function useHints(page: Page, types: HintType[]): Promise<void> {
  for (const type of types) await revealHint(page, type);
  await closeHints(page);
}

/** The session id of the round in progress (the page keeps it in sessionStorage until the round ends). */
async function openRoundId(page: Page): Promise<string> {
  const id = await page.evaluate(() => sessionStorage.getItem('numberQuest.sessionId'));
  expect(id, 'a round in progress is saved in sessionStorage').toBeTruthy();
  return id ?? '';
}

/**
 * The total (after the count-up) and every line of the breakdown, in order. The labels and values are
 * read separately because each row is a label and a value side by side.
 */
async function expectScore(page: Page, total: number, rows: ReadonlyArray<readonly [label: string, value: string]>): Promise<void> {
  await expect(byId(page, 'score-total')).toHaveText(`+${total}`);
  const items = byId(page, 'score-breakdown').locator('li');
  await expect(items.locator('span')).toHaveText(rows.map(([label]) => label));
  await expect(items.locator('strong')).toHaveText(rows.map(([, value]) => value));
}

/** A finished round gives way to the result: no Guess button, no hints, and every tile switched off. */
async function expectNothingLeftToDo(page: Page): Promise<void> {
  await expect(byId(page, 'result-panel')).toBeVisible();
  await expect(byId(page, 'guess-button')).toBeHidden();
  await expect(byId(page, 'hint-button')).toBeDisabled();
  await expect(byId(page, 'board')).toHaveAttribute('data-disabled', 'true');
  await expect(byId(page, 'board').locator('button')).toHaveCount(30);
  await expect(byId(page, 'board').locator('button:enabled')).toHaveCount(0);
  await expect(byId(page, 'play-again-button')).toBeEnabled();
}

/** The colour a design token resolves to in the current theme, in the form getComputedStyle reports it. */
async function colourOf(page: Page, token: string): Promise<string> {
  return page.evaluate((name) => {
    const probe = document.createElement('span');
    probe.style.color = `var(${name})`;
    document.body.append(probe);
    const colour = getComputedStyle(probe).color;
    probe.remove();
    return colour;
  }, token);
}

// --- double taps: hold the server's answer back so the second tap really happens "while waiting" ---

interface HeldRequests {
  /** The body of every matching request the page tried to send. */
  sent: string[];
  /** Lets the held requests through. */
  release: () => void;
}

async function holdRequests(page: Page, url: string, method = 'POST'): Promise<HeldRequests> {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const sent: string[] = [];
  await page.route(url, async (route) => {
    if (route.request().method() !== method) {
      await route.fallback();
      return;
    }
    sent.push(route.request().postData() ?? '');
    await gate;
    await route.continue().catch(() => undefined); // the page may have gone by the time the test ends
  });
  return { sent, release };
}

/** Counts the "start a round" requests (POST /api/games exactly; not guesses, hints or restarts). */
function countStartRequests(page: Page): { count: () => number } {
  let total = 0;
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/games') total += 1;
  });
  return { count: () => total };
}

// --- motion: prove that something never appeared, not just that it is gone by now ---

interface MotionSeen {
  confetti: number;
  countdown: number;
}

/** Counts every confetti canvas and countdown overlay the page ever adds (set up before the page loads). */
async function watchMotion(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const seen = { confetti: 0, countdown: 0 };
    (window as unknown as { __motionSeen: typeof seen }).__motionSeen = seen;
    new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (!(node instanceof Element)) continue;
          if (node.matches('[data-testid="confetti"]')) seen.confetti += 1;
          if (node.matches('[data-testid="countdown"]')) seen.countdown += 1;
        }
      }
    }).observe(document, { childList: true, subtree: true });
  });
}

async function motionSeen(page: Page): Promise<MotionSeen> {
  return page.evaluate(() => (window as unknown as { __motionSeen: MotionSeen }).__motionSeen);
}

// --- two tabs on one round ---

/**
 * A second tab for the same player and round. Each tab has its own sessionStorage, so the three keys the
 * page saves are copied into the new tab before its page scripts run (and only the first time, so a reload
 * of that tab keeps whatever the page has saved since).
 */
async function openSecondTab(page: Page): Promise<Page> {
  const saved = await page.evaluate(() => ({
    player: sessionStorage.getItem('numberQuest.player'),
    sessionId: sessionStorage.getItem('numberQuest.sessionId'),
    lastState: sessionStorage.getItem('numberQuest.lastState'),
  }));
  const second = await page.context().newPage();
  await watchMotion(second);
  await second.addInitScript((copy) => {
    if (sessionStorage.getItem('numberQuest.player') !== null) return;
    for (const [key, value] of Object.entries(copy)) {
      if (value !== null) sessionStorage.setItem(`numberQuest.${key}`, value);
    }
  }, saved);
  await second.goto('/#/play');
  await expect(byId(second, 'play-screen')).toBeVisible();
  return second;
}

type CatchUpEvent = 'focus' | 'visibilitychange';

/**
 * What the browser does when a tab comes back: the window gets focus, or the tab becomes visible again.
 * The page asks the server for the round on either, but at most once every 800 ms, so a test that needs
 * the answer to arrive repeats this inside toPass() until the page has caught up.
 */
async function comeBack(tab: Page, event: CatchUpEvent): Promise<void> {
  await tab.evaluate((name) => {
    if (name === 'focus') window.dispatchEvent(new Event('focus'));
    else document.dispatchEvent(new Event('visibilitychange'));
  }, event);
}

async function catchUp(tab: Page, event: CatchUpEvent, check: () => Promise<void>): Promise<void> {
  await expect(async () => {
    await comeBack(tab, event);
    await check();
  }).toPass({ timeout: 15_000, intervals: [250, 900] });
}

// ---------------------------------------------------------------------------
// A missed clue: a new, unused number that the earlier clues had already ruled out
// ---------------------------------------------------------------------------

test.describe('a missed clue', () => {
  test.beforeEach(() => {
    test.skip(isDotnet, DOTNET_SKIP_REASON);
  });

  test('is accepted, costs a life, leaves the range alone and names the earlier guess it contradicts', async ({ page, request }) => {
    // Protects: a guess below the range is a legal (wasteful) guess, not an error, and the range never widens.
    await startGame(page, uniqueName('Missed'));
    await guess(page, 10); // too low: the secret is somewhere in 11-30
    await expect(lives(page)).toHaveText('4 lives left');
    await expect(rangeText(page)).toHaveText('Between 11 and 30');

    await expect(tile(page, 3)).toBeEnabled(); // ruled out, but never switched off
    await guess(page, 3);

    await expect(lives(page)).toHaveText('3 lives left'); // it cost a life
    await expect(rangeText(page)).toHaveText('Between 11 and 30'); // and taught nothing new
    const reaction = byId(page, 'reaction');
    await expect(reaction).toHaveAttribute('data-kind', 'missed_clue');
    await expect(reaction).toHaveAttribute('data-tone', 'warning');
    await expect(byId(page, 'reaction-headline')).toHaveText(MISSED_HEADLINE);
    // The line says which earlier clue the guess went against (10) and that it cost a heart.
    await expect(byId(page, 'reaction-line')).toHaveText(/higher than 10\b.*\b3 can't be it\..*cost a heart/);
    await expect(tile(page, 3)).toHaveClass(/is-missed/);
    await expect(tile(page, 3)).toHaveAttribute('data-guess', 'higher'); // still a "too low" answer: the secret is above 3

    // The server holds the same story: the guess is stored with the guess it contradicts.
    const view = await apiView(request, await openRoundId(page));
    expect(view.guesses[1]).toMatchObject({ value: 3, feedback: 'higher', missedClue: { contradicts: 10 } });
    expect(view.attemptsRemaining).toBe(3);
    expect(view.interval).toEqual({ low: 11, high: 30 });

    // A reload resumes the round from the server, and the missed clue is still marked as one.
    await page.reload();
    await expect(byId(page, 'play-screen')).toBeVisible();
    await expect(lives(page)).toHaveText('3 lives left');
    await expect(rangeText(page)).toHaveText('Between 11 and 30');
    await expect(tile(page, 3)).toHaveClass(/is-missed/);
    await expect(tile(page, 3)).toHaveAttribute('aria-label', /this guess was a missed clue/);
    await expect(byId(page, 'range-bar').locator('.range-mark[data-kind="missed"]')).toHaveCount(1);
  });

  test('on the high side it names the later guess, and its tile has a look of its own', async ({ page }) => {
    // Protects: the tile of a missed clue is marked (class, label, dashed warning-coloured border, range-bar mark).
    await startGame(page, uniqueName('MissHi'));
    await guessAll(page, [10, 20]); // 10 is too low and 20 is too high
    await expect(rangeText(page)).toHaveText('Between 11 and 19');
    await expect(tile(page, 25)).toHaveClass(/is-ruled-out/); // before the guess: ruled out, plain

    await guess(page, 25);

    await expect(lives(page)).toHaveText('2 lives left');
    await expect(rangeText(page)).toHaveText('Between 11 and 19');
    await expect(byId(page, 'reaction')).toHaveAttribute('data-kind', 'missed_clue');
    await expect(byId(page, 'reaction-line')).toHaveText(/lower than 20\b.*\b25 can't be it/);

    const missed = tile(page, 25);
    const ordinaryWrong = tile(page, 20); // an ordinary too-high guess, for comparison
    await expect(missed).toHaveClass(/is-guessed/);
    await expect(missed).toHaveClass(/is-missed/);
    await expect(missed).not.toHaveClass(/is-ruled-out/); // it was guessed, so it no longer looks untouched
    await expect(missed).toHaveAttribute('data-guess', 'lower');
    await expect(missed).toHaveAttribute('aria-label', /^25, .*this guess was a missed clue/);
    await expect(ordinaryWrong).not.toHaveClass(/is-missed/);
    await expect(ordinaryWrong).not.toHaveAttribute('aria-label', /missed clue/);

    // A distinct look: a dashed border in the warning colour, where an ordinary guess is solid in the "too high" colour.
    await expect(missed).toHaveCSS('border-top-style', 'dashed');
    await expect(missed).toHaveCSS('border-top-color', await colourOf(page, '--warning'));
    await expect(ordinaryWrong).toHaveCSS('border-top-style', 'solid');
    await expect(ordinaryWrong).toHaveCSS('border-top-color', await colourOf(page, '--warm'));

    // The range bar gets a mark for it as well, tagged differently from the ordinary guesses.
    await expect(byId(page, 'range-bar').locator('.range-mark')).toHaveCount(3);
    await expect(byId(page, 'range-bar').locator('.range-mark[data-kind="missed"]')).toHaveCount(1);
  });

  test('on the last life it still ends the round', async ({ page, request }) => {
    // Protects: a missed clue that uses the last life is a loss like any other wrong guess.
    test.slow();
    const name = await startGame(page, uniqueName('MissEnd'));
    await guessAll(page, [10, 20, 15, 11]); // the number is now one of 12, 13, 14
    await expect(lives(page)).toHaveText('1 life left');
    await expect(rangeText(page)).toHaveText('Between 12 and 14');

    await guess(page, 2); // far below the range: a missed clue, and the last life

    await expect(byId(page, 'play-screen')).toHaveAttribute('data-status', 'lost');
    await expect(byId(page, 'result-title')).toHaveText('Round over');
    await expect(byId(page, 'result-secret')).toHaveText(String(SECRET));
    await expect(byId(page, 'needed-line')).toHaveText(
      "This is what you'd have needed: 14. Your clues had narrowed it down to between 12 and 14. Your last guess fell outside that range.",
    );
    await expect(byId(page, 'score-total')).toHaveText('+5');
    await expect(lives(page)).toHaveText('No lives left');
    await expect(tile(page, 2)).toHaveClass(/is-missed/); // the board stays, with the missed guess marked
    await expectNothingLeftToDo(page);
    await expectServerAgrees(request, name, [{ result: 'loss', points: 5 }]);
  });
});

// ---------------------------------------------------------------------------
// A repeated guess
// ---------------------------------------------------------------------------

test('a repeated guess is refused for free with "Already tried!"', async ({ page, request }) => {
  // Protects: guessing the same number twice costs nothing, changes nothing and says so.
  await startGame(page, uniqueName('Repeat'));
  await guess(page, 10);
  await expect(lives(page)).toHaveText('4 lives left');
  const sessionId = await openRoundId(page);

  await guess(page, 10); // the tile can be picked again; the server says no

  await expect(byId(page, 'reaction-headline')).toHaveText('Already tried!');
  await expect(byId(page, 'reaction-line')).toHaveText('You tried 10 already. It was too low. No heart lost.');
  await expect(byId(page, 'reaction')).toHaveAttribute('data-kind', 'duplicate');
  await expect(lives(page)).toHaveText('4 lives left');
  await expect(rangeText(page)).toHaveText('Between 11 and 30');
  await expect(byId(page, 'selection-display')).toHaveText('–'); // the repeated number is cleared
  await expect(byId(page, 'guess-button')).toBeDisabled(); // nothing is selected any more

  // The server's own log shows the repeat as a refusal that left the round as it was.
  const view = await apiView(request, sessionId);
  expect(view.guesses.map((g) => g.value)).toEqual([10]);
  expect(view.attemptsRemaining).toBe(4);
  await byId(page, 'round-log-button').click();
  const entries = byId(page, 'event-list').locator('li');
  await expect(entries).toHaveCount(3);
  await expect(entries.nth(2)).toContainText('guess "10": rejected (DUPLICATE_GUESS)');
  await expect(entries.nth(2)).toContainText('4 attempts');
});

// ---------------------------------------------------------------------------
// The same rules, straight from the API
// ---------------------------------------------------------------------------

test.describe('the server, without the page', () => {
  test('refused guesses are free: a repeat, a number outside 1-30, a decimal and text all fail and keep every life', async ({ request }) => {
    // Protects: the 4xx answers and their codes, and that none of them touches the round.
    const { sessionId } = await startViaApi(request, uniqueName('Refuse'));
    const first = await apiGuess(request, sessionId, '10');
    expect(first.status).toBe(200);
    expect(first.body.accepted).toBe(true);

    const refused: Array<{ guess: unknown; status: number; code: string }> = [
      { guess: '10', status: 409, code: 'DUPLICATE_GUESS' },
      { guess: 10, status: 409, code: 'DUPLICATE_GUESS' },
      { guess: '0', status: 400, code: 'OUT_OF_RANGE' },
      { guess: '31', status: 400, code: 'OUT_OF_RANGE' },
      { guess: '-4', status: 400, code: 'OUT_OF_RANGE' },
      { guess: '7.5', status: 400, code: 'NOT_INTEGER' },
      { guess: 'abc', status: 400, code: 'NOT_A_NUMBER' },
      { guess: '10abc', status: 400, code: 'NOT_A_NUMBER' },
      { guess: '', status: 400, code: 'EMPTY_GUESS' },
      { guess: null, status: 400, code: 'EMPTY_GUESS' },
    ];
    for (const { guess: sent, status, code } of refused) {
      const answer = await apiGuess(request, sessionId, sent);
      const label = `guess ${JSON.stringify(sent)}`;
      expect(answer.status, label).toBe(status);
      expect(answer.body.accepted, label).toBe(false);
      expect(answer.body.code, label).toBe(code);
      expect(answer.body.message, label).not.toBe(''); // there is always something friendly to show
      expect(answer.body.state?.attemptsRemaining, label).toBe(4);
    }

    const view = await apiView(request, sessionId);
    expect(view.guesses.map((g) => g.value)).toEqual([10]);
    expect(view.attemptsRemaining).toBe(4);
    expect(view.interval).toEqual({ low: 11, high: 30 });
  });

  test('a missed clue is accepted with a 200 and recorded with the guess it contradicts', async ({ request }) => {
    // Protects: the Node-only rule at the HTTP level (status, record, interval, lives).
    test.skip(isDotnet, DOTNET_SKIP_REASON);
    const { sessionId } = await startViaApi(request, uniqueName('ApiMiss'));
    await apiGuess(request, sessionId, '10');
    await apiGuess(request, sessionId, '20'); // now 11-19

    const missed = await apiGuess(request, sessionId, '25');
    expect(missed.status).toBe(200);
    expect(missed.body.accepted).toBe(true);
    expect(missed.body.state?.guesses[2]).toMatchObject({ value: 25, feedback: 'lower', missedClue: { contradicts: 20 } });
    expect(missed.body.state?.attemptsRemaining).toBe(2);
    expect(missed.body.state?.interval).toEqual({ low: 11, high: 19 });
    expect(missed.body.message).toContain('Missed clue');
    // The ordinary guesses before it carry no such mark.
    expect(missed.body.state?.guesses[0]?.missedClue).toBeUndefined();
    expect(missed.body.state?.guesses[1]?.missedClue).toBeUndefined();
  });

  test('after the round is over the server refuses guesses and hints with 409 GAME_OVER and keeps the result', async ({ request }) => {
    // Protects: a finished round (won or lost) cannot be played on, by anything that talks to the API.
    const endings: Array<{ outcome: 'won' | 'lost'; guesses: number[] }> = [
      { outcome: 'won', guesses: [10, SECRET] },
      { outcome: 'lost', guesses: [1, 30, 2, 29, 3] },
    ];
    for (const { outcome, guesses } of endings) {
      const name = uniqueName(`Over${outcome[0]}`);
      const { sessionId } = await startViaApi(request, name);
      for (const value of guesses) await apiGuess(request, sessionId, String(value));
      const finished = await apiView(request, sessionId);
      expect(finished.status, outcome).toBe(outcome);
      expect(finished.secret, outcome).toBe(SECRET);

      const lateGuess = await apiGuess(request, sessionId, '7');
      expect(lateGuess.status, `${outcome}: a guess`).toBe(409);
      expect(lateGuess.body.accepted).toBe(false);
      expect(lateGuess.body.code).toBe('GAME_OVER');
      expect(lateGuess.body.state?.status).toBe(outcome); // the envelope still carries the finished round

      const lateHint = await apiHint(request, sessionId, 'parity');
      expect(lateHint.status, `${outcome}: a hint`).toBe(409);
      expect(lateHint.body.accepted).toBe(false);
      expect(lateHint.body.code).toBe('GAME_OVER');

      // Nothing was added to the round, and only one game was stored for the player.
      const after = await apiView(request, sessionId);
      expect(after.guesses.map((g) => g.value), outcome).toEqual(guesses);
      expect(after.hints, outcome).toEqual([]);
      expect(after.attemptsRemaining, outcome).toBe(finished.attemptsRemaining);
      const history = await apiHistory(request, name);
      expect(history.stats.gamesPlayed, outcome).toBe(1);
    }
  });
});

// ---------------------------------------------------------------------------
// Points on the result panel (win = 50 + 20 x lives left + 10 x unused hints - 10 x missed clues; loss = 5)
// ---------------------------------------------------------------------------

test.describe('points on the result panel', () => {
  test.beforeEach(() => {
    test.skip(isDotnet, DOTNET_SKIP_REASON);
  });

  test('a win with the very first guess pays 160', async ({ page, request }) => {
    // 50 base + 4 lives left x 20 + 3 unused hints x 10 = 160
    const name = await startGame(page, uniqueName('PtsOne'));
    await winRound(page);
    await expect(byId(page, 'result-title')).toHaveText('You won!');
    await expect(byId(page, 'result-line')).toHaveText('You found it with your very first guess!');
    await expectScore(page, 160, [
      ['Base for winning', '+50'],
      ['Lives left (4 × 20)', '+80'],
      ['Hints not used (3 × 10)', '+30'],
    ]);
    await expectServerAgrees(request, name, [{ result: 'win', points: 160 }]);
  });

  test('a win on the fifth and last life is still a win and pays 80', async ({ page, request }) => {
    // 50 base + 0 lives left x 20 + 3 unused hints x 10 = 80
    test.slow();
    const name = await startGame(page, uniqueName('PtsFive'));
    await guessAll(page, [1, 30, 2, 29]); // four wrong guesses, none of them a missed clue
    await expect(lives(page)).toHaveText('1 life left');
    await winRound(page);

    await expect(byId(page, 'play-screen')).toHaveAttribute('data-status', 'won');
    await expect(byId(page, 'result-panel')).toHaveAttribute('data-outcome', 'won');
    await expect(byId(page, 'result-title')).toHaveText('You won!');
    await expect(byId(page, 'result-line')).toHaveText('You found it in 5 guesses.');
    await expect(lives(page)).toHaveText('Won on the last life'); // not "No lives left" beside "You won!"
    await expectScore(page, 80, [
      ['Base for winning', '+50'],
      ['Lives left (0 × 20)', '+0'],
      ['Hints not used (3 × 10)', '+30'],
    ]);
    const [stored] = (await apiHistory(request, name)).games;
    expect(stored).toMatchObject({ result: 'win', attemptsUsed: 5, points: 80 });
    await expectServerAgrees(request, name, [{ result: 'win', points: 80 }]);
  });

  test('a win after a missed clue loses 10 points for it', async ({ page, request }) => {
    // 50 base + 2 lives left x 20 + 3 unused hints x 10 - 1 missed clue x 10 = 110
    const name = await startGame(page, uniqueName('PtsMiss'));
    await guessAll(page, [10, 3]); // 3 is a missed clue
    await winRound(page);
    await expect(byId(page, 'result-line')).toHaveText('You found it in 3 guesses.');
    await expectScore(page, 110, [
      ['Base for winning', '+50'],
      ['Lives left (2 × 20)', '+40'],
      ['Hints not used (3 × 10)', '+30'],
      ['Missed clues (1 × 10)', '−10'], // a real minus sign (U+2212)
    ]);
    await expectServerAgrees(request, name, [{ result: 'win', points: 110 }]);
  });

  test('every hint used costs 10 points of the bonus, and hints never cost a life', async ({ page, request }) => {
    test.slow();
    // 3 guesses, 2 hints: 50 base + 2 lives left x 20 + 1 unused hint x 10 = 100
    const name = await startGame(page, uniqueName('PtsHint'));
    await guess(page, 10);
    await useHints(page, ['parity']);
    await expect(lives(page)).toHaveText('4 lives left'); // a hint costs no life
    await guess(page, 16);
    await useHints(page, ['prime']);
    await expect(lives(page)).toHaveText('3 lives left');
    await winRound(page);
    await expectScore(page, 100, [
      ['Base for winning', '+50'],
      ['Lives left (2 × 20)', '+40'],
      ['Hints not used (1 × 10)', '+10'],
    ]);
    const [stored] = (await apiHistory(request, name)).games;
    expect(stored).toMatchObject({ hintsUsed: 2, attemptsUsed: 3, points: 100 });
    await expectServerAgrees(request, name, [{ result: 'win', points: 100 }]);
  });

  test('the worst possible win still pays 20, so the 10-point floor never shows', async ({ page, request }) => {
    // The first guess can never be a missed clue and neither can the winning one, so at most 3 are possible.
    // 5 guesses, 3 hints, 3 missed clues: 50 + 0 lives x 20 + 0 unused hints x 10 - 3 x 10 = 20 (above the floor of 10)
    test.slow();
    const name = await startGame(page, uniqueName('PtsLow'));
    await guess(page, 10);
    await useHints(page, ['parity', 'prime', 'divisibility']);
    await guessAll(page, [3, 2, 1]); // three missed clues
    await expect(lives(page)).toHaveText('1 life left');
    await winRound(page);
    await expectScore(page, 20, [
      ['Base for winning', '+50'],
      ['Lives left (0 × 20)', '+0'],
      ['Hints not used (0 × 10)', '+0'],
      ['Missed clues (3 × 10)', '−30'],
    ]);
    await expectServerAgrees(request, name, [{ result: 'win', points: 20 }]);
  });

  test('a lost round pays 5 and shows what would have been needed, without a breakdown', async ({ page, request }) => {
    // Protects: the loss branch of the result panel.
    test.slow();
    const name = await startGame(page, uniqueName('PtsLoss'));
    await loseRound(page); // 1, 30, 2, 29, 3
    await expect(byId(page, 'play-screen')).toHaveAttribute('data-status', 'lost');
    await expect(byId(page, 'result-title')).toHaveText('Round over');
    await expect(byId(page, 'result-secret')).toHaveText(String(SECRET));
    await expect(byId(page, 'score-total')).toHaveText('+5');
    await expect(byId(page, 'score-breakdown')).toHaveCount(0);
    await expect(byId(page, 'needed-line')).toHaveText(
      "This is what you'd have needed: 14. Your clues had narrowed it down to between 4 and 28.",
    );
    await expectNothingLeftToDo(page);
    await expectServerAgrees(request, name, [{ result: 'loss', points: 5 }]);
  });

  test('the points on the result, in the recent games and in the Home total all agree with the server', async ({ page, request }) => {
    test.slow();
    // Protects: one source of truth. 160 + 110 + 130 + 5 = 405, whichever way it is read.
    const name = uniqueName('PtsSum');
    await seedPlayer(request, name, [
      win(), //                  first guess: 50 + 80 + 30 = 160
      win(10, 3), //             one missed clue: 50 + 40 + 30 - 10 = 110
      win(10, { hint: 'parity' }), // one hint: 50 + 60 + 20 = 130
      loss(), //                 5
    ]);
    const history = await apiHistory(request, name);
    expect(history.games.map((g) => g.points).sort((a, b) => a - b)).toEqual([5, 110, 130, 160]);
    expect(history.stats).toMatchObject({ gamesPlayed: 4, wins: 3, losses: 1, totalPoints: 405 });

    await signIn(page, name); // a returning player lands on the dashboard
    await expect(byId(page, 'stat-points')).toHaveText('405');
    await expect(byId(page, 'stat-games')).toHaveText('4');
    await expect(byId(page, 'stat-wins')).toHaveText('3');
    await expect(byId(page, 'stat-rate')).toHaveText('75%');
    await expect(byId(page, 'game-row')).toHaveCount(4);
    const shown = (await byId(page, 'game-points').allTextContents()).map((text) => text.trim());
    expect([...shown].sort()).toEqual(['+110 pts', '+130 pts', '+160 pts', '+5 pts']);
    await expect(page.locator('[data-testid="game-row"][data-result="win"]')).toHaveCount(3);
    await expect(page.locator('[data-testid="game-row"][data-result="loss"]')).toHaveCount(1);

    // One more round played here adds its own points to the same total (a win in two guesses is 140).
    await startRound(page);
    await guess(page, 10);
    await winRound(page);
    await expectScore(page, 140, [
      ['Base for winning', '+50'],
      ['Lives left (3 × 20)', '+60'],
      ['Hints not used (3 × 10)', '+30'],
    ]);
    expect((await apiHistory(request, name)).stats.totalPoints).toBe(545);
    await byId(page, 'back-home-button').click();
    await expect(byId(page, 'stat-points')).toHaveText('545');
  });
});

// ---------------------------------------------------------------------------
// Streaks (consecutive wins, newest first)
// ---------------------------------------------------------------------------

test.describe('streaks', () => {
  test.beforeEach(() => {
    test.skip(isDotnet, DOTNET_SKIP_REASON);
  });

  test('two wins in a row show a streak of 2 on the second result', async ({ page }) => {
    // Protects: the streak line on the result panel counts the round that has just ended.
    test.slow();
    await startGame(page, uniqueName('StrkTwo'));
    await winRound(page);
    await expect(byId(page, 'streak-text')).toHaveText('Streak: 1 win');
    await byId(page, 'play-again-button').click();
    await expect(byId(page, 'result-panel')).toHaveCount(0);
    await expect(lives(page)).toHaveText('5 lives left');

    await winRound(page);
    await expect(byId(page, 'streak-text')).toHaveText('Streak: 2 wins in a row');
  });

  test('a loss resets the streak and says so, and the server and the Home tiles agree', async ({ page, request }) => {
    // Protects: win, win, loss, win -> streaks 1, 2, 0, 1 and a best streak of 2, the same everywhere.
    test.slow();
    const name = await startGame(page, uniqueName('StrkLoss'));
    await winRound(page);
    await byId(page, 'play-again-button').click();
    await expect(byId(page, 'result-panel')).toHaveCount(0);
    await winRound(page);
    await expect(byId(page, 'streak-text')).toHaveText('Streak: 2 wins in a row');
    await byId(page, 'play-again-button').click();
    await expect(byId(page, 'result-panel')).toHaveCount(0);

    await loseRound(page);
    await expect(byId(page, 'streak-text')).toHaveText('Streak reset. Next win starts a new one.');
    const afterLoss = await apiHistory(request, name);
    expect(afterLoss.stats).toMatchObject({ gamesPlayed: 3, wins: 2, losses: 1, currentStreak: 0, bestStreak: 2, totalPoints: 325 });

    await byId(page, 'back-home-button').click();
    await expect(byId(page, 'stat-streak')).toHaveText('0');
    await expect(byId(page, 'stat-best')).toHaveText('2');
    await expect(byId(page, 'stat-games')).toHaveText('3');
    await expect(byId(page, 'stat-wins')).toHaveText('2');
    await expect(byId(page, 'stat-points')).toHaveText('325'); // 160 + 160 + 5

    // The next win starts a new run; the record of 2 stays.
    await startRound(page);
    await winRound(page);
    await expect(byId(page, 'streak-text')).toHaveText('Streak: 1 win');
    const afterWin = await apiHistory(request, name);
    expect(afterWin.stats).toMatchObject({ gamesPlayed: 4, currentStreak: 1, bestStreak: 2 });
    await byId(page, 'back-home-button').click();
    await expect(byId(page, 'stat-streak')).toHaveText('1');
    await expect(byId(page, 'stat-best')).toHaveText('2');
  });
});

// ---------------------------------------------------------------------------
// What the board shows as the range closes in
// ---------------------------------------------------------------------------

test('with one number left the range says so and that tile is marked', async ({ page }) => {
  // Protects: "It must be 14!", the single is-only tile, and that the last tile still wins when tapped.
  await startGame(page, uniqueName('Only'));
  await guessAll(page, [15, 13]); // 15 is too high and 13 is too low
  await expect(rangeText(page)).toHaveText('It must be 14!');
  await expect(tile(page, 14)).toHaveClass(/is-only/);
  await expect(tile(page, 14)).toHaveAttribute('aria-label', /the only number left/);
  await expect(byId(page, 'board').locator('.is-only')).toHaveCount(1);
  await expect(byId(page, 'board').locator('.is-ruled-out')).toHaveCount(27); // everything except 13, 14 and 15

  await guess(page, 14);
  await expect(byId(page, 'result-title')).toHaveText('You won!');
  await expect(byId(page, 'result-line')).toHaveText('You found it in 3 guesses.');
});

test('tiles 1 and 30 look ruled out once the clues exclude them, and stay tappable', async ({ page }) => {
  // Protects: the edges of the board follow the same rules as every other tile.
  await startGame(page, uniqueName('Edges'));
  await guessAll(page, [10, 20]); // the number is between 11 and 19
  await expect(rangeText(page)).toHaveText('Between 11 and 19');

  for (const edge of [1, 30]) {
    await expect(tile(page, edge)).toHaveClass(/is-ruled-out/);
    await expect(tile(page, edge)).toBeEnabled();
    await expect(tile(page, edge)).toHaveAttribute('aria-label', `${edge}, ruled out by your clues`);
    await expect(tile(page, edge)).toHaveCSS('border-top-style', 'dashed');
    await expect(tile(page, edge).locator('.tile-number')).toHaveCSS('text-decoration-line', 'line-through');
  }
  // The numbers right next to the range are not ruled out; the ones just outside it are.
  await expect(tile(page, 11)).not.toHaveClass(/is-ruled-out/);
  await expect(tile(page, 19)).not.toHaveClass(/is-ruled-out/);
  await expect(tile(page, 9)).toHaveClass(/is-ruled-out/);
  await expect(tile(page, 21)).toHaveClass(/is-ruled-out/);

  // Tapping an edge tile only selects it: no guess is sent until it is confirmed.
  await select(page, 30);
  await expect(tile(page, 30)).toHaveClass(/is-selected/);
  await expect(byId(page, 'selection-display')).toHaveText('30');
  await select(page, 1);
  await expect(tile(page, 1)).toHaveClass(/is-selected/);
  await expect(tile(page, 30)).not.toHaveClass(/is-selected/);
  await expect(byId(page, 'selection-display')).toHaveText('1');
  await expect(lives(page)).toHaveText('3 lives left');
});

// ---------------------------------------------------------------------------
// The secret at the very edges: two more copies of the server, with the secret fixed at 1 and at 30
// ---------------------------------------------------------------------------

const LOW_PORT = 4301; // always picks 1
const HIGH_PORT = 4302; // always picks 30
const lowOrigin = `http://127.0.0.1:${LOW_PORT}`;
const highOrigin = `http://127.0.0.1:${HIGH_PORT}`;
const SERVER_ENTRY = fileURLToPath(new URL('../../dist/server/main.js', import.meta.url));

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function answers(origin: string): Promise<boolean> {
  try {
    return (await fetch(`${origin}/healthz`, { signal: AbortSignal.timeout(1000) })).ok;
  } catch {
    return false;
  }
}

/** Starts a test-mode copy of the server with a fixed secret, and returns once it answers. */
async function startServerWithSecret(secret: number, port: number): Promise<ChildProcess> {
  const origin = `http://127.0.0.1:${port}`;
  // If something already answers here, its secret is not the one this test is about. Give an old copy a moment to let go.
  for (let attempt = 0; attempt < 20 && (await answers(origin)); attempt += 1) await wait(250);
  if (await answers(origin)) throw new Error(`Port ${port} is already in use, so the server with secret ${secret} cannot start.`);

  const child = spawn(process.execPath, [SERVER_ENTRY], {
    env: {
      ...process.env,
      NODE_ENV: 'test',
      NQ_TEST_SECRET: String(secret),
      NQ_DATA_FILE: 'memory',
      NQ_DB_FILE: 'memory',
      NQ_QUIET: '1',
      PORT: String(port),
    },
    stdio: ['ignore', 'ignore', 'pipe'],
    windowsHide: true,
  });
  let problem = '';
  child.stderr?.on('data', (chunk: Buffer) => {
    problem += chunk.toString();
  });
  const killWithWorker = () => child.kill(); // never leave a server behind if the worker dies
  process.once('exit', killWithWorker);
  child.once('exit', () => process.off('exit', killWithWorker));

  const deadline = Date.now() + 15_000;
  while (!(await answers(origin)) || child.exitCode !== null) {
    if (child.exitCode !== null) throw new Error(`The server with secret ${secret} stopped while starting: ${problem}`);
    if (Date.now() > deadline) {
      child.kill();
      throw new Error(`The server with secret ${secret} did not answer on port ${port} within 15 seconds. ${problem}`);
    }
    await wait(100);
  }
  return child;
}

async function stopServer(child: ChildProcess | undefined): Promise<void> {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const gone = new Promise<void>((resolve) => child.once('exit', () => resolve()));
  child.kill();
  await Promise.race([gone, wait(5000)]);
}

test.describe('the secret at the very edges (1 and 30)', () => {
  let lowServer: ChildProcess | undefined;
  let highServer: ChildProcess | undefined;

  test.beforeAll(async () => {
    if (isDotnet) return; // these tests skip on the .NET backend, so there is nothing to start
    const [low, high] = await Promise.allSettled([startServerWithSecret(1, LOW_PORT), startServerWithSecret(30, HIGH_PORT)]);
    lowServer = low?.status === 'fulfilled' ? low.value : undefined;
    highServer = high?.status === 'fulfilled' ? high.value : undefined;
    for (const outcome of [low, high]) if (outcome?.status === 'rejected') throw outcome.reason;
  });

  test.afterAll(async () => {
    await Promise.all([stopServer(lowServer), stopServer(highServer)]);
  });

  /** A new player on one of the extra servers, straight into a fresh round. */
  async function startAt(page: Page, origin: string, prefix: string): Promise<string> {
    const name = uniqueName(prefix);
    await page.goto(`${origin}/`);
    await signIn(page, name, { open: false });
    await startRound(page);
    return name;
  }

  test('secret 1: a first guess of 1 wins at once', async ({ page, request }) => {
    // Protects: the lowest number is a valid secret and an instant win (50 + 4 x 20 + 3 x 10 = 160).
    test.skip(isDotnet, DOTNET_SKIP_REASON);
    const name = await startAt(page, lowOrigin, 'LowOne');
    await guess(page, 1);
    await expect(byId(page, 'result-title')).toHaveText('You won!');
    await expect(byId(page, 'result-secret')).toHaveText('1');
    await expect(byId(page, 'result-line')).toHaveText('You found it with your very first guess!');
    await expect(tile(page, 1)).toHaveAttribute('data-guess', 'correct');
    await expect(tile(page, 1).locator('.tile-marker')).toHaveText('✓');
    await expect(byId(page, 'score-total')).toHaveText('+160');
    await expectServerAgrees(request, name, [{ result: 'win', points: 160 }], lowOrigin);
  });

  test('secret 1: guessing 2 leaves only tile 1, and the hints treat 1 as neither prime nor composite', async ({ page, request }) => {
    // Protects: the range closes down onto the lowest edge, and the special case of 1 in the prime hint.
    // 2 guesses and 2 hints: 50 + 3 lives x 20 + 1 unused hint x 10 = 120
    test.skip(isDotnet, DOTNET_SKIP_REASON);
    test.slow();
    const name = await startAt(page, lowOrigin, 'LowTwo');
    expect(await revealHint(page, 'prime')).toBe('Neither prime nor composite');
    expect(await revealHint(page, 'parity')).toBe('Odd');
    await closeHints(page);

    await guess(page, 2); // too high: the secret can only be 1
    await expect(rangeText(page)).toHaveText('It must be 1!');
    await expect(tile(page, 1)).toHaveClass(/is-only/);
    await expect(tile(page, 2)).toHaveAttribute('data-guess', 'lower');
    await expect(byId(page, 'board').locator('.is-ruled-out')).toHaveCount(28); // 3 to 30
    await expect(tile(page, 30)).toHaveClass(/is-ruled-out/);
    await expect(tile(page, 30)).toBeEnabled();

    await guess(page, 1);
    await expect(byId(page, 'result-title')).toHaveText('You won!');
    await expect(byId(page, 'result-line')).toHaveText('You found it in 2 guesses.');
    await expectScore(page, 120, [
      ['Base for winning', '+50'],
      ['Lives left (3 × 20)', '+60'],
      ['Hints not used (1 × 10)', '+10'],
    ]);
    await expectServerAgrees(request, name, [{ result: 'win', points: 120 }], lowOrigin);
  });

  test('secret 30: a guess of 29 and then 30 works, and the hints know 30', async ({ page, request }) => {
    // Protects: the highest number is reachable, ends the range, and wins when tapped.
    // 2 guesses and 3 hints: 50 + 3 lives x 20 + 0 unused hints = 110
    test.skip(isDotnet, DOTNET_SKIP_REASON);
    test.slow();
    const name = await startAt(page, highOrigin, 'HighTwo');
    expect(await revealHint(page, 'parity')).toBe('Even');
    expect(await revealHint(page, 'prime')).toBe('Not prime');
    expect(await revealHint(page, 'divisibility')).toBe('Divisible by 3; divisible by 5');
    await closeHints(page);

    await guess(page, 29); // too low: the secret can only be 30
    await expect(rangeText(page)).toHaveText('It must be 30!');
    await expect(tile(page, 30)).toHaveClass(/is-only/);
    await expect(tile(page, 29)).toHaveAttribute('data-guess', 'higher');
    await expect(byId(page, 'board').locator('.is-ruled-out')).toHaveCount(28); // 1 to 28
    await expect(tile(page, 1)).toHaveClass(/is-ruled-out/);
    await expect(tile(page, 1)).toBeEnabled();

    await guess(page, 30);
    await expect(byId(page, 'result-title')).toHaveText('You won!');
    await expect(byId(page, 'result-secret')).toHaveText('30');
    await expect(byId(page, 'result-line')).toHaveText('You found it in 2 guesses.');
    await expectScore(page, 110, [
      ['Base for winning', '+50'],
      ['Lives left (3 × 20)', '+60'],
      ['Hints not used (0 × 10)', '+0'],
    ]);
    await expectServerAgrees(request, name, [{ result: 'win', points: 110 }], highOrigin);
  });
});

// ---------------------------------------------------------------------------
// Double taps and rapid submits. The server's answer is held back, so the second tap really lands while
// the first request is still on its way (which is what a double tap on a slow connection does).
// ---------------------------------------------------------------------------

test.describe('double taps and rapid submits', () => {
  test('double-clicking Guess sends one request and costs one life', async ({ page, request }) => {
    // Protects: the Guess button locks while the server is answering, so a double click is one guess.
    await startGame(page, uniqueName('DblGuess'));
    const sessionId = await openRoundId(page);
    const held = await holdRequests(page, '**/api/games/*/guesses');
    await select(page, 10);
    await byId(page, 'guess-button').dblclick();

    // The first answer has not come back: the button is busy, so the second click found nothing to press.
    await expect(byId(page, 'guess-button')).toHaveAttribute('data-busy', 'true');
    await expect(byId(page, 'guess-button')).toBeDisabled();
    await expect(byId(page, 'guess-button')).toContainText('Checking');
    held.release();
    await expect(byId(page, 'guess-button')).toHaveAttribute('data-busy', 'false');

    await expect(lives(page)).toHaveText('4 lives left');
    expect(held.sent).toEqual([JSON.stringify({ guess: '10' })]);
    const view = await apiView(request, sessionId);
    expect(view.guesses.map((g) => g.value)).toEqual([10]);
    expect(view.attemptsRemaining).toBe(4);
  });

  test('pressing Enter twice quickly sends one request and costs one life', async ({ page, request }) => {
    // Protects: Enter on a typed number is ignored while the first answer is pending.
    await startGame(page, uniqueName('DblEnter'));
    const sessionId = await openRoundId(page);
    const held = await holdRequests(page, '**/api/games/*/guesses');
    await page.keyboard.type('10');
    await expect(byId(page, 'selection-display')).toHaveText('10');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');

    await expect(byId(page, 'guess-button')).toHaveAttribute('data-busy', 'true');
    held.release();
    await expect(byId(page, 'guess-button')).toHaveAttribute('data-busy', 'false');

    await expect(lives(page)).toHaveText('4 lives left');
    expect(held.sent).toEqual([JSON.stringify({ guess: '10' })]);
    const events = await apiEvents(request, sessionId);
    expect(events.map((event) => `${event.action}:${event.input}`)).toEqual(['start:null', 'guess:10']);
  });

  test('tapping a tile three times quickly sends one guess (the second tap confirms, the third finds the page busy)', async ({ page, request }) => {
    // Protects: the tile itself is a way to submit, so a fast triple tap must not become three guesses.
    await startGame(page, uniqueName('TapThree'));
    const sessionId = await openRoundId(page);
    const held = await holdRequests(page, '**/api/games/*/guesses');
    await tile(page, 10).click({ clickCount: 3 });
    await expect(byId(page, 'guess-button')).toHaveAttribute('data-busy', 'true');
    held.release();
    await expect(byId(page, 'guess-button')).toHaveAttribute('data-busy', 'false');

    await expect(lives(page)).toHaveText('4 lives left');
    expect(held.sent).toHaveLength(1);
    const events = await apiEvents(request, sessionId);
    expect(events.filter((event) => event.action === 'guess')).toHaveLength(1);
  });

  test('double-clicking Play starts exactly one round', async ({ page }) => {
    // Protects: one press of Play, one round (a second round would be an abandoned one on the server).
    await signIn(page, uniqueName('DblPlay'));
    const starts = countStartRequests(page);
    const held = await holdRequests(page, '**/api/games');
    await byId(page, 'play-button').dblclick();

    await expect(byId(page, 'play-button')).toBeDisabled(); // "Starting…" while the answer is on its way
    held.release();
    await expect(byId(page, 'play-screen')).toBeVisible();
    await expect(lives(page)).toHaveText('5 lives left');
    expect(held.sent).toHaveLength(1);
    expect(starts.count()).toBe(1);
    expect(await page.evaluate(() => window.location.hash)).toBe('#/play');
  });

  test('double-clicking Play again starts exactly one new round', async ({ page }) => {
    // Protects: Play again asks the server for one restart, however many times it is pressed.
    await startGame(page, uniqueName('DblAgain'));
    await winRound(page);
    expect(await page.evaluate(() => sessionStorage.getItem('numberQuest.sessionId')), 'a finished round is no longer kept').toBeNull();
    const starts = countStartRequests(page);
    const held = await holdRequests(page, '**/api/games/*/restart');
    await byId(page, 'play-again-button').dblclick();
    held.release();

    await expect(byId(page, 'result-panel')).toHaveCount(0);
    await expect(lives(page)).toHaveText('5 lives left');
    await expect(byId(page, 'play-screen')).toHaveAttribute('data-status', 'playing');
    expect(held.sent).toHaveLength(1); // one restart request...
    expect(starts.count()).toBe(0); // ...and no second way of starting a round
    expect(await page.evaluate(() => sessionStorage.getItem('numberQuest.sessionId'))).toBeTruthy();
  });

  test('double-clicking "Let\'s play" creates one player and one countdown', async ({ page }) => {
    // Protects: one sign-in request, one countdown overlay, and no round started by signing in.
    const name = uniqueName('DblStart');
    const starts = countStartRequests(page);
    await page.goto('/');
    await byId(page, 'name-input').fill(name);
    const held = await holdRequests(page, '**/api/players');
    await byId(page, 'start-button').dblclick();

    await expect(byId(page, 'start-button')).toBeDisabled(); // busy: the second click found it switched off
    held.release();
    await expect(byId(page, 'countdown')).toHaveCount(1); // one 3-2-1-GO, not two stacked on top of each other
    await skipCountdown(page);
    await expect(byId(page, 'home-screen')).toBeVisible();
    await expect(byId(page, 'countdown')).toHaveCount(0);

    expect(held.sent).toEqual([JSON.stringify({ username: name })]); // one sign-in request
    expect(starts.count()).toBe(0); // signing in does not start a round
    expect(await page.evaluate(() => sessionStorage.getItem('numberQuest.sessionId'))).toBeNull();
    await expect(byId(page, 'player-name')).toHaveText(name);
  });
});

// ---------------------------------------------------------------------------
// After the round is over
// ---------------------------------------------------------------------------

test('once the round is over the page offers no more guesses or hints, and typing does nothing', async ({ page, request }) => {
  // Protects: the result replaces the controls; the board is only a record of the round.
  const name = await startGame(page, uniqueName('Over'));
  await guess(page, 10);
  const sessionId = await openRoundId(page);
  await winRound(page);

  await expectNothingLeftToDo(page);
  await expect(byId(page, 'selection-display')).toBeHidden();
  await expect(byId(page, 'hint-badge')).toBeHidden();
  await expect(byId(page, 'back-home-button')).toBeEnabled();

  // Digits and Enter do nothing on a finished round; the server's log shows no further attempt.
  await page.keyboard.type('5');
  await page.keyboard.press('Enter');
  await expect(byId(page, 'play-screen')).toHaveAttribute('data-status', 'won');
  await expect(byId(page, 'result-panel')).toBeVisible();
  const events = await apiEvents(request, sessionId);
  expect(events.map((event) => `${event.action}:${event.input}:${event.accepted}`)).toEqual(['start:null:true', 'guess:10:true', 'guess:14:true']);

  // The finished game was stored once, and only once.
  expect((await apiHistory(request, name)).stats.gamesPlayed).toBe(1);
});

// ---------------------------------------------------------------------------
// Two tabs on one round (each tab has its own sessionStorage; the server is the source of truth)
// ---------------------------------------------------------------------------

test.describe('two tabs on one round', () => {
  test('a second tab that shows an old round catches up when the window gets focus or the tab becomes visible', async ({ page }) => {
    // Protects: two tabs on one round end up showing the same lives, range and guessed tiles once a tab comes back.
    test.slow();
    await startGame(page, uniqueName('TabsSync'));
    await guess(page, 10);
    const second = await openSecondTab(page);
    await expect(lives(second)).toHaveText('4 lives left');
    await expect(rangeText(second)).toHaveText('Between 11 and 30');

    // The first tab plays on; the second tab does not know yet.
    await guess(page, 20);
    await expect(lives(page)).toHaveText('3 lives left');
    await expect(lives(second)).toHaveText('4 lives left');
    await expect(tile(second, 20)).not.toHaveClass(/is-guessed/);

    // The window gets focus: the second tab asks the server and shows guess number two.
    await catchUp(second, 'focus', () => expect(lives(second)).toHaveText('3 lives left', { timeout: 1500 }));
    await expect(rangeText(second)).toHaveText('Between 11 and 19');
    await expect(tile(second, 20)).toHaveClass(/is-guessed/);
    await expect(tile(second, 20)).toHaveAttribute('data-guess', 'lower');
    await expect(byId(second, 'play-screen')).toHaveAttribute('data-status', 'playing');

    // Another guess in the first tab; this time the second tab comes back by becoming visible again.
    await guess(page, 15);
    await expect(lives(page)).toHaveText('2 lives left');
    await expect(lives(second)).toHaveText('3 lives left');
    await catchUp(second, 'visibilitychange', () => expect(lives(second)).toHaveText('2 lives left', { timeout: 1500 }));
    await expect(rangeText(second)).toHaveText('Between 11 and 14');
    await expect(tile(second, 15)).toHaveClass(/is-guessed/);
  });

  test('after catching up, the reaction card talks about the newest guess and not the old one', async ({ page }) => {
    // Protects: the words must not describe a guess that is no longer the last one.
    test.slow();
    await startGame(page, uniqueName('TabsWords'));
    await guess(page, 10);
    const second = await openSecondTab(page);
    await guess(page, 20); // too high; the second tab did not see it

    await catchUp(second, 'focus', () => expect(lives(second)).toHaveText('3 lives left', { timeout: 1500 }));
    await expect(byId(second, 'reaction-line')).toContainText('20');
  });

  /**
   * Two tabs on one round with a single guess (10) made. The first tab then ends the round: it wins with 14,
   * or runs out of lives with 20, 15, 11 and 12. The second tab is left showing the round as it was.
   */
  async function endRoundInFirstTab(page: Page, outcome: 'won' | 'lost', prefix: string): Promise<{ second: Page; sessionId: string }> {
    await startGame(page, uniqueName(prefix));
    await guess(page, 10);
    const sessionId = await openRoundId(page);
    const second = await openSecondTab(page);
    await expect(lives(second)).toHaveText('4 lives left');

    if (outcome === 'won') await winRound(page);
    else {
      await guessAll(page, [20, 15, 11, 12]);
      await expect(byId(page, 'result-panel')).toBeVisible();
    }
    await expect(byId(page, 'play-screen')).toHaveAttribute('data-status', outcome);

    // The second tab still believes the round is on, with its board open.
    await expect(byId(second, 'play-screen')).toHaveAttribute('data-status', 'playing');
    await expect(byId(second, 'result-panel')).toHaveCount(0);
    await expect(tile(second, 5)).toBeEnabled();
    return { second, sessionId };
  }

  /** What a tab shows when it finds the round already over: the result, with the right points, no confetti, nothing left to press. */
  async function expectQuietResult(tab: Page, outcome: 'won' | 'lost'): Promise<void> {
    await expect(byId(tab, 'play-screen')).toHaveAttribute('data-status', outcome);
    await expect(byId(tab, 'result-panel')).toBeVisible();
    await expect(byId(tab, 'result-title')).toHaveText(outcome === 'won' ? 'You won!' : 'Round over');
    await expect(byId(tab, 'result-secret')).toHaveText(String(SECRET));
    await expectNothingLeftToDo(tab);
    if (!isDotnet) {
      // 10 then 14 is two guesses and no hints: 50 + 3 lives x 20 + 3 unused hints x 10 = 140. A lost round is 5.
      await expect(byId(tab, 'score-total')).toHaveText(outcome === 'won' ? '+140' : '+5');
      await expect(byId(tab, 'streak-text')).toHaveText(outcome === 'won' ? 'Streak: 1 win' : 'Streak reset. Next win starts a new one.');
    }
    expect((await motionSeen(tab)).confetti, 'a round found already over is not celebrated').toBe(0);
  }

  for (const outcome of ['won', 'lost'] as const) {
    test(`a stale second tab shows the ${outcome} result instead of letting its guess through`, async ({ page, request }) => {
      // Protects: a tab that missed the end of the round is told so by the server (409) and shows the result, not a lost life.
      test.slow();
      const { second, sessionId } = await endRoundInFirstTab(page, outcome, `Stale${outcome === 'won' ? 'W' : 'L'}`);

      // Its guess is sent, and the server refuses it...
      const answer = second.waitForResponse((response) => response.request().method() === 'POST' && /\/guesses$/.test(response.url()));
      await select(second, 5);
      await byId(second, 'guess-button').click();
      const refused = await answer;
      expect(refused.status()).toBe(409);
      expect(((await refused.json()) as Envelope).code).toBe('GAME_OVER');

      // ...and the page shows the result instead.
      await expectQuietResult(second, outcome);
      await expect(tile(second, 5)).not.toHaveAttribute('data-guess', /.+/); // the stale guess is not on the board

      // The server's record: the stale guess is there as a refusal, and the round has no extra guess.
      const events = await apiEvents(request, sessionId);
      expect(events[events.length - 1]).toMatchObject({ action: 'guess', input: '5', accepted: false, code: 'GAME_OVER' });
      expect((await apiView(request, sessionId)).guesses.map((g) => g.value)).not.toContain(5);
    });

    const comingBack: CatchUpEvent = outcome === 'won' ? 'focus' : 'visibilitychange';
    test(`a second tab that missed the end of a ${outcome} round shows the result when it comes back (${comingBack})`, async ({ page, request }) => {
      // Protects: the quiet catch-up path. Nothing is sent from the second tab; it just asks the server and shows the answer.
      test.slow();
      const { second, sessionId } = await endRoundInFirstTab(page, outcome, `Back${outcome === 'won' ? 'W' : 'L'}`);

      await catchUp(second, comingBack, () => expect(byId(second, 'result-panel')).toBeVisible({ timeout: 1500 }));
      await expectQuietResult(second, outcome);

      const events = await apiEvents(request, sessionId);
      expect(events.filter((event) => !event.accepted), 'the second tab sent no guess of its own').toEqual([]);
    });
  }
});

// ---------------------------------------------------------------------------
// "Reduce motion" changes how things move, never what they say
// ---------------------------------------------------------------------------

test.describe('reduced motion', () => {
  test.use({ reducedMotion: 'reduce' });

  test('signing in goes straight to Home, with no 3-2-1-GO countdown', async ({ page }) => {
    // Protects: with "reduce motion" there is no countdown overlay at all (not even a short one).
    await watchMotion(page);
    const name = await signIn(page, uniqueName('RmCount'));
    await expect(byId(page, 'home-screen')).toBeVisible();
    await expect(byId(page, 'home-greeting')).toContainText(name);
    expect((await motionSeen(page)).countdown, 'the countdown never appeared').toBe(0);
  });

  test('a win after a missed clue gives the same exact points, at once and without confetti', async ({ page, request }) => {
    // Protects: reduced motion changes how the result appears (no count-up, no confetti), never what it says.
    test.skip(isDotnet, DOTNET_SKIP_REASON);
    await watchMotion(page);
    const name = await startGame(page, uniqueName('RmWin'));
    await guessAll(page, [10, 3]);
    await expect(byId(page, 'reaction')).toHaveAttribute('data-kind', 'missed_clue');
    await winRound(page);

    // No count-up: the very first thing the page shows is the final number.
    expect(await byId(page, 'score-total').textContent()).toBe('+110');
    await expectScore(page, 110, [
      ['Base for winning', '+50'],
      ['Lives left (2 × 20)', '+40'],
      ['Hints not used (3 × 10)', '+30'],
      ['Missed clues (1 × 10)', '−10'],
    ]);
    await expect(byId(page, 'result-title')).toHaveText('You won!');
    await expect(byId(page, 'streak-text')).toHaveText('Streak: 1 win');
    await expectServerAgrees(request, name, [{ result: 'win', points: 110 }]);
    expect((await motionSeen(page)).confetti, 'no confetti canvas was ever added').toBe(0);
    expect((await motionSeen(page)).countdown, 'no countdown was ever shown').toBe(0);
  });

  test('a lost round gives the same result as with motion, with the number shown at once', async ({ page, request }) => {
    // Protects: the loss result and the streak reset are the same under reduced motion.
    test.skip(isDotnet, DOTNET_SKIP_REASON);
    test.slow();
    await watchMotion(page);
    const name = await startGame(page, uniqueName('RmLoss'));
    await loseRound(page);
    expect(await byId(page, 'score-total').textContent()).toBe('+5');
    await expect(byId(page, 'result-title')).toHaveText('Round over');
    await expect(byId(page, 'result-secret')).toHaveText(String(SECRET));
    await expect(byId(page, 'streak-text')).toHaveText('Streak reset. Next win starts a new one.');
    await expectNothingLeftToDo(page);
    await expectServerAgrees(request, name, [{ result: 'loss', points: 5 }]);
    expect((await motionSeen(page)).confetti).toBe(0);
  });
});

test.describe('normal motion', () => {
  test.use({ reducedMotion: 'no-preference' });

  test('a win shows the countdown on the way in and bursts confetti that clears itself', async ({ page }) => {
    // The other side of the reduced-motion tests, so "no confetti there" cannot pass just because confetti is gone.
    test.slow();
    await watchMotion(page);
    await page.goto('/');
    await byId(page, 'name-input').fill(uniqueName('Motion'));
    await byId(page, 'start-button').click();
    await expect(byId(page, 'countdown')).toBeVisible();
    await expect(byId(page, 'countdown-greeting')).toContainText('Nice to meet you');
    await skipCountdown(page);
    await startRound(page);
    await winRound(page);

    // The canvas is added the moment the round is won (on a slow machine it may even be gone again by now) and
    // removes itself after about 1.5 seconds.
    await expect.poll(async () => (await motionSeen(page)).confetti).toBe(1);
    await expect(byId(page, 'confetti')).toHaveCount(0, { timeout: 8000 });
    expect(await motionSeen(page)).toEqual({ confetti: 1, countdown: 1 });
  });
});
