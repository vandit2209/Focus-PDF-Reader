/** Updating on a Mac through the app's own main process, where macOS may refuse. */
import { _electron, expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

test.skip(process.platform !== 'darwin' || process.getuid?.() === 0, 'About the Mac app');
const ID = 'io.github.vandit2209.margin';
async function makeApp(place, version, engine) {
  const app = join(place, 'Margin.app');
  await mkdir(join(app, 'Contents/MacOS'), { recursive: true });
  await mkdir(join(app, 'Contents/Resources'));
  await writeFile(join(app, 'Contents/MacOS/Margin'), '#!/bin/sh\n', { mode: 0o755 });
  await writeFile(join(app, 'Contents/Resources/engine.bin'), Buffer.concat([engine, Buffer.from(version)]));
  await writeFile(join(app, 'Contents/Info.plist'), `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleExecutable</key><string>Margin</string><key>CFBundleIdentifier</key><string>${ID}</string><key>CFBundlePackageType</key><string>APPL</string><key>CFBundleShortVersionString</key><string>${version}</string></dict></plist>`);
  execFileSync('codesign', ['--force', '--sign', '-', app], { stdio: 'ignore' });
  return app;
}
const update = test.extend({ margin: async ({}, use) => {
  const folder = await realpath(await mkdtemp(join(tmpdir(), 'margin-update-'))), engine = randomBytes(30 * 65536), published = join(folder, 'published'), data = join(folder, 'Margin Desktop');
  const installed = await makeApp(join(folder, 'Applications'), '1.0.0', engine), fresh = await makeApp(join(folder, 'new'), '2.0.0', engine);
  await mkdir(published);
  await mkdir(data);
  await writeFile(join(data, 'settings.json'), JSON.stringify({ askedToMove: true, autoUpdate: false }));
  const target = join(published, 'Margin-2.0.0-mac');
  execFileSync(process.execPath, ['desktop/pieces.mjs', fresh, '2.0.0', target]);
  await writeFile(`${target}.dmg`, randomBytes(5e6)); // Never to be asked for.
  const assets = await Promise.all((await readdir(published)).map(async name => { const bytes = await readFile(join(published, name)); return { name, size: bytes.length, digest: `sha256:${createHash('sha256').update(bytes).digest('hex')}` }; }));
  await writeFile(join(published, 'latest.json'), JSON.stringify({ assets }));
  const app = await _electron.launch({ args: [resolve('tests/update-main.mjs')], env: { ...process.env, MARGIN_TEST_APP: installed, MARGIN_TEST_FOLDER: folder } });
  const page = await app.firstWindow();
  await expect(page.locator('html')).toHaveClass(/in-app/);
  await use({ app, page, installed, fresh, data, published, seen: key => app.evaluate((_, key) => test[key], key), answer: n => app.evaluate((_, n) => { test.answers.push(...n); }, n) });
  await chmod(join(installed, '..'), 0o755);
  await app.close().catch(() => {});
  await rm(folder, { recursive: true, force: true });
} });

update('when macOS refuses, the new version that is already here is handed over, not downloaded again', async ({ margin }) => {
  const { app, page, installed, fresh, data } = margin, button = page.locator('#updateButton'), status = page.locator('#updateStatus');
  await page.locator('#settingsButton').click();
  await page.locator('#settingsUpdatesTab').click();
  await button.click();
  await expect(button).toHaveText('Update');
  await button.click();
  await expect(button).toHaveText('Restart to update');
  await chmod(join(installed, '..'), 0o555); // As macOS does without its App Management permission.
  await margin.answer([0, 1]); // Restart; then later.
  await button.click();
  await expect(button).toHaveText('Install');
  await expect(status).toHaveText('Margin 2.0.0 is ready.');
  const [, refusal] = await margin.seen('asked');
  expect(refusal.message).toContain('did not let Margin replace itself');
  expect(refusal.detail).toContain('already downloaded');
  expect(await margin.seen('opened')).toEqual([]);
  expect(await readFile(join(data, 'updates.log'), 'utf8')).toMatch(/Replacing 1\.0\.0 with 2\.0\.0: .*(EACCES|EPERM)/);
  // Now it is shown for dragging over, and Margin closes.
  const closed = new Promise(done => app.process().once('exit', done)), opened = app.evaluate(() => new Promise(done => { const wait = setInterval(() => { if (test.opened.length) { clearInterval(wait); done({ opened: test.opened, loaded: test.loaded }); } }, 5); }));
  await margin.answer([0]);
  await button.click();
  const result = await opened;
  await closed;
  expect(result.loaded.filter(name => name.endsWith('.dmg'))).toEqual([]);
  expect((await readdir(result.opened[0])).sort()).toEqual(['Applications', 'Margin.app']);
  execFileSync('diff', ['-r', join(result.opened[0], 'Margin.app'), fresh]);
  expect(await readFile(join(installed, 'Contents/Info.plist'), 'utf8')).toContain('1.0.0'); // The old one is whole.
});
update('the whole app is downloaded only after its size was shown', async ({ margin }) => {
  const { page, published, data } = margin, button = page.locator('#updateButton');
  await rm(join(published, 'Margin-2.0.0-mac.pieces'));
  await page.locator('#settingsButton').click();
  await page.locator('#settingsUpdatesTab').click();
  await button.click();
  await expect(button).toHaveText('Update');
  await button.click();
  await expect(button).toHaveText('Download it all (5 MB)');
  await expect(page.locator('#updateStatus')).toContainText('A small update was not possible');
  expect((await margin.seen('loaded')).filter(name => name.endsWith('.dmg'))).toEqual([]);
  expect((await readFile(join(data, 'updates.log'), 'utf8')).match(/Small update to 2\.0\.0: GitHub answered 404/g)).toHaveLength(2);
  await button.click();
  await expect.poll(async () => (await margin.seen('loaded')).includes('Margin-2.0.0-mac.dmg')).toBe(true);
});
