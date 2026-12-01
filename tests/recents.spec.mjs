import { test, expect } from '@playwright/test';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const url = 'http://127.0.0.1:4273';
let sample;
test.beforeAll(async () => { sample = await readFile('dist/sample.pdf'); });
async function openFile(page, name) {
  await page.locator('#fileInput').setInputFiles({ name, mimeType: 'application/pdf', buffer: sample });
  await expect(page.locator('#fileName')).toHaveText(name);
  await expect(page.locator('#fileInfo')).toContainText('saved locally');
}
async function recents(page) {
  await page.locator('#recentsButton').click();
  await expect(page.locator('#recentMessage')).not.toHaveText('Loading recent PDFs…');
}

test('recents persist, search names and locations, and reopen the PDF with its marks', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(url);
  await recents(page);
  await expect(page.locator('#recentMessage')).toContainText('will appear here');
  await page.keyboard.press('Escape');
  await openFile(page, 'Reading notes.pdf');
  await page.keyboard.press('Control+h');
  await page.keyboard.press('Control+h');
  await expect(page.locator('#annotationCount')).toHaveText('1 mark');
  await page.reload();
  await recents(page);
  await expect(page.locator('.recent-file')).toHaveCount(1);
  const row = page.locator('.recent-file');
  await expect(row.locator('strong')).toHaveText('Reading notes.pdf');
  await expect(row.locator('.recent-location')).toHaveText('On this device · saved in this browser');
  const nameBox = await row.locator('strong').boundingBox();
  const locationBox = await row.locator('.recent-location').boundingBox();
  expect(locationBox.y).toBeGreaterThan(nameBox.y);
  await page.locator('#recentSearch').fill('NOTES');
  await expect(row).toHaveCount(1);
  await page.locator('#recentSearch').fill('this device');
  await expect(row).toHaveCount(1);
  await page.locator('#recentSearch').fill('not present');
  await expect(row).toHaveCount(0);
  await expect(page.locator('#recentMessage')).toHaveText('No PDFs match your search.');
  await page.locator('#recentSearch').fill('');
  await row.click();
  await expect(page.locator('#recentsDialog')).not.toBeVisible();
  await expect(page.locator('#fileInfo')).toContainText('saved locally');
  await expect(page.locator('#annotationCount')).toHaveText('1 mark');
  await recents(page);
  await expect(row).toHaveCount(1);
  await page.screenshot({ path: 'tests/recents-desktop.png' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: 'tests/recents-mobile.png' });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  expect(errors).toEqual([]);
});

test('only ten PDFs remain, reopening promotes without duplication, and invalid PDFs are excluded', async ({ page }) => {
  await page.goto(url);
  for (let i = 1; i <= 11; i++) await openFile(page, `Document ${i}.pdf`);
  await recents(page);
  const rows = page.locator('.recent-file');
  await expect(rows).toHaveCount(10);
  await expect(rows.first().locator('strong')).toHaveText('Document 11.pdf');
  await expect(rows.last().locator('strong')).toHaveText('Document 2.pdf');
  await rows.filter({ hasText: 'Document 4.pdf' }).click();
  await expect(page.locator('#fileName')).toHaveText('Document 4.pdf');
  await expect(page.locator('#fileInfo')).toContainText('saved locally');
  await recents(page);
  await expect(rows).toHaveCount(10);
  await expect(rows.first().locator('strong')).toHaveText('Document 4.pdf');
  await page.keyboard.press('Escape');
  await page.locator('#fileInput').setInputFiles({ name: 'broken.pdf', mimeType: 'application/pdf', buffer: Buffer.from('broken') });
  await expect(page.locator('#fileInfo')).toHaveText('Could not open document');
  await page.reload();
  await recents(page);
  await expect(rows).toHaveCount(10);
  await expect(rows.filter({ hasText: 'broken.pdf' })).toHaveCount(0);
  // Eviction removes bytes as well as the visible row.
  const savedNames = await page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('margin-recent-files', 1);
    request.onsuccess = () => {
      const db = request.result;
      const read = db.transaction('files').objectStore('files').getAll();
      read.onsuccess = () => { db.close(); resolve(read.result.map(record => record.name)); };
      read.onerror = () => reject(read.error);
    };
  }));
  expect(savedNames).toHaveLength(10);
  expect(savedNames).not.toContain('Document 1.pdf');
});

test('storage failures leave reading available and explain why recents cannot be retained', async ({ page }) => {
  await page.addInitScript(() => {
    indexedDB.open = () => { throw new Error('Storage unavailable'); };
  });
  await page.goto(url);
  await openFile(page, 'Still readable.pdf');
  await expect(page.locator('#toast')).toContainText('could not be saved to Recents');
  await expect(page.locator('.mark.focus').first()).toBeVisible();
  await recents(page);
  await expect(page.locator('#recentMessage')).toContainText('storage could not be accessed');
});

test('saved PDFs reopen after the entire browser process is closed and restarted', async ({ browser, browserName }, testInfo) => {
  const profile = await mkdtemp(join(tmpdir(), 'margin-recents-'));
  let context;
  try {
    const options = { ...testInfo.project.use.launchOptions, headless: true };
    context = await browser.browserType().launchPersistentContext(profile, options);
    let page = await context.newPage();
    await page.goto(url);
    await openFile(page, 'Survives restart.pdf');
    await context.close();
    context = await browser.browserType().launchPersistentContext(profile, options);
    page = await context.newPage();
    await page.goto(url);
    await recents(page);
    await expect(page.locator('.recent-file strong')).toHaveText('Survives restart.pdf');
    await page.locator('.recent-file').click();
    await expect(page.locator('#fileInfo')).toContainText('saved locally');
    await expect(page.locator('#fileName')).toHaveText('Survives restart.pdf');
  } finally {
    await context?.close();
    await rm(profile, { recursive: true, force: true });
  }
});
