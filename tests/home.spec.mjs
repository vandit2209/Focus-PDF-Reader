import { test, expect } from '@playwright/test';
import path from 'node:path';
const url = 'http://127.0.0.1:4273/';
const sample = path.resolve('dist/sample.pdf');
async function open(page) {
  await page.locator('#fileInput').setInputFiles(sample);
  await expect(page.locator('#fileInfo')).toContainText('saved locally', { timeout: 20000 });
}
const atHome = async page => {
  await expect(page.locator('#welcome')).toBeVisible();
  await expect(page.locator('#reader')).toBeHidden();
  await expect(page.locator('#openButton')).toBeVisible(); // Back in the welcome header.
  expect(new URL(page.url()).hash).toBe('');
  await expect(page).toHaveTitle('Margin — A little more focus.');
};

test('the logo and Back lead home, and marks are there on return', async ({ page }) => {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(url);
  await open(page);
  expect(new URL(page.url()).hash).toBe('#read');
  await expect(page).toHaveTitle('sample – Margin');
  await page.keyboard.press('h');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('h');
  await expect(page.locator('.mark.saved')).toHaveCount(1);

  await page.locator('#homeLink').click();
  await atHome(page);
  await expect(page.locator('.pdf-page')).toHaveCount(0);

  // Forward cannot bring back a closed document; it stays home.
  await page.goForward();
  await atHome(page);

  await open(page);
  await expect(page.locator('.mark.saved')).toHaveCount(1);
  await page.goBack();
  await atHome(page);

  // The demo opens from home again, and Back still works after it.
  await page.locator('#demoButton').click();
  await expect(page.locator('.pdf-page').first()).toBeVisible({ timeout: 20000 });
  await expect(page).toHaveTitle('A little more focus – Margin');
  await page.goBack();
  await atHome(page);
  expect(errors).toEqual([]);
});

test('a reload on #read starts at home', async ({ page }) => {
  await page.goto(url + '#read');
  await atHome(page);
});

test('the logo fits the phone toolbar', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(url);
  await open(page);
  const toolbar = await page.locator('#readerToolbar').boundingBox();
  const logo = await page.locator('#homeLink').boundingBox();
  expect(logo.x).toBeGreaterThanOrEqual(toolbar.x);
  expect(toolbar.height).toBeLessThan(60); // Still one row.
  await page.screenshot({ path: 'test-results/home-phone.png' });
  await page.locator('#homeLink').click();
  await atHome(page);
});
