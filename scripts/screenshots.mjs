// Captures desktop and mobile screenshots of a scripted round for visual review.
// Usage (from the repository root, after `npm run build`):
//   node scripts/screenshots.mjs
// Starts its own server on port 4174 in test mode with secret 14.

import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium, devices } from '@playwright/test';

const PORT = 4174;
const OUT = 'test-results/screenshots';
mkdirSync(OUT, { recursive: true });

const server = spawn(process.execPath, ['dist/server/main.js'], {
  env: { ...process.env, PORT: String(PORT), NODE_ENV: 'test', NQ_TEST_SECRET: '14', NQ_DATA_FILE: 'memory', NQ_DB_FILE: 'memory', NQ_QUIET: '1' },
  stdio: 'inherit',
});

async function waitForServer() {
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(`http://127.0.0.1:${PORT}/healthz`)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server did not start');
}

/** Small screens show Play, Hints and History as tabs; wide screens have no tab bar. */
async function openTab(page, name) {
  const tab = page.getByRole('tab', { name });
  if (await tab.isVisible()) await tab.click();
}

async function capture(browser, name, deviceOptions) {
  const page = await browser.newPage(deviceOptions);
  await page.goto(`http://127.0.0.1:${PORT}/`);
  await page.getByRole('button', { name: 'Start Game' }).waitFor();
  await page.screenshot({ path: `${OUT}/${name}-1-welcome.png`, fullPage: true, animations: 'disabled' });

  await page.getByLabel('Your name').fill(name === 'desktop' ? 'Desktop Player' : 'Mobile Player');
  await page.getByRole('button', { name: 'Start Game' }).click();
  const input = page.getByLabel('Your guess (1–30)');
  await input.fill('10');
  await input.press('Enter');
  await openTab(page, 'Hints');
  await page.getByRole('button', { name: 'Even or odd' }).click();
  await page.locator('#hint-parity-result').getByText('Even').waitFor();
  await openTab(page, 'Play');
  await input.fill('16');
  await input.press('Enter');
  await page.locator('#attempts').getByText('3').waitFor();
  await input.fill('16');
  await input.press('Enter');
  await page.locator('#notice').getByText(/already guessed/).waitFor();
  await page.screenshot({ path: `${OUT}/${name}-2-playing.png`, fullPage: true, animations: 'disabled' });

  await input.fill('14');
  await input.press('Enter');
  await page.getByRole('heading', { name: 'You won!' }).waitFor();
  await page.locator('#my-history-rows tr').first().waitFor({ state: 'attached' });
  await page.screenshot({ path: `${OUT}/${name}-3-won.png`, fullPage: true, animations: 'disabled' });

  // A second round, lost, so the history shows both results and a 50% win rate.
  await page.getByRole('button', { name: 'Play Again' }).click();
  await page.locator('#player-prompt').getByText(/playing next/).waitFor();
  await page.screenshot({ path: `${OUT}/${name}-4-next-player.png`, fullPage: true, animations: 'disabled' });
  // Same player comes back for a second round.
  await page.getByLabel('Your name').fill(name === 'desktop' ? 'Desktop Player' : 'Mobile Player');
  await page.getByRole('button', { name: 'Start Game' }).click();
  await page.locator('#attempts').getByText('5').waitFor();
  for (const value of ['1', '30', '2', '29', '13']) {
    await input.fill(value);
    await input.press('Enter');
  }
  await page.getByRole('heading', { name: 'Game Over' }).waitFor();
  await page.waitForFunction(() => document.getElementById('stat-rate')?.textContent === '50%');
  await openTab(page, 'History');
  await page.screenshot({ path: `${OUT}/${name}-5-history.png`, fullPage: true, animations: 'disabled' });
  await page.close();
}

try {
  await waitForServer();
  const browser = await chromium.launch();
  await capture(browser, 'desktop', { viewport: { width: 1280, height: 900 } });
  await capture(browser, 'mobile', devices['Pixel 7']);
  await browser.close();
  console.log(`Screenshots written to ${OUT}/`);
} finally {
  server.kill();
}
