import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile, stat, symlink } from 'node:fs/promises';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PassThrough } from 'node:stream';
import { commandFor, createClaude, TOOLS } from '../scripts/claude.mjs';
import { packExtension } from '../scripts/extension.mjs';
import { startExtension } from './claude-tool.mjs';

async function setup(t, options) {
  const dataDir = await mkdtemp(join(tmpdir(), 'margin-link-')), claude = createClaude({ dataDir, ...options });
  t.after(async () => { await claude.stop(); await rm(dataDir, { recursive: true, force: true }); });
  /** A page's request; `leave` closes it, as closing the window does. */
  function post(action, value) {
    const res = new PassThrough(), chunks = [];
    res.writeHead = () => res;
    res.on('data', c => chunks.push(c));
    const reply = new Promise(done => res.on('end', () => done(JSON.parse(Buffer.concat(chunks)))));
    void claude.route({ method: 'POST' }, res, action, { json: v => res.end(JSON.stringify(v)), body: async () => value });
    return Object.assign(reply, { leave: () => res.destroy() });
  }
  const note = async () => JSON.parse(await readFile(join(dataDir, 'claude.json'), 'utf8'));
  return { dataDir, claude, post, note };
}
const raw = (socket, line) => new Promise(done => { let text = ''; const c = connect(socket, () => c.write(line)); c.on('data', d => { text += d; }); c.on('error', () => done(null)); c.on('close', () => done(text)); });
const soon = () => new Promise(done => setTimeout(done, 40));

test('Claude reaches nothing until the switch is on, nor after it is off', async t => {
  const { dataDir, post, note, claude } = await setup(t), extension = startExtension(dataDir);
  t.after(extension.end);
  assert.match((await extension.use('reading_place')).text, /has not been switched on/);
  await claude.start();
  assert.deepEqual(await post('next', { id: 'a', at: 1 }), { off: true });
  assert.equal((await post('switch', { on: true })).on, true);
  const { socket, key } = await note();
  if (process.platform !== 'win32') for (const path of [socket, join(dataDir, 'claude.json')]) assert.equal((await stat(path)).mode & 0o077, 0, path);
  assert.match((await extension.use('reading_place')).text, /No PDF is open/);
  await post('switch', { on: false });
  assert.deepEqual(await note(), { on: false });
  assert.equal(await raw(socket, JSON.stringify({ key, tool: 'hello' }) + '\n'), null);
  const off = await extension.use('reading_place');
  assert.match(off.text, /switched off/);
  assert.ok(off.failed);
});
test('a program without the key gets no answer', async t => {
  const { post, note } = await setup(t);
  await post('switch', { on: true });
  const { socket, key } = await note();
  for (const wrong of [undefined, '', 'x', key.slice(1), '0'.repeat(key.length)]) assert.equal(await raw(socket, JSON.stringify({ key: wrong, tool: 'hello' }) + '\n'), '');
  assert.equal(await raw(socket, 'junk\n'), '{"error":"Margin could not do that."}\n');
  assert.match(await raw(socket, JSON.stringify({ key, tool: 'delete_everything' }) + '\n'), /no such tool/);
});
test('a call goes to the page used last, and its answer comes back', async t => {
  const { dataDir, post } = await setup(t), extension = startExtension(dataDir);
  t.after(extension.end);
  await post('switch', { on: true });
  const older = post('next', { id: 'a', at: 1 });
  await soon();
  const front = post('next', { id: 'b', at: 2 });
  assert.deepEqual(await older, { later: true });
  assert.deepEqual(await post('next', { id: 'a', at: 1 }), { later: true });
  const asked = extension.use('search', { document: 'd', query: 'words' }), { calls: [call] } = await front;
  assert.deepEqual([call.tool, call.args], ['search', { document: 'd', query: 'words' }]);
  // It is not waiting now, but will be again: the next call is kept for it.
  const second = extension.use('list_marks', { document: 'd' });
  await soon();
  const { calls: [next] } = await post('next', { id: 'b', at: 2 });
  await post('answer', { id: call.id, result: { text: 'found' } });
  await post('answer', { id: next.id, error: 'Not here' });
  assert.deepEqual([(await asked).text, (await second).text, (await second).failed], ['found', 'Not here', true]);
  // When the page in front is closed, the other may take its place.
  const last = post('next', { id: 'b', at: 2 });
  await soon();
  last.leave();
  await soon();
  const again = post('next', { id: 'a', at: 1 }), place = extension.use('reading_place');
  const { calls: [third] } = await again;
  await post('answer', { id: third.id, result: { text: 'here' } });
  assert.equal((await place).text, 'here');
});
test('a page that never answers does not hold Claude for ever', async t => {
  const { dataDir, post } = await setup(t, { patience: 200 }), extension = startExtension(dataDir);
  t.after(extension.end);
  await post('switch', { on: true });
  void post('next', { id: 'a', at: 1 });
  await soon();
  assert.match((await extension.use('reading_place')).text, /did not answer in time/);
});
test('the extension also starts through a linked folder', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'margin-linked-')), link = join(folder, 'extension');
  t.after(() => rm(folder, { recursive: true, force: true }));
  await symlink(resolve('extension'), link, 'junction');
  const extension = startExtension(folder, join(link, 'server/index.mjs'));
  t.after(extension.end);
  assert.deepEqual((await extension.ask('ping')).result, {});
});
test('the extension speaks the protocol, and its packed file is up to date', async t => {
  const extension = startExtension(tmpdir());
  t.after(extension.end);
  assert.equal((await extension.ask('initialize', { protocolVersion: '2025-06-18' })).result.protocolVersion, '2025-06-18');
  assert.equal((await extension.ask('initialize', { protocolVersion: '1999-01-01' })).result.protocolVersion, '2025-11-25');
  assert.deepEqual((await extension.ask('ping')).result, {});
  assert.equal((await extension.ask('nonsense')).error.code, -32601);
  const manifest = JSON.parse(await readFile('extension/manifest.json', 'utf8')), { tools } = (await extension.ask('tools/list')).result;
  assert.deepEqual(tools.map(tool => tool.name), TOOLS);
  assert.deepEqual(manifest.tools.map(tool => tool.name), TOOLS);
  assert.equal((await extension.ask('initialize', {})).result.serverInfo.version, manifest.version);
  assert.ok(tools.every(tool => tool.annotations.destructiveHint === false));
  assert.ok((await packExtension()).equals(await readFile('dist/margin.mcpb')), 'Run node scripts/extension.mjs');
});
test('Claude Code gets a command that works from Margin\'s own folder', async t => {
  const { dataDir, claude, post } = await setup(t), program = join(dataDir, 'claude-code-link.mjs');
  const { command } = await post('command', {});
  assert.equal(command, commandFor(program));
  const start = 'claude mcp add --scope user margin -- node ';
  for (const [path, platform, home, expected] of [
    ['/Users/ann/Library/Application Support/Margin Desktop/x.mjs', 'darwin', '/Users/ann', '"$HOME/Library/Application Support/Margin Desktop/x.mjs"'],
    ['/home/ann/.config/Margin Desktop/x.mjs', 'linux', '/home/ann', '"$HOME/.config/Margin Desktop/x.mjs"'],
    ['C:\\Users\\ann\\AppData\\Roaming\\Margin Desktop\\x.mjs', 'win32', 'C:\\Users\\ann', '"$HOME\\AppData\\Roaming\\Margin Desktop\\x.mjs"'],
    ['/Volumes/a $b/x.mjs', 'darwin', '/Users/ann', '"/Volumes/a \\$b/x.mjs"'], ['/Users/anna/x.mjs', 'darwin', '/Users/ann', '"/Users/anna/x.mjs"'],
  ]) assert.equal(commandFor(path, { platform, home }), start + expected);
  await post('switch', { on: true });
  const extension = startExtension(undefined, program); // It finds the folder it lies in.
  t.after(extension.end);
  assert.equal((await extension.ask('tools/list')).result.tools.length, TOOLS.length);
  await writeFile(program, 'old');
  await claude.start();
  assert.deepEqual(await readFile(program), await readFile('extension/server/index.mjs')); // Renewed with Margin.
});
