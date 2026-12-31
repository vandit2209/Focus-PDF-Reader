import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { existsSync } from 'node:fs';
import { chmod, mkdtemp, mkdir, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, normalize } from 'node:path';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { mayRequest } from '../desktop/bridge.mjs';
import { readIndex } from '../desktop/pieces.mjs';
import { createReplacer } from '../desktop/replace.mjs';
import { keychainItem } from '../scripts/credentials.mjs';
import { isOwn, planRemoval, startRemoval } from '../desktop/uninstall.mjs';
import { cleanVersion, createUpdates, isNewer, pickInstaller } from '../desktop/updates.mjs';

const own = { id: 'io.github.vandit2209.margin', name: 'Margin', packageName: 'margin-pdf-reader' };
const scratch = async t => { const folder = await mkdtemp(join(tmpdir(), 'margin-desktop-')); t.after(() => rm(folder, { recursive: true, force: true })); return folder; };
const put = async (path, text = 'x') => { await mkdir(join(path, '..'), { recursive: true }); await writeFile(path, text); return path; };

test('only newer, well-formed versions count as updates', () => {
  assert.equal(cleanVersion('v1.2'), '1.2.0');
  for (const bad of ['v1', '1.2.3-beta', '1.2.3;rm', '', null, '99999.1.1', 'v1.2.3.4']) assert.equal(cleanVersion(bad), null);
  assert.ok(isNewer('v1.10.0', '1.9.9'));
  assert.ok(!isNewer('1.1.1', '1.1.1') && !isNewer('1.0.9', '1.1.0') && !isNewer('junk', '1.0.0'));
});

test('an installer is used only from this project, with a published fingerprint', () => {
  const good = { name: 'Margin-1.2.0-mac.dmg', size: 5, digest: `sha256:${'a'.repeat(64)}`, browser_download_url: 'https://github.com/vandit2209/Focus-PDF-Reader/releases/download/v1.2/Margin-1.2.0-mac.dmg' };
  assert.equal(pickInstaller([{ name: 'other' }, good], '-mac.dmg').sha256, 'a'.repeat(64));
  for (const change of [{ digest: null }, { digest: 'sha256:short' }, { size: 0 }, { size: 9e9 }, { name: '../Margin-mac.dmg' }, { browser_download_url: 'https://github.com/someone/else/releases/download/v1/x-mac.dmg' }, { browser_download_url: 'http://github.com/vandit2209/Focus-PDF-Reader/releases/download/x' }])
    assert.equal(pickInstaller([{ ...good, ...change }], '-mac.dmg'), null, JSON.stringify(change));
  assert.equal(pickInstaller(null, '-mac.dmg'), null);
});

async function updating(t, { bytes = Buffer.from('the new version'), served = bytes, tag = 'v1.2', auto = true, replacer = null, list = true, forward = true, api = null } = {}) {
  const folder = join(await scratch(t), 'updates'), phases = [], kept = [];
  const name = 'Margin-1.2.0-mac.dmg', url = `https://github.com/vandit2209/Focus-PDF-Reader/releases/download/${tag}/${name}`;
  const releases = 'https://github.com/vandit2209/Focus-PDF-Reader/releases/', file = { name, size: bytes.length, digest: `sha256:${createHash('sha256').update(bytes).digest('hex')}` };
  const answers = {
    [`${releases}latest`]: () => forward ? new Response(null, { status: 302, headers: { location: `${releases}tag/${tag}` } }) : new Response('', { status: 503 }),
    [`${releases}download/${tag}/latest.json`]: () => list ? Response.json({ assets: [file] }) : new Response('', { status: 404 }),
    // GitHub's API is asked only when the test says so: it allows few questions an hour.
    'https://api.github.com/repos/vandit2209/Focus-PDF-Reader/releases/latest': () => api === 200 ? Response.json({ tag_name: tag, assets: [{ ...file, browser_download_url: url }] }) : api ? new Response('', { status: api }) : assert.fail('The API was asked'),
    [url]: () => new Response(served),
    [`https://raw.githubusercontent.com/vandit2209/Focus-PDF-Reader/${tag}/dist/whats-new.md`]: () => new Response('## Margin 1.2\nNew.'),
  };
  const fetch = async address => (answers[address] ?? (() => assert.fail(`Unexpected address ${address}`)))();
  const updates = createUpdates({ current: '1.1.1', folder, auto, ending: '-mac.dmg', replacer, fetch, tell: s => { if (phases.at(-1) !== s.phase) phases.push(s.phase); }, keepAuto: async on => kept.push(on) });
  return { updates, folder, phases, kept };
}
test('a new version is found, downloaded, checked and kept until the next start', async t => {
  const { updates, folder, phases, kept } = await updating(t);
  assert.equal(await updates.notes(), '');
  await Promise.all([updates.check(), updates.check()]);
  assert.equal(await updates.notes(), '## Margin 1.2\nNew.');
  assert.deepEqual([updates.state.phase, updates.state.latest], ['available', '1.2.0']);
  await updates.download();
  assert.deepEqual(phases, ['checking', 'available', 'downloading', 'ready']);
  assert.equal(await readFile(updates.file, 'utf8'), 'the new version');
  await updates.check(); // Does not throw away what is ready.
  assert.equal(updates.state.phase, 'ready');
  await updates.setAuto(false);
  assert.deepEqual(kept, [false]);
  await updates.tidy();
  assert.ok(!existsSync(folder));
});
test('a download that is not the published file is deleted, never offered', async t => {
  for (const served of [Buffer.from('an evil version'), Buffer.from('the new version, and more'), Buffer.from('short')]) {
    const { updates, folder } = await updating(t, { served });
    await updates.check();
    await updates.download();
    assert.equal(updates.state.phase, 'error');
    assert.equal(updates.file, null);
    assert.deepEqual(await readdir(folder), []);
  }
});
test('a Mac app that can replace itself downloads by itself, and falls back to installing by hand', async t => {
  const prepared = [];
  const good = await updating(t, { replacer: { prepare: async (file, version) => { prepared.push(await readFile(file, 'utf8'), version); } } });
  await good.updates.check({ quiet: true });
  assert.deepEqual([good.updates.state.phase, good.updates.state.own, prepared], ['ready', true, ['the new version', '1.2.0']]);
  const off = await updating(t, { auto: false, replacer: { prepare: () => assert.fail('Not asked to') } });
  await off.updates.check({ quiet: true });
  assert.equal(off.updates.state.phase, 'available');
  const stuck = await updating(t, { replacer: { prepare: async () => { throw Error('hdiutil failed'); } } });
  await stuck.updates.check();
  assert.deepEqual([stuck.updates.state.phase, stuck.updates.state.own, existsSync(stuck.updates.file)], ['ready', false, true]);
  const bad = await updating(t, { replacer: { prepare: async () => { throw Object.assign(Error('damaged'), { unsafe: true }); } } });
  await bad.updates.check();
  assert.deepEqual([bad.updates.state.phase, bad.updates.file, await readdir(bad.folder)], ['error', null, []]);
});
/** A tiny signed .app that writes its version down when opened, and a disk image of it. */
async function miniApp(place, version, { id = own.id, mark = '' } = {}) {
  const app = join(place, 'Margin.app'), program = await put(join(app, 'Contents/MacOS/Margin'), `#!/bin/sh\necho ${version} >> '${mark}'\n`);
  await chmod(program, 0o755);
  await put(join(app, 'Contents/Info.plist'), `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleExecutable</key><string>Margin</string><key>CFBundleIdentifier</key><string>${id}</string><key>CFBundlePackageType</key><string>APPL</string><key>LSUIElement</key><true/><key>CFBundleShortVersionString</key><string>${version}</string></dict></plist>`);
  await put(join(app, 'Contents/Resources/text.txt'), `text of ${version}`);
  execFileSync('codesign', ['--force', '--sign', '-', app], { stdio: 'ignore' });
  return { app, program };
}
const image = async (from, to) => { await promisify(execFile)('hdiutil', ['makehybrid', '-quiet', '-hfs', '-default-volume-name', 'Margin test', '-o', to, from]); return to; }; // Unlike "create", never opens it.
test('on a Mac the new version takes the old one’s place; anything odd leaves the old one alone', { skip: process.platform !== 'darwin' }, async t => {
  // An identifier of its own, so nothing here can reach a Margin that is really installed.
  const base = await realpath(await scratch(t)), id = `${own.id}.test${process.pid}`, mark = join(base, 'opened.txt'), folder = join(base, 'data/updates');
  const { app, program } = await miniApp(join(base, 'Applications'), '1.0.0', { id, mark });
  await mkdir(join(base, 'data'));
  const version = async () => /String<\/key><string>([\d.]+)/.exec(await readFile(join(app, 'Contents/Info.plist'), 'utf8'))[1];
  const replacer = await createReplacer({ program, id, folder });
  assert.throws(() => replacer.swap());

  await miniApp(join(base, 'new'), '2.0.0', { id, mark });
  await writeFile(join((await miniApp(join(base, 'bad'), '2.0.0', { id, mark })).app, 'Contents/Resources/text.txt'), 'changed after signing');
  // Slow steps, side by side.
  const other = await createReplacer({ program, id, folder: join(base, 'data/other') });
  const [dmg, changed] = await Promise.all([image(join(base, 'new'), join(base, 'new.dmg')), image(join(base, 'bad'), join(base, 'bad.dmg')),
    put(join(base, 'junk.dmg')).then(junk => assert.rejects(other.prepare(junk, '2.0.0')))]);
  await assert.rejects(replacer.prepare(dmg, '2.0.1'), { unsafe: true }); // Not the version that was announced.
  assert.equal(await createReplacer({ program, id: own.id, folder }), null); // Another app.
  await assert.rejects(replacer.prepare(changed, '2.0.0'), { unsafe: true });
  assert.throws(() => replacer.swap());
  assert.equal(await version(), '1.0.0');

  // Something else has the image open for a moment: Margin waits and tries again.
  const held = /^\/dev\/disk\d+/.exec(execFileSync('hdiutil', ['attach', '-nomount', '-readwrite', dmg], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }))[0];
  const letGo = new Promise(done => setTimeout(done, 1500)).then(() => execFileSync('hdiutil', ['detach', '-force', held], { stdio: 'ignore' }));
  await Promise.all([replacer.prepare(dmg, '2.0.0'), letGo]);
  if (process.getuid() !== 0) { // Refused halfway: the old one is still whole, and it can be tried again.
    await chmod(join(app, '..'), 0o555);
    assert.throws(() => replacer.swap());
    await chmod(join(app, '..'), 0o755);
    assert.equal(await version(), '1.0.0');
  }
  await put(join(folder, 'Margin-2.0.0-mac.dmg'));
  const last = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 700)']);
  replacer.swap();
  assert.equal(await version(), '2.0.0');
  execFileSync('codesign', ['--verify', '--deep', '--strict', app]);
  replacer.finish({ reopen: true, pid: last.pid });
  assert.ok(!existsSync(mark)); // Waits for the old one to quit.
  for (let i = 0; i < 100 && !(existsSync(mark) && !existsSync(join(folder, 'previous')) && (await readdir(folder)).length < 2); i++) await new Promise(r => setTimeout(r, 100));
  assert.equal(await readFile(mark, 'utf8'), '2.0.0\n');
  assert.deepEqual(await readdir(folder), ['image']);
  assert.ok(!execFileSync('mount', { encoding: 'utf8' }).includes(folder));
  execFileSync('/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister', ['-u', app]);
});
test('a small update downloads only what changed; anything odd falls back to the whole one', { skip: process.platform !== 'darwin' }, async t => {
  const base = await realpath(await scratch(t)), engine = randomBytes(40 * 65536 + 123), old = await miniApp(join(base, 'Applications'), '1.0.0'), fresh = await miniApp(join(base, 'new'), '2.0.0');
  for (const [{ app }, tail] of [[old, 'old end'], [fresh, 'new end']]) {
    await put(join(app, 'Contents/Resources/engine.bin'), Buffer.concat([engine, Buffer.from(tail)]));
    await symlink('engine.bin', join(app, 'Contents/Resources/link'));
    execFileSync('codesign', ['--force', '--sign', '-', app], { stdio: 'ignore' });
  }
  const target = join(base, 'Margin-2.0.0-mac');
  assert.match(execFileSync(process.execPath, ['desktop/pieces.mjs', fresh.app, '2.0.0', target], { encoding: 'utf8' }), /identical/);
  const dmg = await image(join(base, 'new'), `${target}.dmg`), releases = 'https://github.com/vandit2209/Focus-PDF-Reader/releases/';
  const data = Object.fromEntries(await Promise.all(['dmg', 'index', 'pieces'].map(async kind => [`Margin-2.0.0-mac.${kind}`, await readFile(`${target}.${kind}`)])));
  async function update(change = {}) {
    let drops = change.drops ?? 0;
    const served = { ...data, ...change.served }, got = { small: 0, whole: 0 }, folder = await mkdtemp(join(base, 'updates-'));
    const assets = Object.entries(data).map(([name, bytes]) => ({ name, size: bytes.length, digest: `sha256:${createHash('sha256').update(bytes).digest('hex')}` }));
    const fetch = async (address, { headers }) => {
      if (address === `${releases}latest`) return new Response(null, { status: 302, headers: { location: `${releases}tag/v2.0` } });
      if (address.endsWith('/latest.json')) return Response.json({ assets: assets.filter(a => !change.noPieces || a.name.endsWith('.dmg')) });
      if (address.endsWith('.index') && drops-- > 0) throw Error('The connection dropped');
      const bytes = served[address.split('/').at(-1)], range = /^bytes=(\d+)-(\d+)$/.exec(headers.Range || '');
      if (address.endsWith('.dmg')) got.whole += bytes.length;
      if (!range || change.noRanges) return new Response(bytes);
      const part = bytes.subarray(+range[1], +range[2] + 1);
      got.small += part.length;
      return new Response(part, { status: 206 });
    };
    const replacer = await createReplacer({ program: old.program, id: own.id, folder });
    const notes = [], updates = createUpdates({ current: '1.0.0', folder, auto: true, ending: '-mac.dmg', replacer, fetch, tell() {}, keepAuto() {}, note: text => notes.push(text) });
    await updates.check({ quiet: true });
    return { updates, got, folder, replacer, notes };
  }
  const damaged = Buffer.from(data['Margin-2.0.0-mac.pieces'].map(b => b ^ 1));
  for (const change of [{ served: { 'Margin-2.0.0-mac.pieces': damaged } }, { served: { 'Margin-2.0.0-mac.index': data['Margin-2.0.0-mac.pieces'] } }, { noRanges: true }]) {
    // The whole app is many times as much, so it is never fetched before the reader has seen its size and agreed.
    const { updates, got, notes } = await update(change), whole = data['Margin-2.0.0-mac.dmg'].length;
    assert.deepEqual([updates.state.phase, updates.state.own, updates.state.whole, got.whole, notes.length], ['available', true, whole, 0, 2]);
    await updates.download();
    assert.deepEqual([updates.state.phase, updates.state.own, got.whole], ['ready', true, whole]);
  }
  const without = await update({ noPieces: true });
  assert.deepEqual([without.updates.state.phase, without.updates.state.whole > 0, without.got.whole], ['available', true, 0]);
  const dropped = await update({ drops: 1 }); // One lost connection is not the end of the small update.
  assert.deepEqual([dropped.updates.state.phase, dropped.updates.state.whole, dropped.got.whole, dropped.notes.length], ['ready', 0, 0, 1]);

  // macOS refuses to let the app be replaced: the finished one is handed over, and nothing is downloaded again.
  const refused = await update();
  if (process.getuid() !== 0) {
    await chmod(join(old.app, '..'), 0o555);
    let reason;
    try { refused.replacer.swap(); } catch (error) { reason = error.message; }
    await chmod(join(old.app, '..'), 0o755);
    assert.match(reason, /EACCES|EPERM/);
    await refused.updates.handOver(reason);
    await refused.updates.download(); // Not even when asked: it is here.
    assert.deepEqual([refused.updates.state.phase, refused.updates.state.own, refused.got.whole], ['ready', false, 0]);
    assert.deepEqual((await readdir(refused.updates.file)).sort(), ['Applications', 'Margin.app']);
    assert.equal(await realpath(join(refused.updates.file, 'Applications')), join(old.app, '..'));
    execFileSync('diff', ['-r', join(refused.updates.file, 'Margin.app'), fresh.app]);
    execFileSync('codesign', ['--verify', '--deep', '--strict', join(refused.updates.file, 'Margin.app')]);
    assert.match(refused.notes.at(-1), /EACCES|EPERM/);
    await refused.updates.tidy();
    assert.ok(existsSync(old.program)); // The link beside it leads to the installed app, which stays.
  }
  const { updates, got, folder, replacer } = await update();
  assert.deepEqual([updates.state.phase, updates.state.own, updates.file, got.whole], ['ready', true, null, 0]);
  assert.ok(got.small > 0 && got.small < 3 * 65536, String(got.small));
  assert.deepEqual(await readdir(folder), ['next']);
  replacer.swap();
  execFileSync('diff', ['-r', old.app, fresh.app]);
  execFileSync('codesign', ['--verify', '--deep', '--strict', old.app]);
  await updates.handOver('nothing is left to hand over');
  assert.deepEqual([updates.state.phase, updates.state.own, updates.state.whole > 0], ['available', false, true]);
});
test('a list of pieces cannot reach outside the new app', () => {
  const list = change => gzipSync(JSON.stringify({ format: 1, version: '2.0.0', pieces: [['a'.repeat(64), 0, 9]], entries: [{ path: 'Contents/a', size: 3, run: false, pieces: [0] }], ...change }));
  assert.equal(readIndex(list(), '2.0.0').entries.length, 1);
  assert.throws(() => readIndex(list(), '2.0.1'));
  for (const path of ['../a', '/etc/a', 'Contents/../../a', 'Contents/./a', 'Contents', 'Contents/a\0', 'Other/a', 5]) assert.throws(() => readIndex(list({ entries: [{ path, size: 3, pieces: [0] }] }), '2.0.0'), String(path));
  for (const to of ['/etc', '../../outside', '../..', 5]) assert.throws(() => readIndex(list({ entries: [{ path: 'Contents/a', to }] }), '2.0.0'), String(to));
  for (const entry of [{ size: 3, pieces: [1] }, { size: 3, pieces: [-1] }, { size: 3, pieces: [] }, { size: 3e9, pieces: [0] }]) assert.throws(() => readIndex(list({ entries: [{ path: 'Contents/a', ...entry }] }), '2.0.0'));
});
test('a Mac app that may not be replaced is left to its reader', { skip: process.platform !== 'darwin' || process.getuid() === 0 }, async t => {
  const base = await realpath(await scratch(t)), { program, app } = await miniApp(join(base, 'Applications'), '1.0.0'), folder = join(base, 'updates');
  assert.ok(await createReplacer({ program, id: own.id, folder }));
  assert.equal(await createReplacer({ program: '/usr/local/bin/margin', id: own.id, folder }), null);
  await chmod(join(app, '..'), 0o555);
  assert.equal(await createReplacer({ program, id: own.id, folder }), null);
  await chmod(join(app, '..'), 0o755);
});
test('GitHub’s limited API is only the second choice, and its refusal is not called a lost connection', async t => {
  for (const change of [{ list: false }, { forward: false }]) {
    const { updates } = await updating(t, { ...change, api: 200 });
    await updates.check();
    await updates.download();
    assert.deepEqual([updates.state.phase, await readFile(updates.file, 'utf8')], ['ready', 'the new version'], JSON.stringify(change));
  }
  const unlisted = await updating(t, { list: false, api: 403 });
  await unlisted.updates.check();
  assert.deepEqual([unlisted.updates.state.phase, unlisted.updates.state.latest, unlisted.updates.byHand], ['available', '1.2.0', true]);
  const refused = await updating(t, { forward: false, api: 403 });
  await refused.updates.check();
  assert.equal(refused.updates.state.phase, 'error');
  assert.match(refused.updates.state.message, /403/);
  assert.doesNotMatch(refused.updates.state.message, /connection/);
});
test('no news, an old or odd release, and no connection are handled quietly', async t => {
  for (const tag of ['v1.1.1', 'v1.0', 'nightly']) {
    const { updates } = await updating(t, { tag });
    await updates.check();
    assert.equal(updates.state.phase, 'none');
  }
  const offline = createUpdates({ current: '1.1.1', folder: '/nowhere', auto: true, ending: '-mac.dmg', fetch: async () => { throw Error('offline'); }, tell() {}, keepAuto() {} });
  await offline.check({ quiet: true });
  assert.equal(offline.state.phase, 'idle');
  await offline.check();
  assert.match(offline.state.message, /connection/);
});

test('the app’s page may load only its own files, and only that page may use the file library', () => {
  const page = { origin: 'margin://app', parent: null };
  for (const url of ['margin://app/', 'margin://app/app.js', 'data:image/png;base64,AA', 'blob:margin://app/1']) assert.ok(mayRequest({ url, frame: page }), url);
  assert.ok(mayRequest({ url: 'margin://app/api/files', frame: page }));
  for (const frame of [null, undefined, { origin: 'null', parent: page }, { origin: 'margin://app', parent: page }, { origin: 'null', parent: null }])
    for (const url of ['margin://app/api/files', 'margin://app//api/files', 'margin://app/%61pi/files', 'margin://app/API/session']) assert.ok(!mayRequest({ url, frame }), url);
  for (const url of ['https://example.org/', 'http://127.0.0.1:4173/api/session', 'file:///etc/passwd', 'ws://x', 'margin://other/', 'margin://app.evil/', 'chrome://gpu', 'blob:https://example.org/1'])
    assert.ok(!mayRequest({ url, frame: page }), url);
});

test('only paths named after Margin can ever be deleted', () => {
  const dataDir = '/Users/me/Library/Application Support/Margin Desktop', check = path => isOwn(path && normalize(path), { ...own, dataDir });
  for (const path of [dataDir, `${dataDir}/updates`, `/Users/me/Library/Caches/${own.id}`, `/Users/me/Library/Preferences/${own.id}.plist`, '/Users/me/.cache/margin-pdf-reader-updater']) assert.ok(check(path), path);
  for (const path of ['/', '/Users', '/Users/me', '/Users/me/Documents', '/Users/me/Documents/Paper.pdf', '/Users/me/Library/Application Support/Margin', 'relative/Margin', '', undefined, `/Users/me/Library/${own.id}\0/x`]) assert.ok(!check(path), String(path));
  assert.ok(!isOwn('/Users/me/Documents', { ...own, dataDir: '/Users/me/Documents' })); // Even if it were set so.
});

test('on a Mac everything the system keeps for Margin is found, and nothing of its neighbours', { skip: process.platform !== 'darwin' }, async t => {
  const home = await scratch(t), library = join(home, 'Library'), dataDir = join(library, 'Application Support/Margin Desktop');
  const app = join(home, 'Applications/Margin.app'), program = join(app, 'Contents/MacOS/Margin');
  await put(program);
  await put(join(app, 'Contents/Info.plist'), `<string>${own.id}</string>`);
  const ours = [await put(join(dataDir, 'library.json')) && dataDir, ...await Promise.all([`Preferences/${own.id}.plist`, `Preferences/ByHost/${own.id}.AB.plist`, `Caches/${own.id}/x`, `HTTPStorages/${own.id}/x`, `Application Support/com.apple.sharedfilelist/com.apple.LSSharedFileList.ApplicationRecentDocuments/${own.id}.sfl4`, `Saved Application State/${own.id}.savedState/x`]
    .map(async p => { await put(join(library, p)); return join(library, p.replace(/\/x$/, '')); })), await put(join(library, 'Logs/DiagnosticReports/Margin-2026.ips'), `{"bundleID":"${own.id}"}`)];
  const others = await Promise.all(['Library/Application Support/Margin/library.json', 'Library/Preferences/io.github.vandit2209.marginal.plist', 'Library/Caches/com.other/x', 'Library/Logs/DiagnosticReports/Margin-other.ips', 'Documents/Paper.pdf', 'Applications/Other.app/Contents/Info.plist'].map(p => put(join(home, p), 'someone else')));
  const plan = await planRemoval({ ...own, program, dataDir, packaged: true, home, temporary: join(home, 'T') });
  assert.deepEqual([plan.app, plan.how, plan.note], [app, 'delete', '']);
  for (const path of ours) assert.ok(plan.paths.includes(path), path);
  // The helper waits for the program to end, then deletes exactly that.
  const running = spawn('/bin/sleep', ['1.5']);
  startRemoval({ ...plan, id: 'io.github.vandit2209.margin.test' }, { pid: running.pid });
  await new Promise(r => setTimeout(r, 700));
  assert.ok(existsSync(app), 'waits while Margin runs');
  for (let i = 0; i < 60 && (existsSync(app) || ours.some(existsSync)); i++) await new Promise(r => setTimeout(r, 200));
  assert.ok(!existsSync(app));
  for (const path of ours) assert.ok(!existsSync(path), path);
  for (const path of others) assert.equal(await readFile(path, 'utf8'), 'someone else', path);
});
test('uninstalling takes Margin’s own Keychain key along, and only when told to', { skip: process.platform !== 'darwin' }, async t => {
  const home = await scratch(t), names = ['gone', 'kept'].map(n => `MarginTest${process.pid}${n}`);
  const item = name => keychainItem(name), security = (...args) => execFileSync('/usr/bin/security', args, { stdio: 'ignore' });
  const there = name => { try { security('find-generic-password', ...item(name)); return true; } catch { return false; } };
  t.after(() => { for (const name of names) if (there(name)) security('delete-generic-password', ...item(name)); });
  for (const name of names) security('add-generic-password', ...item(name), '-w', 'x');
  const plan = { paths: [join(home, 'Margin Desktop')], id: 'io.github.vandit2209.margin.test', how: 'none', app: null };
  startRemoval(plan, { pid: 2 ** 22 - 3 });
  startRemoval(plan, { pid: 2 ** 22 - 3, key: names[0] });
  for (let i = 0; i < 40 && there(names[0]); i++) await new Promise(r => setTimeout(r, 200));
  assert.deepEqual(names.map(there), [false, true]);
});
test('an app that is not ours, on a disk image, or shared by another program is not deleted', { skip: process.platform === 'win32' }, async t => {
  const home = await scratch(t), dataDir = join(home, 'a/Margin Desktop'), app = join(home, 'Applications/Margin.app');
  await put(join(app, 'Contents/Info.plist'), '<string>com.other.margin</string>');
  const plan = options => planRemoval({ ...own, dataDir, packaged: true, home, temporary: join(home, 'T'), env: {}, ...options });
  assert.equal((await plan({ platform: 'darwin', program: join(app, 'Contents/MacOS/Margin') })).app, null);
  assert.equal((await plan({ platform: 'darwin', program: '/usr/local/bin/node' })).app, null);
  assert.equal((await plan({ platform: 'linux', program: '/tmp/.mount_M/margin-pdf-reader', env: { APPIMAGE: '/home/me/Margin.AppImage', APPDIR: '/tmp/.mount_M' } })).app, '/home/me/Margin.AppImage');
  const deb = await plan({ platform: 'linux', program: '/opt/Margin/margin-pdf-reader', env: { APPIMAGE: '/home/me/Terminal.AppImage', APPDIR: '/tmp/.mount_T' } });
  assert.deepEqual([deb.how, deb.app], ['package', 'margin-pdf-reader']);
  assert.deepEqual((await plan({ platform: 'linux', program: 'x', packaged: false })).how, 'none');
});
test('a data folder that is really a link loses the link, not what it leads to', { skip: process.platform === 'win32' }, async t => {
  const home = await scratch(t), real = join(home, 'Documents');
  await put(join(real, 'Paper.pdf'), 'precious');
  await symlink(real, join(home, 'Margin Desktop'));
  startRemoval({ paths: [join(home, 'Margin Desktop')], id: 'io.github.vandit2209.margin.test', how: 'none', app: null }, { pid: 2 ** 22 - 3 });
  for (let i = 0; i < 40 && existsSync(join(home, 'Margin Desktop')); i++) await new Promise(r => setTimeout(r, 200));
  assert.ok(!existsSync(join(home, 'Margin Desktop')));
  assert.equal(await readFile(join(real, 'Paper.pdf'), 'utf8'), 'precious');
});
