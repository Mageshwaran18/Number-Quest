// Measures colour contrast in both themes (WCAG 2.x): 4.5:1 for text, 3:1 for large text and controls.
//
//   npm run build && node scripts/contrast-check.mjs [--markdown] [--static-only] [--base <url>]
//
// Part 1 reads the colour tokens from public/styles.css and checks the pairs the design relies on.
// Part 2 opens every screen and state in a real browser and measures the text that is actually
// painted: the computed text colour against the colour behind it (semi-transparent layers and
// opacity are blended). Disabled controls are exempt, as WCAG allows.
//
// Without --base it starts its own server on port 4175 (in-memory data, secret 14).

import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { historyJourney, newPlayerJourney } from './lib/flows.mjs';
import { MIRA_ROUNDS, seedPlayer } from './lib/seed.mjs';

const args = process.argv.slice(2);
const markdown = args.includes('--markdown');
const staticOnly = args.includes('--static-only');
const baseAt = args.indexOf('--base');
const PORT = 4175;
const BASE = baseAt >= 0 ? args[baseAt + 1] : `http://127.0.0.1:${PORT}`;

// ---------------------------------------------------------------------------
// Colour maths
// ---------------------------------------------------------------------------

const hexToRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

function luminance([r, g, b]) {
  const channel = (value) => {
    const c = value / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function ratio(a, b) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

// ---------------------------------------------------------------------------
// Part 1: the tokens
// ---------------------------------------------------------------------------

const css = readFileSync('public/styles.css', 'utf8');

function tokensOf(openingPattern) {
  const start = css.search(openingPattern);
  if (start < 0) throw new Error(`no block matches ${openingPattern}`);
  const open = css.indexOf('{', start);
  let depth = 0;
  let end = open;
  for (; end < css.length; end++) {
    if (css[end] === '{') depth++;
    if (css[end] === '}' && --depth === 0) break;
  }
  const tokens = {};
  for (const match of css.slice(open, end).matchAll(/--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) tokens[match[1]] = match[2];
  return tokens;
}

const THEMES = {
  dark: tokensOf(/:root,\s*:root\[data-theme='dark'\]\s*\{/),
  light: tokensOf(/:root\[data-theme='light'\]\s*\{/),
};

const TEXT = 4.5;
const UI = 3;

/** [foreground token, background token, minimum, what it is for] */
const PAIRS = [
  ['text', 'bg', TEXT, 'body text on the page'],
  ['text', 'surface', TEXT, 'body text on cards'],
  ['text', 'raised', TEXT, 'body text on raised areas'],
  ['muted', 'bg', TEXT, 'secondary text on the page'],
  ['muted', 'surface', TEXT, 'secondary text on cards'],
  ['muted', 'raised', TEXT, 'secondary text on raised areas'],
  ['primary-text', 'bg', TEXT, 'violet text and links on the page'],
  ['primary-text', 'surface', TEXT, 'violet text and links on cards'],
  ['primary-text', 'raised', TEXT, 'violet text on raised areas'],
  ['on-primary', 'primary-fill', TEXT, 'white text on a primary button'],
  ['on-primary', 'primary-fill-hover', TEXT, 'white text on a hovered primary button'],
  ['on-primary', 'primary-fill-press', TEXT, 'white text on a pressed primary button'],
  ['on-accent', 'accent', TEXT, 'dark text on the amber button'],
  ['on-accent', 'accent-hover', TEXT, 'dark text on the hovered amber button'],
  ['on-accent', 'accent-press', TEXT, 'dark text on the pressed amber button'],
  ['on-danger', 'danger-fill', TEXT, 'text on the red "Leave round" button'],
  ['accent-text', 'bg', TEXT, 'amber text on the page'],
  ['accent-text', 'surface', TEXT, 'amber text on cards'],
  ['accent-text', 'raised', TEXT, 'amber text on raised areas'],
  ['success-text', 'surface', TEXT, 'success text on cards'],
  ['success-text', 'raised', TEXT, 'success text on raised areas'],
  ['error-text', 'surface', TEXT, 'error text on cards'],
  ['error-text', 'raised', TEXT, 'error text on raised areas'],
  ['warning-text', 'surface', TEXT, 'warning text on cards'],
  ['warning-text', 'raised', TEXT, 'warning text on raised areas'],
  ['cool-text', 'surface', TEXT, '"too low" text on cards'],
  ['cool-text', 'raised', TEXT, '"too low" text on raised areas'],
  ['warm-text', 'surface', TEXT, '"too high" text on cards'],
  ['warm-text', 'raised', TEXT, '"too high" text on raised areas'],
  ['bg', 'text', TEXT, 'tooltip text (page colour on text colour)'],
  ['border-strong', 'bg', UI, 'input and button outlines on the page'],
  ['border-strong', 'surface', UI, 'input and button outlines on cards'],
  ['border-strong', 'raised', UI, 'outlines on raised areas'],
  ['primary', 'bg', UI, 'violet controls on the page'],
  ['primary', 'surface', UI, 'violet controls on cards'],
  ['primary-fill', 'bg', UI, 'primary button against the page'],
  ['accent-edge', 'bg', UI, 'amber button edge against the page'],
  ['accent-edge', 'surface', UI, 'amber control edges on cards'],
  ['accent-edge', 'raised', UI, 'amber control edges on raised areas'],
  ['danger-fill', 'surface', UI, 'red button against cards'],
  ['success', 'surface', UI, 'win bars and ring on cards'],
  ['error', 'surface', UI, 'loss bars and ring on cards'],
  ['cool', 'surface', UI, '"too low" marks on cards'],
  ['warm', 'surface', UI, '"too high" marks on cards'],
  ['heart', 'surface', UI, 'hearts on cards'],
  ['heart', 'bg', UI, 'hearts on the page'],
  ['focus', 'bg', UI, 'focus ring on the page'],
  ['focus', 'surface', UI, 'focus ring on cards'],
];

const rows = [];
for (const [theme, tokens] of Object.entries(THEMES)) {
  for (const [fg, bg, minimum, use] of PAIRS) {
    const a = tokens[fg];
    const b = tokens[bg];
    if (!a || !b) {
      rows.push({ theme, fg, bg, use, minimum, value: NaN, ok: false, missing: true });
      continue;
    }
    const value = ratio(hexToRgb(a), hexToRgb(b));
    rows.push({ theme, fg, bg, use, minimum, value, ok: value >= minimum, fgHex: a, bgHex: b });
  }
}

const failures = rows.filter((row) => !row.ok);

if (markdown) {
  for (const theme of Object.keys(THEMES)) {
    console.log(`\n#### ${theme[0].toUpperCase()}${theme.slice(1)} theme\n`);
    console.log('| Pair | Used for | Ratio | Needs | Result |');
    console.log('| --- | --- | --- | --- | --- |');
    for (const row of rows.filter((r) => r.theme === theme)) {
      const names = `\`${row.fg}\` ${row.fgHex ?? ''} on \`${row.bg}\` ${row.bgHex ?? ''}`;
      console.log(`| ${names} | ${row.use} | ${Number.isNaN(row.value) ? 'n/a' : row.value.toFixed(2)}:1 | ${row.minimum}:1 | ${row.ok ? 'Pass' : 'Fail'} |`);
    }
  }
} else {
  for (const row of failures) {
    console.log(`FAIL [${row.theme}] ${row.fg} on ${row.bg} (${row.use}): ${Number.isNaN(row.value) ? 'token missing' : `${row.value.toFixed(2)}:1, needs ${row.minimum}:1`}`);
  }
  const lowest = (theme, kind) => rows.filter((r) => r.theme === theme && r.minimum === kind && !r.missing).reduce((m, r) => Math.min(m, r.value), Infinity);
  for (const theme of Object.keys(THEMES)) {
    console.log(`${theme}: ${rows.filter((r) => r.theme === theme).length} token pairs, lowest text ratio ${lowest(theme, TEXT).toFixed(2)}:1, lowest control ratio ${lowest(theme, UI).toFixed(2)}:1`);
  }
}

if (staticOnly) {
  process.exitCode = failures.length > 0 ? 1 : 0;
} else {
  await paintedText(failures.length);
}

// ---------------------------------------------------------------------------
// Part 2: the painted text on every screen
// ---------------------------------------------------------------------------

/** Runs inside the page: returns one entry per piece of visible text with its measured colours. */
function measurePage() {
  const parse = (value) => {
    const text = value.trim();
    let match = text.match(/^rgba?\(([^)]+)\)$/);
    if (match) {
      const parts = match[1].split(/[\s,/]+/).filter(Boolean).map(Number);
      return { rgb: parts.slice(0, 3), alpha: parts.length > 3 ? parts[3] : 1 };
    }
    match = text.match(/^color\(srgb\s+([^)]+)\)$/);
    if (match) {
      const parts = match[1].split(/[\s/]+/).filter(Boolean).map(Number);
      return { rgb: parts.slice(0, 3).map((v) => v * 255), alpha: parts.length > 3 ? parts[3] : 1 };
    }
    return null;
  };
  const over = (top, bottom) => ({
    rgb: top.rgb.map((v, i) => v * top.alpha + bottom.rgb[i] * (1 - top.alpha)),
    alpha: 1,
  });
  const channel = (value) => {
    const c = value / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const lum = ([r, g, b]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);

  const pageBackground = parse(getComputedStyle(document.documentElement).backgroundColor) ?? { rgb: [255, 255, 255], alpha: 1 };

  function backgroundBehind(element) {
    const layers = [];
    for (let node = element; node; node = node.parentElement) {
      const color = parse(getComputedStyle(node).backgroundColor);
      if (color && color.alpha > 0) layers.push(color);
      if (color && color.alpha >= 1) break;
    }
    let result = { rgb: pageBackground.rgb, alpha: 1 };
    for (const layer of layers.reverse()) result = over(layer, result);
    return result;
  }

  function opacityOf(element) {
    let value = 1;
    for (let node = element; node; node = node.parentElement) value *= Number(getComputedStyle(node).opacity);
    return value;
  }

  function visible(element) {
    if (!element.getClientRects().length) return false;
    for (let node = element; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.visibility === 'hidden' || style.display === 'none') return false;
      if (node.classList?.contains('sr-only')) return false;
    }
    return opacityOf(element) > 0.05;
  }

  const results = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent?.replace(/\s+/g, ' ').trim();
    const element = node.parentElement;
    if (!text || !element || !visible(element)) continue;
    if (element.closest('script, style, noscript, canvas')) continue;
    if (element.closest(':disabled, [data-state="locked"]')) continue; // inactive controls are exempt
    const style = getComputedStyle(element);
    const isSvg = element instanceof SVGElement;
    const fg = parse(isSvg ? style.fill : style.color);
    if (!fg) continue;
    const background = backgroundBehind(element);
    const opacity = opacityOf(element);
    const ink = over({ rgb: fg.rgb, alpha: fg.alpha * opacity }, background);
    const [light, dark] = [lum(ink.rgb), lum(background.rgb)].sort((a, b) => b - a);
    const size = parseFloat(style.fontSize);
    const bold = Number(style.fontWeight) >= 700;
    const large = size >= 24 || (size >= 18.66 && bold);
    const name = `${element.tagName.toLowerCase()}${element.className && typeof element.className === 'string' ? `.${element.className.trim().split(/\s+/).join('.')}` : ''}`;
    results.push({
      name,
      text: text.slice(0, 40),
      ratio: (light + 0.05) / (dark + 0.05),
      needs: large ? 3 : 4.5,
      fg: ink.rgb.map(Math.round).join(','),
      bg: background.rgb.map(Math.round).join(','),
    });
  }
  return results;
}

async function paintedText(staticFailures) {
  let server = null;
  if (baseAt < 0) {
    server = spawn(process.execPath, ['dist/server/main.js'], {
      env: { ...process.env, PORT: String(PORT), NODE_ENV: 'test', NQ_TEST_SECRET: '14', NQ_DATA_FILE: 'memory', NQ_DB_FILE: 'memory', NQ_QUIET: '1' },
      stdio: 'ignore',
    });
    for (let i = 0; i < 60; i++) {
      try {
        if ((await fetch(`${BASE}/healthz`)).ok) break;
      } catch {}
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  const found = new Map(); // key -> worst measurement
  const summary = {};
  let measured = 0;
  try {
    await seedPlayer(BASE, 'Mira', MIRA_ROUNDS);
    const browser = await chromium.launch();
    let index = 0;
    for (const theme of Object.keys(THEMES)) {
      summary[theme] = { texts: 0, lowest: Infinity, states: 0 };
      for (const [width, height] of [[390, 844], [1366, 768]]) {
        // One measuring callback per page: it must read the page it was made for.
        const measureOn = (page) => async (state) => {
          if (state === 'countdown') {
            // The numeral fades in and out on every tick. Look at it in the middle of its fully shown stretch (132 to
            // 450 ms of the 600 ms animation) instead of at whatever moment the clock happens to give.
            await page.evaluate(() => {
              for (const animation of document.getAnimations()) {
                const target = animation.effect?.target;
                if (target instanceof Element && target.closest('[data-testid="countdown"]')) {
                  animation.pause();
                  animation.currentTime = 300;
                }
              }
            });
          } else {
            // Let colour transitions finish first: halfway through one, text and background do not match yet.
            await page.evaluate(() =>
              Promise.all(
                document
                  .getAnimations()
                  .filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity)
                  .map((animation) => animation.finished.catch(() => undefined)),
              ),
            );
          }
          const items = await page.evaluate(measurePage);
          summary[theme].states++;
          for (const item of items) {
            measured++;
            summary[theme].texts++;
            if (item.ratio / item.needs < summary[theme].lowest) summary[theme].lowest = item.ratio / item.needs;
            if (item.ratio >= item.needs) continue;
            const key = `${theme}|${item.name}|${item.fg}|${item.bg}`;
            const worst = found.get(key);
            if (!worst || item.ratio < worst.ratio) found.set(key, { ...item, theme, state, size: `${width}x${height}` });
          }
        };

        const context = await browser.newContext({ viewport: { width, height }, colorScheme: theme });
        const page = await context.newPage();
        await newPlayerJourney(page, BASE, `Contrast${Math.floor(Math.random() * 1e5)}x${++index}`, measureOn(page), { extras: true });
        await context.close();

        const second = await browser.newContext({ viewport: { width, height }, colorScheme: theme });
        const history = await second.newPage();
        await historyJourney(history, BASE, 'Mira', measureOn(history));
        await second.close();
      }
    }
    await browser.close();
  } finally {
    server?.kill();
  }

  const painted = [...found.values()].sort((a, b) => a.ratio - b.ratio);
  if (markdown) {
    console.log('\n#### Painted text (measured in the browser)\n');
    console.log('| Theme | Texts measured | States | Failing |');
    console.log('| --- | --- | --- | --- |');
    for (const [theme, data] of Object.entries(summary)) {
      console.log(`| ${theme} | ${data.texts} | ${data.states} | ${painted.filter((p) => p.theme === theme).length} |`);
    }
  } else {
    for (const item of painted) {
      console.log(`FAIL [${item.theme} ${item.size} ${item.state}] ${item.name} "${item.text}": ${item.ratio.toFixed(2)}:1, needs ${item.needs}:1 (text rgb ${item.fg} on rgb ${item.bg})`);
    }
    for (const [theme, data] of Object.entries(summary)) {
      console.log(`${theme}: ${data.texts} pieces of text in ${data.states} states, ${painted.filter((p) => p.theme === theme).length} failing`);
    }
    console.log(`Measured ${measured} pieces of text in total.`);
  }
  process.exitCode = staticFailures + painted.length > 0 ? 1 : 0;
}
