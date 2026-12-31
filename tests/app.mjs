/** Starts the app for tests: its own folder, scripted dialogs, no window in the way. */
import { _electron, expect } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { PDFDocument, StandardFonts } from 'pdf-lib';

export async function makePDF(change, pages = 3) {
  const pdf = await PDFDocument.create(), font = await pdf.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= pages; i++) pdf.addPage([612, 792]).drawText(`Page ${i} begins here. Another sentence follows it.`, { x: 60, y: 690, font, size: 16 });
  await change?.(pdf);
  return Buffer.from(await pdf.save());
}
/** What a promise gives, or undefined when that takes longer. */
async function within(ms, promise) {
  let timer;
  try { return await Promise.race([promise, new Promise(done => { timer = setTimeout(done, ms); })]); }
  finally { clearTimeout(timer); }
}
export async function startApp({ args = [], folder } = {}) {
  folder ??= await mkdtemp(join(tmpdir(), 'margin-app-'));
  const docs = join(folder, 'docs'), data = join(folder, 'Margin Desktop');
  await mkdir(docs, { recursive: true });
  const app = await _electron.launch({ args: [resolve('.'), ...args], env: { ...process.env, MARGIN_DATA: data } });
  const problems = [], child = app.process();
  const watch = page => {
    page.on('pageerror', e => problems.push(e.message));
    page.on('console', m => { if (m.type() === 'error') problems.push(m.text()); });
  };
  app.on('window', watch);
  // Native dialogs would wait for a person. Each answer is used once, in order.
  await app.evaluate(({ dialog, shell }) => {
    globalThis.test = { picks: [], saves: [], answers: [], asked: [], links: [], opened: [] };
    dialog.showOpenDialog = async () => { const path = test.picks.shift(); return { canceled: !path, filePaths: path ? [path] : [] }; };
    dialog.showSaveDialog = async (...all) => { test.suggested = all.at(-1).defaultPath; const path = test.saves.shift(); return { canceled: !path, filePath: path || '' }; };
    dialog.showMessageBox = async (...all) => { test.asked.push(all.at(-1)); return { response: test.answers.shift() ?? all.at(-1).cancelId ?? 0 }; };
    shell.openExternal = async url => { test.links.push(url); };
    shell.openPath = async path => { test.opened.push(path); return ''; };
  });
  const page = await app.firstWindow();
  if (!problems.length) watch(page);
  await expect(page.locator('html')).toHaveClass(/in-app/);
  return {
    app, page, folder, docs, data, problems, process: child, path: name => join(docs, name),
    write: async (name, change, pages) => { await writeFile(join(docs, name), await makePDF(change, pages)); return join(docs, name); },
    script: (key, ...values) => app.evaluate((_, [key, values]) => { test[key].push(...values); }, [key, values]),
    seen: key => app.evaluate((_, key) => test[key], key),
    menu: label => app.evaluate(({ Menu }, label) => { const find = menu => menu.items.map(i => i.label === label ? i : i.submenu && find(i.submenu)).find(Boolean); find(Menu.getApplicationMenu()).click(); }, label),
    async open(path, on = page) { await this.script('picks', path); await on.locator('#openButton').click(); await expect(on.locator('#fileName')).toHaveText(basename(path)); await ready(on); },
    async end() {
      const quit = app.close().then(() => true, () => true);
      if (!await within(20000, quit)) {
        // Say what it is stuck in, rather than wait until the whole run gives up.
        const windows = await within(3000, app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map(w => `${w.getTitle()}${w.webContents.isLoading() ? ' (loading)' : ''}`)).catch(e => e.message));
        const stack = process.platform === 'darwin' ? spawnSync('sample', [String(child.pid), '1', '-mayDie'], { encoding: 'utf8' }).stdout.split('\n').slice(0, 70).join('\n') : '';
        child.kill('SIGKILL');
        throw Error(`Margin did not quit. Windows: ${JSON.stringify(windows ?? 'no answer')}. Problems: ${problems.join('; ')}\n${stack}`);
      }
      await rm(folder, { recursive: true, force: true });
    },
  };
}
export const ready = async page => {
  await expect(page.locator('#fileInfo')).toContainText('·');
  await expect(page.locator('.current-page[data-loaded=true]')).toBeVisible();
};
export const mark = async (page, key = 'h') => { await page.keyboard.press(key); await page.keyboard.press('ArrowRight'); await page.keyboard.press(key); };
export const saved = page => expect(page.locator('#saveLabel')).toHaveText('Saved', { timeout: 12000 });
