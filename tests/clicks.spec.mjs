/** No order of clicks and keys may raise an error or leave Margin stuck. The choices follow from
 *  a seed, so a failure can be repeated: CLICK_SEEDS=7 npx playwright test tests/clicks.spec.mjs */
import { test, expect } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createLibrary } from '../scripts/library.mjs';
import { createServer } from '../scripts/server.mjs';
import { createChatGPT } from '../scripts/chatgpt.mjs';
import { fakeOpenAI } from './fake-openai.mjs';

const KEYS = ['ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft', 'Enter', 'Escape', 'q', 'h', 'u', 'n', 'z', '?', 'PageDown', 'PageUp', 'Tab', 'w', 'f', 'Delete'];
for (const seed of (process.env.CLICK_SEEDS || '1,2,3,4').split(',').map(Number)) test(`no order of clicks breaks the reader (${seed})`, async ({ page }) => {
  test.setTimeout(90e3);
  const dataDir = await mkdtemp(join(tmpdir(), 'margin-clicks-')), root = resolve('dist'), errors = [], done = [];
  let library, state = seed;
  const next = () => (state = state * 48271 % 2147483647) / 2147483647;
  for (let i = 0; i < 10; i++) next();
  const server = createServer({ root, library: { handle: (...args) => library.handle(...args) } });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  library = createLibrary({ dataDir, port, root, find: async () => [], picker: null, chatgpt: createChatGPT({ dataDir, fetch: fakeOpenAI().fetch }) });
  page.on('pageerror', e => errors.push(e.stack || e.message));
  page.on('filechooser', () => {});
  page.context().on('page', other => { if (other !== page) void other.close().catch(() => {}); });
  const open = async () => {
    await page.goto(`http://127.0.0.1:${port}`);
    await page.locator('#fileInput').setInputFiles('tests/math-paper.pdf');
    await expect(page.locator('.current-page[data-loaded=true]')).toBeVisible();
  };
  try {
    await open();
    for (let i = 0; i < 150; i++) {
      const pick = next(), key = next() < .4 ? KEYS[Math.floor(next() * KEYS.length)] : null;
      if (key) { done.push(key); await page.keyboard.press(key); }
      else done.push(await page.evaluate(pick => {
        const within = [...document.querySelectorAll('dialog[open]')].at(-1) ?? document;
        const all = [...within.querySelectorAll('button, input[type=checkbox], input[type=radio], select')].filter(b => !b.disabled && b.checkVisibility());
        const one = all[Math.floor(pick * all.length)];
        if (!one) return '';
        for (const box of within.querySelectorAll('textarea')) if (box.checkVisibility() && !box.value && !box.readOnly) { box.value = 'Some words'; box.dispatchEvent(new Event('input', { bubbles: true })); }
        if (one.tagName === 'SELECT') { one.selectedIndex = Math.floor(pick * 997) % one.options.length; one.dispatchEvent(new Event('change', { bubbles: true })); } else one.click();
        return `#${one.id}` === '#' ? one.textContent.trim().slice(0, 30) : `#${one.id}`;
      }, pick));
      if (next() < .3) await page.waitForTimeout(80);
      expect(errors, done.slice(-10).join(' → ')).toEqual([]);
    }
    // Still alive: the paper can be opened and read.
    await open();
    expect(errors, done.slice(-10).join(' → ')).toEqual([]);
  } finally {
    server.closeAllConnections();
    await new Promise(r => server.close(r));
    await rm(dataDir, { recursive: true, force: true });
  }
});
