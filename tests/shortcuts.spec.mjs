import { test, expect } from '@playwright/test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createLibrary } from '../scripts/library.mjs';
import { createServer } from '../scripts/server.mjs';
const url = 'http://127.0.0.1:4273';
async function open(page) {
  await page.locator('#fileInput').setInputFiles('dist/sample.pdf');
  await expect(page.locator('#fileInfo')).toContainText('saved locally');
}
const row = (page, id) => page.locator(`.shortcut-row[data-action="${id}"]`);
const status = page => page.locator('#status');

test('shortcuts can be recorded, combined, moved, cleared and put back', async ({ page }) => {
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(url);
  await open(page);
  await page.keyboard.press('?');
  const dialog = page.locator('#helpDialog'), message = page.locator('#shortcutMessage');
  await expect(dialog).toBeVisible();
  await page.screenshot({ path: 'tests/shortcuts.png' });
  // One key.
  await row(page, 'highlight').locator('.shortcut-key').click();
  await expect(row(page, 'highlight').locator('.recording')).toHaveText('Press keys…');
  await page.screenshot({ path: 'tests/shortcuts-recording.png' });
  await page.keyboard.press('j');
  await expect(row(page, 'highlight').locator('.shortcut-key')).toHaveText('J');
  // A combination, for an action that had none; Escape while recording changes nothing and keeps the guide open.
  await row(page, 'green').locator('.shortcut-add').click();
  await page.keyboard.press('Escape');
  await expect(message).toHaveText('Nothing was changed.');
  await expect(dialog).toBeVisible();
  await row(page, 'green').locator('.shortcut-add').click();
  await page.keyboard.press('Control+Alt+g');
  await expect(row(page, 'green').locator('.shortcut-key')).toHaveCount(1);
  // Taken: asked first. Not allowed: explained.
  await row(page, 'underline').locator('.shortcut-key').click();
  await page.keyboard.press('Tab');
  await expect(message).toContainText('needed for getting around');
  await page.keyboard.press('n');
  await expect(message).toContainText('N already does “Start / finish a note”');
  await page.screenshot({ path: 'tests/shortcuts-taken.png' });
  await message.getByRole('button', { name: /^Use N/ }).click();
  await expect(row(page, 'underline').locator('.shortcut-key')).toHaveText('N');
  await expect(row(page, 'note').locator('.shortcut-key')).toHaveCount(0);
  await row(page, 'mode').locator('.shortcut-drop').click();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  // They work, the old ones do not, and hints follow; also after a reload.
  for (const reload of [false, true]) {
    if (reload) { await page.reload(); await expect(page.locator('#welcome kbd[data-key="highlight"]')).toHaveText('J'); await open(page); }
    await page.locator('#viewport').focus();
    await page.keyboard.press('h'); await page.keyboard.press('s');
    await expect(page.locator('.mark.preview')).toHaveCount(0);
    await expect(page.locator('#wordMode')).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('j');
    await expect(status(page)).toContainText('Highlight preview · move to the end, then J to finish');
    await page.keyboard.press('Escape');
    await page.keyboard.press('n');
    await expect(status(page)).toContainText('Underline preview');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+Alt+g');
    await expect(page.locator('#colors [data-color="green"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#highlightButton')).toHaveAttribute('title', 'Start or finish highlight (J)');
    await expect(page.locator('#noteButton')).toHaveAttribute('title', 'Start or finish a note');
    await page.locator('#colors [data-color="yellow"]').click();
  }
  // One action back, taking its key again; then everything.
  await page.locator('#helpButton').click();
  // The instruction stays in view beside the last shortcut, also on a phone.
  for (const [width, height] of [[1440, 700], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await row(page, 'help').locator('.shortcut-add').click();
    await expect(message).toContainText('Press the new keys');
    await page.screenshot({ path: `tests/shortcuts-scrolled-${width}.png` });
    await expect(message).toBeInViewport({ ratio: 1 });
    expect(await dialog.evaluate(d => d.scrollWidth - d.clientWidth)).toBeLessThanOrEqual(0);
    await page.keyboard.press('Escape');
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await row(page, 'note').locator('.shortcut-reset').click();
  await expect(row(page, 'note').locator('.shortcut-key')).toHaveText('N');
  await expect(row(page, 'underline').locator('.shortcut-key')).toHaveCount(0);
  await page.locator('#shortcutReset').click();
  await expect(row(page, 'highlight').locator('.shortcut-key')).toHaveText('H');
  await expect(page.locator('#shortcutReset')).toBeDisabled();
  expect(await page.evaluate(() => localStorage.getItem('margin:shortcuts'))).toBeNull();
  expect(errors).toEqual([]);
});
test('every action without keys does its job once it has some', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('margin:shortcuts', JSON.stringify({ sidebar: ['b'], zoomIn: ['Ctrl+Alt+i'], zoomFit: ['0'], layout: ['l'], recents: ['r'], home: ['Shift+h'], next: ['Alt+ArrowRight'],
    red: ['1'], nextQuestion: ['.'], previousQuestion: [','], exportNotes: ['e'], askChatGPT: ['Ctrl+Enter'] })));
  await page.goto(url);
  await page.keyboard.press('r');
  await expect(page.locator('#recentsDialog')).toBeVisible(); // Also without a PDF.
  await page.keyboard.press('Escape');
  await open(page);
  await expect(status(page)).toContainText('← and ⌥→ to move'.replace('⌥→', process.platform === 'darwin' ? '⌥→' : 'Alt + →'));
  await page.keyboard.press('b');
  await expect(page.locator('#documentSidebar')).toBeHidden();
  await page.keyboard.press('Control+Alt+i');
  await expect(page.locator('#zoomLabel')).toContainText('%');
  await page.keyboard.press('0');
  await expect(page.locator('#zoomLabel')).toHaveText('Fit');
  await page.keyboard.press('l');
  await expect(page.locator('#bookLayout')).toHaveValue('spread');
  await expect(page.locator('#bookLayout')).toBeEnabled();
  await page.keyboard.press('l');
  await expect(page.locator('#bookLayout')).toHaveValue('single');
  await expect(page.locator('#bookLayout')).toBeEnabled();
  await page.keyboard.press('1');
  await expect(page.locator('#colors [data-color="red"]')).toHaveAttribute('aria-pressed', 'true');
  for (const text of ['One?', 'Two?']) {
    await page.keyboard.press('q'); await page.keyboard.press('q');
    await page.locator('#askQuestion').fill(`${text} r b l 1 .`); // In a field these are letters.
    await page.locator('#askClose').click();
    await page.keyboard.press('PageDown');
    await expect(page.locator('#position')).toHaveText(`Page ${text === 'One?' ? 2 : 3} of 3`);
  }
  await page.keyboard.press(',');
  await expect(page.locator('#askQuestion')).toHaveValue(/^Two\?/);
  await page.keyboard.press(',');
  await expect(page.locator('#askQuestion')).toHaveValue(/^One\?/);
  await page.keyboard.press('.');
  await expect(page.locator('#askQuestion')).toHaveValue(/^Two\?/);
  const download = page.waitForEvent('download');
  await page.keyboard.press('e');
  expect((await download).suggestedFilename()).toContain('notes');
  // Searching works from a field too.
  await page.locator('#askQuestion').focus();
  await page.keyboard.press('ControlOrMeta+f');
  await expect(page.locator('#searchInput')).toBeFocused();
  await page.locator('#viewport').focus();
  await page.keyboard.press('Shift+h');
  await expect(page.locator('#welcome')).toBeVisible();
});

test('keys can be exported, imported in another browser, and the import undone', async ({ page, browser }) => {
  await page.goto(url);
  await page.keyboard.press('?');
  await expect(page.locator('#shortcutPlace')).toHaveText('this browser');
  await row(page, 'highlight').locator('.shortcut-key').click();
  await page.keyboard.press('j');
  const waiting = page.waitForEvent('download');
  await page.locator('#shortcutExport').click();
  const download = await waiting, file = await download.path();
  expect(download.suggestedFilename()).toBe('margin-shortcuts.json');
  const context = await browser.newContext(), other = await context.newPage(), message = other.locator('#shortcutMessage');
  await other.goto(url);
  await other.keyboard.press('?');
  await other.locator('#shortcutFile').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{}') });
  await expect(message).toHaveText('That is not a Margin shortcuts file.');
  const key = row(other, 'highlight').locator('.shortcut-key');
  await expect(key).toHaveText('H');
  await other.locator('#shortcutFile').setInputFiles({ name: 'margin-shortcuts.json', mimeType: 'application/json', buffer: await readFile(file) });
  await expect(key).toHaveText('J');
  await message.getByRole('button').click();
  await expect(key).toHaveText('H');
  await other.locator('#shortcutFile').setInputFiles({ name: 'margin-shortcuts.json', mimeType: 'application/json', buffer: await readFile(file) });
  await expect(key).toHaveText('J');
  await other.reload();
  await expect(other.locator('#welcome kbd[data-key="highlight"]')).toHaveText('J');
  await context.close();
});
test('the local version keeps keys in its folder, whatever the browser forgets', async ({ page, browser }) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'margin-keys-')), root = resolve('dist');
  let library;
  const server = createServer({ root, library: { handle: (...args) => library.handle(...args) } });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const { port } = server.address(), home = `http://127.0.0.1:${port}`;
  library = createLibrary({ dataDir, port, root, find: async () => [], picker: null });
  const shown = p => p.locator('#welcome kbd[data-key="highlight"]'), onDisk = async () => JSON.parse(await readFile(join(dataDir, 'shortcuts.json'), 'utf8').catch(() => '{}')).shortcuts;
  try {
    // Keys chosen before this version are taken along.
    await page.addInitScript(() => { if (!sessionStorage.seeded) { sessionStorage.seeded = 1; localStorage.setItem('margin:shortcuts', '{"underline":["y"]}'); } });
    await page.goto(home);
    await expect.poll(onDisk).toEqual({ underline: ['y'] });
    await page.keyboard.press('?');
    await expect(page.locator('#shortcutPlace')).toHaveText('Margin’s folder on this computer');
    await row(page, 'highlight').locator('.shortcut-key').click();
    await page.keyboard.press('j');
    await expect.poll(onDisk).toEqual({ underline: ['y'], highlight: ['j'] });
    await page.evaluate(() => localStorage.clear()); // As Safari may do.
    await page.reload();
    await expect(shown(page)).toHaveText('J');
    const context = await browser.newContext(), other = await context.newPage();
    await other.goto(home);
    await expect(shown(other)).toHaveText('J');
    await other.keyboard.press('?');
    await other.locator('#shortcutReset').click();
    await expect.poll(onDisk).toEqual({});
    await context.close();
    await page.reload(); // This browser still remembers J, but the reset is newer.
    await expect(shown(page)).toHaveText('H');
  } finally { server.close(); server.closeAllConnections(); await rm(dataDir, { recursive: true, force: true }); }
});
