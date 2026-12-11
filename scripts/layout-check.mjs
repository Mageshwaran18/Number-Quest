// Checks the no-scrolling layout at the resolutions from the layout brief and
// writes a screenshot of every state.
// Usage (from the repository root, after `npm run build`):
//   node scripts/layout-check.mjs
//   NQ_BROWSER=edge node scripts/layout-check.mjs     (uses the installed Microsoft Edge)
// Starts its own server on port 4176 in test mode (secret 14, in-memory storage).
// Exit code 0 only if every check passes.

import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium } from '@playwright/test';

const PORT = 4176;
const BASE = `http://127.0.0.1:${PORT}`;
const OUT = process.env.NQ_BROWSER === 'edge' ? 'test-results/screenshots/layout-edge' : 'test-results/screenshots/layout';
mkdirSync(OUT, { recursive: true });

const VIEWPORTS = [
  { name: '1920x1080', width: 1920, height: 1080 },
  { name: '1366x768', width: 1366, height: 768 },
  { name: '1280x720', width: 1280, height: 720 },
  { name: '768x1024', width: 768, height: 1024, touch: true },
  { name: '390x844', width: 390, height: 844, touch: true, mobile: true },
];

const server = spawn(process.execPath, ['dist/server/main.js'], {
  env: { ...process.env, PORT: String(PORT), NODE_ENV: 'test', NQ_TEST_SECRET: '14', NQ_DATA_FILE: 'memory', NQ_DB_FILE: 'memory', NQ_QUIET: '1' },
  stdio: 'inherit',
});

async function waitForServer() {
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(`${BASE}/healthz`)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server did not start');
}

async function api(path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return res.json();
}

/** Gives a player `count` finished games (alternating win and loss) so history needs several pages. */
async function seedHistory(username, count) {
  const { player } = await api('/api/players', { username });
  for (let i = 0; i < count; i++) {
    const { sessionId } = await api('/api/games', { playerId: player.id });
    const guesses = i % 2 === 0 ? ['14'] : ['1', '2', '3', '4', '5'];
    for (const guess of guesses) await api(`/api/games/${sessionId}/guesses`, { guess });
  }
}

/** Measures everything the brief forbids. Returns a list of problems (empty = pass). */
async function measure(page) {
  return page.evaluate(() => {
    const problems = [];
    const doc = document.documentElement;
    if (doc.scrollHeight > window.innerHeight + 1) problems.push(`page scrolls vertically by ${doc.scrollHeight - window.innerHeight}px`);
    if (doc.scrollWidth > window.innerWidth + 1) problems.push(`page scrolls horizontally by ${doc.scrollWidth - window.innerWidth}px`);
    const visible = (el) => el.getClientRects().length > 0;
    for (const panel of document.querySelectorAll('.panel')) {
      if (!visible(panel)) continue;
      if (panel.scrollHeight > panel.clientHeight + 1) problems.push(`#${panel.id} content overflows by ${panel.scrollHeight - panel.clientHeight}px`);
      if (panel.scrollWidth > panel.clientWidth + 1) problems.push(`#${panel.id} content overflows sideways by ${panel.scrollWidth - panel.clientWidth}px`);
    }
    for (const el of document.querySelectorAll('body *')) {
      if (!visible(el)) continue;
      const style = getComputedStyle(el);
      const scrollY = /(auto|scroll)/.test(style.overflowY) && el.scrollHeight > el.clientHeight + 1;
      const scrollX = /(auto|scroll)/.test(style.overflowX) && el.scrollWidth > el.clientWidth + 1;
      if (scrollY || scrollX) problems.push(`scroll container: ${el.tagName.toLowerCase()}#${el.id || '?'}.${el.className}`);
    }
    return problems;
  });
}

/** Desktop: play on the left; hints above history on the right, as in the drawing. */
async function arrangement(page) {
  return page.evaluate(() => {
    const box = (id) => document.getElementById(id).getBoundingClientRect();
    const play = box('panel-play');
    const hints = box('panel-hints');
    const history = box('panel-history');
    const problems = [];
    if (!(play.right <= hints.left && play.right <= history.left)) problems.push('play panel is not left of hints and history');
    if (!(hints.bottom <= history.top)) problems.push('hints panel is not above history');
    if (Math.abs(play.top - hints.top) > 1 || Math.abs(play.bottom - history.bottom) > 1) problems.push('play panel does not span both rows');
    const header = document.querySelector('.site-header').getBoundingClientRect();
    if (play.top < header.bottom) problems.push('panels overlap the header');
    return { problems, hintsShare: Math.round((hints.height / (history.bottom - hints.top)) * 100), playShare: Math.round((play.width / (history.right - play.left)) * 100) };
  });
}

let failures = 0;
function report(viewport, state, problems) {
  const status = problems.length ? 'FAIL' : 'PASS';
  if (problems.length) failures++;
  console.log(`${status} ${viewport.name.padEnd(9)} ${state.padEnd(22)} ${problems.join('; ')}`);
}

async function check(page, viewport, state) {
  // Let entry animations (max 220 ms) finish so measurements see the final layout.
  await page.waitForTimeout(300);
  report(viewport, state, await measure(page));
  await page.screenshot({ path: `${OUT}/${viewport.name}-${state}.png` });
}

async function tabbedCheck(page, viewport, state) {
  for (const tab of ['Play', 'Hints', 'History']) {
    await page.getByRole('tab', { name: tab }).click();
    await check(page, viewport, `${state}-${tab.toLowerCase()}`);
  }
  await page.getByRole('tab', { name: 'Play' }).click();
}

async function run(browser, viewport) {
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    hasTouch: Boolean(viewport.touch),
    isMobile: Boolean(viewport.mobile),
    deviceScaleFactor: viewport.mobile ? 3 : 1,
  });
  const page = await context.newPage();
  const name = `Layout ${viewport.width}`;
  await seedHistory(name, 7);
  const tabbed = viewport.width <= 700;
  const verify = (state) => (tabbed ? tabbedCheck(page, viewport, state) : check(page, viewport, state));

  await page.goto(BASE);
  await page.getByRole('button', { name: 'Start Game' }).waitFor();
  await verify('1-welcome');

  await page.getByLabel('Your name').fill(name);
  await page.getByRole('button', { name: 'Start Game' }).click();
  await page.locator('#attempts').getByText('5').waitFor();
  const input = page.getByLabel('Your guess (1–30)');
  const guess = async (value) => {
    if (tabbed) await page.getByRole('tab', { name: 'Play' }).click();
    await input.fill(value);
    await input.press('Enter');
  };
  const hint = async (label) => {
    if (tabbed) await page.getByRole('tab', { name: 'Hints' }).click();
    await page.getByRole('button', { name: `Use Hint: ${label}` }).click();
  };
  for (const value of ['10', '16', '12', '13']) await guess(value);
  await hint('Even or odd');
  await hint('Prime check');
  await hint('Divisibility');
  await page.locator('#hint-divisibility-result').getByText(/divisible/i).waitFor();
  await guess('16'); // rejected: shows the notice under the input
  await page.locator('#notice').getByText(/already guessed/).waitFor();
  await verify('2-playing');

  // A suggestion (or the "not available" message) must not change the layout.
  const suggestStatus = page.locator('#suggest-status');
  const suggest = async () => {
    if (tabbed) await page.getByRole('tab', { name: 'Hints' }).click();
    await page.getByRole('button', { name: 'Suggest Next Guess' }).click();
  };
  await suggest();
  await suggestStatus.getByText(/Suggested guess/).waitFor();
  await verify('2-suggestion');

  await page.route('**/api/games/*/suggestion', (route) => route.abort());
  await suggest();
  await suggestStatus.getByText(/not available/).waitFor();
  await verify('2-suggestion-failed');
  await page.unroute('**/api/games/*/suggestion');

  await guess('14');
  await page.getByRole('heading', { name: 'You Won' }).waitFor();
  await page.waitForFunction(() => document.getElementById('stat-played')?.textContent === '8');
  await verify('3-won');
  if (!tabbed) {
    const { problems, hintsShare, playShare } = await arrangement(page);
    report(viewport, `layout (hints ${hintsShare}%, play ${playShare}%)`, problems);
  }

  // History pages: the newest page, then the next one.
  if (tabbed) await page.getByRole('tab', { name: 'History' }).click();
  const older = page.getByRole('button', { name: 'Older' });
  if (await older.isVisible()) {
    await older.click();
    await check(page, viewport, '4-history-page-2');
  } else {
    report(viewport, '4-history-page-2', ['pager not shown although 8 games are stored']);
  }
  if (tabbed) await page.getByRole('tab', { name: 'Play' }).click();

  await page.getByRole('button', { name: 'Play Again' }).click();
  await page.locator('#player-prompt').getByText(/playing next/).waitFor();
  await page.getByLabel('Your name').fill(name);
  await page.getByRole('button', { name: 'Start Game' }).click();
  await page.locator('#attempts').getByText('5').waitFor();
  for (const value of ['1', '30', '2', '29', '13']) await guess(value);
  await page.getByRole('heading', { name: 'Game Over' }).waitFor();
  await verify('5-lost');

  await page.getByRole('button', { name: 'Event log' }).click();
  await page.locator('#event-list li').first().waitFor();
  await check(page, viewport, '6-event-log');
  await page.getByRole('button', { name: 'Close' }).click();

  await context.close();
}

try {
  await waitForServer();
  const browser = await chromium.launch(process.env.NQ_BROWSER === 'edge' ? { channel: 'msedge' } : {});
  for (const viewport of VIEWPORTS) await run(browser, viewport);
  await browser.close();
  console.log(failures ? `\n${failures} check(s) failed` : '\nAll layout checks passed');
  console.log(`Screenshots in ${OUT}/`);
} catch (error) {
  console.error(error);
  failures++;
} finally {
  server.kill();
}
process.exit(failures ? 1 : 0);
