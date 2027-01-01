import { test, expect } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createClaude } from '../scripts/claude.mjs';
import { createLibrary } from '../scripts/library.mjs';
import { createServer } from '../scripts/server.mjs';
import { makePDF, startApp } from './app.mjs';
import { startExtension } from './claude-tool.mjs';

async function connected({ context }, run) {
  const dataDir = await mkdtemp(join(tmpdir(), 'margin-read-')), root = resolve('dist'), claude = createClaude({ dataDir }), errors = [];
  let library;
  const server = createServer({ root, library: { handle: (...all) => library.handle(...all) } });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const { port } = server.address(), extension = startExtension(dataDir);
  library = createLibrary({ dataDir, port, root, find: async () => [], picker: null, claude });
  const openPaper = async name => {
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${port}`);
    await page.locator('#fileInput').setInputFiles({ name, mimeType: 'application/pdf', buffer: await makePDF(pdf => pdf.setTitle(name)) });
    await expect(page.locator('.current-page[data-loaded=true]')).toBeVisible();
    return page;
  };
  try { await run({ openPaper, extension, errors }); }
  finally { extension.end(); await claude.stop(); server.closeAllConnections(); await new Promise(done => server.close(done)); await rm(dataDir, { recursive: true, force: true }); }
}
async function switchOn(page) {
  await page.locator('#settingsButton').click();
  await page.locator('#settingsClaudeTab').click();
  await expect(page.locator('#claudeState')).toContainText('Off');
  await page.locator('#claudeOn').check();
  await expect(page.locator('#claudeState')).toContainText('On.');
}
const place = async extension => { const { text, failed } = await extension.use('reading_place'); if (failed) throw Error(text); return JSON.parse(text); };

test('Claude reads the open paper, answers a question and adds a note, and both can be undone', ({ context }) => connected({ context }, async ({ openPaper, extension, errors }) => {
  const page = await openPaper('One.pdf');
  expect((await extension.use('reading_place')).text).toContain('has not been switched on');
  await switchOn(page);
  const saving = page.waitForEvent('download');
  await page.locator('#claudeFile').click();
  expect((await saving).suggestedFilename()).toBe('Margin.mcpb');
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await expect(page.locator('#claudeCommand')).toContainText('claude mcp add --scope user margin -- node ');
  await page.locator('#claudeCommandCopy').click();
  await expect(page.locator('#toast')).toContainText('Copied');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(await page.locator('#claudeCommand').textContent());
  if (process.env.LINK_SHOT) { await page.locator('#settingsDialog').screenshot({ path: process.env.LINK_SHOT }); }
  await page.locator('#closeSettings').click();
  await page.locator('#viewport').focus();

  const here = await place(extension), { document } = here;
  expect(here).toMatchObject({ title: 'One.pdf', pages: 3, page: 1, sentence: 'Page 1 begins here.', word: 'Page', marks: 0 });
  expect(here.after).toContain('Another sentence');
  expect((await extension.use('read_pages', { document, from: 2, to: 3 })).text).toMatch(/\[Page 2\]\nPage 2 begins[^]*\[Page 3\]\nPage 3 begins/);
  expect((await extension.use('search', { document, query: 'page 3' })).text).toMatch(/^Page 3: \*\*Page 3\*\* begins/);
  const { image } = await extension.use('see_page', { document, page: 2 });
  expect(image.mimeType).toBe('image/jpeg');
  expect(await page.evaluate(async src => { const i = new Image(); i.src = src; await i.decode(); return i.naturalHeight; }, `data:image/jpeg;base64,${image.data}`)).toBe(1500);

  // An answer goes below words the reader has only just typed.
  await page.keyboard.press('q'); await page.keyboard.press('q');
  await page.locator('#askQuestion').fill('Why here?');
  await page.locator('#askAnswer').fill('My guess.');
  await expect.poll(async () => JSON.parse((await extension.use('list_marks', { document, only: 'questions' })).text)[0].answer).toBe('My guess.');
  const [question] = JSON.parse((await extension.use('list_marks', { document })).text);
  expect(question).toMatchObject({ kind: 'question', label: 'Q1', question: 'Why here?' });
  await page.locator('#askAnswer').pressSequentially(' And more');
  expect(await extension.use('answer_question', { document, question: question.id, answer: 'Because **so**.' })).toMatchObject({ text: 'Added to Q1.', failed: false });
  await expect(page.locator('#toast')).toContainText('Claude answered Q1');
  await expect(page.locator('#askAnswer')).toHaveValue('My guess. And more\n\nBecause **so**.');
  await expect(page.locator('#answerView strong')).toHaveText('so');
  await page.locator('#undoButton').click();
  await expect(page.locator('#askAnswer')).toHaveValue(/^My guess\.( And more)?$/);
  await page.locator('#askClose').click();
  // Also when the question is not open.
  await extension.use('answer_question', { document, question: question.id, answer: 'Later.' });
  expect(JSON.parse((await extension.use('list_marks', { document, only: 'questions' })).text)[0].answer).toMatch(/\n\nLater\.$/);

  // A note on a page that is not in front.
  expect((await extension.use('add_note', { document, page: 3, words: 'Another sentence', note: 'Look at this.' })).text).toBe('Added as N1.');
  const note = JSON.parse((await extension.use('list_marks', { document })).text).at(-1);
  expect(note).toMatchObject({ kind: 'note', page: 3, text: 'Another sentence', note: 'Look at this.' });
  await page.locator('#undoButton').click();
  expect(JSON.parse((await extension.use('list_marks', { document })).text)).toHaveLength(1);

  for (const [name, args, message] of [['answer_question', { question: 'nope', answer: 'x' }, 'no question'], ['add_note', { page: 1, words: 'not in there', note: 'x' }, 'not on that page'],
    ['read_pages', { from: 0 }, 'from must be'], ['read_pages', { from: 3, to: 1 }, '1 to 10 pages'], ['see_page', { page: 4 }, '1 to 3'], ['answer_question', { question: question.id, answer: '' }, 'answer must be']]) {
    const { text, failed } = await extension.use(name, { document, ...args });
    expect(failed, name).toBe(true);
    expect(text).toContain(message);
  }
  expect(errors).toEqual([]);
}));
test('Claude means the window used last, and does not write into another paper', ({ context }) => connected({ context }, async ({ openPaper, extension, errors }) => {
  const one = await openPaper('One.pdf');
  await switchOn(one);
  await one.locator('#closeSettings').click();
  const first = await place(extension);
  const two = await openPaper('Two.pdf');
  await expect.poll(async () => (await place(extension)).title).toBe('Two.pdf');
  expect(first.document).not.toBe((await place(extension)).document);
  const wrong = await extension.use('add_note', { document: first.document, page: 1, words: 'begins', note: 'x' });
  expect(wrong).toMatchObject({ failed: true, text: expect.stringContaining('Another PDF is in front') });
  await two.close();
  await expect.poll(async () => (await place(extension).catch(() => ({}))).title, { timeout: 10000 }).toBe('One.pdf');
  await one.evaluate(() => window.dispatchEvent(new Event('focus')));
  await one.locator('#settingsButton').click();
  await one.locator('#settingsClaudeTab').click();
  await expect(one.locator('#claudeState')).toContainText('Claude last asked at');
  await one.locator('#claudeOn').uncheck();
  await expect(one.locator('#claudeState')).toContainText('Off');
  expect((await extension.use('reading_place')).text).toContain('switched off');
  expect(errors).toEqual([]);
}));
test('the app connects to Claude too, and again after a restart', { tag: '@mac' }, async () => {
  let margin = await startApp();
  const { folder, data } = margin, extension = startExtension(data);
  try {
    const path = await margin.write('Paper.pdf');
    await margin.open(path);
    await switchOn(margin.page);
    await margin.page.locator('#closeSettings').click();
    const { document, title } = await place(extension);
    expect(title).toBe('Paper.pdf');
    expect((await extension.use('see_page', { document, page: 1 })).image.data.length).toBeGreaterThan(1000);
    expect((await extension.use('add_note', { document, page: 1, words: 'begins here', note: 'Hm.' })).failed).toBe(false);
    await margin.app.close();
    expect((await extension.use('reading_place')).text).toContain('not running');
    margin = await startApp({ folder, args: [path] });
    await expect.poll(async () => (await place(extension).catch(() => ({}))).marks, { timeout: 15000 }).toBe(1);
    expect(margin.problems).toEqual([]);
  } finally { extension.end(); await margin.end(); }
});
test('the website has nothing to connect', async ({ page }) => {
  await page.goto('http://127.0.0.1:4273');
  await page.locator('#settingsButton').click();
  await expect(page.locator('#settingsClaudeTab')).toBeHidden();
});
