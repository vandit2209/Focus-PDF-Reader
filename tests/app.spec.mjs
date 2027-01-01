import { test as base, expect } from '@playwright/test';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, symlink, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import electron from 'electron';
import { PDFDocument, PDFName } from 'pdf-lib';
import { mark, ready, saved, startApp } from './app.mjs';

const SITE = 'http://127.0.0.1:4273'; // Margin with no access to files, as on GitHub Pages.
const test = base.extend({ margin: async ({}, use) => { const margin = await startApp(); await use(margin); await margin.end(); } });
const kinds = async path => {
  const doc = await PDFDocument.load(await readFile(path), { updateMetadata: false });
  return doc.getPages().flatMap(p => { const a = p.node.lookup(PDFName.Annots); return a ? a.asArray().map(r => doc.context.lookup(r).lookup(PDFName.of('Subtype')).decodeText()) : []; }).sort();
};
const sign = pdf => {
  const sig = pdf.context.register(pdf.context.obj({ FT: 'Sig', T: 'Signature1', Type: 'Annot', Subtype: 'Widget', Rect: [0, 0, 0, 0], V: { Type: 'Sig', Filter: 'Adobe.PPKLite', ByteRange: [0, 1, 2, 3] } }));
  pdf.catalog.set(PDFName.of('AcroForm'), pdf.context.obj({ SigFlags: 3, Fields: [sig] }));
};

test('everything marked in the app is there when the same PDF is opened on the website, and back again', async ({ margin, page: site }) => {
  const { page } = margin, path = await margin.write('Paper.pdf');
  await margin.open(path);
  await mark(page, 'h');
  for (let i = 0; i < 2; i++) await page.keyboard.press('ArrowRight');
  await mark(page, 'u');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('q');
  await page.keyboard.press('q');
  await page.locator('#askQuestion').fill('What follows?');
  await page.locator('#askAnswer').fill('**Another** sentence, with $x^2$.');
  const png = await page.evaluate(async () => { const c = document.createElement('canvas'); c.width = 320; c.height = 200; c.getContext('2d').fillRect(0, 0, 99, 99); return [...new Uint8Array(await (await new Promise(r => c.toBlob(r))).arrayBuffer())]; });
  await page.locator('#imageInput').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: Buffer.from(png) });
  await expect(page.locator('.thumb-image img')).toHaveCount(1);
  await expect.poll(() => kinds(path), { timeout: 15000 }).toEqual(['Highlight', 'Highlight', 'Underline']);
  await saved(page);
  const count = await page.locator('#annotationCount').textContent();

  await site.goto(SITE);
  await site.locator('#fileInput').setInputFiles(path);
  await ready(site);
  await expect(site.locator('#annotationCount')).toHaveText(count);
  await site.locator('.note-flag').first().click();
  await expect(site.locator('#askQuestion')).toHaveValue('What follows?');
  await expect(site.locator('#askAnswer')).toHaveValue('**Another** sentence, with $x^2$.');
  expect(await site.locator('.thumb-image img').evaluate(async i => { await i.decode(); return i.naturalWidth; })).toBe(320);
  // Change it there and bring the file home.
  await site.locator('#answerEdit').click();
  await site.locator('#askAnswer').fill('Changed on the website.');
  await site.evaluate(() => { window.showSaveFilePicker = undefined; });
  const [download] = await Promise.all([site.waitForEvent('download'), site.locator('#saveButton').click()]);
  await download.saveAs(margin.path('Back.pdf'));
  await margin.open(margin.path('Back.pdf'));
  await expect(page.locator('#annotationCount')).toHaveText(count);
  await page.locator('.note-flag').first().click();
  await expect(page.locator('#askAnswer')).toHaveValue('Changed on the website.');
  expect(margin.problems).toEqual([]);
});

test('closing the window or quitting right after a mark still puts it in the PDF', async ({ margin }) => {
  const path = await margin.write('Quick.pdf');
  await margin.open(path);
  await mark(margin.page);
  await margin.app.evaluate(({ app }) => app.quit()).catch(() => {});
  await expect.poll(() => kinds(path), { timeout: 15000 }).toEqual(['Highlight']);
  await expect.poll(() => margin.process.exitCode !== null, { timeout: 15000 }).toBe(true);
  expect((await readdir(margin.docs)).sort()).toEqual(['Quick.pdf']); // No half-written copy is left behind.
  const again = await startApp({ folder: margin.folder, args: [path] }); // As from "Open with".
  await ready(again.page);
  await expect(again.page.locator('#annotationCount')).toHaveText('1 mark');
  await again.app.close();
});

test('PDFs opened from outside get their own window, and the same one is not opened twice', async ({ margin }) => {
  const a = await margin.write('A.pdf'), b = await margin.write('B.pdf');
  const again = (...args) => new Promise(done => spawn(electron, [resolve('.'), ...args], { env: { ...process.env, MARGIN_DATA: margin.data }, stdio: 'ignore' }).on('exit', done));
  const titles = () => margin.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map(w => w.getTitle()).sort());
  await again(a);
  await ready(margin.page); // The empty window takes the first.
  await expect.poll(titles).toEqual(['A – Margin']);
  await again(b, '--some-flag', join(margin.docs, 'missing.pdf'));
  await expect.poll(titles, { timeout: 15000 }).toEqual(['A – Margin', 'B – Margin']);
  await again(a);
  await again(new URL(`file://${b}`).href);
  expect(await titles()).toEqual(['A – Margin', 'B – Margin']);
  await margin.menu('New Window');
  await expect.poll(titles).toHaveLength(3);
});

test('a dropped file is tied to where it is; Margin’s own folder is refused for PDFs', async ({ margin }) => {
  const { page } = margin, path = await margin.write('Dropped.pdf');
  await writeFile(margin.path('Copy.pdf'), await readFile(path)); // An identical copy confuses nothing.
  await page.locator('#fileInput').setInputFiles(path);
  await ready(page);
  await expect(page.locator('#fileInfo')).toContainText('saves to this file');
  await mark(page);
  await expect.poll(() => kinds(path), { timeout: 15000 }).toEqual(['Highlight']);
  expect(await kinds(margin.path('Copy.pdf'))).toEqual([]);
  await mkdir(join(margin.data, 'mine'), { recursive: true });
  await writeFile(join(margin.data, 'mine/Inside.pdf'), await readFile(path));
  await symlink(join(margin.data, 'mine'), join(margin.docs, 'link'));
  for (const place of [join(margin.data, 'mine/Inside.pdf'), join(margin.docs, 'link/Inside.pdf')]) {
    await margin.script('picks', place);
    await page.keyboard.press('Escape');
    await page.locator('#openButton').click();
    await expect(page.locator('#toast')).toContainText('belongs to Margin itself');
    await page.evaluate(() => { document.querySelector('#toast').textContent = ''; });
  }
});

test('ChatGPT sign-in opens the usual browser, and its local listener is gone afterwards', async ({ margin }) => {
  const { page } = margin;
  await margin.open(await margin.write('Ask.pdf'));
  await page.keyboard.press('q');
  await page.keyboard.press('q');
  await page.locator('#settingsButton').click(); // This computer may have Claude, and then no sign-in is offered beside the question.
  await page.locator('#settingsAccountsTab').click();
  await page.getByRole('button', { name: 'Continue with ChatGPT' }).click();
  await expect.poll(() => margin.seen('links')).toHaveLength(1);
  const url = new URL((await margin.seen('links'))[0]), back = new URL(url.searchParams.get('redirect_uri'));
  expect(url.origin).toBe('https://auth.openai.com');
  expect(back.hostname).toBe('127.0.0.1');
  expect((await fetch(back)).status).toBe(404); // Listening, but only for the right answer.
  await page.locator('#aiCancel').click();
  await expect.poll(() => fetch(back).then(() => 'open', () => 'closed')).toBe('closed');
  expect(await margin.app.windows()).toHaveLength(1);
});

test('hostile code inside a page reaches neither the network, the computer, nor another page', async ({ margin }) => {
  const { page } = margin, hits = [];
  const evil = http.createServer((req, res) => { hits.push(req.url); res.setHeader('Access-Control-Allow-Origin', '*'); res.end('x'); });
  await new Promise(r => evil.listen(0, '127.0.0.1', r));
  const at = `http://127.0.0.1:${evil.address().port}`;
  await margin.open(await margin.write('Victim.pdf'));
  // As bad as it gets: the attacker already runs code in Margin's own page.
  const got = await page.evaluate(async at => {
    const outcome = work => Promise.resolve().then(work).then(v => `yes ${v}`, () => 'no');
    const out = {};
    out.node = [typeof require, typeof process, typeof module, typeof Buffer].join();
    out.bridge = Object.keys(window.marginApp).sort().join();
    out.fetch = await outcome(() => fetch(`${at}/fetch`));
    out.image = await outcome(() => new Promise((ok, no) => { const i = new Image(); i.onload = ok; i.onerror = no; i.src = `${at}/image`; }));
    out.socket = await outcome(() => new Promise((ok, no) => { const s = new WebSocket(at.replace('http', 'ws')); s.onopen = ok; s.onerror = no; }));
    out.beacon = navigator.sendBeacon(`${at}/beacon`, 'x');
    out.file = await outcome(() => fetch('file:///etc/passwd').then(r => r.text()));
    out.outside = await outcome(async () => { const r = await fetch('margin://app/%2e%2e%2fpackage.json'); if (!r.ok) throw 0; return r.text(); });
    out.source = await outcome(async () => { const r = await fetch('margin://app/../desktop/main.mjs'); if (!r.ok) throw 0; return r.text(); });
    out.noToken = (await fetch('margin://app/api/files')).status;
    out.camera = await outcome(() => navigator.mediaDevices.getUserMedia({ video: true }));
    out.location = await outcome(() => new Promise((ok, no) => navigator.geolocation.getCurrentPosition(ok, no)));
    out.clipboard = await outcome(() => navigator.clipboard.readText());
    window.ran = false;
    const script = document.createElement('script');
    script.textContent = 'window.ran = true';
    document.body.append(script);
    const link = document.createElement('div');
    link.innerHTML = '<img src=x onerror="window.ran = true">';
    document.body.append(link);
    out.evaluated = await outcome(() => (0, eval)('1'));
    // A frame inside the page has less: not even the file library.
    const frame = document.createElement('iframe');
    frame.src = `${at}/frame`;
    document.body.append(frame);
    const demo = document.createElement('iframe');
    demo.setAttribute('sandbox', 'allow-scripts');
    demo.src = 'demo.html';
    const said = new Promise(done => addEventListener('message', e => done(e.data)));
    demo.onload = () => { demo.onload = null; demo.contentWindow.postMessage(`<script>(async () => {
      const t = async w => { try { await w(); return 'yes'; } catch { return 'no'; } };
      parent.postMessage([typeof marginApp, await t(() => fetch('margin://app/api/session')), await t(() => fetch('${at}/demo')), await t(() => parent.document.title), await t(() => localStorage.length), await t(() => { top.location = '${at}/top'; })].join(), '*');
    })()<\/script>`, '*'); };
    document.body.append(demo);
    out.demo = await Promise.race([said, new Promise(r => setTimeout(() => r('silent'), 4000))]);
    window.open(`${at}/popup`);
    window.open('file:///etc/passwd');
    window.open('margin://app/api/session');
    window.open('smb://example.org/share');
    out.offer = await outcome(() => marginApp.offer(new File(['%PDF-'], 'Made up.pdf')));
    await new Promise(r => setTimeout(r, 300));
    out.ran = window.ran;
    return out;
  }, at);
  expect(got).toMatchObject({ node: 'undefined,undefined,undefined,undefined', fetch: 'no', image: 'no', socket: 'no', file: 'no', outside: 'no', source: 'no', noToken: 401,
    camera: 'no', location: 'no', clipboard: 'no', evaluated: 'no', ran: false, demo: 'undefined,no,no,no,no,no' });
  expect(got.bridge).toBe('hello,left,notes,offer,onCommand,onLeave,onOpen,onUpdate,report,uninstall,update');
  await page.evaluate(at => { location.href = `${at}/navigate`; }, at);
  await page.waitForTimeout(400);
  // Asked directly: Playwright itself keeps waiting for the navigation that was refused.
  expect(await page.evaluate(() => [location.origin, document.querySelector('#fileInfo').textContent])).toEqual(['margin://app', '3 pages · saves to this file']);
  expect(hits).toEqual([]);
  // Only web links leave, and only through the browser.
  expect(await margin.seen('links')).toEqual([`${at}/popup`]);
  expect(await margin.app.windows()).toHaveLength(1);
  const prefs = await margin.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences());
  expect(prefs).toMatchObject({ sandbox: true, contextIsolation: true, nodeIntegration: false });
  evil.close();
});

test('uninstalling removes Margin’s folder and nothing else, and warns about marks only it has', async ({ margin }) => {
  const { page } = margin, path = await margin.write('Kept.pdf'), signed = await margin.write('Signed contract.pdf', sign);
  await writeFile(join(margin.folder, 'neighbour.txt'), 'not ours');
  await margin.open(signed);
  await mark(page);
  await margin.open(path);
  await mark(page); // Not yet saved when Uninstall is pressed.
  await expect(page.locator('#annotationCount')).toHaveText('1 mark');
  const untouched = await readFile(signed);
  await page.locator('#settingsButton').click();
  await page.locator('#settingsUninstallTab').click();
  await expect(page.locator('#settingsUninstall')).toBeVisible();
  // The first time, change of mind: nothing happens.
  await margin.script('answers', 0, 1);
  await page.locator('#uninstallButton').click();
  await expect.poll(() => margin.seen('asked')).toHaveLength(1);
  const [asked] = await margin.seen('asked');
  expect(asked.detail).toContain('Your PDFs are not touched');
  expect(asked.detail).toContain('• Signed contract.pdf');
  expect(asked.detail).not.toContain('Kept.pdf');
  expect(asked.buttons[asked.defaultId]).toBe('Cancel');
  expect(existsSync(join(margin.data, 'library.json'))).toBe(true);
  await page.locator('#uninstallButton').click();
  await expect.poll(() => margin.process.exitCode !== null, { timeout: 15000 }).toBe(true);
  await expect.poll(() => existsSync(margin.data), { timeout: 15000 }).toBe(false);
  await new Promise(r => setTimeout(r, 1500));
  expect((await readdir(margin.folder)).sort()).toEqual(['docs', 'neighbour.txt']);
  expect((await readdir(margin.docs)).sort()).toEqual(['Kept.pdf', 'Signed contract.pdf']);
  expect(await kinds(path)).toEqual(['Highlight']);
  expect((await readFile(signed)).equals(untouched)).toBe(true);
});

test('uninstalling while a mark is being saved does not call it lost', async ({ margin }) => {
  const { page } = margin, path = await margin.write('Kept.pdf');
  await margin.open(path);
  await mark(page);
  await page.locator('#settingsButton').click();
  await page.locator('#settingsUninstallTab').click();
  // Pressed at the very moment the file is being written.
  await page.evaluate(() => new Promise(done => {
    const label = document.querySelector('#saveLabel');
    new MutationObserver((_, watcher) => { if (!label.textContent.startsWith('Saving')) return; watcher.disconnect(); document.querySelector('#uninstallButton').click(); done(); }).observe(label, { childList: true, characterData: true, subtree: true });
  }));
  await expect.poll(() => margin.seen('asked')).toHaveLength(1);
  expect((await margin.seen('asked'))[0].detail).not.toContain('Kept.pdf');
  expect(await kinds(path)).toEqual(['Highlight']);
});

test('a new version is announced once, can wait, and the choice to look for it is kept', async ({ margin }) => {
  const { page } = margin, news = state => margin.app.evaluate(({ BrowserWindow }, state) => BrowserWindow.getAllWindows()[0].webContents.send('margin:updates', { current: '1.1.1', latest: '9.9.0', progress: 0, auto: true, own: false, message: '', ...state }), state);
  await expect(page.locator('#updateNotice')).toBeHidden();
  await news({ phase: 'available' });
  await expect(page.locator('#updateNotice')).toContainText('Margin 9.9.0 is available. You have 1.1.1.');
  await expect(page.locator('#updateNoticeButton')).toHaveText('Download Margin 9.9.0');
  await page.locator('#updateLater').click();
  await expect(page.locator('#updateNotice')).toBeHidden();
  await news({ phase: 'ready' });
  await expect(page.locator('#updateNoticeButton')).toHaveText('Install');
  await margin.menu('Check for Updates…'); // The app itself asks GitHub here.
  await expect(page.locator('#settingsUpdates')).toBeVisible();
  await expect(page.locator('#newsText h2').first()).toHaveText(/^Margin \d/); // Its own notes, without opening GitHub.
  expect(await margin.seen('links')).toHaveLength(0);
  await expect(page.locator('#updateStatus')).not.toHaveText(/Looking|9\.9\.0/, { timeout: 25000 });
  await page.locator('#updateAuto').uncheck();
  await expect.poll(() => readFile(join(margin.data, 'settings.json'), 'utf8').then(JSON.parse).then(s => s.autoUpdate, () => null)).toBe(false);
  expect(margin.problems).toEqual([]);
});
