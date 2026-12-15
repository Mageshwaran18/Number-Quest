// Checks the layout of every screen and state at the screen sizes from the brief.
//
//   npm run build && node scripts/layout-check.mjs
//   NQ_BROWSER=edge node scripts/layout-check.mjs        (uses the installed Microsoft Edge)
//
// For each size it walks a new player through the whole game (welcome, countdown, empty home, play,
// hints, a suggestion, the leave-round question, a lost connection, a win and a loss) and then a
// returning player's full dashboard, and at every state it measures:
//   - no sideways scrolling and nothing painted past the left or right edge of the screen
//   - every button, link, field and avatar choice is at least 44 x 44 CSS pixels
//   - on phones the play screen fits the screen without scrolling (start, mid-round, with a suggestion)
//   - at laptop sizes the end-of-round buttons are on screen without scrolling
// It starts its own server on port 4176 in test mode (secret 14, in-memory data).
// Exit code 0 only if every check passes.

import { spawn } from 'node:child_process';
import { chromium } from '@playwright/test';
import { historyJourney, newPlayerJourney } from './lib/flows.mjs';
import { MIRA_ROUNDS, seedPlayer } from './lib/seed.mjs';

const PORT = 4176;
const BASE = `http://127.0.0.1:${PORT}`;
const MIN_TARGET = 44;

const VIEWPORTS = [
  { name: '320x568', width: 320, height: 568, touch: true, mobile: true },
  { name: '360x740', width: 360, height: 740, touch: true, mobile: true },
  { name: '390x844', width: 390, height: 844, touch: true, mobile: true },
  { name: '768x1024', width: 768, height: 1024, touch: true },
  { name: '1280x720', width: 1280, height: 720 },
  { name: '1366x768', width: 1366, height: 768 },
  { name: '1920x1080', width: 1920, height: 1080 },
];
const THEMES = ['dark', 'light'];

/** Runs in the page: returns a list of problems for the state on screen. */
function measure({ minTarget, phoneFits, laptopOrBigger, state }) {
  const problems = [];
  const doc = document.documentElement;
  const visible = (el) => {
    if (!el.getClientRects().length) return false;
    for (let node = el; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden' || node.hidden) return false;
      if (node.classList?.contains('sr-only') || node.classList?.contains('skip-link')) return false;
    }
    return true;
  };
  const label = (el) => `${el.tagName.toLowerCase()}${el.dataset.testid ? `[${el.dataset.testid}]` : el.className ? `.${String(el.className).trim().split(/\s+/)[0]}` : ''}`;

  // clientWidth is the width the page was laid out for; under phone emulation innerWidth stretches to fit a page that is too wide.
  const viewWidth = doc.clientWidth;
  if (doc.scrollWidth > viewWidth + 1) problems.push(`page scrolls sideways by ${doc.scrollWidth - viewWidth}px`);

  // Anything painted past the left or right edge (decorative full-screen canvases and fixed overlays excluded).
  for (const el of document.querySelectorAll('body *')) {
    if (!visible(el) || el.closest('canvas, svg, dialog, [data-testid="banner"]')) continue;
    const box = el.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) continue;
    if (box.right > viewWidth + 1 || box.left < -1) {
      if (el.closest('.board, .charts, .stats')) problems.push(`${label(el)} sticks out sideways (${Math.round(box.left)} to ${Math.round(box.right)})`);
      else if (!el.closest('.hearts, .confetti, .countdown, .background')) problems.push(`${label(el)} sticks out sideways (${Math.round(box.left)} to ${Math.round(box.right)})`);
    }
  }

  // Touch targets. The avatar radios are hidden; their labels are what a finger taps.
  const targets = document.querySelectorAll('button, a[href], input:not([type="radio"]):not([type="hidden"]), select, textarea, label.avatar-option, [role="button"]');
  for (const el of targets) {
    if (!visible(el)) continue;
    const box = el.getBoundingClientRect();
    if (box.width + 0.5 < minTarget || box.height + 0.5 < minTarget) {
      problems.push(`${label(el)} is ${Math.round(box.width)}x${Math.round(box.height)}px, below ${minTarget}`);
    }
  }

  if (phoneFits && ['play-start', 'play-clues', 'play-missed-clue', 'play-duplicate', 'play-warm', 'suggestion', 'offline-banner'].includes(state)) {
    if (doc.scrollHeight > window.innerHeight + 1) problems.push(`the play screen scrolls by ${doc.scrollHeight - window.innerHeight}px on a phone`);
  }

  if (laptopOrBigger && (state === 'win' || state === 'loss')) {
    for (const id of ['play-again-button', 'back-home-button']) {
      const el = document.querySelector(`[data-testid="${id}"]`);
      if (!el) problems.push(`${id} is missing`);
      else {
        const box = el.getBoundingClientRect();
        if (box.bottom > window.innerHeight + 1) problems.push(`${id} is ${Math.round(box.bottom - window.innerHeight)}px below the bottom edge`);
      }
    }
  }
  return problems;
}

const server = spawn(process.execPath, ['dist/server/main.js'], {
  env: { ...process.env, PORT: String(PORT), NODE_ENV: 'test', NQ_TEST_SECRET: '14', NQ_DATA_FILE: 'memory', NQ_DB_FILE: 'memory', NQ_QUIET: '1' },
  stdio: 'inherit',
});

async function waitForServer() {
  for (let i = 0; i < 80; i++) {
    try {
      if ((await fetch(`${BASE}/healthz`)).ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('the server did not start');
}

let failures = 0;
let checks = 0;
function report(viewport, theme, state, problems) {
  checks++;
  if (problems.length) failures++;
  console.log(`${problems.length ? 'FAIL' : 'PASS'} ${viewport.name.padEnd(9)} ${theme.padEnd(5)} ${state.padEnd(17)} ${problems.join('; ')}`);
}

let runs = 0;
async function runViewport(browser, viewport, theme) {
  const options = {
    viewport: { width: viewport.width, height: viewport.height },
    hasTouch: Boolean(viewport.touch),
    isMobile: Boolean(viewport.mobile),
    deviceScaleFactor: viewport.mobile ? 2 : 1,
    colorScheme: theme,
  };
  // Phones at least 700px tall: the play screen is built to fit without scrolling (shorter ones may scroll).
  const phoneFits = viewport.width < 560 && viewport.height >= 700;
  const laptopOrBigger = viewport.width >= 900;
  const inspect = (page) => async (state) => {
    // Short entry animations (a few hundred ms) must finish, or the sizes are measured mid-motion.
    await page.waitForTimeout(state === 'countdown' ? 150 : 350);
    const problems = await page.evaluate(measure, { minTarget: MIN_TARGET, phoneFits, laptopOrBigger, state });
    report(viewport, theme, state, problems);
  };

  const context = await browser.newContext(options);
  const page = await context.newPage();
  await newPlayerJourney(page, BASE, `Layout${Date.now().toString(36)}x${++runs}`, inspect(page), { extras: true });
  await context.close();

  const second = await browser.newContext(options);
  const history = await second.newPage();
  await historyJourney(history, BASE, 'Mira', inspect(history));
  await second.close();
}

try {
  await waitForServer();
  await seedPlayer(BASE, 'Mira', MIRA_ROUNDS);
  const browser = await chromium.launch(process.env.NQ_BROWSER === 'edge' ? { channel: 'msedge' } : {});
  for (const viewport of VIEWPORTS) for (const theme of THEMES) await runViewport(browser, viewport, theme);
  await browser.close();
  console.log(failures ? `\n${failures} of ${checks} check(s) failed` : `\nAll ${checks} layout checks passed`);
} catch (error) {
  console.error(error);
  failures++;
} finally {
  server.kill();
}
process.exit(failures ? 1 : 0);
