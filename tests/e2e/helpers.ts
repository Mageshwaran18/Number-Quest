// Shared browser-test helpers for the multi-screen UI (welcome, home, play).
//
// The test server runs with a fixed secret of 14 (see playwright.config.ts), and an in-memory
// database that lives for the whole run. A name that was never used before therefore means a
// brand-new player with an empty history. Elements are found by their data-testid.

import { expect, type APIRequestContext, type Locator, type Page } from '@playwright/test';

/** The number the test server always picks. */
export const SECRET = 14;

/**
 * The .NET backend has no missed-clue rule, no server-side points and no streaks (the page works those
 * out for itself where it can). Tests that need the Node-only rules skip when the backend is .NET.
 */
export const isDotnet = process.env.NQ_BACKEND === 'dotnet';
export const DOTNET_SKIP_REASON = 'The .NET backend does not include the missed-clue rule or server-side points.';

let counter = 0;

/** A player name unique to this run: 2 to 20 letters and digits. A long prefix is cut, never the part that makes it unique. */
export function uniqueName(prefix = 'P'): string {
  counter += 1;
  const unique = `${Date.now().toString(36)}${counter}`;
  return `${prefix.replace(/[^A-Za-z0-9]/g, '').slice(0, Math.max(0, 20 - unique.length))}${unique}`;
}

export const byId = (page: Page, id: string): Locator => page.getByTestId(id);
export const tile = (page: Page, value: number): Locator => page.getByTestId(`tile-${value}`);

// ---------------------------------------------------------------------------
// Getting into the game
// ---------------------------------------------------------------------------

export interface SignInOptions {
  /** An avatar id: default, fox, owl, cat, bear, robot, alien, astronaut or dino. */
  avatar?: string;
  /** Go to "/" first (default). Pass false when the page is already open on the welcome screen. */
  open?: boolean;
}

/** Type a name on the welcome screen. Does not submit. */
export async function enterName(page: Page, name: string): Promise<void> {
  await byId(page, 'name-input').fill(name);
}

/** Ends the 3-2-1-GO countdown straight away (it is absent when the system asks for reduced motion). */
export async function skipCountdown(page: Page): Promise<void> {
  const countdown = byId(page, 'countdown');
  const home = byId(page, 'home-screen');
  await expect(countdown.or(home)).toBeVisible();
  if (await countdown.isVisible()) await countdown.click({ timeout: 2000 }).catch(() => undefined);
  await expect(home).toBeVisible();
}

/** Welcome screen, name, optional avatar, "Let's play", skip the countdown. Ends on Home. Returns the name. */
export async function signIn(page: Page, name: string = uniqueName(), options: SignInOptions = {}): Promise<string> {
  if (options.open !== false) await page.goto('/');
  await expect(byId(page, 'welcome-screen')).toBeVisible();
  await enterName(page, name);
  // The radio input sits (invisibly) on top of its picture, so it is what a finger lands on; the label is covered.
  if (options.avatar) await byId(page, `avatar-${options.avatar}`).check();
  await byId(page, 'start-button').click();
  await skipCountdown(page);
  return name;
}

/** From Home: press Play and wait for a fresh board. */
export async function startRound(page: Page): Promise<void> {
  await byId(page, 'play-button').click();
  await expect(byId(page, 'play-screen')).toBeVisible();
  await expect(tile(page, 1)).toBeVisible();
}

/** A new player straight into a fresh round. Returns the name. */
export async function startGame(page: Page, name: string = uniqueName(), options: SignInOptions = {}): Promise<string> {
  await signIn(page, name, options);
  await startRound(page);
  return name;
}

// ---------------------------------------------------------------------------
// Playing
// ---------------------------------------------------------------------------

/** Tap a tile: selects it (it needs a second tap, or the Guess button, to count). */
export async function select(page: Page, value: number): Promise<void> {
  await tile(page, value).click();
}

/**
 * Select a tile and press Guess. The page marks the Guess button busy while the server answers, so this
 * returns once that is over; callers then assert on what changed (lives, reaction, tiles, result).
 */
export async function guess(page: Page, value: number): Promise<void> {
  // A tile that is already picked (by typing, or a suggestion) would be sent by a second tap, leaving Guess disabled.
  const alreadyPicked = await tile(page, value).evaluate((element) => element.classList.contains('is-selected'));
  if (!alreadyPicked) await select(page, value);
  await byId(page, 'guess-button').click();
  await expect(byId(page, 'guess-button')).toHaveAttribute('data-busy', 'false');
}

/** How many lives the page says are left, read from the "N lives left" text. */
export async function livesLeft(page: Page): Promise<number> {
  const text = (await byId(page, 'lives-text').textContent()) ?? '';
  const match = text.match(/(\d+)/);
  if (match?.[1] === undefined) {
    if (/no lives/i.test(text)) return 0;
    throw new Error(`Could not read the lives from "${text}"`);
  }
  return Number(match[1]);
}

export type HintType = 'parity' | 'prime' | 'divisibility';

/** Open the hint sheet if it is closed. */
export async function openHints(page: Page): Promise<void> {
  if (!(await byId(page, 'hint-sheet').isVisible())) await byId(page, 'hint-button').click();
  await expect(byId(page, 'hint-sheet')).toBeVisible();
}

/** Close the hint sheet if it is open. */
export async function closeHints(page: Page): Promise<void> {
  if (await byId(page, 'hint-sheet').isVisible()) await byId(page, 'hint-close').click();
  await expect(byId(page, 'hint-sheet')).toBeHidden();
}

/** Flip one hint card (opening the sheet first) and wait for its answer. Leaves the sheet open. */
export async function revealHint(page: Page, type: HintType): Promise<string> {
  await openHints(page);
  await byId(page, `hint-card-${type}`).click();
  const answer = byId(page, `hint-answer-${type}`);
  await expect(answer).not.toHaveText('');
  return (await answer.textContent()) ?? '';
}

/** Win with the secret (every earlier guess of the round stays as it was). */
export async function winRound(page: Page): Promise<void> {
  await guess(page, SECRET);
  await expect(byId(page, 'result-panel')).toBeVisible();
}

/** Five wrong guesses in a row, spread so none is a repeat. */
export async function loseRound(page: Page): Promise<void> {
  for (const wrong of [1, 30, 2, 29, 3]) {
    if ((await byId(page, 'result-panel').count()) > 0) break;
    await guess(page, wrong);
  }
  await expect(byId(page, 'result-panel')).toBeVisible();
}

// ---------------------------------------------------------------------------
// Moving around
// ---------------------------------------------------------------------------

/** Header logout button. Confirms the question when one appears. */
export async function logout(page: Page, { confirm = true }: { confirm?: boolean } = {}): Promise<void> {
  await byId(page, 'logout-button').click();
  const dialog = byId(page, 'confirm-dialog');
  if (await dialog.isVisible().catch(() => false)) {
    await byId(page, confirm ? 'confirm-ok' : 'confirm-cancel').click();
  }
}

/** The current route as the page shows it: "#/", "#/home" or "#/play". */
export async function currentHash(page: Page): Promise<string> {
  return page.evaluate(() => window.location.hash);
}

/**
 * True when the browser has an entry ahead of the current one, so that a Forward press has somewhere to go. (Playwright's
 * goForward() says nothing about it for entries of the same page.) It uses the Navigation API of Chromium and Edge.
 */
export async function canGoForward(page: Page): Promise<boolean> {
  return page.evaluate(() => (window as unknown as { navigation: { canGoForward: boolean } }).navigation.canGoForward);
}

// ---------------------------------------------------------------------------
// Players with finished games, made through the HTTP API (the way the page does it)
// ---------------------------------------------------------------------------

/** One round: a list of guesses (numbers), with { hint } steps for hints. */
export type SeedStep = number | { hint: HintType };
export type SeedRound = SeedStep[];

/** Wins on the last guess. Earlier guesses must be wrong. */
export const win = (...wrong: SeedStep[]): SeedRound => [...wrong, SECRET];
/** Five wrong guesses: a lost round. */
export const loss = (): SeedRound => [1, 30, 2, 29, 5];

export interface SeededPlayer {
  id: string;
  username: string;
}

/** Creates (or finds) the player and plays each round to its end. */
export async function seedPlayer(request: APIRequestContext, username: string, rounds: SeedRound[]): Promise<SeededPlayer> {
  const entered = await request.post('/api/players', { data: { username } });
  expect(entered.ok(), `creating ${username}`).toBe(true);
  const player = (await entered.json()).player as SeededPlayer;
  for (const round of rounds) {
    const started = await request.post('/api/games', { data: { playerId: player.id } });
    expect(started.ok(), `starting a round for ${username}`).toBe(true);
    const sessionId = (await started.json()).sessionId as string;
    for (const step of round) {
      const answer =
        typeof step === 'object'
          ? await request.post(`/api/games/${sessionId}/hints`, { data: { type: step.hint } })
          : await request.post(`/api/games/${sessionId}/guesses`, { data: { guess: String(step) } });
      // A refused step (400, 409) can be part of a seed on purpose; a server that is gone or broken is not.
      expect(answer.status(), `seeding ${username}: ${JSON.stringify(step)}`).toBeLessThan(500);
      expect(answer.status(), `seeding ${username}: ${JSON.stringify(step)}`).not.toBe(404);
    }
    // Rounds that finish in the same millisecond tie on their finish time, and the history then orders them by their random ids.
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  return player;
}
