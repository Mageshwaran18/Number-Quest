// Scripted walk-throughs shared by the screenshot, contrast and layout scripts.
// Each one drives a real browser page through the app and reports every
// interesting state through `onState(name, options)`, so the caller decides
// what to do there (take a picture, measure colours, check the layout).
//
// They need a server in test mode with NQ_TEST_SECRET=14, so the number is 14.

export const CORE_STATES = ['welcome', 'home-empty', 'home', 'play-start', 'play-clues', 'hints', 'win', 'loss'];
export const EXTRA_STATES = [
  'welcome-error',
  'countdown',
  'play-missed-clue',
  'play-duplicate',
  'play-warm',
  'suggestion',
  'leave-dialog',
  'offline-banner',
];

/** Types a name on the welcome screen, picks an avatar and skips the countdown. Ends on Home. */
export async function signIn(page, base, name, avatar = 'default') {
  await page.goto(base);
  await page.getByTestId('welcome-screen').waitFor();
  await page.getByTestId('name-input').fill(name);
  await page.getByTestId(`avatar-${avatar}`).check({ force: true });
  await page.getByTestId('start-button').click();
  await skipCountdown(page);
  await page.getByTestId('home-screen').waitFor();
}

/** Ends the 3-2-1-GO countdown with Enter. With "reduce motion" on there is none, and this does nothing. */
async function skipCountdown(page) {
  await page.getByTestId('countdown').or(page.getByTestId('home-screen')).first().waitFor();
  if (await page.getByTestId('countdown').isVisible()) await page.keyboard.press('Enter');
}

/** Taps a tile and presses Guess, then waits for the reaction to settle. */
export async function guess(page, value) {
  await page.getByTestId(`tile-${value}`).click();
  await page.getByTestId('guess-button').click();
  await page.waitForTimeout(650);
}

/**
 * A brand-new player: welcome, empty home, a round with clues, a missed clue, a repeated guess,
 * hints, a suggestion, the leave-round question, a lost connection, a win and then a loss.
 *
 * `onMoment(name)` is optional and is called while something is still moving: "win-confetti" is a moment inside the
 * celebration, with the confetti in the air and the points still counting up. It is not one of the states above,
 * because a measurement taken in the middle of an animation (colours, sizes) would not mean anything.
 */
export async function newPlayerJourney(page, base, name, onState, { extras = true, onMoment } = {}) {
  await page.goto(base);
  await page.getByTestId('welcome-screen').waitFor();
  await page.waitForTimeout(900);
  await onState('welcome');

  if (extras) {
    await page.getByTestId('name-input').fill('a');
    await page.getByTestId('name-input').blur();
    await page.getByTestId('name-error').waitFor();
    await onState('welcome-error');
  }

  await page.getByTestId('name-input').fill(name);
  await page.getByTestId('avatar-robot').check({ force: true });
  await page.getByTestId('start-button').click();
  await page.getByTestId('countdown').or(page.getByTestId('empty-state')).first().waitFor();
  if (await page.getByTestId('countdown').isVisible()) {
    await page.waitForTimeout(250);
    if (extras) await onState('countdown');
    await page.keyboard.press('Enter');
  }
  await page.getByTestId('empty-state').waitFor();
  await page.waitForTimeout(600);
  await onState('home-empty');

  await page.getByTestId('play-button').click();
  await page.getByTestId('play-screen').waitFor();
  await page.waitForTimeout(500);
  await onState('play-start');

  await guess(page, 10);
  await guess(page, 20);
  await page.getByTestId('tile-15').click();
  await onState('play-clues');

  await guess(page, 3); // a missed clue: 3 was already ruled out
  if (extras) await onState('play-missed-clue');
  if (extras) {
    await guess(page, 10); // already guessed: free
    await onState('play-duplicate');
  }

  await page.getByTestId('hint-button').click();
  await page.waitForTimeout(500);
  await page.getByTestId('hint-card-parity').click();
  await page.getByTestId('hint-answer-parity').waitFor();
  await page.waitForTimeout(700);
  await onState('hints');
  if (extras) {
    await page.getByTestId('suggest-button').click();
    await page.getByTestId('suggestion-chip').waitFor();
    await page.waitForTimeout(500);
    await onState('suggestion');
  } else {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(350);
  }

  if (extras) {
    await page.getByTestId('back-button').click();
    await page.getByTestId('confirm-dialog').waitFor();
    await page.waitForTimeout(350);
    await onState('leave-dialog');
    await page.getByTestId('confirm-cancel').click();
    await page.waitForTimeout(350);

    await page.context().setOffline(true);
    await page.getByTestId('tile-12').click();
    await page.getByTestId('guess-button').click();
    await page.getByTestId('banner').waitFor();
    await page.waitForTimeout(400);
    await onState('offline-banner');
    await page.context().setOffline(false);
    await page.getByTestId('banner-dismiss').click();
  }

  if (onMoment) {
    await page.getByTestId('tile-14').click();
    await page.getByTestId('guess-button').click();
    await page.getByTestId('result-panel').waitFor();
    await page.waitForTimeout(300);
    await onMoment('win-confetti');
    await page.waitForTimeout(2200);
  } else {
    await guess(page, 14);
    await page.getByTestId('result-panel').waitFor();
    await page.waitForTimeout(1900);
  }
  await onState('win');

  await page.getByTestId('play-again-button').click();
  await page.getByTestId('tile-1').waitFor();
  for (const value of [1, 30, 2, 29, 5]) await guess(page, value);
  await page.getByTestId('result-panel').waitFor();
  await page.waitForTimeout(1500);
  await onState('loss');

  if (extras) {
    // A guess within 3 of the number puts the "Warm" chip in the answer card, which makes the card taller.
    await page.getByTestId('play-again-button').click();
    await page.getByTestId('tile-1').waitFor();
    await guess(page, 16);
    await page.getByTestId('warm-chip').waitFor();
    await onState('play-warm');
  }
}

/** A returning player with plenty of games (see lib/seed.mjs): the full dashboard. */
export async function historyJourney(page, base, name, onState) {
  await signIn(page, base, name, 'fox');
  await page.getByTestId('dashboard').waitFor();
  await page.waitForTimeout(1500);
  await onState('home', { full: true });
}
