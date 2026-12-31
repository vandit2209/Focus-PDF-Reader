import { test, expect } from '@playwright/test';
import { copyFile, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createLibrary } from '../scripts/library.mjs';
import { createServer } from '../scripts/server.mjs';
import { createChatGPT } from '../scripts/chatgpt.mjs';
import { fakeOpenAI, found, png } from './fake-openai.mjs';
test('a sign-in that is over before Margin looks is welcomed too', async ({ page, context }) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'margin-gpt-fast-')), root = resolve('dist'), fake = fakeOpenAI();
  let library, over = null;
  const server = createServer({ root, library: { handle: (...args) => library.handle(...args) } });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  library = createLibrary({ dataDir, port, root, find: async () => [], picker: null, chatgpt: createChatGPT({ dataDir, fetch: fake.fetch }) });
  try {
    await context.route('https://auth.openai.com/**', route => route.fulfill({ status: 302, headers: { location: fake.approve(route.request().url()) } }));
    await page.route('**/api/chatgpt/status', async route => { await over; await route.continue(); });
    await page.goto(`http://127.0.0.1:${port}`);
    await page.locator('#settingsButton').click();
    await page.locator('#settingsAccountsTab').click();
    const popup = context.waitForEvent('page');
    over = popup.then(tab => expect(tab.locator('body')).toContainText('You are signed in'));
    await page.getByRole('button', { name: 'Continue with ChatGPT' }).click();
    await expect(page.locator('#aiWelcome')).toBeVisible();
  } finally {
    server.closeAllConnections();
    await new Promise(r => server.close(r));
    await rm(dataDir, { recursive: true, force: true });
  }
});
test('sign in, ask about a sentence, stop, and sign out', async ({ page, context }) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'margin-gpt-e2e-')), root = resolve('dist'), fake = fakeOpenAI();
  let library;
  const server = createServer({ root, library: { handle: (...args) => library.handle(...args) } });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const { port } = server.address(), chatgpt = createChatGPT({ dataDir, fetch: fake.fetch });
  library = createLibrary({ dataDir, port, root, find: async () => [], picker: null, chatgpt });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  try {
    await context.route('https://auth.openai.com/**', route => route.fulfill({ status: 302, headers: { location: fake.approve(route.request().url()) } }));
    await page.goto(`http://127.0.0.1:${port}`);
    await page.locator('#fileInput').setInputFiles('dist/sample.pdf');
    await expect(page.locator('.current-page[data-loaded=true]')).toBeVisible();
    await page.keyboard.press('q');
    await page.keyboard.press('q');
    await page.locator('#askQuestion').fill('What does this mean?');
    await page.locator('#aiPanel').screenshot({ path: 'tests/chatgpt-card-out.png' });
    await page.locator('#aiConnectOpen').click();
    await expect(page.locator('#settingsAccounts')).toBeVisible();
    const popup = context.waitForEvent('page');
    await page.getByRole('button', { name: 'Continue with ChatGPT' }).click();
    await expect((await popup).locator('body')).toContainText('You are signed in');
    await (await popup).close(); // Behind an open tab, Chrome may draw this page once a second.
    await expect(page.locator('#aiWelcome')).toBeVisible();
    await page.getByRole('button', { name: 'Got it' }).click();
    await expect(page.locator('#aiSignOut')).toBeVisible();
    await page.locator('#closeSettings').click();
    await expect(page.locator('#aiModel option')).toHaveText(['Big model', 'Small model']);
    const effort = page.locator('#aiEffort');
    await expect(effort.locator('option')).toHaveText(['Usual effort (medium)', 'Low effort', 'Medium effort', 'Extra high effort']);
    await expect(effort).toHaveValue('');
    await effort.selectOption('xhigh');
    await page.locator('#aiModel').selectOption('small'); // Has no such level.
    await expect(effort.locator('option')).toHaveText(['Usual effort', 'Low effort', 'Medium effort', 'High effort']);
    await expect(effort).toHaveValue('');
    await page.locator('#aiModel').selectOption('big');
    await expect(effort).toHaveValue('xhigh');
    await page.locator('#askAnswer').fill('My own thought.');
    await page.locator('#aiAsk').click();
    await expect(page.locator('#askAnswer')).toHaveValue('My own thought.\n\nIt bounds the value.');
    expect(fake.requests.at(-1).body.reasoning).toEqual({ effort: 'xhigh' });
    const parts = fake.requests.at(-1).body.input[0].content, sent = parts.at(-1).text;
    const drawn = parts.filter(p => p.type === 'input_image').map(p => p.image_url);
    expect(drawn.length).toBe(3);
    expect(await page.evaluate(async urls => Promise.all(urls.map(async url => { // Real pictures of different pages, not blank ones.
      const image = new Image(); image.src = url; await image.decode();
      const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
      const at = canvas.getContext('2d'); at.drawImage(image, 0, 0);
      return Math.max(image.width, image.height) === 1500 && at.getImageData(0, 0, image.width, image.height).data.some(v => v < 100);
    })), drawn)).toEqual([true, true, true]);
    expect(new Set(drawn).size).toBe(3);
    expect(sent).toContain('What does this mean?');
    expect(sent).toContain('--- Page 1 ---');
    expect(sent).toContain('--- Page 2 ---');
    await expect(page.locator('#aiUsage')).toHaveText('This answer: 1,234 tokens (1,200 sent) · Margin today: 1 question, 1,234 tokens');
    await page.locator('#aiScope').selectOption('selection');
    await page.locator('#aiImages').uncheck();
    await page.locator('#aiAsk').click();
    await expect(page.locator('#aiUsage')).toContainText('Margin today: 2 questions, 2,468 tokens');
    expect(fake.requests.at(-1).body.input[0].content).toContain('--- Page 1 ---');
    expect(fake.requests.at(-1).body.input[0].content).not.toContain('--- Page 2 ---');
    await context.route('https://chatgpt.com/**', route => route.fulfill({ body: 'usage page' }));
    const usage = context.waitForEvent('page');
    await page.locator('#aiManage').click();
    const usagePage = await usage;
    await expect(usagePage).toHaveURL('https://chatgpt.com/settings/usage');
    expect(await usagePage.evaluate(() => [innerWidth, window.opener])).toEqual([520, null]);
    await usagePage.close();
    await page.locator('#aiAccountsOpen').click();
    await expect(page.locator('#aiEmail')).toHaveText('reader@example.com');
    await page.locator('#closeSettings').click();
    await page.screenshot({ path: 'tests/chatgpt-panel.png' });
    const card = page.locator('#aiPanel');
    for (const width of [300, 372, 760]) {
      await page.locator('#askPanel').evaluate((p, w) => { p.style.width = `${w}px`; }, width);
      expect(await card.evaluate(c => c.scrollWidth - c.clientWidth)).toBeLessThanOrEqual(0);
      await card.screenshot({ path: `tests/chatgpt-card-${width}.png` });
    }
    fake.askError = [{ error: { code: 'subscription_sharing_usage_limit_exceeded' } }, 429];
    await page.locator('#aiAsk').click();
    await expect(page.locator('#aiMessage')).toContainText('usage limit');
    await page.locator('.ai-more summary').click();
    await page.locator('#askPanel').evaluate(p => { p.style.width = '400px'; });
    await card.screenshot({ path: 'tests/chatgpt-card-error.png' });
    await page.locator('.ai-more summary').click();
    fake.askError = null;
    // Stopping keeps what arrived.
    fake.events = [{ type: 'response.output_text.delta', delta: 'Partial' }, { wait: 5000 }];
    await page.locator('#aiAsk').click();
    await expect(page.locator('#aiDraft')).toHaveText('Partial');
    await page.locator('#aiAsk').click();
    await expect(page.locator('#askAnswer')).toHaveValue(/value\.\n\nPartial$/);
    // Closing the panel drops an unfinished answer.
    await page.locator('#aiAsk').click();
    await expect(page.locator('#aiDraft')).toHaveText('Partial');
    await page.locator('#askClose').click();
    await page.keyboard.press('q');
    await expect(page.locator('#askAnswer')).toHaveValue(/value\.\n\nPartial$/);
    expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toMatch(/access-0|refresh-0/);
    await page.locator('#aiAccountsOpen').click();
    await page.locator('#aiSignOut').click();
    await expect(page.getByRole('button', { name: 'Continue with ChatGPT as reader@example.com' })).toBeVisible();
    await expect(page.locator('#aiStorage')).toContainText('Secure storage is unavailable');
    await page.locator('#aiSaved summary').click();
    await page.getByRole('button', { name: 'Forget reader@example.com' }).click();
    await expect(page.locator('#aiSaved')).toBeHidden();
    await expect(page.getByRole('button', { name: 'Continue with ChatGPT', exact: true })).toBeVisible();
    await page.locator('#closeSettings').click();
    await expect(page.locator('#aiConnect')).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    chatgpt.cancel();
    server.close(); server.closeAllConnections();
    await rm(dataDir, { recursive: true, force: true });
  }
});
test('found pictures appear in the answer, enlarge, and travel inside the PDF', async ({ page, context }) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'margin-gpt-pics-')), root = resolve('dist'), fake = fakeOpenAI();
  const pdf = join(dataDir, 'paper.pdf');
  await copyFile('dist/sample.pdf', pdf);
  let library;
  const server = createServer({ root, library: { handle: (...args) => library.handle(...args) } });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const { port } = server.address(), chatgpt = createChatGPT({ dataDir, fetch: fake.fetch,
    picture: async url => ({ type: 'image/png', bytes: png(/cell/.test(url) ? 640 : 500, 400, /cell/.test(url) ? [60, 150, 110] : [122, 84, 199]) }) });
  library = createLibrary({ dataDir, port, root, find: async () => [], chatgpt, picker: { open: async () => pdf, saveAs: async () => null } });
  const errors = [], outside = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', r => { if (/pics\.example/.test(r.url())) outside.push(r.url()); });
  try {
    await fetch(fake.approve((await chatgpt.login()).url));
    await page.goto(`http://127.0.0.1:${port}`);
    await page.locator('#welcomeOpen, #openButton').filter({ visible: true }).first().click();
    await expect(page.locator('.current-page[data-loaded=true]')).toBeVisible();
    await page.keyboard.press('q');
    await page.keyboard.press('q');
    await page.locator('#askQuestion').fill('What does a cell look like?');
    await expect(page.locator('#aiPictures')).toBeChecked();
    const search = { type: 'response.output_item.done', item: { type: 'web_search_call', results: [found('cell'), found('wall')] } };
    // Not named in the text: shown on top.
    fake.events = [search, { type: 'response.output_text.delta', delta: 'A cell has a **wall**.' }, { wait: 1500 }, { type: 'response.completed', response: {} }];
    await page.locator('#aiAsk').click();
    await expect(page.locator('#aiDraft .rich-picture img')).toHaveCount(2);
    const view = page.locator('#answerView');
    await expect(view.locator('.rich-pictures .rich-picture img')).toHaveCount(2);
    await expect(view.locator('.rich-caption').first()).toHaveText('About cell · example.org');
    await expect(view.locator('.rich-caption a').first()).toHaveAttribute('href', 'https://www.example.org/cell');
    expect(await view.locator('img').first().evaluate(async i => { await i.decode(); return i.naturalWidth; })).toBe(640);
    await expect(page.locator('#answerThumbs > *')).toHaveCount(0); // Not shown twice.
    await expect(page.locator('#answerViewer')).toBeHidden();
    await page.screenshot({ path: 'tests/chatgpt-pictures.png' });
    await view.getByRole('button', { name: 'Enlarge picture: About wall' }).click();
    await expect(page.locator('#largeTitle')).toHaveText('2 of 2 · About wall');
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('#largeTitle')).toHaveText('1 of 2 · About cell');
    await page.locator('#largeClose').click();
    await expect(page.locator('#answerViewer')).toBeHidden();
    // Named in the text: shown there, and the other one is dropped.
    fake.events = [search, { type: 'response.output_text.delta', delta: 'Look:\n\n![The wall](https://pics.example/wall.png)\n\nDone.' }, { type: 'response.completed', response: {} }];
    await page.locator('#aiAsk').click();
    await expect(view.locator('.rich-picture img')).toHaveCount(3);
    await expect(view.locator('.rich-caption').last()).toContainText('The wall');
    // Taken out of the text, a picture is still there below the answer.
    const text = await page.locator('#askAnswer').inputValue();
    expect(text).not.toContain('pics.example');
    await page.locator('#answerEdit').click();
    await page.locator('#askAnswer').fill(text.replace(/^!\[About cell\]\([^)]*\) /, ''));
    await page.locator('#answerEdit').click();
    await expect(page.locator('#answerThumbs > *')).toHaveCount(1);
    await expect(page.locator('#answerViewer')).toBeVisible();
    // The PDF alone carries them.
    await page.locator('#saveButton').click();
    await expect.poll(async () => (await readFile(pdf)).includes('MarginFiles') || (await readFile(pdf)).length > (await readFile('dist/sample.pdf')).length + 500).toBe(true);
    const other = await context.newPage();
    await other.goto('http://127.0.0.1:4273');
    await other.locator('#fileInput').setInputFiles(pdf);
    await expect(other.locator('.current-page[data-loaded=true]')).toBeVisible();
    await other.locator('.note-flag').first().click();
    await expect(other.locator('#answerView .rich-picture img')).toHaveCount(2);
    expect(await other.locator('#answerView .rich-picture img').first().evaluate(async i => { await i.decode(); return i.naturalWidth; })).toBe(500);
    await other.close();
    await page.locator('#aiPictures').uncheck();
    fake.events = [{ type: 'response.completed', response: {} }];
    await page.locator('#aiAsk').click();
    await expect.poll(() => fake.requests.at(-1).body?.tools).toBeUndefined();
    expect(outside).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    chatgpt.cancel();
    server.close(); server.closeAllConnections();
    await rm(dataDir, { recursive: true, force: true });
  }
});
test('without the local server there is no ChatGPT section', async ({ page }) => {
  await page.goto('http://127.0.0.1:4273');
  await page.locator('#fileInput').setInputFiles('dist/sample.pdf');
  await expect(page.locator('.current-page[data-loaded=true]')).toBeVisible();
  await page.keyboard.press('q');
  await page.keyboard.press('q');
  await expect(page.locator('#askPanel')).toBeVisible();
  await expect(page.locator('#aiPanel')).toBeHidden();
});
