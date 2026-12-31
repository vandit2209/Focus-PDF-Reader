import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { PDFDocument, StandardFonts, degrees } from 'pdf-lib';
const url = 'http://127.0.0.1:4273';
let long;
test.beforeAll(async () => {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= 30; i++) {
    const page = pdf.addPage([612, 792]);
    page.drawText(`Page ${i} begins here. The needle hides in sen-`, { x: 60, y: 690, font, size: 16 });
    page.drawText(`tence two. ${i === 25 ? 'A unicorn appears.' : 'Nothing else.'}`, { x: 60, y: 668, font, size: 16 });
  }
  pdf.getPage(1).setRotation(degrees(90));
  long = Buffer.from(await pdf.save());
});
async function open(page, file = { name: 'long.pdf', mimeType: 'application/pdf', buffer: long }) {
  await page.addInitScript(() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; });
  await page.goto(url);
  await load(page, file);
}
async function load(page, file) {
  await page.locator('#fileInput').setInputFiles(file);
  await expect(page.locator('#fileInfo')).toContainText('saved locally');
  await expect(page.locator('.pdf-page[data-loaded=true]').first()).toBeVisible();
}
async function saveFile(page, name) {
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#saveButton').click()]);
  expect(download.suggestedFilename()).toBe(name);
  await expect(page.locator('#unsavedDot')).toBeHidden();
  return { name, mimeType: 'application/pdf', buffer: await readFile(await download.path()) };
}
const highlight = async page => { await page.keyboard.press('h'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('h'); };
const go = async (page, n) => { await page.locator('#pageNumber').fill(String(n)); await page.locator('#pageNumber').press('Enter');
  await expect(page.locator('#position')).toContainText(`Page ${n} of`); await expect(page.locator('.turn-sheet')).toHaveCount(0); };
async function annotations(buffer, number) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const pdf = await getDocument({ data: new Uint8Array(buffer), verbosity: 0 }).promise;
  return (await pdf.getPage(number)).getAnnotations();
}

test('marks saved into a PDF reopen in a fresh browser, and can be undone and removed', async ({ page, browser }) => {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await open(page);
  await expect(page.locator('#unsavedDot')).toBeHidden();
  await highlight(page);
  await expect(page.locator('#unsavedDot')).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('u');
  await page.keyboard.press('u');
  await go(page, 20);
  await highlight(page); // Evicts page 1, so saving must lay it out off screen.
  await expect(page.locator('#annotationCount')).toHaveText('3 marks');
  const file = await saveFile(page, 'long (marked).pdf');
  expect((await annotations(file.buffer, 1)).map(a => a.subtype).sort()).toEqual(['Highlight', 'Underline']);
  expect((await annotations(file.buffer, 20)).map(a => a.subtype)).toEqual(['Highlight']);
  // Geometry: the saved quad sits on the words at the top of the page.
  const [mark] = (await annotations(file.buffer, 20));
  expect(mark.rect[0]).toBeGreaterThan(50); expect(mark.rect[0]).toBeLessThan(70);
  expect(mark.rect[1]).toBeGreaterThan(675); expect(mark.rect[3]).toBeLessThan(715);

  const context = await browser.newContext();
  const fresh = await context.newPage();
  fresh.on('pageerror', e => errors.push(e.message));
  await open(fresh, file);
  await expect(fresh.locator('#annotationCount')).toHaveText('3 marks');
  await expect(fresh.locator('#unsavedDot')).toBeHidden();
  await expect(fresh.locator('.visible-page .mark.saved.highlight')).toHaveCount(1);
  // The file's own annotations must not be painted under the editable ones.
  const before = await fresh.locator('.current-page canvas').evaluate(c => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] - d[i + 2] > 40) n++; return n; });
  expect(before).toBe(0);
  await fresh.locator('#undoButton').click();
  await expect(fresh.locator('#annotationCount')).toHaveText('2 marks');
  await fresh.keyboard.press('Control+Shift+z');
  await expect(fresh.locator('#annotationCount')).toHaveText('3 marks');
  // Remove one by clicking it, and save again.
  const box = await fresh.locator('.visible-page .mark.saved.highlight').boundingBox();
  await fresh.mouse.click(box.x + 8, box.y + box.height / 2);
  await expect(fresh.locator('#markMenu')).toBeVisible();
  await fresh.locator('#removeMark').click();
  await expect(fresh.locator('#annotationCount')).toHaveText('2 marks');
  await fresh.keyboard.press('Control+z');
  await expect(fresh.locator('#annotationCount')).toHaveText('3 marks');
  await fresh.keyboard.press('Control+Shift+z');
  const second = await saveFile(fresh, 'long (marked).pdf');
  expect((await annotations(second.buffer, 1)).map(a => a.subtype)).toEqual(['Underline']);
  // Removing here and reopening the same saved file keeps the unsaved removal.
  await fresh.locator('#undoButton').click();
  const left = await fresh.locator('#annotationCount').textContent();
  await fresh.reload();
  await load(fresh, second);
  await expect(fresh.locator('#annotationCount')).toHaveText(left);
  await expect(fresh.locator('#unsavedDot')).toBeVisible();
  await context.close();
  expect(errors).toEqual([]);
});

test('rotated pages save marks on the words', async ({ page }) => {
  await open(page);
  await go(page, 2);
  await highlight(page);
  const file = await saveFile(page, 'long (marked).pdf');
  const [mark] = await annotations(file.buffer, 2);
  expect(mark.rect[0]).toBeGreaterThan(50); expect(mark.rect[0]).toBeLessThan(70);
  expect(mark.rect[1]).toBeGreaterThan(670); expect(mark.rect[3]).toBeLessThan(720);
});

test('saving in place writes through the file handle, and takes in outside changes', async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    const bytes = await (await fetch('/sample.pdf')).arrayBuffer();
    window.disk = new File([bytes], 'mine.pdf', { type: 'application/pdf', lastModified: 1000 });
    window.handle = { kind: 'file', name: 'mine.pdf', getFile: async () => window.disk,
      queryPermission: async () => 'granted', requestPermission: async () => 'granted',
      createWritable: async () => { let data; return { write: async d => { data = d; }, close: async () => {
        window.writes = (window.writes || 0) + 1;
        window.disk = new File([data], 'mine.pdf', { type: 'application/pdf', lastModified: 2000 + window.writes }); } }; } };
    window.showOpenFilePicker = async () => [window.handle];
  });
  await page.locator('#openButton').click();
  await expect(page.locator('#fileName')).toHaveText('mine.pdf');
  await expect(page.locator('#fileInfo')).toHaveText('3 pages · saves to this file');
  await highlight(page);
  await page.keyboard.press('Control+Shift+s');
  await expect(page.locator('#toast')).toContainText('Saved 1 mark in mine.pdf');
  const writes = await page.evaluate(() => window.writes);
  await page.keyboard.press('Control+Shift+s');
  await expect.poll(() => page.evaluate(() => window.writes)).toBe(writes + 1);
  // Reopen what is now on disk: still one editable mark.
  const firstPage = await page.locator('.current-page').elementHandle();
  await page.locator('#openButton').click();
  await page.waitForFunction(node => !node.isConnected, firstPage);
  await expect(page.locator('.current-page[data-loaded=true] .mark.focus').first()).toBeVisible(); // Before that, keys do nothing.
  await expect(page.locator('#fileInfo')).toHaveText('3 pages · saves to this file');
  await expect(page.locator('#annotationCount')).toHaveText('1 mark');
  await expect(page.locator('#unsavedDot')).toBeHidden();
  // Another app saves the file: its version is taken, ours goes back on top.
  await page.evaluate(() => { window.disk = new File([window.disk], 'mine.pdf', { lastModified: 999999 }); });
  await highlight(page);
  await expect(page.locator('#toast')).toContainText('changed on disk', { timeout: 10000 });
  await expect(page.locator('#saveLabel')).toHaveText('Saved', { timeout: 15000 });
  await expect(page.locator('#annotationCount')).toHaveText('2 marks');
});

test('notes and questions attach to the sentence, are reviewed as a list, exported, and survive in the PDF', async ({ page, browser }) => {
  await open(page);
  await page.keyboard.press('n');
  await page.keyboard.press('n');
  await expect(page.locator('#markNote')).toBeFocused();
  await page.locator('#markNote').fill('Remember this opening');
  await page.keyboard.press('Escape');
  await expect(page.locator('.visible-page .note-flag')).toHaveCount(1);
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('q');
  await page.keyboard.press('q');
  await expect(page.locator('#askQuestion')).toBeFocused();
  await page.locator('#askQuestion').fill('Where is the needle?');
  await page.locator('#askClose').click();
  await go(page, 12);
  await page.keyboard.press('q');
  await page.keyboard.press('q');
  await page.locator('#askQuestion').fill('And on page twelve?');
  await page.keyboard.press('Escape');
  await expect(page.locator('#askPanel')).toBeHidden();
  await page.locator('#marksTab').click();
  await expect(page.locator('.mark-entry')).toHaveCount(3);
  await expect(page.locator('.mark-entry').first().locator('.excerpt')).toHaveText('Page 1 begins here.');
  await page.locator('[data-filter=notes]').click();
  await expect(page.locator('.mark-entry')).toHaveCount(1);
  await page.locator('[data-filter=open]').click();
  await expect(page.locator('.mark-entry')).toHaveCount(2);
  await page.locator('#markList .answer-check input').first().click();
  await expect(page.locator('#markList .mark-entry')).toHaveCount(1);
  await page.locator('[data-filter=questions]').click();
  await expect(page.locator('.mark-entry')).toHaveCount(2);
  // An entry returns to its sentence and opens it for editing.
  await page.locator('.mark-entry').first().click();
  await expect(page.locator('#position')).toHaveText('Page 1 of 30');
  await expect(page.locator('#askQuestion')).toHaveValue('Where is the needle?');
  await expect(page.locator('#askAnswered')).toBeChecked();
  await page.screenshot({ path: 'tests/review-desktop.png' });
  const [notes] = await Promise.all([page.waitForEvent('download'), page.locator('#exportButton').click()]);
  const text = await readFile(await notes.path(), 'utf8');
  expect(text).toContain('## Page 1');
  expect(text).toContain('Remember this opening');
  expect(text).toContain('**Question (answered):** Where is the needle?');
  const file = await saveFile(page, 'long (marked).pdf');
  expect((await annotations(file.buffer, 12))[0].contentsObj.str).toBe('Question: And on page twelve?');
  const context = await browser.newContext();
  const fresh = await context.newPage();
  await open(fresh, file);
  await fresh.locator('#marksTab').click();
  await fresh.locator('[data-filter=open]').click();
  await expect(fresh.locator('.mark-entry em')).toHaveText('And on page twelve?');
  await fresh.locator('.remove-entry').click();
  await expect(fresh.locator('#annotationCount')).toHaveText('2 marks');
  await context.close();
});

test('search covers every page, joins hyphenated lines, and steps through exact matches', async ({ page }) => {
  await open(page);
  await page.keyboard.press('ControlOrMeta+f');
  await expect(page.locator('#searchInput')).toBeFocused();
  await page.locator('#searchInput').fill('UNICORN');
  await expect(page.locator('#searchStatus')).toHaveText('1 match');
  await page.keyboard.press('Enter');
  await expect(page.locator('#position')).toHaveText('Page 25 of 30');
  await expect(page.locator('.current-page .mark.search.active')).toBeInViewport();
  await expect(page.locator('#status')).toContainText('unicorn');
  expect(await page.locator('.pdf-page').count()).toBeLessThanOrEqual(5);
  await page.locator('#searchInput').fill('sentence two');
  await expect(page.locator('#searchStatus')).toHaveText('30 matches');
  await expect(page.locator('.search-result')).toHaveCount(30);
  await expect(page.locator('.current-page .mark.search')).toHaveCount(2); // One per line.
  await page.locator('#searchInput').press('Enter');
  await expect(page.locator('#searchStatus')).toHaveText('Match 25 of 30');
  await page.locator('#searchInput').press('Shift+Enter');
  await expect(page.locator('#position')).toHaveText('Page 24 of 30');
  await expect(page.locator('#searchInput')).toBeFocused();
  await page.locator('.search-result').nth(2).click();
  await expect(page.locator('#position')).toHaveText('Page 3 of 30');
  await page.screenshot({ path: 'tests/search-desktop.png' });
  await page.locator('#searchInput').fill('zebra');
  await expect(page.locator('#searchStatus')).toContainText('No matches');
  await page.locator('#searchInput').press('Escape');
  await expect(page.locator('.mark.search')).toHaveCount(0);
  await expect(page.locator('#pagesPanel')).toBeVisible();
});

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3 });
  test('bars are one row each, text fills the width, and swipes turn pages', async ({ page }) => {
    await open(page);
    const height = async selector => (await page.locator(selector).boundingBox()).height;
    expect(await height('.toolbar')).toBeLessThanOrEqual(50);
    expect(await height('.statusbar')).toBeLessThanOrEqual(54);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    for (const id of ['sidebarToggle', 'searchButton', 'saveButton', 'moreButton', 'previousPage', 'nextPage', 'highlightButton', 'underlineButton', 'noteButton', 'undoButton']) {
      const box = await page.locator(`#${id}`).boundingBox();
      expect(box.width, id).toBeGreaterThanOrEqual(40);
      expect(box.x + box.width, id).toBeLessThanOrEqual(390);
    }
    // Text spans most of the screen, inside it on both sides.
    const spans = await page.locator('.current-page .textLayer span').evaluateAll(nodes => nodes.filter(n => n.textContent.trim()).map(n => n.getBoundingClientRect()).map(r => [r.left, r.right]));
    const left = Math.min(...spans.map(s => s[0])), right = Math.max(...spans.map(s => s[1]));
    expect(left).toBeGreaterThanOrEqual(0); expect(right).toBeLessThanOrEqual(390);
    expect(right - left).toBeGreaterThan(320);
    const client = await page.context().newCDPSession(page);
    const swipe = async (x, dx) => {
      await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: 420 }] });
      for (let i = 1; i <= 6; i++) await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + dx * i / 6, y: 422 }] });
      await expect(page.locator('.turn-sheet')).toHaveCount(1);
      await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await expect(page.locator('.turn-sheet')).toHaveCount(0);
    };
    await swipe(320, -220);
    await expect(page.locator('#position')).toHaveText('Page 2 of 30');
    await swipe(60, 220);
    await expect(page.locator('#position')).toHaveText('Page 1 of 30');
    await page.screenshot({ path: 'tests/phone-reading.png' });
    // Marking guidance and colors float above the bar without moving the page.
    const before = await height('#viewport');
    await page.locator('#highlightButton').tap();
    await expect(page.locator('#status')).toBeVisible();
    await page.locator('[data-color=red]').tap();
    expect(await height('#viewport')).toBe(before);
    await page.screenshot({ path: 'tests/phone-marking.png' });
    await page.locator('#undoButton').tap();
    await expect(page.locator('.mark.preview')).toHaveCount(0);
    await page.locator('#noteButton').tap();
    await expect(page.locator('#status')).toHaveText('Tap the last word, then ✎ again');
    await page.locator('#noteButton').tap();
    await page.locator('#markNote').fill('From my phone');
    const menu = await page.locator('#markMenu').boundingBox();
    expect(menu.x).toBeGreaterThanOrEqual(0); expect(menu.x + menu.width).toBeLessThanOrEqual(390);
    await page.screenshot({ path: 'tests/phone-note.png' });
    await page.locator('#closeMarkMenu').tap();
    await page.locator('#moreButton').tap();
    await expect(page.locator('#recentsButton')).toBeVisible();
    await page.screenshot({ path: 'tests/phone-more.png' });
    await page.locator('#fitMode').selectOption('width');
    await page.locator('#moreButton').tap();
    await page.locator('#searchButton').tap();
    await page.locator('#searchInput').fill('unicorn');
    await page.locator('.search-result').tap();
    await expect(page.locator('#documentSidebar')).not.toBeVisible();
    await expect(page.locator('#position')).toHaveText('Page 25 of 30');
  });
});
