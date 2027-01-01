/** Updates the newest published Mac app to one just built, before anyone else does:
 *    node tests/packaged-update.mjs <folder with Margin-x.y.z-mac.dmg, .index and .pieces>
 *  Fails when the update would not be small, or the updated app would not be whole. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, open, readFile, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createReplacer } from '../desktop/replace.mjs';
import { createUpdates, REPOSITORY } from '../desktop/updates.mjs';

const MOST = 25e6, id = 'io.github.vandit2209.margin', folder = resolve(process.argv[2] ?? 'release'), releases = `https://github.com/${REPOSITORY}/releases/`;
const base = await realpath(await mkdtemp(join(tmpdir(), 'margin-update-')));
try {
  const { assets } = await (await fetch(`${releases}latest/download/latest.json`)).json(), published = assets.find(a => a.name.endsWith('-mac.dmg')), from = /^Margin-([\d.]+)-mac/.exec(published.name)[1];
  const image = join(base, published.name), bytes = Buffer.from(await (await fetch(`${releases}download/v${from}/${published.name}`)).arrayBuffer());
  assert.equal(`sha256:${createHash('sha256').update(bytes).digest('hex')}`, published.digest);
  await writeFile(image, bytes);
  const mounted = join(base, 'image'), home = join(base, 'Applications'), app = join(home, 'Margin.app');
  await mkdir(mounted);
  await mkdir(home);
  execFileSync('hdiutil', ['attach', '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', mounted, image], { stdio: 'ignore' });
  try { execFileSync('ditto', [join(mounted, 'Margin.app'), app]); } finally { execFileSync('hdiutil', ['detach', '-force', mounted], { stdio: 'ignore' }); }

  // They may still be being made; tests/packaged-mac.sh says when they are complete.
  for (let i = 0; i < 240 && !(await readdir(folder)).includes('packed'); i++) await new Promise(done => setTimeout(done, 500));
  const names = (await readdir(folder)).filter(name => /-mac\.(dmg|index|pieces)$/.test(name)), version = /^Margin-([\d.]+)-mac/.exec(names[0])?.[1];
  assert.equal(names.length, 3, `Expected three files in ${folder}`);
  const files = await Promise.all(names.map(async name => ({ name, size: (await stat(join(folder, name))).size, digest: `sha256:${createHash('sha256').update(await readFile(join(folder, name))).digest('hex')}` })));
  let loaded = 0;
  const serve = async (address, { headers = {} } = {}) => {
    if (address === `${releases}latest`) return new Response(null, { status: 302, headers: { location: `${releases}tag/v${version}` } });
    if (address.endsWith('/latest.json')) return Response.json({ assets: files });
    assert.ok(!address.endsWith('.dmg'), 'The whole app was asked for');
    const path = join(folder, address.split('/').at(-1)), range = /^bytes=(\d+)-(\d+)$/.exec(headers.Range ?? ''), start = Number(range?.[1] ?? 0), end = range ? Number(range[2]) + 1 : (await stat(path)).size;
    const part = Buffer.alloc(end - start), file = await open(path);
    await file.read(part, 0, part.length, start);
    await file.close();
    loaded += part.length;
    return new Response(part, { status: range ? 206 : 200 });
  };
  const data = join(base, 'data/updates');
  await mkdir(join(base, 'data'));
  const replacer = await createReplacer({ program: join(app, 'Contents/MacOS/Margin'), id, folder: data }), notes = [];
  // An older number, so that a version built again can be tried too.
  const updates = createUpdates({ current: '0.0.1', folder: data, auto: true, keepAuto() {}, tell() {}, ending: '-mac.dmg', replacer, fetch: serve, note: text => notes.push(text) });
  await updates.check({ quiet: true });
  assert.deepEqual([updates.state.phase, updates.state.own, notes], ['ready', true, []]);
  assert.ok(loaded < MOST, `Updating from ${from} would download ${(loaded / 1e6).toFixed(1)} MB. If that is meant (a new Electron), raise MOST for this release`);
  replacer.swap();
  execFileSync('codesign', ['--verify', '--deep', '--strict', app]);
  assert.ok((await readFile(join(app, 'Contents/Info.plist'), 'utf8')).includes(`<string>${version}</string>`));
  console.log(`${from} → ${version}: ${(loaded / 1e6).toFixed(1)} MB downloaded, and the updated app is whole`);
} finally { await rm(base, { recursive: true, force: true }); }
