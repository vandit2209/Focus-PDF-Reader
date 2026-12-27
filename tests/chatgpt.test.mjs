import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { credentials, desktopProtection, keychainItem, keychainProtection, keyProtection } from '../scripts/credentials.mjs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLibrary } from '../scripts/library.mjs';
import { createChatGPT, readEvents } from '../scripts/chatgpt.mjs';
import { fakeOpenAI, found, png } from './fake-openai.mjs';
async function setup(t, protection) {
  const vault = keyProtection(randomBytes(32));
  protection ??= () => vault;
  const dataDir = await mkdtemp(join(tmpdir(), 'margin-gpt-')), fake = fakeOpenAI();
  const loaded = [], picture = async url => { loaded.push(url); if (/broken/.test(url)) throw Error('no'); return { type: 'image/png', bytes: png(2, 2) }; };
  const make = () => createChatGPT({ dataDir, fetch: (...args) => fake.fetch(...args), picture, protection });
  let gpt = make(), library;
  const server = http.createServer((req, res) => library.handle(req, res, new URL(req.url, 'http://x').pathname));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const { port } = server.address(), origin = `http://127.0.0.1:${port}`;
  const start = () => { library = createLibrary({ dataDir, port, root: dataDir, picker: null, chatgpt: gpt }); };
  start();
  t.after(async () => { gpt.cancel(); server.close(); server.closeAllConnections(); await rm(dataDir, { recursive: true, force: true }); });
  const call = (path, body, headers = {}) => fetch(`${origin}/api/chatgpt/${path}`, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { origin, 'x-margin-token': library.token, ...headers } });
  const signIn = async (account, clientId) => { const { url } = await gpt.login(account); return { url: new URL(url), reply: await fetch(fake.approve(url, clientId)) }; };
  return { fake, loaded, call, signIn, get gpt() { return gpt; }, restart() { gpt = make(); start(); },
    saved: () => credentials(dataDir, protection).read(), file: join(dataDir, 'chatgpt.json') };
}
const question = { question: 'What does it bound?', sentence: 'A lower bound.', title: 'a.pdf', pages: [{ number: 2, text: 'Page two.' }], model: 'big' };
const lines = async response => (await response.text()).trim().split('\n').map(line => JSON.parse(line));

test('first sign-in registers, verifies, stores privately and survives a restart', async t => {
  const s = await setup(t), { url, reply } = await s.signIn();
  assert.equal(reply.status, 200);
  assert.equal(url.origin + url.pathname, 'https://auth.openai.com/api/accounts/authorize');
  assert.equal(url.searchParams.get('client_id'), 'dynamic_agent_client');
  assert.equal(url.searchParams.get('agent_name_hint'), 'Margin');
  assert.match(url.searchParams.get('ext_agent_host_id'), /^urn:uuid:/);
  assert.match(url.searchParams.get('redirect_uri'), /^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/);
  // Windows uses ACLs and reports only the read-only flag through mode.
  if (process.platform !== 'win32') assert.equal((await stat(s.file)).mode & 0o777, 0o600);
  s.restart();
  const response = await s.call('status'), text = await response.text();
  assert.deepEqual(JSON.parse(text).accounts, [{ id: 'oaiapp_1', label: 'reader@example.com' }]);
  assert.equal(JSON.parse(text).signedIn, true);
  assert.doesNotMatch(text, /access-0|refresh-0|eyJ/, 'the page never receives tokens');
  assert.doesNotMatch(await readFile(s.file, 'utf8'), /reader@example|access-0|refresh-0|idToken|user-1/);
  const returning = await s.gpt.login('oaiapp_1');
  assert.doesNotMatch(returning.url, /login_hint|id_token_hint|access-0|refresh-0/);
});
test('a legacy file migrates once, drops ID tokens and survives a locked restart', async t => {
  const vault = keyProtection(randomBytes(32));
  let locked = false;
  const s = await setup(t, () => locked ? null : vault);
  await s.signIn();
  const record = await s.saved();
  record.accounts[0].idToken = 'legacy-id';
  await writeFile(s.file, JSON.stringify(record));
  s.restart();
  const statuses = await Promise.all([s.gpt.status(), s.gpt.status()]);
  assert.ok(statuses.every(status => status.signedIn && status.storage === 'protected'));
  const encrypted = await readFile(s.file, 'utf8');
  assert.doesNotMatch(encrypted, /refresh-0|access-0|legacy-id|reader@example/);
  const plaintext = vault.decrypt(Buffer.from(JSON.parse(encrypted).encrypted, 'base64'));
  assert.doesNotMatch(plaintext, /legacy-id|idToken/);
  assert.equal(JSON.parse(plaintext).accounts[0].refreshToken, 'refresh-0');
  locked = true;
  s.restart();
  assert.equal((await s.gpt.status()).storage, 'locked');
  await s.signIn(undefined, 'other');
  await s.gpt.logout();
  assert.equal(await readFile(s.file, 'utf8'), encrypted);
  locked = false;
  s.restart();
  assert.equal((await s.gpt.status()).active, 'oaiapp_1');
});
test('on a Mac the key is kept in Keychain once, and read again without asking', { skip: process.platform !== 'darwin' }, async t => {
  const service = `margin.test.${process.pid}`, security = command => execFileSync('/usr/bin/security', [command, ...keychainItem(service)], { stdio: 'ignore' });
  t.after(() => { try { security('delete-generic-password'); } catch {} });
  const open = keychainProtection(service);
  await assert.rejects(async () => open(false), 'a missing key is not silently replaced');
  const saved = (await open(true)).encrypt('refresh-0');
  assert.doesNotMatch(saved.toString('latin1'), /refresh-0/);
  const started = Date.now(); // A password prompt would wait for the reader.
  for (const creating of [true, false]) assert.equal((await keychainProtection(service)(creating)).decrypt(saved), 'refresh-0');
  assert.ok(Date.now() - started < 5000);
  security('delete-generic-password');
  await assert.rejects(async () => open(false));
});
test('unavailable secure storage and Linux basic_text keep new sessions in memory', async t => {
  const insecure = desktopProtection({ isAsyncEncryptionAvailable: async () => true, getSelectedStorageBackend: () => 'basic_text' }, 'linux');
  const s = await setup(t, insecure);
  await s.signIn();
  assert.equal((await s.gpt.status()).storage, 'session');
  assert.equal((await s.gpt.status()).signedIn, true);
  await assert.rejects(stat(s.file), { code: 'ENOENT' });
  s.restart();
  assert.equal((await s.gpt.status()).signedIn, false);
});
test('a failed migration or corrupted record is never overwritten', async t => {
  const s = await setup(t, () => ({ encrypt() { throw Error('internal details'); } }));
  for (const original of ['{', JSON.stringify({ hostId: 'test', accounts: [] })]) {
    await writeFile(s.file, original);
    await assert.rejects(s.gpt.status(), { status: 503 });
    assert.equal(await readFile(s.file, 'utf8'), original);
  }
});
test('failed revocation and failed storage leave Forget retryable', async t => {
  const vault = keyProtection(randomBytes(32));
  const s = await setup(t, () => vault);
  await s.signIn();
  const { encrypt } = vault;
  let attempts = 0;
  s.fake.fetch = async () => { attempts++; return new Response(null, { status: 503 }); };
  vault.encrypt = () => { throw Error('locked'); };
  const forget = () => s.call('forget', { account: 'oaiapp_1' });
  assert.equal((await forget()).status, 503);
  assert.equal((await s.gpt.status()).signedIn, true);
  assert.equal((await s.saved()).accounts.length, 1);
  vault.encrypt = encrypt;
  assert.deepEqual(await (await forget()).json(), { revoked: false });
  assert.equal(attempts, 4);
  s.restart();
  assert.deepEqual((await s.gpt.status()).accounts, []);
});
test('forget removes just the chosen registration and sign out all clears inactive sessions', async t => {
  const s = await setup(t);
  for (const id of ['one', 'two', 'three']) await s.signIn(undefined, id);
  assert.equal((await s.call('forget', {})).status, 400);
  assert.equal((await s.call('forget', { account: 'two' })).status, 200);
  assert.equal((await s.gpt.status()).active, 'three');
  assert.deepEqual((await s.saved()).accounts.map(a => a.clientId), ['one', 'three']);
  assert.deepEqual(await (await s.call('logout-all', {})).json(), { revoked: true });
  assert.deepEqual(s.fake.requests.filter(r => r.pathname.endsWith('/revoke')).map(r => r.form.client_id).sort(), ['one', 'three', 'two']);
  s.restart();
  assert.equal((await s.gpt.status()).signedIn, false);
  assert.doesNotMatch(JSON.stringify(await s.saved()), /accessToken|refreshToken|idToken/);
  await s.gpt.forget();
  await assert.rejects(stat(s.file), { code: 'ENOENT' });
});
test('forged, misdirected or mismatched sign-ins are refused', async t => {
  const s = await setup(t);
  for (const claims of [{ aud: 'other' }, { iss: 'https://evil.example' }, { nonce: 'x' }, { exp: 1 }]) {
    s.fake.claims = claims;
    assert.equal((await s.signIn()).reply.status, 400, JSON.stringify(claims));
    assert.equal((await s.gpt.status()).signedIn, false);
  }
  s.fake.claims = {};
  const good = s.fake.keys;
  s.fake.keys = fakeOpenAI().keys.map(k => ({ ...k, n: k.n.split('').reverse().join('') }));
  assert.equal((await s.signIn()).reply.status, 400, 'signature');
  s.fake.keys = good;
  const { url } = await s.gpt.login(), wrong = new URL(s.fake.approve(url));
  wrong.searchParams.set('state', 'guess');
  assert.equal((await fetch(wrong)).status, 404);
  assert.equal((await s.gpt.status()).pending, true, 'a stray request does not end the real sign-in');
  await s.signIn();
  s.fake.sub = 'user-2';
  assert.equal((await s.signIn('oaiapp_1')).reply.status, 400, 'another person’s account');
  assert.equal((await s.saved()).accounts[0].subject, 'user-1');
});
test('signing out revokes and clears tokens; signing in again reuses the registration', async t => {
  const s = await setup(t);
  await s.signIn();
  const { hostId } = await s.saved();
  assert.deepEqual(await s.gpt.logout(), { revoked: true });
  assert.equal(s.fake.requests.at(-1).form.token, 'refresh-0');
  assert.doesNotMatch(JSON.stringify(await s.saved()), /access-0|refresh-0|idToken/);
  const { url } = await s.signIn('oaiapp_1');
  assert.equal(url.searchParams.get('client_id'), 'oaiapp_1');
  assert.equal(url.searchParams.has('agent_name_hint'), false);
  assert.equal(url.searchParams.get('ext_agent_host_id'), hostId);
  await s.signIn(undefined, 'oaiapp_2');
  assert.deepEqual((await s.gpt.status()).accounts.map(a => a.label), ['reader@example.com', 'reader@example.com (2)']);
});
test('questions stream back, using only fields the preview accepts', async t => {
  const s = await setup(t);
  await s.signIn();
  assert.deepEqual(await (await s.call('models')).json(), [{ id: 'big', name: 'Big model', efforts: ['low', 'medium', 'xhigh'], usual: 'medium' }, { id: 'small', name: 'Small model', efforts: ['low', 'medium', 'high'], usual: null }]);
  assert.deepEqual(await lines(await s.call('ask', question)), [{ text: 'It bounds ' }, { text: 'the value.' }, { done: true, tokens: { sent: 1200, answer: 34, total: 1234 } }]);
  const { body, headers } = s.fake.requests.at(-1);
  assert.equal(headers.Authorization, 'Bearer access-0');
  assert.deepEqual(Object.keys(body).sort(), ['input', 'instructions', 'model', 'store', 'stream']);
  assert.equal(body.store, false); assert.equal(body.stream, true);
  assert.match(body.input[0].content, /Page two\.[^]*A lower bound\.[^]*What does it bound\?/);
  assert.equal((await s.call('ask', question, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await s.call('ask', question, { 'x-margin-token': 'x' })).status, 401);
});
test('pictures found by a search are downloaded once and sent along', async t => {
  const s = await setup(t), search = { type: 'web_search_call', results: [found('cell'), found('broken'), found('big', { thumbnail_width: 640 }), { type: 'text_result' }, null] };
  await s.signIn();
  s.fake.events = [{ type: 'response.output_item.done', item: search }, { type: 'response.output_text.delta', delta: 'See.' }, { type: 'response.completed', response: { output: [search] } }];
  const events = await lines(await s.call('ask', { ...question, pictures: true })), pictures = events.filter(e => e.picture).map(e => e.picture);
  assert.deepEqual(pictures.map(p => p.caption).sort(), ['About big', 'About cell']);
  assert.deepEqual(Buffer.from(pictures[0].data, 'base64'), png(2, 2));
  assert.deepEqual(events.at(-1), { done: true });
  assert.deepEqual([...s.loaded].sort(), ['big-small', 'broken', 'broken-small', 'cell'].map(n => `https://pics.example/${n}.png`).sort());
  const { body } = s.fake.requests.at(-1);
  assert.deepEqual(body.include, ['web_search_call.results']);
  assert.deepEqual(body.tools[0].search_content_types, ['image']);
});
test('a model without picture search still answers, and is not asked again', async t => {
  const s = await setup(t), asks = () => s.fake.requests.filter(r => r.pathname === '/v1/responses').length;
  await s.signIn();
  s.fake.onlySearchFails = true;
  s.fake.askError = [{ error: { code: 'subscription_sharing_unsupported_capability' } }, 400];
  const first = await lines(await s.call('ask', { ...question, pictures: true }));
  assert.match(first[0].notice, /picture search/);
  assert.equal(first[1].text, 'It bounds ');
  assert.equal(asks(), 2);
  await lines(await s.call('ask', { ...question, pictures: true }));
  assert.equal(asks(), 3);
  s.fake.askError = [{ error: { code: 'subscription_sharing_usage_limit_exceeded' } }, 429];
  assert.equal((await s.call('ask', { ...question, model: 'small', pictures: true })).status, 429);
  assert.equal(asks(), 4, 'a limit is not retried');
});
test('the chosen effort is sent; a refused one is left out, said, and not tried again', async t => {
  for (const param of ['reasoning.effort', undefined]) {
    const s = await setup(t), bodies = () => s.fake.requests.filter(r => r.pathname === '/v1/responses').map(r => [r.body.reasoning?.effort, Boolean(r.body.tools)]);
    await s.signIn();
    await lines(await s.call('ask', { ...question, effort: 'low' }));
    await lines(await s.call('ask', { ...question, effort: '' }));
    await lines(await s.call('ask', { ...question, effort: 'enormous' }));
    assert.deepEqual(bodies(), [['low', false], [undefined, false], [undefined, false]]);
    s.fake.onlyEffortFails = true;
    s.fake.askError = [{ error: { code: 'unsupported_value', param } }, 400];
    for (const more of [1, 2]) {
      const events = await lines(await s.call('ask', { ...question, effort: 'xhigh', pictures: true }));
      assert.match(events[0].notice, /usual/);
      assert.equal(events[1].text, 'It bounds ');
      assert.equal(bodies().length, 4 + more);
      assert.deepEqual(bodies().at(-1), [undefined, true], 'the picture search stays');
    }
    assert.equal(bodies().at(-3)[0], 'xhigh');
    s.fake.onlyEffortFails = false;
    s.fake.askError = null;
    await lines(await s.call('ask', { ...question, effort: 'low' }));
    assert.equal(bodies().at(-1)[0], 'low', 'other levels stay');
  }
});
test('page images go along with up to eleven pages; anything but a drawn page is left out', async t => {
  const s = await setup(t), image = 'data:image/jpeg;base64,/9j/4AAQ';
  await s.signIn();
  const pages = Array.from({ length: 14 }, (_, i) => ({ number: i + 1, text: `Text ${i + 1}.`, image }));
  pages[1].image = 'https://evil.example/x.jpg';
  pages[2].image = 'data:image/svg+xml;base64,AAAA';
  await lines(await s.call('ask', { ...question, page: 6, pages }));
  const { content } = s.fake.requests.at(-1).body.input[0], text = content.at(-1).text;
  assert.equal(content.filter(c => c.type === 'input_image' && c.image_url === image).length, 9);
  assert.equal(content.filter(c => c.type === 'input_image').length, 9);
  assert.equal(content[0].text, 'Image of Page 1:');
  assert.match(text, /Text 11\.[^]*Marked sentence \(page 6\):\nA lower bound\./);
  assert.doesNotMatch(text, /Text 12\./);
  await lines(await s.call('ask', { ...question, page: 6, sentence: '', pages: pages.slice(0, 1) }));
  assert.match(s.fake.requests.at(-1).body.input[0].content.at(-1).text, /Question \(page 6\):/);
});
test('a model that cannot see still answers from the text, and says so', async t => {
  for (const param of ['input[0].content[1]', undefined]) {
    const s = await setup(t), bodies = () => s.fake.requests.filter(r => r.pathname === '/v1/responses').map(r => [Boolean(r.body.tools), Array.isArray(r.body.input[0].content)]);
    const seeing = { ...question, pictures: true, pages: [{ number: 2, text: 'Page two.', image: 'data:image/jpeg;base64,/9j/4AAQ' }] };
    await s.signIn();
    s.fake.onlyImagesFail = true;
    s.fake.askError = [{ error: { code: 'subscription_sharing_unsupported_capability', param } }, 400];
    const first = await lines(await s.call('ask', seeing));
    assert.match(first.find(e => /page images/.test(e.notice)).notice, /text alone/);
    assert.ok(first.some(e => e.text === 'It bounds '));
    assert.deepEqual(bodies(), param ? [[true, true], [true, false]] : [[true, true], [false, true], [false, false]]);
    await lines(await s.call('ask', seeing)); // Remembers the images, and does not blame the search.
    assert.deepEqual(bodies().at(-1), [true, false]);
  }
});
test('expiring tokens refresh once; an ended session asks for sign-in', async t => {
  const s = await setup(t);
  s.fake.expires = 60;
  await s.signIn();
  await Promise.all([s.gpt.models(), s.gpt.models(), s.gpt.models()]);
  assert.equal(s.fake.refreshes, 1);
  assert.equal((await s.saved()).accounts[0].refreshToken, 'refresh-r1');
  const other = await setup(t);
  other.fake.expires = 60;
  await other.signIn();
  other.fake.refreshError = 'temporarily_unavailable';
  assert.equal((await other.call('ask', question)).status, 502);
  assert.equal((await other.gpt.status()).signedIn, true, 'a passing failure keeps the sign-in');
  other.fake.refreshError = 'invalid_grant';
  assert.equal((await other.call('ask', question)).status, 409);
  assert.equal((await other.gpt.status()).signedIn, false);
});
test('refused plan use, limits and broken streams are explained', async t => {
  const s = await setup(t);
  s.fake.scope = 'openid email';
  await s.signIn();
  assert.equal((await s.gpt.status()).planEnabled, false);
  assert.equal((await s.call('ask', question)).status, 409);
  s.fake.scope = null;
  assert.equal((await s.signIn('oaiapp_1')).url.searchParams.get('prompt'), 'consent');
  s.fake.askError = [{ error: { code: 'subscription_sharing_usage_limit_exceeded' } }, 429];
  const limited = await s.call('ask', question);
  assert.equal(limited.status, 429);
  assert.match((await limited.json()).error, /usage limit/);
  s.fake.askError = [{ detail: 'no' }, 401];
  assert.equal((await s.call('ask', question)).status, 409, '401 is reserved for Margin’s own session');
  s.fake.askError = null;
  s.fake.events = [{ type: 'response.output_text.delta', delta: 'Half' }];
  assert.match((await lines(await s.call('ask', question))).at(-1).error, /before the answer was complete/);
});
test('events survive any chunk boundary', async () => {
  const bytes = Buffer.from('event: a\r\ndata: {"t":"é1"}\r\n\r\ndata: {"t":2}\n\ndata: [DONE]\n\n');
  for (const size of [1, 2, 3, 7]) {
    const chunks = async function* () { for (let i = 0; i < bytes.length; i += size) yield bytes.subarray(i, i + size); };
    const seen = [];
    for await (const event of readEvents(chunks())) seen.push(event.t);
    assert.deepEqual(seen, ['é1', 2]);
  }
});
