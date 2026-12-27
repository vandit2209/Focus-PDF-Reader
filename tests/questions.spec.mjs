import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { PDFDocument, StandardFonts } from 'pdf-lib';
const url = 'http://127.0.0.1:4273';
let fixture, edgeToEdge;
test.beforeAll(async () => {
  const make = async draw => { const pdf = await PDFDocument.create(); const font = await pdf.embedFont(StandardFonts.TimesRoman);
    draw((lines, x, top, size = 11, width = 0) => { const page = pdf.addPage ? pdf.getPage(pdf.getPageCount() - 1) : null;
      lines.forEach((line, i) => page.drawText(line, { x, y: top - i * size * 1.25, font, size, maxWidth: width || undefined })); }, () => pdf.addPage([612, 792]));
    return Buffer.from(await pdf.save()); };
  const narrow = ['Offline learning promises to learn effective policies from static data. In', 'this paper, we propose a conservative method, which addresses these', 'limits by learning a lower bound on the true value. We then show more', 'results across many domains and settings with this approach.'];
  const wide = Array.from({ length: 12 }, (_, i) => `Line ${i + 1} of much wider body text that stretches well past the abstract toward both margins of the page.`);
  fixture = await make((text, page) => { page(); text(narrow, 150, 700); text(wide, 60, 560); page(); text(wide, 60, 700); });
  const full = Array.from({ length: 40 }, (_, i) => `Row ${i + 1} starts here and fills the sheet from its left edge to its right edge leaving no margin at all. New`);
  edgeToEdge = await make((text, page) => { page(); text(full, 3, 775, 14.85); });
});
async function open(page, buffer = fixture, name = 'questions.pdf') {
  await page.addInitScript(() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; });
  await page.goto(url);
  await load(page, { name, mimeType: 'application/pdf', buffer });
}
async function load(page, file) {
  await page.locator('#fileInput').setInputFiles(file);
  await expect(page.locator('#fileInfo')).toContainText('saved locally');
  await expect(page.locator('.current-page[data-loaded=true]')).toBeVisible();
}
const picture = (page, color = '#3366cc', w = 1600, h = 900) => page.evaluate(async ([color, w, h]) => {
  const c = Object.assign(document.createElement('canvas'), { width: w, height: h }), x = c.getContext('2d');
  x.fillStyle = color; x.fillRect(0, 0, w, h); x.fillStyle = '#fff'; x.font = '120px sans-serif'; x.fillText('answer', 100, 300);
  const blob = await new Promise(r => c.toBlob(r, 'image/png')); return [...new Uint8Array(await blob.arrayBuffer())]; }, [color, w, h]);
async function focusWord(page, text) {
  // Click on one word of the text layer, wherever its line is.
  const point = await page.evaluate(text => {
    for (const span of document.querySelectorAll('.current-page .textLayer span')) {
      const at = span.firstChild?.nodeType === 3 ? span.textContent.indexOf(text) : -1;
      if (at < 0) continue;
      const r = document.createRange(); r.setStart(span.firstChild, at); r.setEnd(span.firstChild, at + text.length);
      const b = r.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    } }, text);
  await page.mouse.click(point.x, point.y);
}
/** Distances from the badge to its own sentence and whether it touches any word. */
const badge = page => page.evaluate(() => {
  const flag = document.querySelector('.current-page .note-flag'), f = flag.getBoundingClientRect();
  const hit = (a, b) => a.left < b.right - .5 && b.left < a.right - .5 && a.top < b.bottom - .5 && b.top < a.bottom - .5;
  const own = [...document.querySelectorAll(`.current-page .mark.saved[data-mark="${flag.dataset.mark}"]`)].map(n => n.getBoundingClientRect());
  const words = [...document.querySelectorAll('.current-page .textLayer span')].flatMap(s => { if (!s.textContent.trim() || s.firstChild?.nodeType !== 3) return []; const r = document.createRange(); r.selectNodeContents(s); return [...r.getClientRects()]; });
  const leaf = document.querySelector('.current-page').getBoundingClientRect();
  return { side: ['right', 'left', 'tab'].find(c => flag.classList.contains(c)), text: flag.textContent,
    gap: Math.min(...own.map(o => Math.hypot(Math.max(o.left - f.right, f.left - o.right, 0), Math.max(o.top - f.bottom, f.top - o.bottom, 0)))),
    covers: words.some(w => hit(f, w)), inside: f.left >= leaf.left - 1 && f.right <= leaf.right + 1 };
});

test('the badge sits against its own sentence, which is bracketed and distinct', async ({ page }) => {
  await open(page);
  await focusWord(page, 'conservative');
  await page.keyboard.press('q');
  await page.keyboard.press('q');
  await page.locator('#askQuestion').fill('How conservative?');
  const placed = await badge(page);
  expect(placed).toMatchObject({ text: 'Q1', covers: false, inside: true });
  expect(placed.gap).toBeLessThan(14);
  await expect(page.locator('#askExcerpt')).toContainText('In this paper, we propose a conservative method');
  await expect(page.locator('#askExcerpt')).not.toContainText('We then show');
  await expect(page.locator('.current-page .mark.saved').first()).toHaveCSS('background-color', 'rgb(197, 170, 242)');
  // One line under each of its three text lines, plus a bracket at each end.
  await expect(page.locator('.current-page .mark.ask')).toHaveCount(5);
  await expect(page.locator('.current-page .mark.saved.emphasis')).toHaveCount(3);
  await page.screenshot({ path: 'tests/question-panel.png' });
  await page.locator('#askClose').click();
  await expect(page.locator('.emphasis')).toHaveCount(0);
  await page.locator('.note-flag').hover();
  await expect(page.locator('.current-page .mark.saved.emphasis')).toHaveCount(3);
  await page.screenshot({ path: 'tests/question-hover.png' });
  await page.locator('.note-flag').click();
  await expect(page.locator('#askQuestion')).toHaveValue('How conservative?');
  for (const fit of ['width', 'page']) {
    await page.locator('#fitMode').selectOption(fit);
    await page.waitForTimeout(300);
    const again = await badge(page);
    expect(again.covers).toBe(false);
    expect(again.gap).toBeLessThan(18);
  }
  // Clicking the sentence itself also opens it.
  await page.locator('#askClose').click();
  await focusWord(page, 'limits');
  await expect(page.locator('#askPanel')).toBeVisible();
});

test('with no margin on either side the badge becomes a tab on the sentence', async ({ page }) => {
  await open(page, edgeToEdge, 'edges.pdf');
  await focusWord(page, '12 starts');
  await page.keyboard.press('q');
  await page.keyboard.press('q');
  await page.locator('#askQuestion').fill('Where does it fit?');
  await page.screenshot({ path: 'tests/question-tab.png' });
  const placed = await badge(page);
  expect(placed.inside).toBe(true);
  expect(placed.gap).toBeLessThan(3);
  expect(placed.side).toBe('tab');
  await page.locator('#askClose').click();
  await page.locator('.note-flag').click();
  await expect(page.locator('#askPanel')).toBeVisible();
});

test('answers take text and images by file, paste and drop; undo, reload and the PDF all keep them', async ({ page, browser }) => {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await open(page);
  await focusWord(page, 'conservative');
  await page.keyboard.press('q');
  await page.keyboard.press('q');
  await page.locator('#askQuestion').fill('Why?');
  await page.locator('#askAnswer').fill('Because of <b>overestimation</b>.\nSecond line.');
  const bytes = await picture(page);
  await page.locator('#imageInput').setInputFiles({ name: 'chart.png', mimeType: 'image/png', buffer: Buffer.from(bytes) });
  await expect(page.locator('.answer-thumb')).toHaveCount(1);
  for (const kind of ['paste', 'drop']) await page.evaluate(async ([kind, bytes]) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array(bytes)], `${kind}.png`, { type: 'image/png' }));
    if (kind === 'paste') document.querySelector('#askAnswer').dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }));
    else document.querySelector('#askPanel').dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }));
    await new Promise(r => setTimeout(r, 600));
  }, [kind, await picture(page, kind === 'paste' ? '#cc3333' : '#228844', 300, 700)]);
  await expect(page.locator('.answer-thumb')).toHaveCount(3);
  await expect(page.locator('#fileName')).toHaveText('questions.pdf'); // The dropped image did not replace the document.
  await page.locator('.remove-thumb').nth(1).click();
  await expect(page.locator('.answer-thumb')).toHaveCount(2);
  await page.locator('#viewport').focus();
  await page.keyboard.press('Control+z');
  await expect(page.locator('.answer-thumb')).toHaveCount(3);
  await page.keyboard.press('Control+Shift+z');
  await expect(page.locator('.answer-thumb')).toHaveCount(2);
  await page.locator('#marksTab').click();
  await expect(page.locator('.entry-answer')).toContainText('2 images');
  await page.reload();
  await load(page, { name: 'questions.pdf', mimeType: 'application/pdf', buffer: fixture });
  await page.locator('.note-flag').click();
  await expect(page.locator('#askAnswer')).toHaveValue('Because of <b>overestimation</b>.\nSecond line.');
  await expect(page.locator('.thumb-image img')).toHaveCount(2);
  const [notes] = await Promise.all([page.waitForEvent('download'), page.locator('#marksTab').click().then(() => page.locator('#exportButton').click())]);
  expect(notes.suggestedFilename()).toMatch(/\.html$/);
  const html = await readFile(await notes.path(), 'utf8');
  expect(html.match(/<img src="data:image\/png/g)).toHaveLength(2);
  expect(html).toContain('&lt;b&gt;overestimation');
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#saveButton').click()]);
  const file = { name: 'saved.pdf', mimeType: 'application/pdf', buffer: await readFile(await download.path()) };
  const context = await browser.newContext();
  const fresh = await context.newPage();
  fresh.on('pageerror', e => errors.push(e.message));
  await fresh.goto(url);
  await load(fresh, file);
  await fresh.locator('.note-flag').click();
  await expect(fresh.locator('#askAnswer')).toHaveValue(/overestimation/);
  await expect(fresh.locator('.thumb-image img')).toHaveCount(2);
  expect(await fresh.locator('#answerViewer img').evaluate(async i => { await i.decode(); return [i.naturalWidth, i.naturalHeight]; })).toEqual([1600, 900]);
  // Still undoable after reopening.
  await fresh.locator('#askRemove').click();
  await expect(fresh.locator('#annotationCount')).toHaveText('0 marks');
  await expect(fresh.locator('#askPanel')).toBeHidden();
  await fresh.keyboard.press('Control+z');
  await expect(fresh.locator('#annotationCount')).toHaveText('1 mark');
  await context.close();
  expect(errors).toEqual([]);
});

test('images zoom about the cursor, drag to move, and open full screen; the panel resizes', async ({ page }) => {
  await open(page);
  await focusWord(page, 'conservative');
  await page.keyboard.press('q');
  await page.keyboard.press('q');
  await page.locator('#imageInput').setInputFiles([
    { name: 'one.png', mimeType: 'image/png', buffer: Buffer.from(await picture(page)) },
    { name: 'two.png', mimeType: 'image/png', buffer: Buffer.from(await picture(page, '#772299', 500, 1500)) }]);
  await expect(page.locator('.answer-thumb')).toHaveCount(2);
  const viewer = page.locator('#answerViewer'), img = viewer.locator('img');
  const scale = async () => Number(await viewer.getAttribute('data-scale'));
  const box = await viewer.boundingBox(), fitted = await scale();
  expect((await img.boundingBox()).width).toBeLessThanOrEqual(box.width + 1);
  await page.mouse.move(box.x + box.width * .4, box.y + box.height * .5);
  const under = async () => { const b = await img.boundingBox(); return (box.x + box.width * .4 - b.x) / b.width; };
  const before = await under();
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -120);
  expect(await scale()).toBeGreaterThan(fitted * 2);
  expect(Math.abs(await under() - before)).toBeLessThan(.02);
  const start = await img.boundingBox();
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * .4 - 60, box.y + box.height * .5 - 20, { steps: 4 });
  await page.mouse.up();
  const moved = await img.boundingBox();
  expect(Math.round(moved.x - start.x)).toBe(-60);
  await expect(page.locator('.turn-sheet')).toHaveCount(0);
  await page.locator('#viewerZoom').click();
  expect(await scale()).toBeCloseTo(fitted, 3);
  // Resizing gives the image more room, and the page gives way.
  const pageWidth = (await page.locator('#viewport').boundingBox()).width, panelWidth = (await page.locator('#askPanel').boundingBox()).width;
  const bar = await page.locator('#askResize').boundingBox();
  await page.mouse.move(bar.x + 3, bar.y + 200); await page.mouse.down();
  await page.mouse.move(bar.x - 197, bar.y + 200, { steps: 5 }); await page.mouse.up();
  expect((await page.locator('#askPanel').boundingBox()).width).toBeCloseTo(panelWidth + 200, 0);
  expect((await page.locator('#viewport').boundingBox()).width).toBeCloseTo(pageWidth - 200, 0);
  expect(await scale()).toBeGreaterThan(fitted);
  const leaf = await page.locator('.current-page').boundingBox(), view = await page.locator('#viewport').boundingBox();
  expect(leaf.x + leaf.width).toBeLessThanOrEqual(view.x + view.width + 1);
  await page.screenshot({ path: 'tests/question-image.png' });
  await page.locator('#viewerLarge').click();
  const large = page.locator('#largeViewer');
  await expect(page.locator('#largeTitle')).toContainText('1 of 2');
  expect((await large.boundingBox()).width).toBeGreaterThan(1400);
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#largeTitle')).toContainText('2 of 2 · two.png');
  await page.locator('#largeIn').click(); await page.locator('#largeIn').click(); await page.locator('#largeIn').click();
  const b = await large.boundingBox(), from = await large.locator('img').boundingBox();
  await page.mouse.move(b.x + 700, b.y + 400); await page.mouse.down(); await page.mouse.move(b.x + 700, b.y + 300, { steps: 4 }); await page.mouse.up();
  expect(Math.round((await large.locator('img').boundingBox()).y - from.y)).toBe(-100);
  await page.screenshot({ path: 'tests/question-fullscreen.png' });
  await page.keyboard.press('Escape');
  await expect(page.locator('#imageDialog')).toBeHidden();
  await expect(page.locator('#askPanel')).toBeVisible();
});

test('the panel steps between questions, and reading continues beside it', async ({ page }) => {
  await open(page);
  await focusWord(page, 'conservative');
  await page.keyboard.press('q');
  await page.keyboard.press('q');
  await page.locator('#askQuestion').fill('First?');
  await page.locator('#viewport').focus();
  await page.keyboard.press('PageDown');
  await expect(page.locator('#position')).toHaveText('Page 2 of 2');
  await expect(page.locator('.turn-sheet')).toHaveCount(0);
  await expect(page.locator('#askPanel')).toBeVisible();
  await page.keyboard.press('q');
  await page.keyboard.press('q');
  await page.locator('#askQuestion').fill('Second?');
  await expect(page.locator('#askWhere')).toHaveText('Page 2 · 2 of 2');
  await page.locator('#askPrevious').click();
  await expect(page.locator('#askQuestion')).toHaveValue('First?');
  await expect(page.locator('#position')).toHaveText('Page 1 of 2');
  await page.locator('#askNext').click();
  await expect(page.locator('#askQuestion')).toHaveValue('Second?');
});

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  test('badge stays on screen and the panel fills the reading area', async ({ page }) => {
    await open(page);
    const box = await page.locator('.current-page .textLayer span').filter({ hasText: 'this paper' }).first().boundingBox();
    await page.touchscreen.tap(box.x + 60, box.y + box.height / 2);
    await page.locator('#noteButton').tap(); await page.locator('#noteButton').tap();
    await page.locator('#questionToggle').tap();
    await page.locator('#askQuestion').fill('On a phone?');
    const panel = await page.locator('#askPanel').boundingBox();
    expect(panel.width).toBe(390);
    await page.screenshot({ path: 'tests/question-phone-panel.png' });
    await page.locator('#askClose').tap();
    await page.waitForTimeout(300);
    const flag = await page.locator('.note-flag').boundingBox();
    expect(flag.x).toBeGreaterThanOrEqual(0);
    expect(flag.x + flag.width).toBeLessThanOrEqual(390);
    expect((await badge(page)).covers).toBe(false);
    await page.screenshot({ path: 'tests/question-phone.png' });
  });
});
test('a question can start and end anywhere, like a highlight', async ({ page }) => {
  await open(page);
  await focusWord(page, 'promises');
  await page.keyboard.press('q');
  await expect(page.locator('#status')).toContainText('Question preview · move to the end, then Q to finish');
  await expect(page.locator('#askPanel')).toBeHidden();
  const preview = page.locator('.mark.preview');
  await expect(preview.first()).toHaveCSS('background-color', 'rgb(197, 170, 242)');
  for (let i = 0; i < 14; i++) await page.keyboard.press('ArrowRight');
  expect(await preview.count()).toBeGreaterThan(1); // More than one line.
  await page.screenshot({ path: 'tests/question-range.png' });
  await page.keyboard.press('q');
  await expect(page.locator('#askQuestion')).toBeFocused();
  await expect(preview).toHaveCount(0);
  await expect(page.locator('#askExcerpt')).toHaveText('promises to learn effective policies from static data. In this paper, we propose a conservative');
  await page.locator('#askQuestion').fill('How do these fit together?');
  await page.locator('#askClose').click();
  // Pressing Q on it opens it again; Escape cancels one that was only started.
  await page.keyboard.press('q');
  await expect(page.locator('#askQuestion')).toHaveValue('How do these fit together?');
  await page.locator('#askClose').click();
  await focusWord(page, 'domains');
  await page.keyboard.press('q');
  await page.keyboard.press('Escape');
  await expect(preview).toHaveCount(0);
  // Backwards, and from a highlight that was already there.
  await page.keyboard.press('h'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('h');
  await page.keyboard.press('q'); await page.keyboard.press('q');
  await expect(page.locator('#askExcerpt')).toHaveText('domains and');
  await page.locator('#askClose').click();
  await expect(page.locator('.current-page .note-flag')).toHaveCount(2);
  // The old Control shortcuts are gone.
  await page.keyboard.press('Control+h'); await page.keyboard.press('Control+u');
  await expect(preview).toHaveCount(0);
  await page.keyboard.press('s');
  await expect(page.locator('#sentenceMode')).toHaveAttribute('aria-pressed', 'true');
});
test('a note can start and end anywhere, by key or button', async ({ page }) => {
  await open(page);
  await focusWord(page, 'promises');
  await page.keyboard.press('n');
  await expect(page.locator('#status')).toContainText('Note preview · move to the end, then N to finish');
  await expect(page.locator('#noteButton')).toHaveClass(/active/);
  await expect(page.locator('#markMenu')).toBeHidden();
  for (let i = 0; i < 14; i++) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('n');
  await expect(page.locator('#markNote')).toBeFocused();
  await page.locator('#markNote').fill('Two lines');
  await page.screenshot({ path: 'tests/note-range.png' });
  await page.keyboard.press('Escape');
  await expect(page.locator('.mark.preview')).toHaveCount(0);
  await page.locator('#marksTab').click();
  await expect(page.locator('.mark-entry .excerpt')).toHaveText('promises to learn effective policies from static data. In this paper, we propose a conservative');
  // Pressing N on it opens it again.
  await page.locator('#viewport').focus();
  await page.keyboard.press('n');
  await expect(page.locator('#markNote')).toHaveValue('Two lines');
  await page.keyboard.press('Escape');
  // Twice in one place, with the button: the whole sentence. Escape cancels a start.
  await focusWord(page, 'domains');
  await page.keyboard.press('n'); await page.keyboard.press('Escape');
  await expect(page.locator('.mark.preview')).toHaveCount(0);
  await page.locator('#noteButton').click(); await page.locator('#noteButton').click();
  await page.locator('#markNote').fill('Whole sentence');
  await page.keyboard.press('Escape');
  await expect(page.locator('.mark-entry .excerpt').nth(1)).toHaveText('We then show more results across many domains and settings with this approach.');
  // A started note can still become a question, and a highlight can be given a note.
  await focusWord(page, 'Line 3');
  await page.keyboard.press('n'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('q');
  await expect(page.locator('#askQuestion')).toBeFocused();
  await page.locator('#askClose').click();
  await focusWord(page, 'Line 9');
  await page.keyboard.press('h'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('h');
  await page.keyboard.press('n'); await page.keyboard.press('n');
  await page.locator('#markNote').fill('On a highlight');
  await page.keyboard.press('Escape');
  await expect(page.locator('.mark-entry')).toHaveCount(4);
});
test('the browser tab has the Margin icon', async ({ page }) => {
  await page.goto(url);
  for (const [rel, size, type] of [['icon"][type="image/png', 96, 'png'], ['icon"][sizes^="16x16', 48, 'x-icon'], ['apple-touch-icon', 180, 'png'], ['mask-icon', 0, 'svg+xml']]) {
    const href = await page.locator(`link[rel="${rel}"]`).evaluate(l => l.href);
    expect((await page.request.get(href)).headers()['content-type']).toBe(`image/${type}`);
    if (!size) continue;
    expect(await page.evaluate(async src => { const i = new Image(); i.src = src; await i.decode(); return [i.naturalWidth, i.naturalHeight]; }, href)).toEqual([size, size]);
  }
});
test('the version is always beside the logo', async ({ page }) => {
  await page.goto(url);
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(page.locator('.brand .app-version')).toBeVisible();
    await page.screenshot({ path: `tests/version-home-${width}.png` });
  }
  await load(page, { name: 'v.pdf', mimeType: 'application/pdf', buffer: fixture });
  for (const width of [1440, 1060, 768, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(page.locator('#homeLink .app-version')).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await expect.poll(() => page.locator('#readerToolbar').evaluate(t => t.scrollWidth - t.clientWidth)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: `tests/version-reader-${width}.png` });
  }
});
