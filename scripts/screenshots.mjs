// Captures every screen and the main game states in both themes at five screen
// sizes, for visual review and the documentation.
//
//   npm run build && node scripts/screenshots.mjs
//
// Options (all optional):
//   --out <dir>        where the pictures go (default docs/screenshots/matrix)
//   --sizes 360x740,…  default 360x740,390x844,768x1024,1366x768,1920x1080
//   --themes dark,light
//   --extras           also capture the smaller states (errors, dialogs, countdown…)
//                      at every size, not only at 390x844 and 1366x768
//   --reduced-motion  ask the page for reduced motion (no countdown, no confetti, no movement)
//   --format jpeg      write JPEG files (quality 86, about a quarter of the size) instead of PNG
//   --base <url>       use a server that is already running in test mode (secret 14)
//
// Without --base it starts its own server on port 4174 (in-memory data, secret 14).

import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { CORE_STATES, EXTRA_STATES, historyJourney, newPlayerJourney } from './lib/flows.mjs';
import { MIRA_ROUNDS, seedPlayer } from './lib/seed.mjs';

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 && args[at + 1] && !args[at + 1].startsWith('--') ? args[at + 1] : fallback;
};

const OUT = option('out', 'docs/screenshots/matrix');
const SIZES = option('sizes', '360x740,390x844,768x1024,1366x768,1920x1080')
  .split(',')
  .map((size) => size.split('x').map(Number));
const THEMES = option('themes', 'dark,light').split(',');
const ALL_EXTRAS = args.includes('--extras');
const REDUCED = args.includes('--reduced-motion');
const JPEG = option('format', 'png') === 'jpeg';
const PORT = 4174;
const external = option('base', '');
const BASE = external || `http://127.0.0.1:${PORT}`;

mkdirSync(OUT, { recursive: true });

let server = null;
if (!external) {
  server = spawn(process.execPath, ['dist/server/main.js'], {
    env: { ...process.env, PORT: String(PORT), NODE_ENV: 'test', NQ_TEST_SECRET: '14', NQ_DATA_FILE: 'memory', NQ_DB_FILE: 'memory', NQ_QUIET: '1' },
    stdio: 'inherit',
  });
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(`${BASE}/healthz`)).ok) break;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

const problems = [];
const stamp = Math.floor(Math.random() * 1e5);
let runs = 0; // every capture starts as a different new player

/** The extra states are only pictured at the two sizes that matter most, unless --extras is given. */
const wantsExtras = ([width]) => ALL_EXTRAS || width === 390 || width === 1366;

async function capture(browser, theme, size) {
  const [width, height] = size;
  const label = `${width}x${height}-${theme}`;
  const extras = wantsExtras(size);
  const wanted = new Set(extras ? [...CORE_STATES, ...EXTRA_STATES] : CORE_STATES);

  const open = async () => {
    const context = await browser.newContext({ viewport: { width, height }, colorScheme: theme, deviceScaleFactor: 1, reducedMotion: REDUCED ? 'reduce' : 'no-preference' });
    const page = await context.newPage();
    page.on('pageerror', (error) => problems.push(`${label}: ${error.message}`));
    page.on('console', (message) => {
      // Going offline on purpose makes the browser log failed requests; those are expected.
      if (message.type() === 'error' && !/Failed to load resource|ERR_INTERNET_DISCONNECTED/.test(message.text())) {
        problems.push(`${label}: console ${message.text()}`);
      }
    });
    return { context, page };
  };

  // The countdown is all animation: with animations "disabled" the browser jumps every one to its end, and
  // the end of the numeral's animation is a numeral that has already gone, so that picture lets them run.
  const LIVE_STATES = new Set(['countdown']);

  const shoot = (page) => async (state, { full = false } = {}) => {
    if (!wanted.has(state)) return;
    const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (sideways > 0) problems.push(`${label} ${state}: scrolls sideways by ${sideways}px`);
    await page.mouse.move(1, 1); // the last click leaves the pointer on a button, which would still look hovered
    const file = `${OUT}/${state}-${label}.${JPEG ? 'jpg' : 'png'}`;
    await page.screenshot({
      path: file,
      fullPage: full,
      animations: LIVE_STATES.has(state) ? 'allow' : 'disabled',
      ...(JPEG ? { type: 'jpeg', quality: 86 } : {}),
    });
  };

  const first = await open();
  await newPlayerJourney(first.page, BASE, `Newbie${stamp}x${++runs}`, shoot(first.page), { extras });
  await first.context.close();

  const second = await open();
  await historyJourney(second.page, BASE, 'Mira', shoot(second.page));
  await second.context.close();
}

try {
  await seedPlayer(BASE, 'Mira', MIRA_ROUNDS);
  const browser = await chromium.launch();
  for (const theme of THEMES) {
    for (const size of SIZES) {
      console.log(`${theme} ${size.join('x')}`);
      await capture(browser, theme, size);
    }
  }
  await browser.close();
} finally {
  server?.kill();
}

if (problems.length > 0) {
  console.log(`\n${problems.length} problem(s):\n- ${problems.join('\n- ')}`);
  process.exitCode = 1;
} else {
  console.log(`\nDone: pictures are in ${OUT}`);
}
