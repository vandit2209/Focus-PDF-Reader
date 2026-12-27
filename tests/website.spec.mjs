import { test as base, expect } from '@playwright/test';
import { resolve } from 'node:path';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { createServer } from '../scripts/server.mjs';
// Margin as a plain static site in a subfolder, as GitHub Pages would serve it.
// The "disk" is the browser's private file system: real file handles, real writes.
let fixture;
const test = base.extend({
  site: async ({}, use) => {
    const server = createServer({ root: resolve('.') });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    await use(`http://127.0.0.1:${server.address().port}/dist/`);
    server.close(); server.closeAllConnections();
  },
});
test.beforeAll(async () => {
  const pdf = await PDFDocument.create(), font = await pdf.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= 3; i++) pdf.addPage([612, 792]).drawText(`Page ${i} begins here. Another sentence follows it.`, { x: 60, y: 690, font, size: 16 });
  fixture = [...await pdf.save()];
});
/** permission: what the browser answers when a page asks to write. */
async function visit(page, site, permission = 'granted') {
  await page.addInitScript(permission => {
    window.asked = 0;
    const proto = FileSystemFileHandle.prototype;
    let state = permission === 'granted' ? 'granted' : 'prompt';
    proto.queryPermission = async ({ mode }) => mode === 'read' ? 'granted' : state;
    proto.requestPermission = async () => { window.asked++; return state = permission === 'deny' ? 'denied' : 'granted'; };
    window.showOpenFilePicker = async () => [await (await navigator.storage.getDirectory()).getFileHandle('paper.pdf')];
    window.showSaveFilePicker = undefined;
  }, permission);
  await page.goto(site);
}
const disk = {
  put: (page, bytes) => page.evaluate(async bytes => { const h = await (await navigator.storage.getDirectory()).getFileHandle('paper.pdf', { create: true }); const w = await h.createWritable(); await w.write(new Uint8Array(bytes)); await w.close(); }, bytes),
  get: page => page.evaluate(async () => [...new Uint8Array(await (await (await (await navigator.storage.getDirectory()).getFileHandle('paper.pdf')).getFile()).arrayBuffer())]),
};
async function kinds(page) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const pdf = await getDocument({ data: new Uint8Array(await disk.get(page)), verbosity: 0 }).promise;
  const all = [];
  for (let i = 1; i <= pdf.numPages; i++) all.push(...(await (await pdf.getPage(i)).getAnnotations()).map(a => a.subtype));
  return all.sort();
}
const eventually = (page, list) => expect.poll(() => kinds(page), { timeout: 12000 }).toEqual(list);
const ready = async page => { await expect(page.locator('#fileInfo')).toContainText('·'); await expect(page.locator('.current-page[data-loaded=true]')).toBeVisible(); };
const open = async page => { await page.locator('#openButton').click(); await ready(page); };
const mark = async (page, key = 'h') => { await page.keyboard.press(key); await page.keyboard.press('ArrowRight'); await page.keyboard.press(key); };
const records = page => page.evaluate(() => Object.entries(localStorage).filter(([k]) => k.startsWith('margin:v2:')).map(([, v]) => JSON.parse(v)));
const copies = page => page.evaluate(() => new Promise(done => { const r = indexedDB.open('margin-recent-files', 1); r.onsuccess = () => { const q = r.result.transaction('files').objectStore('files').getAll(); q.onsuccess = () => done(q.result.map(e => [e.name, Boolean(e.file), Boolean(e.handle)])); }; }));

test('with no server, marks are written back into the chosen file, and undone or removed from it later', async ({ page, site }) => {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await visit(page, site, 'ask');
  await disk.put(page, fixture);
  await open(page);
  expect(await page.evaluate(() => window.asked)).toBe(0); // Reading alone asks for nothing.
  await mark(page);
  await eventually(page, ['Highlight']);
  await page.keyboard.press('ArrowRight');
  await mark(page, 'u');
  await eventually(page, ['Highlight', 'Underline']);
  expect(await page.evaluate(() => window.asked)).toBe(1); // Once, at the first mark.
  await expect(page.locator('#fileInfo')).toHaveText('3 pages · saves to this file');
  await expect(page.locator('#saveLabel')).toHaveText('Saved');
  // The browser holds neither the marks nor a copy of the PDF.
  expect((await records(page)).map(r => r.marks)).toEqual([undefined]);
  expect(await copies(page)).toEqual([['paper.pdf', false, true]]);
  await page.reload();
  await page.locator('#recentsButton').click();
  await page.locator('.recent-file').click();
  await ready(page);
  await expect(page.locator('#annotationCount')).toHaveText('2 marks');
  await page.locator('#undoButton').click();
  await eventually(page, ['Highlight']);
  await page.locator('#marksTab').click();
  await page.locator('.remove-entry').click();
  await eventually(page, []);
  // Even with every trace cleared from the browser, the file is what counts.
  await mark(page, 'u');
  await eventually(page, ['Underline']);
  await expect(page.locator('#saveLabel')).toHaveText('Saved');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.evaluate(() => localStorage.clear());
  await open(page);
  await expect(page.locator('#annotationCount')).toHaveText('1 mark');
  expect(errors).toEqual([]);
});
test('refusing permission keeps the marks in the browser, asks no more, and Save still works', async ({ page, site }) => {
  await visit(page, site, 'deny');
  await disk.put(page, fixture);
  await open(page);
  await mark(page);
  await expect(page.locator('#toast')).toContainText('Press Save');
  await page.keyboard.press('ArrowRight');
  await mark(page, 'u');
  expect(await page.evaluate(() => window.asked)).toBe(1);
  await page.waitForTimeout(2500);
  expect(await kinds(page)).toEqual([]);
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#saveButton').click()]);
  expect(download.suggestedFilename()).toBe('paper (marked).pdf');
  // The copy has them, but the original does not, so they must stay here too.
  expect((await records(page))[0].marks).toHaveLength(2);
  await page.reload();
  await open(page);
  await expect(page.locator('#annotationCount')).toHaveText('2 marks');
});
test('a change by another app is taken in, with unsaved marks put back on top', async ({ page, site }) => {
  await visit(page, site);
  await disk.put(page, fixture);
  await open(page);
  await mark(page);
  await eventually(page, ['Highlight']);
  await expect(page.locator('#saveLabel')).toHaveText('Saved');
  const doc = await PDFDocument.load(new Uint8Array(await disk.get(page)), { updateMetadata: false });
  const { PDFName } = await import('pdf-lib');
  doc.getPage(2).node.set(PDFName.Annots, doc.context.obj([doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Square', Rect: [9, 9, 40, 40] }))]));
  await disk.put(page, [...await doc.save()]);
  await page.keyboard.press('ArrowRight');
  await mark(page, 'u');
  await eventually(page, ['Highlight', 'Square', 'Underline']);
});
test('closing before a save loses nothing, and images reach the file too', async ({ page, site }) => {
  await visit(page, site);
  await disk.put(page, fixture);
  await open(page);
  await page.keyboard.press('q');
  await page.keyboard.press('q');
  await page.locator('#askQuestion').fill('Why?');
  await page.locator('#askAnswer').fill('Because.');
  const png = await page.evaluate(async () => { const c = document.createElement('canvas'); c.width = 300; c.height = 90; return [...new Uint8Array(await (await new Promise(r => c.toBlob(r))).arrayBuffer())]; });
  await page.locator('#imageInput').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: Buffer.from(png) });
  await expect(page.locator('.thumb-image img')).toHaveCount(1);
  await page.reload(); // At once.
  await open(page);
  await eventually(page, ['Highlight']);
  await expect(page.locator('#saveLabel')).toHaveText('Saved', { timeout: 12000 });
  await page.evaluate(() => new Promise(done => { localStorage.clear(); const r = indexedDB.deleteDatabase('margin-answer-images'); r.onsuccess = r.onerror = r.onblocked = () => done(); }));
  await page.reload();
  await open(page);
  await page.locator('.note-flag').click();
  await expect(page.locator('#askAnswer')).toHaveValue('Because.');
  expect(await page.locator('.thumb-image img').evaluate(async i => { await i.decode(); return i.naturalWidth; })).toBe(300);
});
