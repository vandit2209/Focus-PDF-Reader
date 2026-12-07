import { test, expect } from '@playwright/test';
import { PDFDocument, StandardFonts } from 'pdf-lib';
let fixture;
test.beforeAll(async () => {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= 9; i++) {
    const sheet = pdf.addPage(i % 2 ? [612, 792] : [650, 800]);
    sheet.drawText(`Page ${i}. Read this sentence. Keep this thought.`, { x: 50, y: 650, font, size: 16 });
  }
  fixture = Buffer.from(await pdf.save());
});
// On phones the occasional controls live in a sheet.
async function inMore(page, action) {
  const more = page.locator('#moreButton'), sheet = await more.isVisible();
  if (sheet) await more.click();
  await action();
  if (sheet) await more.click();
}
async function open(page, reduced = true) {
  if (reduced) await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('http://127.0.0.1:4273');
  await page.locator('#fileInput').setInputFiles({ name: 'spreads.pdf', mimeType: 'application/pdf', buffer: fixture });
  await expect(page.locator('#fileInfo')).toContainText('saved locally');
  await inMore(page, () => page.locator('#bookLayout').selectOption('spread'));
  await expect(page.locator('.visible-page[data-loaded=true]')).toHaveCount(2);
}
async function focused(page, number) {
  await expect(page.locator('#position')).toHaveText(`Page ${number} of 9`);
  await expect(page.locator('.turn-sheet')).toHaveCount(0);
  await expect(page.locator('.current-page')).toHaveAttribute('data-page', String(number - 1));
}
async function jump(page, number) {
  await page.locator('#pageNumber').fill(String(number));
  await page.locator('#pageNumber').press('Enter');
  await focused(page, number);
}
async function spread(page, left, right) {
  await expect(page.locator('.visible-page.left-page')).toHaveAttribute('data-page', String(left - 1));
  if (right) await expect(page.locator('.visible-page.right-page')).toHaveAttribute('data-page', String(right - 1));
  else await expect(page.locator('.visible-page.right-page')).toHaveCount(0);
}
// Previews stay bounded by the sidebar height, however long the document is.
async function previews(page) {
  const count = await page.locator('#pageList').evaluate(e => Math.max(5, Math.ceil(e.clientHeight / (parseFloat(getComputedStyle(e).getPropertyValue('--thumb-row')) + 5)) + 1));
  expect(count).toBeLessThan(10);
  await expect(page.locator('.page-link[data-rendered=true]')).toHaveCount(Math.min(count, Number(await page.locator('#pageCount').textContent())));
}
test('spread navigation, odd final page and distant jumps keep a five-page cache', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await open(page);
  await spread(page, 1, 2);
  await expect(page.locator('#previousPage')).toBeDisabled();
  await page.locator('#nextPage').click();
  await focused(page, 3);
  await spread(page, 3, 4);
  await page.keyboard.press('PageDown');
  await focused(page, 5);
  await spread(page, 5, 6);
  await jump(page, 8);
  await spread(page, 7, 8);
  await page.locator('#nextPage').click();
  await focused(page, 9);
  await spread(page, 9, null);
  await expect(page.locator('#nextPage')).toBeDisabled();
  await page.keyboard.press('PageUp');
  await focused(page, 7);
  await jump(page, 1);
  await expect(page.locator('.pdf-page[data-loaded=true]')).toHaveCount(5);
  await previews(page);
  expect(await page.locator('.pdf-page').count()).toBeLessThanOrEqual(5);
  expect(errors).toEqual([]);
});
test('focus crosses between facing pages without turning and preserves marks after a layout switch', async ({ page }) => {
  await open(page, false);
  // Jumping to the facing page changes focus only, even with animation enabled.
  await page.evaluate(() => {
    window.turnCount = 0;
    new MutationObserver(records => {
      for (const record of records) for (const node of record.addedNodes)
        if (node.nodeType === 1 && node.matches('.turn-sheet')) window.turnCount++;
    }).observe(document.querySelector('#pages'), { childList: true });
  });
  await jump(page, 2);
  await page.keyboard.press('ArrowLeft');
  await focused(page, 1);
  await page.keyboard.press('ArrowRight');
  await focused(page, 2);
  expect(await page.evaluate(() => window.turnCount)).toBe(0);
  await page.keyboard.press('Control+h');
  await page.keyboard.press('Control+h');
  await expect(page.locator('.current-page .mark.saved')).toHaveCount(1);
  await page.locator('#bookLayout').selectOption('single');
  await expect(page.locator('.visible-page')).toHaveCount(1);
  await expect(page.locator('.visible-page')).toHaveAttribute('data-page', '1');
  await expect(page.locator('.current-page .mark.saved')).toHaveCount(1);
  await page.locator('#bookLayout').selectOption('spread');
  await spread(page, 1, 2);
  await page.reload();
  await page.locator('#fileInput').setInputFiles({ name: 'spreads.pdf', mimeType: 'application/pdf', buffer: fixture });
  await focused(page, 2);
  await expect(page.locator('#bookLayout')).toHaveValue('spread');
  await expect(page.locator('.visible-page[data-loaded=true]')).toHaveCount(2);
  await spread(page, 1, 2);
  await expect(page.locator('.current-page .mark.saved')).toHaveCount(1);
});
test('both-side layout fits on a narrow screen and retains zoom', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  const bounds = await page.locator('#pages').boundingBox();
  const viewport = await page.locator('#viewport').boundingBox();
  expect(bounds.width).toBeLessThanOrEqual(viewport.width);
  const left = await page.locator('.visible-page.left-page').boundingBox();
  const right = await page.locator('.visible-page.right-page').boundingBox();
  expect(left.x + left.width).toBeLessThanOrEqual(right.x + 1);
  await inMore(page, () => page.locator('#zoomIn').click());
  expect((await page.locator('#pages').boundingBox()).width).toBeGreaterThan(bounds.width);
  await inMore(page, () => page.locator('#zoomLabel').click());
  expect((await page.locator('#pages').boundingBox()).width).toBeCloseTo(bounds.width, 0);
});
test('paper edges drag in both directions, cancel safely and keep the underlying spread correct', async ({ page }) => {
  await open(page, false);
  const bounds = await page.locator('#pages').boundingBox();
  const y = bounds.y + 60;
  await page.mouse.move(bounds.x + bounds.width - 5, y);
  await page.mouse.down();
  await expect(page.locator('.turn-sheet')).toHaveCount(1);
  await page.mouse.move(bounds.x + bounds.width - 200, y + 30, { steps: 4 });
  await spread(page, 1, 4);
  await page.mouse.up();
  await focused(page, 3);
  await spread(page, 3, 4);
  const backBounds = await page.locator('#pages').boundingBox();
  await page.mouse.move(backBounds.x + 5, backBounds.y + 60);
  await page.mouse.down();
  await expect(page.locator('.turn-sheet')).toHaveCount(1);
  await page.mouse.move(backBounds.x + 200, backBounds.y + 80, { steps: 4 });
  await spread(page, 1, 4);
  await page.mouse.up();
  await focused(page, 1);
  await spread(page, 1, 2);
  const currentBounds = await page.locator('#pages').boundingBox();
  await page.mouse.move(currentBounds.x + currentBounds.width - 5, currentBounds.y + 60);
  await page.mouse.down();
  await expect(page.locator('.turn-sheet')).toHaveCount(1);
  await page.mouse.move(currentBounds.x + currentBounds.width - 20, currentBounds.y + 65);
  await page.mouse.up();
  await focused(page, 1);
  await spread(page, 1, 2);
});

test.describe('touch paper edges', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  test('touch cancellation keeps the page, and forward/backward swipes turn spreads', async ({ page }) => {
    await open(page, false);
    const client = await page.context().newCDPSession(page);
    const touch = (type, x = 0, y = 0) => client.send('Input.dispatchTouchEvent', {
      type, touchPoints: ['touchEnd', 'touchCancel'].includes(type) ? [] : [{ x, y }],
    });
    await expect(page.locator('.page-turn-edge.next')).toHaveCSS('touch-action', 'none');
    let bounds = await page.locator('#pages').boundingBox();
    let x = bounds.x + bounds.width - 5, y = bounds.y + 50;
    await touch('touchStart', x, y);
    await expect(page.locator('.turn-sheet')).toHaveCount(1);
    await touch('touchMove', x - 95, y + 15);
    await touch('touchCancel');
    await focused(page, 1);
    await spread(page, 1, 2);
    await touch('touchStart', x, y);
    await expect(page.locator('.turn-sheet')).toHaveCount(1);
    await touch('touchMove', x - 95, y + 15);
    await touch('touchEnd');
    await focused(page, 3);
    bounds = await page.locator('#pages').boundingBox();
    x = bounds.x + 5; y = bounds.y + 50;
    await touch('touchStart', x, y);
    await expect(page.locator('.turn-sheet')).toHaveCount(1);
    await touch('touchMove', x + 95, y + 15);
    await touch('touchEnd');
    await focused(page, 1);
    await spread(page, 1, 2);
  });
});
