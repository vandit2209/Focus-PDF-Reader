import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, mkdir, writeFile, readFile, symlink, rm, readdir, stat, chmod, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createLibrary, scripts } from '../scripts/library.mjs';
import { readStatic } from '../scripts/server.mjs';
test('static files and directory indexes stay inside the reader folder', async t => {
  const base = await mkdtemp(join(tmpdir(), 'margin-static-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const root = join(base, 'dist');
  await mkdir(root);
  await writeFile(join(base, 'private'), 'private');
  await symlink(join(base, 'private'), join(root, 'index.html'));
  for (const path of ['/', '/index.html']) await assert.rejects(readStatic(root, path), { status: 403 });
});
const PDF = text => Buffer.from(`%PDF-1.4\n${text}\n%%EOF\n`);
async function setup(t, options = {}) {
  const base = await mkdtemp(join(tmpdir(), 'margin-lib-'));
  const docs = join(base, 'docs'), root = join(base, 'dist');
  await mkdir(docs); await mkdir(root);
  const picks = [];
  const picker = { open: async () => picks.shift() ?? null, saveAs: async () => picks.shift() ?? null };
  let library;
  const server = http.createServer((req, res) => library.handle(req, res, new URL(req.url, 'http://x').pathname));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  const make = () => library = createLibrary({ dataDir: join(base, 'data'), port, root, picker, find: async () => options.find?.(docs) ?? [] });
  make();
  t.after(async () => { server.close(); server.closeAllConnections(); await rm(base, { recursive: true, force: true }); });
  const call = (path, { method = 'GET', headers = {}, body, raw } = {}) => new Promise((resolve, reject) => {
    const req = http.request({ port, host: '127.0.0.1', path: `/api/${path}`, method, headers: raw ? headers : {
      host: `127.0.0.1:${port}`, 'x-margin-token': library.token, ...(method !== 'GET' ? { origin: `http://127.0.0.1:${port}` } : {}), ...headers } }, res => {
      const chunks = []; res.on('data', c => chunks.push(c)); res.on('end', () => { const data = Buffer.concat(chunks);
        let json = null; try { json = JSON.parse(data); } catch {} resolve({ status: res.statusCode, headers: res.headers, data, json }); }); });
    req.on('error', reject); req.end(body);
  });
  const file = async (name, text = name) => { const path = join(docs, name); await writeFile(path, PDF(text)); return path; };
  const openFile = async path => { picks.push(path); return (await call('open', { method: 'POST' })).json; };
  return { base, docs, root, call, file, openFile, picks, port, make, get token() { return library.token; } };
}
test('requests from other sites, hosts or without the token are refused', async t => {
  const { call, file, openFile, port, token } = await setup(t);
  const { id } = await openFile(await file('a.pdf'));
  const good = { host: `127.0.0.1:${port}`, 'x-margin-token': token };
  const status = async (path, options) => (await call(path, { raw: true, ...options })).status;
  assert.equal(await status(`files/${id}`, { headers: good }), 200);
  assert.equal(await status(`files/${id}`, { headers: { ...good, 'x-margin-token': 'x'.repeat(48) } }), 401);
  assert.equal(await status(`files/${id}`, { headers: { host: good.host } }), 401);
  assert.equal(await status('session', { headers: { host: 'evil.example' } }), 403, 'DNS rebinding');
  assert.equal(await status('session', { headers: { ...good, origin: 'https://evil.example' } }), 403);
  assert.equal(await status('session', { headers: { ...good, 'sec-fetch-site': 'cross-site' } }), 403);
  assert.equal(await status('session', { headers: { ...good, 'sec-fetch-site': 'same-site' } }), 403);
  assert.equal(await status('open', { method: 'POST', headers: good }), 403, 'writes need an origin');
  assert.equal((await call('session')).headers['access-control-allow-origin'], undefined);
});
test('only chosen PDFs are reachable: no paths, traversal, other types or unknown ids', async t => {
  const { call, openFile, docs, file } = await setup(t);
  await writeFile(join(docs, 'secret.txt'), 'secret');
  assert.match((await openFile(join(docs, 'secret.txt'))).error, /Only PDF/);
  for (const id of ['../../etc/passwd', '..%2f..%2fetc%2fpasswd', '0'.repeat(24), encodeURIComponent(await file('b.pdf'))])
    assert.equal((await call(`files/${id}`)).status, 404, id);
  for (const path of ['state/..%2flibrary', 'state/../../x', 'images/../library.json', 'images/xyz']) assert.equal((await call(path)).status, 404, path);
});
test('saving replaces the file atomically, keeps its mode, and backs up the original once', async t => {
  const { call, file, openFile, base, docs } = await setup(t);
  const path = await file('report.pdf', 'original');
  // Windows uses ACLs and reports only the read-only flag through mode.
  if (process.platform !== 'win32') await chmod(path, 0o640);
  if (process.platform === 'darwin') execFileSync('xattr', ['-w', 'com.margin.test', 'kept', path]);
  let { id, etag } = await openFile(path);
  for (const text of ['one', 'two']) {
    const saved = await call(`files/${id}`, { method: 'PUT', headers: { 'if-match': etag }, body: PDF(text) });
    assert.equal(saved.status, 200);
    assert.notEqual(saved.json.etag, etag);
    ({ etag } = saved.json);
    assert.ok((await readFile(path, 'utf8')).includes(text));
  }
  if (process.platform !== 'win32') assert.equal((await stat(path)).mode & 0o777, 0o640);
  if (process.platform === 'darwin') assert.equal(execFileSync('xattr', ['-p', 'com.margin.test', path]).toString().trim(), 'kept');
  assert.deepEqual(await readdir(docs), ['report.pdf'], 'no temporary files remain');
  assert.ok((await readFile(join(base, 'data/backups', `${id}.pdf`), 'utf8')).includes('original'));
});
test('a file changed elsewhere, damaged uploads and missing preconditions never overwrite', async t => {
  const { call, file, openFile, docs } = await setup(t);
  const path = await file('x.pdf', 'mine');
  const { id, etag } = await openFile(path);
  const put = (headers, body) => call(`files/${id}`, { method: 'PUT', headers, body });
  assert.equal((await put({}, PDF('no'))).status, 428);
  assert.equal((await put({ 'if-match': '*' }, PDF('no'))).status, 412, '* only follows the Save dialog');
  assert.equal((await put({ 'if-match': etag }, Buffer.from('hello'))).status, 400);
  assert.equal((await put({ 'if-match': etag }, Buffer.from('%PDF-1.4 truncated'))).status, 400);
  await writeFile(path, PDF('edited elsewhere'));
  await utimes(path, new Date(), new Date(Date.now() + 5000));
  assert.equal((await put({ 'if-match': etag }, PDF('no'))).status, 412);
  assert.ok((await readFile(path, 'utf8')).includes('edited elsewhere'));
  assert.deepEqual(await readdir(docs), ['x.pdf']);
  await rm(path);
  assert.equal((await call(`files/${id}`)).status, 410);
});
test('links are resolved when chosen, so swapping one later cannot redirect a save', async t => {
  const { call, file, openFile, docs } = await setup(t);
  const real = await file('real.pdf', 'real'), other = await file('other.pdf', 'other'), link = join(docs, 'link.pdf');
  await symlink(real, link);
  const { id, etag, name } = await openFile(link);
  assert.equal(name, 'real.pdf');
  await rm(link); await symlink(other, link);
  assert.equal((await call(`files/${id}`, { method: 'PUT', headers: { 'if-match': etag }, body: PDF('new') })).status, 200);
  assert.ok((await readFile(real, 'utf8')).includes('new'));
  assert.ok((await readFile(other, 'utf8')).includes('other'));
  // And a chosen file that becomes a link is not followed.
  await rm(real); await symlink(other, real);
  const now = (await call(`files/${id}`)).headers.etag;
  assert.equal((await call(`files/${id}`, { method: 'PUT', headers: { 'if-match': now }, body: PDF('no') })).status, 409);
  assert.ok((await readFile(other, 'utf8')).includes('other'));
});
test('a dropped file is found only by exact content, and never among identical copies', async t => {
  let listed = [];
  const { call, file, root } = await setup(t, { find: () => listed });
  const path = await file('drop.pdf', 'content'), bytes = await readFile(path);
  const wanted = { name: 'drop.pdf', size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  const locate = async body => (await call('locate', { method: 'POST', body: JSON.stringify(body) })).json;
  listed = [path, join(root, 'missing.pdf')];
  assert.equal((await locate(wanted)).found, true);
  assert.equal((await locate({ ...wanted, sha256: '0'.repeat(64) })).found, false);
  await writeFile(join(root, 'drop.pdf'), bytes); // The app's own sample is never a target.
  listed = [path, join(root, 'drop.pdf')];
  assert.equal((await locate(wanted)).found, true);
  const copy = await file('copy.pdf', 'content');
  listed = [path, copy];
  assert.deepEqual(await locate(wanted), { found: false, copies: 2 });
  assert.equal((await call('locate', { method: 'POST', body: JSON.stringify({ ...wanted, name: '../x.pdf' }) })).status, 400);
});
test('save-as, recents, reading state and images survive a server restart', async t => {
  const s = await setup(t);
  await s.openFile(await s.file('first.pdf'));
  s.picks.push(join(s.docs, 'chosen'));
  const fresh = (await s.call('save-as', { method: 'POST', body: JSON.stringify({ name: 'x/../y.pdf' }) })).json;
  assert.equal(fresh.name, 'chosen.pdf');
  assert.equal((await s.call(`files/${fresh.id}`, { method: 'PUT', headers: { 'if-match': '*' }, body: PDF('saved') })).status, 200);
  assert.deepEqual(await s.openFile(null), { cancelled: true });
  const key = 'ab'.repeat(16), image = '1'.repeat(24);
  await s.call(`state/${key}`, { method: 'PUT', body: JSON.stringify({ rev: 5, marks: [1] }) });
  await s.call(`state/${key}`, { method: 'PUT', body: JSON.stringify({ rev: 4, marks: [] }) }); // A stale tab.
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1]);
  assert.equal((await s.call(`images/${image}`, { method: 'PUT', body: png })).status, 200);
  assert.equal((await s.call(`images/${image}`, { method: 'PUT', body: Buffer.from('<script>') })).status, 400);
  const before = s.token;
  s.make();
  assert.notEqual(s.token, before);
  assert.deepEqual((await s.call('files')).json.map(f => f.name), ['chosen.pdf', 'first.pdf']);
  assert.deepEqual((await s.call(`state/${key}`)).json, { rev: 5, marks: [1] });
  assert.deepEqual((await s.call(`images/${image}`)).data, png);
  if (process.platform !== 'win32') assert.equal((await stat(join(s.base, 'data/library.json'))).mode & 0o077, 0, 'private to this user');
});
test('a damaged index is set aside, not fatal', async t => {
  const s = await setup(t);
  await mkdir(join(s.base, 'data'), { recursive: true });
  await writeFile(join(s.base, 'data/library.json'), '{broken');
  assert.deepEqual((await s.call('files')).json, []);
  assert.ok((await readdir(join(s.base, 'data'))).includes('library.damaged.json'));
});
test('the dialog scripts compile', { skip: process.platform !== 'darwin' }, async () => {
  for (const script of Object.values(scripts)) execFileSync('osacompile', ['-o', join(await mkdtemp(join(tmpdir(), 'osa-')), 'x.scpt'), '-e', script]);
});
test('shortcuts are kept on disk; a late or damaged request does not replace them', async t => {
  const s = await setup(t), put = value => s.call('shortcuts', { method: 'PUT', body: JSON.stringify(value) });
  assert.equal((await s.call('shortcuts')).json, null);
  assert.equal((await put({ shortcuts: { note: ['m'] }, at: 20 })).status, 200);
  await put({ shortcuts: {}, at: 10 });
  for (const bad of [{}, { shortcuts: [], at: 30 }, { shortcuts: {}, at: 'x' }, { shortcuts: { a: 'x'.repeat(60000) }, at: 30 }]) assert.equal((await put(bad)).status, 400);
  s.make(); // A restarted server.
  assert.deepEqual((await s.call('shortcuts')).json, { shortcuts: { note: ['m'] }, at: 20 });
});
