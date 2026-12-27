/** Tries a finished, installed app the way a person meets it:
 *    node tests/packaged.mjs <program> [scratch folder]
 *  It uses the app's real folder, so it refuses to run where Margin is already in use. */
import { chromium, expect } from '@playwright/test';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import net from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PDFDocument, PDFName } from 'pdf-lib';
import { makePDF, mark, ready, saved } from './app.mjs';

const program = resolve(process.argv[2]), folder = process.argv[3] ? resolve(process.argv[3]) : await mkdtemp(join(tmpdir(), 'margin-packaged-'));
const data = join(process.platform === 'darwin' ? join(homedir(), 'Library/Application Support') : process.platform === 'win32' ? process.env.APPDATA : process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'Margin Desktop');
if (existsSync(data)) throw Error(`${data} exists: Margin is in use here, so this check would touch someone's data.`);
await mkdir(folder, { recursive: true });
await mkdir(data, { recursive: true });
await writeFile(join(data, 'settings.json'), JSON.stringify({ askedToMove: true, autoUpdate: false })); // No question on screen, no request to GitHub.
const pdf = join(folder, 'Installed.pdf');
await writeFile(pdf, await makePDF());

// The program must not double as a plain Node or accept a debugger.
const asNode = spawnSync(program, ['-e', 'console.log("ran as node")', '--version'], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: '--require=/nonexistent.js' }, timeout: 4000, encoding: 'utf8' });
expect(`${asNode.stdout}`).not.toContain('ran as node');
await new Promise(r => setTimeout(r, 1500));

const port = await new Promise(done => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => done(port)); }); });
const started = Date.now();
const app = spawn(program, [`--remote-debugging-port=${port}`, '--inspect=0', pdf], { stdio: ['ignore', 'pipe', 'pipe'] });
let output = '';
for (const stream of [app.stdout, app.stderr]) stream.on('data', d => { output += d; });
try {
  let browser;
  for (let i = 0; !browser; i++) try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`); } catch (error) { if (i > 60) throw error; await new Promise(r => setTimeout(r, 500)); }
  const page = await expect.poll(() => browser.contexts()[0]?.pages().find(p => p.url().startsWith('margin://app/')) ?? null, { timeout: 45000 }).not.toBeNull()
    .then(() => browser.contexts()[0].pages().find(p => p.url().startsWith('margin://app/')));
  page.on('pageerror', error => console.error(error.message));
  await expect(page.locator('#fileInfo')).toContainText('·', { timeout: 30000 });
  await ready(page);
  console.log(`opened the PDF it was given ${Date.now() - started} ms after starting`);
  await expect(page).toHaveTitle('Installed – Margin');
  await mark(page);
  await saved(page);
  const doc = await PDFDocument.load(await readFile(pdf), { updateMetadata: false });
  expect(doc.getPage(0).node.lookup(PDFName.of('Annots')).size()).toBe(1);
  console.log('a mark was saved into the PDF');
  expect(await page.evaluate(async () => (await (await fetch('./api/session')).json()).chatgpt)).toBe(true);
  expect(output).not.toMatch(/Debugger listening/);
  if (process.platform !== 'win32') {
    const all = execFileSync('sh', ['-c', `lsof -nP -a -iTCP -sTCP:LISTEN -p $(pgrep -g $(ps -o pgid= -p ${app.pid} | tr -d ' ') | paste -sd, -) || true`], { encoding: 'utf8' });
    const ports = [...all.matchAll(/:(\d+) \(LISTEN\)/g)].map(m => Number(m[1])).filter(p => p !== port);
    expect(ports).toEqual([]);
    console.log('it listens on no port of its own');
  }
  await page.evaluate(() => window.close()).catch(() => {});
  await browser.close().catch(() => {});
} catch (error) {
  console.error('Installed app output:', output);
  console.error('App exit:', app.exitCode, app.signalCode);
  throw error;
} finally {
  const ended = new Promise(done => app.on('exit', done));
  setTimeout(() => app.exitCode === null && app.kill('SIGTERM'), 1500);
  await Promise.race([ended, new Promise(r => setTimeout(r, 15000))]);
  if (app.exitCode === null && app.signalCode === null) { app.kill('SIGKILL'); console.log('it had to be stopped by force'); process.exitCode = 1; }
}
console.log(`fine; its folder: ${data}\nthe marked PDF: ${pdf}`);
process.exit();
