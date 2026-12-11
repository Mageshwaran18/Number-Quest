// Takes the screenshots used as evidence in docs/screenshots/.
// Usage (from the repository root, after `npm run build`):
//   node scripts/capture-evidence.mjs
//
// Every picture is a real screenshot of the running page. A scripted player
// plays rounds in a test server (fixed secret 14, data in memory) so the
// winning and losing screens can be shown. One more screenshot comes from a
// normal server (random secret, data in a temporary folder), so the real
// database is never touched. The Playwright report screenshot needs a report
// from an earlier `npx playwright test` run.

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, devices } from '@playwright/test';

const OUT = 'docs/screenshots';
const TEST_PORT = 4177;
const NORMAL_PORT = 4178;
mkdirSync(OUT, { recursive: true });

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

const shot = (page, file) => page.screenshot({ path: `${OUT}/${file}`, animations: 'disabled' });

async function openTab(page, name) {
  const tab = page.getByRole('tab', { name });
  if (await tab.isVisible()) await tab.click();
}

async function guess(page, value) {
  await openTab(page, 'Play');
  const input = page.getByLabel('Your guess (1–30)');
  await input.fill(String(value));
  await input.press('Enter');
}

async function startGame(page, name) {
  await page.getByLabel('Your name').fill(name);
  await page.getByRole('button', { name: 'Start Game' }).click();
  await page.locator('#attempts').getByText('5').waitFor();
}

const settle = (page) => page.waitForTimeout(400); // let the short entry animations end

/** Desktop screenshots: one scripted player, the secret is always 14. */
async function desktop(browser) {
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const page = await context.newPage();
  const base = `http://127.0.0.1:${TEST_PORT}/`;
  const name = 'Aiko';

  await page.goto(base);
  await page.getByRole('button', { name: 'Start Game' }).waitFor();
  await settle(page);
  await shot(page, '01-welcome.png');

  await startGame(page, name);
  await settle(page);
  await shot(page, '02-gameplay.png');

  // A low guess and a high guess, so both kinds of feedback are on screen.
  await guess(page, 10);
  await page.locator('#attempts').getByText('4').waitFor();
  await guess(page, 20);
  await page.locator('#attempts').getByText('3').waitFor();
  await settle(page);
  await shot(page, '03-higher-lower-feedback.png');

  for (const label of ['Even or odd', 'Prime check', 'Divisibility']) {
    await page.getByRole('button', { name: `Use Hint: ${label}` }).click();
  }
  await page.locator('#hint-divisibility-result').getByText(/divisible/i).waitFor();
  await settle(page);
  await shot(page, '04-hints.png');

  await page.getByRole('button', { name: 'Suggest Next Guess' }).click();
  await page.locator('#suggest-status').getByText(/Suggested guess/).waitFor();
  await settle(page);
  await shot(page, '05-suggest-next-guess.png');

  await guess(page, 14);
  await page.getByRole('heading', { name: 'You Won' }).waitFor();
  await settle(page);
  await shot(page, '06-win.png');

  // Second game, a loss (five wrong guesses). Play Again reloads and asks for a name.
  await page.getByRole('button', { name: 'Play Again' }).click();
  await page.locator('#player-prompt').getByText(/playing next/).waitFor();
  await startGame(page, name);
  for (const value of [1, 2, 3, 4, 5]) await guess(page, value);
  await page.getByRole('heading', { name: 'Game Over' }).waitFor();
  await settle(page);
  await shot(page, '07-lose.png');

  // Third game, another win, so the history has three rows.
  await page.getByRole('button', { name: 'Play Again' }).click();
  await page.locator('#player-prompt').getByText(/playing next/).waitFor();
  await startGame(page, name);
  await guess(page, 14);
  await page.getByRole('heading', { name: 'You Won' }).waitFor();
  await page.waitForFunction(() => document.getElementById('stat-played')?.textContent === '3');
  await settle(page);
  await shot(page, '08-player-history.png');
  await context.close();
}

/** Phone screenshots: the three tabs. */
async function mobile(browser) {
  const context = await browser.newContext({ ...devices['Pixel 7'] });
  const page = await context.newPage();
  await page.goto(`http://127.0.0.1:${TEST_PORT}/`);
  await startGame(page, 'Aiko Mobile');
  await guess(page, 10);
  await page.locator('#attempts').getByText('4').waitFor();
  await settle(page);
  await shot(page, '11-mobile-play.png');

  await openTab(page, 'Hints');
  await page.getByRole('button', { name: 'Use Hint: Even or odd' }).click();
  await page.locator('#hint-parity-result').getByText('Even').waitFor();
  await page.getByRole('button', { name: 'Suggest Next Guess' }).click();
  await page.locator('#suggest-status').getByText(/Suggested guess/).waitFor();
  await settle(page);
  await shot(page, '12-mobile-hints-and-suggestion.png');

  await guess(page, 14);
  await page.getByRole('heading', { name: 'You Won' }).waitFor();
  await openTab(page, 'History');
  await page.waitForFunction(() => document.getElementById('stat-played')?.textContent === '1');
  await settle(page);
  await shot(page, '13-mobile-history.png');
  await context.close();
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
    const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${NORMAL_PORT}/`);
    await startGame(page, 'Local Player');
    await guess(page, 15);
    await page.waitForTimeout(600);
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
  const browser = await chromium.launch();
  await desktop(browser);
  await mobile(browser);
  await normalServer(browser);
  await testReport(browser);
  await browser.close();
  console.log(`Screenshots written to ${OUT}/`);
} finally {
  testServer.child.kill();
}
