import { test, expect } from '@playwright/test';
import { createServer } from '../scripts/server.mjs';
import { createLibrary } from '../scripts/library.mjs';
import { createChatGPT } from '../scripts/chatgpt.mjs';
import { mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

for (const local of [false, true]) test('Claude handoff on ' + (local ? 'local server' : 'static site'), async ({ page, context }) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'margin-claude-')), root = resolve('dist');
  let library;
  const server = createServer({ root, library: local ? { handle: (...args) => library.handle(...args) } : null });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  try {
    const { port } = server.address();
    if (local) library = createLibrary({ dataDir, root, port, picker: null, find: async () => [], chatgpt: createChatGPT({ dataDir }) });
    await context.route('https://claude.ai/**', route => route.fulfill({ body: 'Claude' }));
    const response = await page.goto('http://127.0.0.1:' + port);
    expect(response.headers()['content-security-policy']).toContain("frame-ancestors 'self'");
    await page.evaluate(() => { navigator.clipboard.writeText = async text => { window.copied = text; }; });
    await page.locator('#fileInput').setInputFiles('dist/sample.pdf');
    await expect(page.locator('.current-page[data-loaded=true]')).toBeVisible();
    await page.keyboard.press('q');
    await page.keyboard.press('q');
    await page.locator('#askQuestion').fill('Explain this passage');
    await page.locator('#askAnswer').fill('My notes');
    await page.locator('#claudePanel summary').click();
    const prompt = page.locator('#claudePrompt');
    await expect(prompt).toHaveValue(/Explain this passage/);
    await expect(page.locator('#claudeScope')).toHaveValue('page'); // Figures need the page.
    await page.locator('#claudeScope').selectOption('sentence');
    await expect(prompt).not.toHaveValue(/Page 1\n/);
    await expect(prompt).toHaveValue(/Explain this passage/);
    await page.locator('#claudeScope').selectOption('page');
    await expect(prompt).toHaveValue(/Page 1\n/);
    expect(await prompt.inputValue()).not.toContain('Page 2\n');
    await page.locator('#claudeScope').selectOption('near');
    await expect(prompt).toHaveValue(/Page 2\n/);
    await prompt.fill('Edited prompt');
    const opened = context.waitForEvent('page');
    await page.locator('#claudeCopy').click();
    const tab = await opened;
    await expect(tab).toHaveURL('https://claude.ai/new');
    expect(await tab.evaluate(() => [window.opener, document.referrer])).toEqual([null, '']);
    await tab.close();
    expect(await page.evaluate(() => window.copied)).toBe('Edited prompt');
    await page.evaluate(() => {
      navigator.clipboard.writeText = async () => { throw Error('Permission denied'); };
      window.open = () => null;
    });
    await page.locator('#claudeCopy').click();
    await expect(page.locator('#claudeStatus')).toContainText('manually');
    expect(await prompt.evaluate(field => field.value.slice(field.selectionStart, field.selectionEnd))).toBe('Edited prompt');
    await page.locator('#claudeReply').fill('A **reply**');
    await page.locator('#claudeAdd').click();
    await expect(page.locator('#askAnswer')).toHaveValue('My notes\n\nA **reply**');
    await expect(page.locator('#answerView strong')).toHaveText('reply');
    await page.locator('#askClose').click();
    await expect(prompt).toHaveValue('');
  } finally {
    server.close();
    server.closeAllConnections();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('a scan and five pages either side travel with the edited question in one PDF', async ({ page }) => {
  const { PDFDocument, PDFName, rgb } = await import('pdf-lib');
  const { readFile } = await import('node:fs/promises');
  const doc = await PDFDocument.create();
  for (let i = 1; i <= 13; i++) {
    const sheet = doc.addPage([400, 600]);
    if (i === 7) sheet.drawRectangle({ x: 100, y: 150, width: 200, height: 300, color: rgb(1, 0, 0) });
    else sheet.drawText('Context from sheet ' + i + '.', { x: 25, y: 450 });
  }
  await page.addInitScript(() => { delete window.showSaveFilePicker; });
  await page.goto('http://127.0.0.1:4273');
  await page.locator('#fileInput').setInputFiles({ name: 'diagram.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()) });
  await expect(page.locator('#fileInfo')).toContainText('saved locally');
  await page.locator('#pageNumber').fill('7');
  await page.locator('#pageNumber').press('Enter');
  await page.getByRole('button', { name: 'Ask about this page' }).click();
  await page.locator('#askQuestion').fill('What does the red rectangle mean?');
  await page.locator('#claudeScope').selectOption('wide');
  await expect(page.locator('#claudeRange')).toContainText('Pages 2–12');
  const prompt = page.locator('#claudePrompt');
  expect(await prompt.inputValue()).toContain('Context from sheet 12.');
  expect(await prompt.inputValue()).not.toContain('Context from sheet 1.');
  expect(await prompt.inputValue()).not.toContain('Context from sheet 13.');
  await prompt.fill('My updated question\n' + await prompt.inputValue() + '\nπ ≥ 2');
  const download = page.waitForEvent('download');
  await page.locator('#claudePdf').click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('Question-2-12.pdf');
  const bytes = await readFile(await file.path());
  const attachment = await PDFDocument.load(bytes);
  const sheets = attachment.getPages().slice(-11);
  for (const sheet of sheets) {
    expect(sheet.node.Resources().lookup(PDFName.of('XObject')).keys().length).toBe(1);
    expect(sheet.node.Annots()?.size() ?? 0).toBe(0);
  }
  const result = await page.evaluate(async data => {
    const pdfjs = await import('/vendor/pdf.mjs');
    const pdf = await pdfjs.getDocument({ data: Uint8Array.from(data) }).promise;
    const first = await pdf.getPage(1);
    const diagram = await pdf.getPage(pdf.numPages - 5);
    const canvas = document.createElement('canvas');
    const viewport = diagram.getViewport({ scale: .25 });
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    const canvasContext = canvas.getContext('2d');
    await diagram.render({ canvasContext, viewport }).promise;
    const pixel = [...canvasContext.getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data];
    return { pixel, text: (await first.getTextContent()).items.map(item => item.str).join(' ') };
  }, [...bytes]);
  expect(result.text).toContain('My updated question');
  expect(result.text).toContain('Context from sheet 2.');
  expect(result.pixel[0]).toBeGreaterThan(240);
  expect(result.pixel[1]).toBeLessThan(20);
  const saved = page.waitForEvent('download');
  await page.locator('#saveButton').click();
  const markedBytes = await readFile(await (await saved).path());
  const marked = await PDFDocument.load(markedBytes);
  expect(marked.getPage(6).node.Annots().size()).toBe(1);
  await page.goto('http://127.0.0.1:4273');
  await page.evaluate(() => localStorage.clear());
  await page.locator('#fileInput').setInputFiles({ name: 'saved.pdf', mimeType: 'application/pdf', buffer: markedBytes });
  await expect(page.locator('#fileInfo')).toContainText('saved locally');
  await page.locator('#marksTab').click();
  await expect(page.locator('#markList')).toContainText('What does the red rectangle mean?');
  for (const [number, range] of [[1, 'Pages 1–6'], [13, 'Pages 8–13']]) {
    await page.locator('#pageNumber').fill(String(number));
    await page.locator('#pageNumber').press('Enter');
    await expect(page.locator('.current-page[data-loaded=true] .textLayer')).toContainText('Context from sheet ' + number + '.');
    await page.locator('#viewport').focus();
    await page.keyboard.press('q');
    await page.keyboard.press('q');
    await page.locator('#askQuestion').fill('What is this?');
    await page.locator('#claudePanel summary').click();
    await page.locator('#claudeScope').selectOption('wide');
    await expect(page.locator('#claudeRange')).toContainText(range);
    await page.locator('#askClose').click();
  }
});

test('live Claude preview keeps one undo step for a visit to the question field', async ({ page }) => {
  await page.goto('http://127.0.0.1:4273');
  await page.locator('#fileInput').setInputFiles('dist/sample.pdf');
  await expect(page.locator('.current-page[data-loaded=true]')).toBeVisible();
  await page.keyboard.press('q');
  await page.keyboard.press('q');
  await page.locator('#claudePanel summary').click();
  const question = page.locator('#askQuestion');
  await question.fill('Explain the chart');
  await expect(page.locator('#claudePrompt')).toHaveValue(/Explain the chart/);
  await question.fill('Explain the chart on the left');
  await expect(page.locator('#claudePrompt')).toHaveValue(/on the left/);
  await page.locator('#undoButton').click();
  await expect(question).toHaveValue('');
  await expect(page.locator('#claudePrompt')).toHaveValue('');
});
