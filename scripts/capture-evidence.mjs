// Takes the screenshots used as evidence in docs/screenshots/.
//
//   npm run build && node scripts/capture-evidence.mjs
//
// Every picture is a real screenshot of the running page. A scripted player plays rounds on a test
// server (fixed secret 14, data in memory) so the winning, losing and dashboard screens can be
// shown, in the dark and the light theme, on a laptop-sized screen and on a phone. One more
// screenshot comes from a normal server (random secret, data in a temporary folder), so the real
// database is never touched. The Playwright report picture needs a report from an earlier
// `npx playwright test` run (without NQ_TAG).
//
// The full set of sizes and themes is written by `node scripts/screenshots.mjs` into
// docs/screenshots/matrix/. This script writes the numbered pictures the documents point to.

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { historyJourney, newPlayerJourney } from './lib/flows.mjs';
import { MIRA_ROUNDS, seedPlayer } from './lib/seed.mjs';

const OUT = 'docs/screenshots';
const TEST_PORT = 4177;
const NORMAL_PORT = 4178;
mkdirSync(OUT, { recursive: true });
mkdirSync('docs/logs', { recursive: true });

function startServer(port, env) {
  const child = spawn(process.execPath, ['dist/server/main.js'], {
    env: { ...process.env, PORT: String(port), ...env },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  let output = '';
  child.stdout.on('data', (chunk) => (output += chunk));
  return { child, output: () => output };
}

async function waitForServer(port) {
  for (let i = 0; i < 80; i++) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}/healthz`)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`server on port ${port} did not start`);
}

// Animations are held still for a picture, except in the two moments whose point is the movement: the numeral of
// the countdown and the confetti.
const MOVING = new Set(['countdown', 'win-confetti']);
const shot = async (page, file, options = {}) => {
  await page.mouse.move(1, 1); // a pointer resting on a button would show its hover colour
  await page.screenshot({ path: `${OUT}/${file}`, animations: 'disabled', ...options });
};

/** Which journey state becomes which numbered picture, per setup. */
const LAPTOP_DARK = {
  welcome: '01-welcome.png',
  'home-empty': '02-home-new-player.png',
  'play-start': '03-play-start.png',
  'play-clues': '04-higher-lower-feedback.png',
  'play-missed-clue': '05-missed-clue.png',
  hints: '06-hints.png',
  suggestion: '07-suggestion.png',
  win: '08-win.png',
  loss: '11-loss.png',
  'leave-dialog': '20-leave-round-question.png',
  'offline-banner': '21-connection-banner.png',
  countdown: '22-countdown.png',
  'win-confetti': '23-win-confetti.png',
};
const LAPTOP_LIGHT = {
  welcome: '13-light-welcome.png',
  'play-clues': '14-light-play.png',
};
const PHONE_DARK = {
  'play-clues': '16-mobile-play.png',
  hints: '17-mobile-hints.png',
  win: '18-mobile-win.png',
};

let runs = 0;
const stamp = Math.floor(Math.random() * 1e5);

/** Plays the new-player journey and a returning player's dashboard, saving the pictures in `names`. */
async function capture(browser, { viewport, colorScheme, touch, names, dashboardFile }) {
  const options = { viewport, colorScheme, hasTouch: touch, isMobile: touch, deviceScaleFactor: touch ? 2 : 1 };
  const base = `http://127.0.0.1:${TEST_PORT}`;
  const extras = Object.keys(names).some((state) => ['play-missed-clue', 'suggestion', 'leave-dialog', 'offline-banner', 'countdown'].includes(state));

  const context = await browser.newContext(options);
  const page = await context.newPage();
  await newPlayerJourney(
    page,
    base,
    `Aiko${stamp}x${++runs}`,
    async (state) => {
      if (names[state]) await shot(page, names[state], MOVING.has(state) ? { animations: 'allow' } : {});
    },
    {
      extras,
      onMoment: async (state) => {
        if (names[state]) await shot(page, names[state], { animations: 'allow' });
      },
    },
  );
  await context.close();

  if (dashboardFile) {
    const second = await browser.newContext(options);
    const history = await second.newPage();
    await historyJourney(history, base, 'Mira', async (state) => {
      if (state === 'home') await shot(history, dashboardFile, { fullPage: true });
    });
    await second.close();
  }
}

/** A normal server (random secret, temporary data folder), as `npm start` runs it. */
async function normalServer(browser) {
  const folder = mkdtempSync(join(tmpdir(), 'number-quest-evidence-'));
  const server = startServer(NORMAL_PORT, {
    HOST: '127.0.0.1',
    NQ_DATA_FILE: join(folder, 'sessions.json'),
    NQ_DB_FILE: join(folder, 'number-quest.db'),
  });
  try {
    await waitForServer(NORMAL_PORT);
    const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, colorScheme: 'dark' });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${NORMAL_PORT}/`);
    await page.getByTestId('name-input').fill('Local Player');
    await page.getByTestId('start-button').click();
    await page.getByTestId('countdown').waitFor();
    await page.keyboard.press('Enter');
    await page.getByTestId('play-button').click();
    await page.getByTestId('tile-15').click();
    await page.getByTestId('guess-button').click();
    await page.getByTestId('reaction-headline').waitFor();
    await page.waitForTimeout(700);
    await shot(page, '10-application-running.png');
    await context.close();
    // The server's own startup lines. The temporary folder path is replaced, because it contains a user name.
    const printed = server.output().replaceAll(folder, '<temporary folder>');
    writeFileSync('docs/logs/server-start.txt', `# node dist/server/main.js  (what "npm start" runs; PORT=${NORMAL_PORT}, temporary data folder)\n${printed}`);
  } finally {
    server.child.kill();
    await new Promise((r) => setTimeout(r, 300));
    rmSync(folder, { recursive: true, force: true });
  }
}

/** The HTML report that Playwright wrote during the last browser test run. */
async function testReport(browser) {
  const report = resolve('test-results/playwright-report/index.html');
  if (!existsSync(report)) {
    console.log('No Playwright report found. Run `npx playwright test` first to get 09-test-results.png.');
    return;
  }
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  await page.goto(`file:///${report.replaceAll('\\', '/')}`);
  await page.getByText(/passed|All/i).first().waitFor();
  await page.waitForTimeout(800);
  await shot(page, '09-test-results.png');
  await page.close();
}

const testServer = startServer(TEST_PORT, {
  NODE_ENV: 'test',
  NQ_TEST_SECRET: '14',
  NQ_DATA_FILE: 'memory',
  NQ_DB_FILE: 'memory',
  NQ_QUIET: '1',
});

try {
  await waitForServer(TEST_PORT);
  await seedPlayer(`http://127.0.0.1:${TEST_PORT}`, 'Mira', MIRA_ROUNDS);
  const browser = await chromium.launch();
  await capture(browser, { viewport: { width: 1366, height: 768 }, colorScheme: 'dark', touch: false, names: LAPTOP_DARK, dashboardFile: '12-home-dashboard.png' });
  await capture(browser, { viewport: { width: 1366, height: 768 }, colorScheme: 'light', touch: false, names: LAPTOP_LIGHT, dashboardFile: '15-light-home-dashboard.png' });
  await capture(browser, { viewport: { width: 390, height: 844 }, colorScheme: 'dark', touch: true, names: PHONE_DARK, dashboardFile: '19-mobile-home.png' });
  await normalServer(browser);
  await testReport(browser);
  await browser.close();
  console.log(`Screenshots written to ${OUT}/`);
} finally {
  testServer.child.kill();
}
