import { test, expect } from '@playwright/test';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { readFile } from 'node:fs/promises';
let fixture;
test.beforeAll(async () => {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= 100; i++) {
    const page = pdf.addPage(i % 2 ? [612, 792] : [650, 800]);
    if (i !== 21) page.drawText(`Page ${i}. Read this sentence. Keep this thought.`, { x: 50, y: 650, font, size: 16 });
  }
  fixture = Buffer.from(await pdf.save());
});
async function openLarge(page) {
  await page.route('**/app.js', async route => {
    const source = await readFile('dist/app.js', 'utf8');
    await route.fulfill({ contentType: 'application/javascript', body: source.replace(
      'const content = await pdfPage.getTextContent();',
      '(window.textRequests ||= []).push(p.number); const content = await pdfPage.getTextContent();') });
  });
  await page.goto('http://127.0.0.1:4273');
  await page.locator('#fileInput').setInputFiles({ name: 'large.pdf', mimeType: 'application/pdf', buffer: fixture });
  await expect(page.locator('#fileInfo')).toContainText('saved locally');
}
async function go(page, number) {
  await page.locator('#pageNumber').fill(String(number));
  await page.locator('#pageNumber').press('Enter');
  await expect(page.locator('#position')).toHaveText(`Page ${number} of 100`);
  await expect(page.locator('.turn-sheet')).toHaveCount(0);
  await expect(page.locator('.current-page')).toHaveAttribute('data-page', String(number - 1));
}
// Previews stay bounded by the sidebar height, however long the document is.
async function previews(page) {
  const count = await page.locator('#pageList').evaluate(e => Math.max(5, Math.ceil(e.clientHeight / (parseFloat(getComputedStyle(e).getPropertyValue('--thumb-row')) + 5)) + 1));
  expect(count).toBeLessThan(10);
  await expect(page.locator('.page-link[data-rendered=true]')).toHaveCount(Math.min(count, Number(await page.locator('#pageCount').textContent())));
}
test('100-page PDF indexes five pages, renders five previews, jumps directly and restores evicted marks', async ({ page }) => {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openLarge(page);
  await expect(page.locator('.pdf-page[data-loaded=true]')).toHaveCount(5);
  await previews(page);
  expect(await page.evaluate(() => window.textRequests.slice().sort((a,b) => a-b))).toEqual([1,2,3,4,5]);
  await page.keyboard.press('Control+h');
  await page.keyboard.press('Control+h');
  await expect(page.locator('#annotationCount')).toHaveText('1 mark');
  await page.locator('#pageList').evaluate(e => { e.scrollTop = 70 * (parseFloat(getComputedStyle(e).getPropertyValue('--thumb-row')) + 5); });
  await expect(page.locator('.page-link[data-page="70"]')).toBeVisible();
  await previews(page);
  expect(await page.evaluate(() => window.textRequests.length)).toBe(5);
  await go(page, 80);
  await expect(page.locator('.pdf-page[data-loaded=true]')).toHaveCount(5);
  expect(await page.locator('.pdf-page').count()).toBe(5);
  expect(await page.evaluate(() => window.textRequests.length)).toBeLessThanOrEqual(11);
  await page.keyboard.press('Control+u');
  await page.keyboard.press('Control+u');
  await go(page, 1);
  await expect(page.locator('.current-page .mark.saved.highlight')).toHaveCount(1);
  await go(page, 80);
  await expect(page.locator('.current-page .mark.saved.underline')).toHaveCount(1);
  await page.reload();
  await page.locator('#fileInput').setInputFiles({ name: 'large.pdf', mimeType: 'application/pdf', buffer: fixture });
  await expect(page.locator('#position')).toHaveText('Page 80 of 100');
  await expect(page.locator('.current-page .mark.saved.underline')).toHaveCount(1);
  await go(page, 21);
  await expect(page.locator('#highlightButton')).toBeDisabled();
  await expect(page.locator('.current-page .page-message')).toContainText('no selectable text');
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#position')).toHaveText('Page 20 of 100');
  await go(page, 21);
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#position')).toHaveText('Page 22 of 100');
  await expect(page.locator('#highlightButton')).toBeEnabled();
  expect(errors).toEqual([]);
});
test('turn can be held midway, cancelled and completed with a blank reverse', async ({ page }) => {
  await openLarge(page);
  const handle = page.locator('#turnHandle');
  const box = await handle.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect(page.locator('.turn-sheet')).toHaveCount(1);
  await page.mouse.move(box.x + box.width / 2 - 140, box.y + box.height / 2, { steps: 6 });
  const held = await page.locator('.turn-sheet').getAttribute('data-progress');
  await page.screenshot({ path: 'tests/book-turn.png' });
  expect(await page.locator('.turn-sheet').getAttribute('data-progress')).toBe(held);
  await expect(page.locator('.turn-back')).toBeEmpty();
  await page.mouse.up();
  await expect(page.locator('.turn-sheet')).toHaveCount(0);
  await expect(page.locator('#position')).toHaveText('Page 2 of 100');
  await page.screenshot({ path: 'tests/book-reader.png' });
  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowRight');
  const previousStatus = await page.locator('#status').textContent();
  await page.locator('#viewport').evaluate(e => { e.scrollTop = 25; });
  const previousScroll = await page.locator('#viewport').evaluate(e => e.scrollTop);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect(page.locator('.turn-sheet')).toHaveCount(1);
  await page.mouse.move(box.x + box.width / 2 - 15, box.y + box.height / 2);
  await page.mouse.up();
  await expect(page.locator('.turn-sheet')).toHaveCount(0);
  await expect(page.locator('#position')).toHaveText('Page 2 of 100');
  await expect(page.locator('#status')).toHaveText(previousStatus);
  expect(await page.locator('#viewport').evaluate(e => e.scrollTop)).toBe(previousScroll);
  await page.locator('#previousPage').click();
  await expect(page.locator('#position')).toHaveText('Page 1 of 100');
  await expect(page.locator('.turn-sheet')).toHaveCount(0);
  await expect(page.locator('#previousPage')).toBeDisabled();
});
test('replacing a document during a turn abandons stale rendering', async ({ page }) => {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await openLarge(page);
  await page.locator('#nextPage').click();
  await expect(page.locator('.turn-sheet')).toHaveCount(1);
  await page.locator('#fileInput').setInputFiles('dist/sample.pdf');
  await expect(page.locator('#position')).toHaveText('Page 1 of 3');
  await expect(page.locator('.turn-sheet')).toHaveCount(0);
  await expect(page.locator('.pdf-page[data-loaded=true]')).toHaveCount(3);
  expect(errors).toEqual([]);
});
test('cross-window marks keep their endpoints, and legacy marks migrate without a full scan', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openLarge(page);
  await expect(page.locator('.pdf-page[data-loaded=true]')).toHaveCount(5);
  // Seed the previous release's storage format for the same document fingerprint.
  await page.keyboard.press('Control+h');
  await page.keyboard.press('Control+h');
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find(key => key.startsWith('margin:v2:'));
    localStorage.setItem(key.replace(':v2:', ':v1:'), JSON.stringify({
      index: 0, mode: 'word', marks: [{ start: 0, end: 0, type: 'highlight', color: 'red' }],
    }));
    localStorage.removeItem(key);
  });
  // Replacing in place would save v2 again; reload after clearing storage in pagehide.
  await page.evaluate(() => addEventListener('pagehide', () => {
    for (const key of Object.keys(localStorage)) if (key.startsWith('margin:v2:')) localStorage.removeItem(key);
  }));
  await page.reload();
  await page.locator('#fileInput').setInputFiles({ name: 'large.pdf', mimeType: 'application/pdf', buffer: fixture });
  await expect(page.locator('.current-page .mark.saved')).toHaveCSS('background-color', 'rgb(239, 148, 152)');
  await expect(page.locator('.pdf-page[data-loaded=true]')).toHaveCount(5);
  expect(await page.evaluate(() => window.textRequests.length)).toBe(5);
  await page.keyboard.press('Control+u');
  await go(page, 18);
  await page.keyboard.press('Control+u');
  await go(page, 10);
  // A page between the endpoints is underlined across all of its text.
  expect(await page.evaluate(() => {
    const extent = selector => { const boxes = [...document.querySelectorAll(`.current-page ${selector}`)].map(n => n.getBoundingClientRect()).filter(b => b.width);
      return [Math.min(...boxes.map(b => b.left)), Math.max(...boxes.map(b => b.right))]; };
    const line = extent('.mark.saved.underline'), text = extent('.textLayer span');
    return Math.max(Math.abs(line[0] - text[0]), Math.abs(line[1] - text[1]));
  })).toBeLessThan(4);
  await go(page, 21);
  await page.reload();
  await page.locator('#fileInput').setInputFiles({ name: 'large.pdf', mimeType: 'application/pdf', buffer: fixture });
  await expect(page.locator('#position')).toHaveText('Page 21 of 100');
});
