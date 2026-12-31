/** Starts desktop/main.mjs as if it were the installed Mac app in MARGIN_TEST_APP, for update.spec.mjs.
 *  Its folder, the files on GitHub and the system's windows are stand-ins; the rest is the real thing. */
import { app, BrowserWindow, dialog, shell, systemPreferences } from 'electron';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const { MARGIN_TEST_APP: installed, MARGIN_TEST_FOLDER: folder } = process.env;
Object.defineProperty(app, 'isPackaged', { value: true });
app.getVersion = () => '1.0.0';
app.setPath('appData', folder);
process.execPath = join(installed, 'Contents/MacOS/Margin');
systemPreferences.setUserDefault = () => {};
app.setActivationPolicy('accessory');
BrowserWindow.prototype.show = BrowserWindow.prototype.showInactive;
globalThis.test = { asked: [], answers: [], opened: [], loaded: [] };
dialog.showMessageBox = async (...all) => { test.asked.push(all.at(-1)); return { response: test.answers.shift() ?? all.at(-1).cancelId ?? 0 }; };
shell.openPath = async path => { test.opened.push(path); return ''; };
shell.openExternal = async () => {};
globalThis.fetch = async (address, { headers = {} } = {}) => {
  const name = String(address).split('/').at(-1);
  if (name === 'latest') return new Response(null, { status: 302, headers: { location: 'https://github.com/vandit2209/Focus-PDF-Reader/releases/tag/v2.0' } });
  test.loaded.push(name);
  const bytes = await readFile(join(folder, 'published', name)).catch(() => null), range = /^bytes=(\d+)-(\d+)$/.exec(headers.Range ?? '');
  if (!bytes) return new Response('', { status: 404 });
  return range ? new Response(bytes.subarray(+range[1], +range[2] + 1), { status: 206 }) : new Response(bytes);
};
await import('../desktop/main.mjs');
