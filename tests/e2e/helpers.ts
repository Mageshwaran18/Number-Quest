// Shared browser-test helpers.

import type { Page } from '@playwright/test';

/**
 * On small screens the page shows Play, Hints and History as tabs, so a player
 * must open a tab before using what is on it. On wide screens all three panels
 * are always visible and the tab bar is hidden, so this does nothing.
 */
export async function openTab(page: Page, name: 'Play' | 'Hints' | 'History') {
  const tab = page.getByRole('tab', { name });
  if (await tab.isVisible()) await tab.click();
}
