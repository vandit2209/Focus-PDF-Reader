import { test, expect } from '@playwright/test';

test('Settings opens from the home page and the reader, by section', async ({ page }) => {
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto('http://127.0.0.1:4273');
  const button = page.locator('#settingsButton'), tabs = page.getByRole('tablist', { name: 'Settings' }).getByRole('tab');
  await expect(button).toHaveText('Settings');
  await button.click();
  await expect(tabs).toHaveText(['Shortcuts', 'Reading guide', 'What’s new', 'About']); // The website has no accounts and no app.
  await expect(page.locator('#shortcutList .shortcut-row').first()).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(tabs.nth(1)).toBeFocused();
  await expect(page.locator('#settingsGuide')).toBeVisible();
  await expect(page.locator('#settingsKeys')).toBeHidden();
  await tabs.nth(2).click();
  await expect(page.locator('#newsText h2').first()).toHaveText(/^Margin \d/);
  await expect(page.locator('#newsText li strong').first()).toBeVisible();
  await expect(page.locator('#updateControls')).toBeHidden();
  await tabs.nth(3).click();
  await expect(page.locator('.github-link')).toHaveAttribute('href', 'https://github.com/vandit2209/Focus-PDF-Reader');
  await expect(page.locator('#aboutVersion')).toHaveText(/^\d+\.\d+/);
  await page.locator('#closeSettings').click();
  await page.locator('#fileInput').setInputFiles('dist/sample.pdf');
  await expect(page.locator('.current-page[data-loaded=true]')).toBeVisible();
  await expect(button.locator('svg')).toBeVisible();
  await button.click();
  await expect(page.locator('#settingsAbout')).toBeVisible(); // Where the reader last was.
  await page.keyboard.press('Escape');
  await page.keyboard.press('?');
  await expect(page.locator('#settingsKeys')).toBeVisible();
  await page.setViewportSize({ width: 360, height: 700 });
  const dialog = page.locator('#settingsDialog');
  expect(await dialog.evaluate(d => d.scrollWidth - d.clientWidth)).toBeLessThanOrEqual(0);
  for (const tab of await tabs.all()) { await tab.click(); expect(await page.locator('#settingsBody').evaluate(b => b.scrollWidth - b.clientWidth)).toBeLessThanOrEqual(0); }
  expect(errors).toEqual([]);
});
