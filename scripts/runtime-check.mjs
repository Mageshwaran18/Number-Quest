// Checks that the game runs from the same slim layout the Docker runtime stage builds, without Docker.
//
//   npm run build && node scripts/runtime-check.mjs
//
// The Dockerfile's runtime image holds only package.json, dist/ and public/, plus an empty data/ folder,
// and runs `node dist/server/main.js` with NODE_ENV=production. This script copies exactly those into a
// temporary folder, starts the server from there on port 4185, and checks:
//   - the health check, the page, the style sheet and the scripts are served, with the CSP header
//   - source, tests and package.json are NOT served
//   - request targets the URL parser refuses ("//", "//[") are answered with a 400 and do not end the process
//   - a new player can sign in and play from a real browser, and the answer is saved under data/
//   - after the server is stopped and started again, the saved round and the player's history are still there
//   - the server can be stopped in the middle of a round: the page keeps the round on screen with a Retry
//     banner, and Retry carries on once the server is back (this part uses a test server with the secret 14)
// It is a stand-in for `docker compose up --build` on a machine without Docker; it does not test the image.

import { spawn } from 'node:child_process';
import { request } from 'node:http';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from '@playwright/test';

const PORT = 4185;
const BASE = `http://127.0.0.1:${PORT}`;
const root = mkdtempSync(join(tmpdir(), 'number-quest-runtime-'));
let failures = 0;
const check = (ok, text) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${text}`);
  if (!ok) failures++;
};

cpSync('dist', join(root, 'dist'), { recursive: true });
cpSync('public', join(root, 'public'), { recursive: true });
cpSync('package.json', join(root, 'package.json'));
mkdirSync(join(root, 'data'));
console.log(`Runtime folder: ${readdirSync(root).sort().join(', ')}`);

function start(port = PORT, extra = {}) {
  const child = spawn(process.execPath, [join(root, 'dist', 'server', 'main.js')], {
    cwd: root,
    env: { ...process.env, NODE_ENV: 'production', PORT: String(port), HOST: '127.0.0.1', NQ_QUIET: '1', ...extra },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  return child;
}

async function ready(port = PORT) {
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}/healthz`)).ok) return true;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
}

async function stop(child) {
  const closed = new Promise((resolve) => child.once('exit', resolve));
  child.kill();
  await closed;
}

const json = async (path, init) => {
  const response = await fetch(`${BASE}${path}`, init);
  return { status: response.status, headers: response.headers, body: await response.text() };
};

// fetch() tidies an odd request target before it sends it, so these go out through node:http exactly as written.
const rawGet = (path) =>
  new Promise((resolve, reject) => {
    const outgoing = request({ host: '127.0.0.1', port: PORT, path, method: 'GET' }, (response) => {
      response.resume();
      response.on('end', () => resolve(response.statusCode));
    });
    outgoing.on('error', reject);
    outgoing.end();
  });

let server = start();
try {
  check(await ready(), 'the server starts from dist/ and public/ only');

  const health = await json('/healthz');
  check(health.status === 200, `GET /healthz is ${health.status}`);

  const page = await json('/');
  check(page.status === 200 && page.body.includes('<h1>Number Quest</h1>'), 'GET / serves the page');
  const csp = page.headers.get('content-security-policy') ?? '';
  check(/script-src 'self'/.test(csp) && !/unsafe-inline/.test(csp), `the page has a same-origin Content-Security-Policy (${csp ? 'present' : 'missing'})`);
  for (const path of ['/styles.css', '/js/client/main.js', '/js/client/theme-init.js', '/js/shared/rules.js']) {
    const file = await json(path);
    check(file.status === 200, `GET ${path} is ${file.status}`);
  }
  for (const path of ['/package.json', '/src/server/main.ts', '/dist/server/main.js', '/tests/e2e/helpers.ts', '/data/sessions.json']) {
    const file = await json(path);
    check(file.status === 404, `GET ${path} is ${file.status} (not served)`);
  }
  const config = JSON.parse((await json('/api/game-config')).body);
  check(config.min === 1 && config.max === 30 && config.maxAttempts === 5, 'GET /api/game-config returns 1-30 with 5 attempts');

  // Node hands some request targets on unchanged and the URL parser refuses them: that must be a plain 400, never a crash.
  for (const target of ['//', '///', '//[', '//?x=1']) {
    let answer;
    try {
      answer = await rawGet(target);
    } catch (error) {
      answer = `no answer (${error.code ?? error.message})`;
    }
    check(answer === 400, `GET ${target} is answered with ${answer} (400 expected)`);
  }
  check((await json('/healthz')).status === 200, 'the server is still running after those requests');

  // A real browser: sign in, start a round and make a guess. The secret is random here, so only the answer's shape is checked.
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const tab = await context.newPage();
  const problems = [];
  tab.on('pageerror', (error) => problems.push(error.message));
  tab.on('console', (message) => message.type() === 'error' && problems.push(message.text()));
  await tab.goto(BASE);
  await tab.getByTestId('name-input').fill('Runtime Check');
  await tab.getByTestId('start-button').click();
  await tab.getByTestId('countdown').waitFor();
  await tab.keyboard.press('Enter');
  await tab.getByTestId('play-button').click();
  await tab.getByTestId('tile-15').click();
  await tab.getByTestId('guess-button').click();
  // The secret is random, so the very first guess can win (1 in 30): either answer is fine here.
  await tab.getByTestId('reaction-headline').or(tab.getByTestId('result-panel')).waitFor();
  const sessionId = await tab.evaluate(() => sessionStorage.getItem('numberQuest.sessionId'));
  check(Boolean(sessionId), 'the page started a round and kept its id');
  check(problems.length === 0, `the browser reported no errors${problems.length ? `: ${problems.join('; ')}` : ''}`);
  const playerId = JSON.parse(await tab.evaluate(() => sessionStorage.getItem('numberQuest.player') ?? 'null'))?.id;
  await browser.close();

  const files = readdirSync(join(root, 'data'));
  check(files.some((name) => name.endsWith('.db')), `the history database was created in data/ (${files.join(', ')})`);

  // Stop the server and start it again from the same folder: the round must still be there.
  await stop(server);
  server = start();
  check(await ready(), 'the server starts again from the same folder');
  const again = await json(`/api/games/${sessionId}`);
  const state = JSON.parse(again.body);
  check(again.status === 200 && state.state?.guesses?.length === 1, 'the round and its guess survived the restart');
  if (playerId) {
    const history = await json(`/api/players/${playerId}/history`);
    check(history.status === 200, `the player's history is readable after the restart (${history.status})`);
  }

  // Part B: the server stops in the middle of a round (a test server, so the secret is 14 and the first guess never wins).
  const B_PORT = 4186;
  const B_URL = `http://127.0.0.1:${B_PORT}`;
  const bEnv = { NODE_ENV: 'test', NQ_TEST_SECRET: '14', NQ_DATA_FILE: join(root, 'data', 'b-sessions.json'), NQ_DB_FILE: join(root, 'data', 'b.db') };
  let other = start(B_PORT, bEnv);
  try {
    check(await ready(B_PORT), 'a second server starts for the mid-round check');
    const browser2 = await chromium.launch();
    const page = await (await browser2.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })).newPage();
    await page.goto(B_URL);
    await page.getByTestId('name-input').fill('Midround');
    await page.getByTestId('start-button').click();
    await page.getByTestId('countdown').waitFor();
    await page.keyboard.press('Enter');
    await page.getByTestId('play-button').click();
    await page.getByTestId('tile-10').click();
    await page.getByTestId('guess-button').click();
    await page.getByText('4 lives left').waitFor();

    await stop(other); // the server goes away while the round is open
    await page.getByTestId('tile-16').click();
    await page.getByTestId('guess-button').click();
    await page.getByTestId('banner').waitFor();
    const bannerText = (await page.getByTestId('banner-text').textContent()) ?? '';
    check(/could not reach/i.test(bannerText), `a banner explains the problem ("${bannerText.trim()}")`);
    check(await page.getByTestId('banner-retry').isVisible(), 'the banner offers Retry');
    check((await page.getByTestId('lives-text').textContent())?.includes('4 lives left') === true, 'the round stays on screen with its 4 lives');
    check(await page.getByTestId('tile-16').isVisible(), 'the board is still there (the banner does not block the screen)');

    other = start(B_PORT, bEnv); // the server comes back with the saved round
    check(await ready(B_PORT), 'the server comes back');
    await page.getByTestId('banner-retry').click();
    await page.getByText('3 lives left').waitFor();
    check((await page.getByTestId('banner').count()) === 0 || !(await page.getByTestId('banner').isVisible()), 'Retry sends the guess and the banner goes away');

    await page.reload();
    await page.getByText('3 lives left').waitFor();
    check(true, 'a refresh resumes the round with 3 lives');
    await page.getByTestId('tile-14').click();
    await page.getByTestId('guess-button').click();
    await page.getByTestId('result-panel').waitFor();
    check((await page.getByTestId('result-title').textContent())?.includes('won') === true, 'the round can still be won after the restart');
    await browser2.close();
  } finally {
    await stop(other);
  }
} catch (error) {
  console.error(error);
  failures++;
} finally {
  await stop(server);
  rmSync(root, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} check(s) failed` : '\nAll runtime checks passed');
process.exit(failures ? 1 : 0);
