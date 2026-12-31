import { test as base, expect } from '@playwright/test';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PDFDocument, PDFName, StandardFonts } from 'pdf-lib';
import { createLibrary } from '../scripts/library.mjs';
import { createServer } from '../scripts/server.mjs';
const root = resolve('dist');
async function makePDF(change) {
  const pdf = await PDFDocument.create(), font = await pdf.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= 3; i++) pdf.addPage([612, 792]).drawText(`Page ${i} begins here. Another sentence follows it.`, { x: 60, y: 690, font, size: 16 });
  change?.(pdf);
  return Buffer.from(await pdf.save());
}
const test = base.extend({
  // A real server over a real folder; only the native dialog is scripted.
  disk: async ({}, use) => {
    const folder = await mkdtemp(join(tmpdir(), 'margin-e2e-')), docs = join(folder, 'docs');
    await mkdir(docs);
    const disk = { folder, docs, picks: [], found: [], data: join(folder, 'data'), path: name => join(docs, name) };
    let server, port = 0;
    disk.start = async () => {
      let library;
      server = createServer({ root, library: { handle: (...args) => library.handle(...args) } });
      await new Promise(r => server.listen(port, '127.0.0.1', r));
      port = server.address().port;
      disk.url = `http://127.0.0.1:${port}`;
      library = createLibrary({ dataDir: disk.data, port, root, find: async () => disk.found,
        picker: { open: async () => disk.picks.shift() ?? null, saveAs: async name => { disk.suggested = name; return disk.picks.shift() ?? null; } } });
    };
    disk.stop = () => new Promise(r => { server.close(r); server.closeAllConnections(); });
    disk.write = async (name, change) => { await writeFile(disk.path(name), await makePDF(change)); return disk.path(name); };
    disk.annotations = async name => {
      const doc = await PDFDocument.load(await readFile(disk.path(name)), { updateMetadata: false });
      return doc.getPages().flatMap(page => { const a = page.node.lookup(PDFName.Annots); return a ? a.asArray().map(r => doc.context.lookup(r).lookup(PDFName.of('Subtype')).decodeText()) : []; });
    };
    // A slow save makes the next one wait up to 20 seconds; see scheduleAutosave.
    disk.eventually = (name, kinds) => expect.poll(() => disk.annotations(name).then(a => a.sort()), { timeout: 25000 }).toEqual(kinds);
    disk.open = async (page, path) => {
      if (page.url() === 'about:blank') await page.goto(disk.url);
      disk.picks.push(path);
      await page.locator('#openButton').click();
      await ready(page);
    };
    await disk.start();
    await use(disk);
    await disk.stop();
    await rm(folder, { recursive: true, force: true });
  },
});
const ready = async page => {
  await expect(page.locator('#fileInfo')).toContainText('·');
  await expect(page.locator('.current-page[data-loaded=true]')).toBeVisible();
};
const mark = async (page, key = 'h') => { await page.keyboard.press(key); await page.keyboard.press('ArrowRight'); await page.keyboard.press(key); };
const saved = page => expect(page.locator('#saveLabel')).toHaveText('Saved', { timeout: 12000 });
const stored = page => page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('margin:v2:')));

test('marks go back into the same file by themselves, and stay undoable and removable in another browser', async ({ page, disk, browser }) => {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const path = await disk.write('paper.pdf'), original = await readFile(path);
  await disk.open(page, path);
  await expect(page.locator('#fileInfo')).toHaveText('3 pages · saves to this file');
  await mark(page);
  await page.keyboard.press('ArrowRight');
  await mark(page, 'u');
  await disk.eventually('paper.pdf', ['Highlight', 'Underline']);
  await saved(page);
  expect(await readdir(disk.docs)).toEqual(['paper.pdf']);
  await expect.poll(() => stored(page)).toEqual([]); // Nothing left in the browser.
  const [backup] = (await readdir(join(disk.data, 'backups'))).filter(n => n.endsWith('.pdf'));
  expect((await readFile(join(disk.data, 'backups', backup))).equals(original)).toBe(true);

  const context = await browser.newContext(), fresh = await context.newPage();
  fresh.on('pageerror', e => errors.push(e.message));
  await fresh.goto(disk.url);
  await fresh.locator('#recentsButton').click();
  await expect(fresh.locator('.recent-file strong')).toHaveText('paper.pdf');
  await expect(fresh.locator('.recent-location')).toContainText('/docs/paper.pdf');
  await fresh.locator('.recent-file').click();
  await ready(fresh);
  await expect(fresh.locator('#annotationCount')).toHaveText('2 marks');
  await expect(fresh.locator('#unsavedDot')).toBeHidden();
  // Undo takes the newest mark first, and the file follows.
  await fresh.locator('#undoButton').click();
  await disk.eventually('paper.pdf', ['Highlight']);
  await fresh.keyboard.press('Control+Shift+z');
  await disk.eventually('paper.pdf', ['Highlight', 'Underline']);
  await fresh.locator('#marksTab').click();
  await fresh.locator('.remove-entry').first().click();
  await disk.eventually('paper.pdf', ['Underline']);
  await fresh.locator('.remove-entry').first().click();
  await disk.eventually('paper.pdf', []);
  await saved(fresh);
  await fresh.reload();
  await disk.open(fresh, path);
  await expect(fresh.locator('#annotationCount')).toHaveText('0 marks');
  await context.close();
  // The text of the document itself never changed.
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const text = async bytes => { const pdf = await getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise; let t = ''; for (let i = 1; i <= pdf.numPages; i++) t += (await (await pdf.getPage(i)).getTextContent()).items.map(x => x.str).join(); return t; };
  expect(await text(await readFile(path))).toBe(await text(original));
  expect(errors).toEqual([]);
});

test('questions, answers and images live in the file, not the browser', async ({ page, disk, browser }) => {
  const path = await disk.write('ask.pdf');
  await disk.open(page, path);
  await page.keyboard.press('q');
  await page.keyboard.press('q');
  await page.locator('#askQuestion').fill('Where?');
  await page.locator('#askAnswer').fill('Right here.');
  const png = await page.evaluate(async () => { const c = document.createElement('canvas'); c.width = 320; c.height = 200; c.getContext('2d').fillRect(0, 0, 99, 99); return [...new Uint8Array(await (await new Promise(r => c.toBlob(r))).arrayBuffer())]; });
  await page.locator('#imageInput').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: Buffer.from(png) });
  await expect(page.locator('.thumb-image img')).toHaveCount(1);
  await saved(page);
  await disk.eventually('ask.pdf', ['Highlight']);
  expect(await page.evaluate(() => new Promise(done => { const open = indexedDB.open('margin-answer-images', 1);
    open.onsuccess = () => { const count = open.result.transaction('images').objectStore('images').count(); count.onsuccess = () => done(count.result); }; }))).toBe(0);
  await rm(disk.data, { recursive: true, force: true }); // Even without Margin's folder...
  const context = await browser.newContext(), fresh = await context.newPage();
  await disk.open(fresh, path);
  await fresh.locator('.note-flag').click();
  await expect(fresh.locator('#askAnswer')).toHaveValue('Right here.');
  expect(await fresh.locator('.thumb-image img').evaluate(async i => { await i.decode(); return i.naturalWidth; })).toBe(320);
  await fresh.locator('.remove-thumb').click();
  await saved(fresh);
  await fresh.locator('#viewport').focus();
  await fresh.keyboard.press('Control+z');
  await expect(fresh.locator('.thumb-image img')).toHaveCount(1);
  await saved(fresh);
  await context.close();
});

test('a dropped file is written back to where it came from; identical copies ask first', async ({ page, disk }) => {
  const path = await disk.write('dropped.pdf'), bytes = await readFile(path);
  disk.found = [path];
  await page.goto(disk.url);
  await page.locator('#fileInput').setInputFiles({ name: 'dropped.pdf', mimeType: 'application/pdf', buffer: bytes });
  await expect(page.locator('#fileInfo')).toHaveText('3 pages · saves to this file');
  await mark(page);
  await disk.eventually('dropped.pdf', ['Highlight']);
  const a = await disk.write('copy a.pdf');
  await writeFile(disk.path('copy b.pdf'), await readFile(a));
  disk.found = [a, disk.path('copy b.pdf')];
  await page.locator('#fileInput').setInputFiles({ name: 'copy a.pdf', mimeType: 'application/pdf', buffer: await readFile(a) });
  await expect(page.locator('#fileInfo')).toHaveText('3 pages · saved locally');
  await mark(page);
  await expect(page.locator('#unsavedDot')).toBeVisible();
  disk.picks.push(disk.path('chosen.pdf'));
  await page.locator('#saveButton').click();
  await expect(page.locator('#toast')).toContainText('chosen.pdf');
  expect(disk.suggested).toBe('copy a (marked).pdf');
  await disk.eventually('chosen.pdf', ['Highlight']);
  expect(await disk.annotations('copy a.pdf')).toEqual([]);
  // From here on the chosen file is kept up to date.
  await page.keyboard.press('ArrowRight');
  await mark(page, 'u');
  await disk.eventually('chosen.pdf', ['Highlight', 'Underline']);
});

test('a change made by another app is kept, with unsaved marks put back on top', async ({ page, disk }) => {
  const path = await disk.write('shared.pdf');
  await disk.open(page, path);
  await mark(page);
  await disk.eventually('shared.pdf', ['Highlight']);
  await saved(page);
  const doc = await PDFDocument.load(await readFile(path), { updateMetadata: false });
  const list = doc.getPage(2).node; list.set(PDFName.Annots, doc.context.obj([doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Square', Rect: [9, 9, 40, 40] }))]));
  await writeFile(path, await doc.save());
  await page.keyboard.press('ArrowRight');
  await mark(page, 'u');
  await disk.eventually('shared.pdf', ['Highlight', 'Square', 'Underline']);
  await expect(page.locator('#annotationCount')).toHaveText('2 marks');
});

test('an interrupted session, and a stopped server, lose nothing', async ({ page, disk }) => {
  const path = await disk.write('crash.pdf');
  await disk.open(page, path);
  await mark(page);
  await page.reload(); // Before autosave had a chance.
  await disk.open(page, path);
  await expect(page.locator('#annotationCount')).toHaveText('1 mark');
  await disk.eventually('crash.pdf', ['Highlight']);
  await saved(page);
  await disk.stop();
  await page.keyboard.press('ArrowRight');
  await mark(page, 'u');
  await expect(page.locator('#toast')).toContainText('server is not running', { timeout: 15000 });
  expect(await stored(page)).toHaveLength(1); // Held here while there is nowhere else.
  await disk.start();
  await disk.eventually('crash.pdf', ['Highlight', 'Underline']);
  await saved(page);
});

test('signed files are never rewritten; their marks are kept on disk for every browser', async ({ page, disk, browser }) => {
  const path = await disk.write('signed.pdf', pdf => {
    const sig = pdf.context.register(pdf.context.obj({ FT: 'Sig', T: 'Signature1', Type: 'Annot', Subtype: 'Widget', Rect: [0, 0, 0, 0], V: { Type: 'Sig', Filter: 'Adobe.PPKLite', ByteRange: [0, 1, 2, 3] } }));
    pdf.catalog.set(PDFName.of('AcroForm'), pdf.context.obj({ SigFlags: 3, Fields: [sig] }));
  });
  const before = await readFile(path);
  await disk.open(page, path);
  await expect(page.locator('#fileInfo')).toContainText('protected file');
  await mark(page);
  await expect.poll(() => readdir(join(disk.data, 'state')).catch(() => [])).toHaveLength(1);
  await page.waitForTimeout(3500);
  expect((await readFile(path)).equals(before)).toBe(true);
  const context = await browser.newContext(), fresh = await context.newPage();
  await disk.open(fresh, path);
  await expect(fresh.locator('#annotationCount')).toHaveText('1 mark');
  await fresh.locator('#undoButton').click();
  await expect(fresh.locator('#annotationCount')).toHaveText('0 marks');
  await context.close();
});

test('automatic saving can be turned off, and records left in the browser move to disk', async ({ page, disk }) => {
  const path = await disk.write('manual.pdf');
  await page.goto(disk.url);
  await page.evaluate(() => localStorage.setItem('margin:v2:' + 'ab'.repeat(16), JSON.stringify({ marks: [], position: { page: 2, offset: 0 } })));
  await page.reload();
  await expect.poll(() => stored(page)).toEqual([]);
  expect(await readdir(join(disk.data, 'state'))).toEqual([`${'ab'.repeat(16)}.json`]);
  await disk.open(page, path);
  await page.locator('#marksTab').click();
  await page.locator('#autoSave').uncheck();
  await page.locator('#viewport').focus();
  await mark(page);
  await page.waitForTimeout(3000);
  expect(await disk.annotations('manual.pdf')).toEqual([]);
  await expect(page.locator('#unsavedDot')).toBeVisible();
  await page.locator('#saveButton').click();
  await disk.eventually('manual.pdf', ['Highlight']);
  // Reading place comes back in a browser that has never seen the file.
  await page.keyboard.press('PageDown');
  await expect(page.locator('#position')).toHaveText('Page 2 of 3');
  await expect(page.locator('.turn-sheet')).toHaveCount(0);
  await page.waitForTimeout(700);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.evaluate(() => localStorage.clear());
  await disk.open(page, path);
  await expect(page.locator('#position')).toHaveText('Page 2 of 3');
});

test('a moved file says so in Recents, and cancelling the dialog changes nothing', async ({ page, disk }) => {
  const path = await disk.write('gone.pdf');
  await disk.open(page, path);
  await rm(path);
  disk.picks = [];
  await page.locator('#openButton').click();
  await expect(page.locator('#fileName')).toHaveText('gone.pdf');
  await page.locator('#recentsButton').click();
  await expect(page.locator('.recent-location')).toContainText('Moved or deleted');
  await expect(page.locator('.recent-file')).toBeDisabled();
});
