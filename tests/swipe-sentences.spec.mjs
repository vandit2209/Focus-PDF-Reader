import { test, expect } from '@playwright/test';
import { PDFDocument, StandardFonts } from 'pdf-lib';
test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 500 } });
let fixture;
test.beforeAll(async () => {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= 3; i++) {
    const sheet = pdf.addPage([612, 1400]);
    for (let n = 1; n <= 20; n++) sheet.drawText(`Page${i}item${n} is a sentence of its own.`, { x: 50, y: 1350 - n * 60, font, size: 16 });
  }
  // One sentence much taller than the screen.
  const tall = pdf.addPage([612, 1400]);
  for (let n = 1; n <= 40; n++) tall.drawText(`${n === 1 ? 'Tall' : 'and'} line ${n} goes on${n === 40 ? '.' : ''}`, { x: 50, y: 1360 - n * 32, font, size: 16 });
  fixture = Buffer.from(await pdf.save());
});
async function setup(page, mode = 'sentence') {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('http://127.0.0.1:4273');
  await page.locator('#fileInput').setInputFiles({ name: 'swipe.pdf', mimeType: 'application/pdf', buffer: fixture });
  await expect(page.locator('#fileInfo')).toContainText('saved locally');
  await page.locator('#moreButton').click();
  await page.locator(`#${mode}Mode`).click();
  await page.locator('#moreButton').click();
  const client = await page.context().newCDPSession(page);
  const send = (type, points) => client.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  return {
    send,
    swipe: async (dx, dy, x = 200, y = 300) => {
      await send('touchStart', [[x, y]]);
      for (let i = 1; i <= 8; i++) await send('touchMove', [[x + dx * i / 8, y + dy * i / 8]]);
      await send('touchEnd', []);
    },
  };
}
const word = (page, text) => expect(page.locator('#status')).toContainText(text);
const scrolled = page => page.locator('#viewport').evaluate(v => v.scrollTop);
const onPage = (page, n) => expect(page.locator('#position')).toHaveText(`Page ${n} of 4`);

test('swiping up and down moves one sentence, follows it, and crosses pages', async ({ page }) => {
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  const { swipe } = await setup(page);
  await word(page, 'Page1item1 ');
  await swipe(0, -120); await word(page, 'Page1item2 ');
  await swipe(20, -250); await word(page, 'Page1item3 ');
  // Going back focuses the last word of the earlier sentence, as the arrow keys do.
  await swipe(0, 120); await word(page, 'own.');
  await swipe(0, -15); await word(page, 'own.');
  for (let n = 3; n <= 20; n++) { await swipe(0, -100); await word(page, `Page1item${n} `); }
  expect(await scrolled(page)).toBeGreaterThan(100);
  await swipe(0, -100); await onPage(page, 2); await word(page, 'Page2item1 ');
  await swipe(0, 100); await onPage(page, 1); await word(page, 'own.');
  await swipe(0, -100); await onPage(page, 2); await word(page, 'Page2item1 ');
  expect(errors).toEqual([]);
});
test('horizontal swipes still turn pages, and a pinch moves nothing', async ({ page }) => {
  const { swipe, send } = await setup(page);
  await swipe(-200, 10); await onPage(page, 2);
  await expect(page.locator('.turn-sheet')).toHaveCount(0);
  await word(page, 'Page2item1 ');
  await send('touchStart', [[200, 250]]);
  await send('touchStart', [[200, 250], [200, 300]]);
  for (let i = 1; i <= 6; i++) await send('touchMove', [[200, 250 - i * 12], [200, 300 + i * 12]]);
  await send('touchEnd', []);
  await word(page, 'Page2item1 ');
});
test('page edges: vertical swipes move sentences, a tap turns the page', async ({ page }) => {
  const { swipe } = await setup(page);
  await page.locator('#moreButton').click();
  await page.locator('#fitMode').selectOption('width');
  await page.locator('#moreButton').click();
  const box = await page.locator('.page-turn-edge.next').boundingBox();
  const x = Math.min(385, box.x + 10);
  expect(x).toBeGreaterThan(box.x);
  await swipe(0, -120, x); await word(page, 'Page1item2 '); await onPage(page, 1);
  await page.touchscreen.tap(x, 300); await onPage(page, 2);
});
test('word mode keeps ordinary scrolling', async ({ page }) => {
  const { swipe } = await setup(page, 'word');
  const before = await page.locator('#status').textContent();
  await swipe(0, -200);
  await expect.poll(() => scrolled(page)).toBeGreaterThan(50);
  expect(await page.locator('#status').textContent()).toBe(before);
});
test('a sentence taller than the screen is scrolled to its end first', async ({ page }) => {
  const { swipe } = await setup(page);
  await page.locator('#pageNumber').fill('4');
  await page.locator('#pageNumber').press('Enter');
  await onPage(page, 4); await word(page, 'Tall');
  const start = await scrolled(page);
  await swipe(0, -100);
  expect(await scrolled(page)).toBeGreaterThan(start + 50);
  await word(page, 'Tall');
  // Back to its beginning, and only then to the sentence before it.
  await swipe(0, 100);
  await word(page, 'Tall'); await onPage(page, 4);
  expect(await scrolled(page)).toBeLessThanOrEqual(start + 1);
  await swipe(0, 100);
  await onPage(page, 3); await word(page, 'own.');
  await swipe(0, -100); await onPage(page, 4); await word(page, 'Tall');
});
