import { test, expect } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createLibrary } from '../scripts/library.mjs';
import { createServer } from '../scripts/server.mjs';
import { createChatGPT } from '../scripts/chatgpt.mjs';
import { fakeOpenAI } from './fake-openai.mjs';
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
    await page.locator('#askQuestion').fill('What does this mean?');
    const popup = context.waitForEvent('page');
    await page.getByRole('button', { name: 'Continue with ChatGPT' }).click();
    await expect((await popup).locator('body')).toContainText('You are signed in');
    await expect(page.locator('#aiWelcome')).toBeVisible();
    await page.getByRole('button', { name: 'Got it' }).click();
    await expect(page.locator('#aiModel option')).toHaveText(['Big model', 'Small model']);
    await page.locator('#askAnswer').fill('My own thought.');
    await page.locator('#aiAsk').click();
    await expect(page.locator('#askAnswer')).toHaveValue('My own thought.\n\nIt bounds the value.');
    const sent = fake.requests.at(-1).body.input[0].content;
    expect(sent).toContain('What does this mean?');
    expect(sent).toContain('--- Page 1 ---');
    await page.screenshot({ path: 'tests/chatgpt-panel.png' });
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
    await page.locator('#aiEmail').click();
    await page.locator('#aiSignOut').click();
    await expect(page.getByRole('button', { name: 'Continue with ChatGPT as reader@example.com' })).toBeVisible();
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
  await expect(page.locator('#askPanel')).toBeVisible();
  await expect(page.locator('#aiPanel')).toBeHidden();
});
