import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLibrary } from '../scripts/library.mjs';
import { createChatGPT, readEvents } from '../scripts/chatgpt.mjs';
import { fakeOpenAI } from './fake-openai.mjs';
async function setup(t) {
  const dataDir = await mkdtemp(join(tmpdir(), 'margin-gpt-')), fake = fakeOpenAI();
  const make = () => createChatGPT({ dataDir, fetch: fake.fetch });
  let gpt = make(), library;
  const server = http.createServer((req, res) => library.handle(req, res, new URL(req.url, 'http://x').pathname));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const { port } = server.address(), origin = `http://127.0.0.1:${port}`;
  const start = () => { library = createLibrary({ dataDir, port, root: dataDir, picker: null, chatgpt: gpt }); };
  start();
  t.after(async () => { gpt.cancel(); server.close(); server.closeAllConnections(); await rm(dataDir, { recursive: true, force: true }); });
  const call = (path, body, headers = {}) => fetch(`${origin}/api/chatgpt/${path}`, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { origin, 'x-margin-token': library.token, ...headers } });
  const signIn = async (account, clientId) => { const { url } = await gpt.login(account); return { url: new URL(url), reply: await fetch(fake.approve(url, clientId)) }; };
  return { fake, call, signIn, get gpt() { return gpt; }, restart() { gpt = make(); start(); },
    saved: async () => JSON.parse(await readFile(join(dataDir, 'chatgpt.json'), 'utf8')), file: join(dataDir, 'chatgpt.json') };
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
  assert.equal((await stat(s.file)).mode & 0o777, 0o600);
  s.restart();
  const response = await s.call('status'), text = await response.text();
  assert.deepEqual(JSON.parse(text).accounts, [{ id: 'oaiapp_1', label: 'reader@example.com' }]);
  assert.equal(JSON.parse(text).signedIn, true);
  assert.doesNotMatch(text, /access-0|refresh-0|eyJ/, 'the page never receives tokens');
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
  assert.doesNotMatch(await readFile(s.file, 'utf8'), /access-0|refresh-0|idToken/);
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
  assert.deepEqual(await (await s.call('models')).json(), [{ id: 'big', name: 'Big model' }, { id: 'small', name: 'Small model' }]);
  assert.deepEqual(await lines(await s.call('ask', question)), [{ text: 'It bounds ' }, { text: 'the value.' }, { done: true, tokens: { sent: 1200, answer: 34, total: 1234 } }]);
  const { body, headers } = s.fake.requests.at(-1);
  assert.equal(headers.Authorization, 'Bearer access-0');
  assert.deepEqual(Object.keys(body).sort(), ['input', 'instructions', 'model', 'store', 'stream']);
  assert.equal(body.store, false); assert.equal(body.stream, true);
  assert.match(body.input[0].content, /Page two\.[^]*A lower bound\.[^]*What does it bound\?/);
  assert.equal((await s.call('ask', question, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await s.call('ask', question, { 'x-margin-token': 'x' })).status, 401);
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
