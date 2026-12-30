/** Stands in for OpenAI: same endpoints and signed ID tokens, no network. */
import { generateKeyPairSync, createHash, sign } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
/** A real PNG of one colour. */
export function png(width, height, color = [122, 84, 199]) {
  const chunk = (type, data) => { const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4); return out; };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width); head.writeUInt32BE(height, 4); head.set([8, 2], 8);
  const row = Buffer.from([0, ...Array(width).fill(color).flat()]);
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.concat(Array(height).fill(row)))), chunk('IEND', Buffer.alloc(0))]);
}
export const found = (name, more = {}) => ({ type: 'image_result', image_url: `https://pics.example/${name}.png`, thumbnail_url: `https://pics.example/${name}-small.png`, source_website_url: `https://www.example.org/${name}`, caption: `About ${name}`, ...more });
export function fakeOpenAI() {
  const fake = { requests: [], email: 'reader@example.com', sub: 'user-1', claims: {}, scope: null, expires: 3600, refreshError: null, refreshes: 0, codes: new Map(),
    events: [{ type: 'response.output_text.delta', delta: 'It bounds ' }, { type: 'response.output_text.delta', delta: 'the value.' }, { type: 'response.completed', response: { usage: { input_tokens: 1200, output_tokens: 34, total_tokens: 1234 } } }] };
  fake.keys = [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256' }];
  fake.idToken = claims => { const head = `${encode({ alg: 'RS256', kid: 'k1' })}.${encode(claims)}`;
    return `${head}.${sign('RSA-SHA256', Buffer.from(head), privateKey).toString('base64url')}`; };
  /** What the browser does at the authorize page: returns the callback URL. */
  fake.approve = (href, clientId = 'oaiapp_1') => {
    const q = new URL(href).searchParams, code = `code-${fake.codes.size}`;
    fake.codes.set(code, q);
    const back = new URL(q.get('redirect_uri'));
    back.search = new URLSearchParams({ code, state: q.get('state'), ...(q.get('client_id') === 'dynamic_agent_client' ? { client_id: clientId } : {}) });
    return back.href;
  };
  const json = (value, status = 200) => new Response(JSON.stringify(value), { status });
  fake.fetch = async (url, options = {}) => {
    const { pathname } = new URL(url), form = options.body instanceof URLSearchParams ? Object.fromEntries(options.body) : null;
    fake.requests.push({ pathname, form, headers: options.headers, body: form ? null : options.body && JSON.parse(options.body) });
    if (pathname.endsWith('jwks.json')) return json({ keys: fake.keys });
    if (pathname.endsWith('/revoke')) return new Response(null, { status: 200 });
    if (pathname.endsWith('/token')) {
      if (form.grant_type === 'refresh_token') {
        fake.refreshes++;
        await new Promise(r => setTimeout(r, 20));
        return fake.refreshError ? json({ error: fake.refreshError }, 400) : json({ access_token: `access-r${fake.refreshes}`, refresh_token: `refresh-r${fake.refreshes}`, expires_in: 3600 });
      }
      const q = fake.codes.get(form.code);
      if (!q || createHash('sha256').update(form.code_verifier).digest('base64url') !== q.get('code_challenge') || form.redirect_uri !== q.get('redirect_uri')) return json({ error: 'invalid_grant' }, 400);
      return json({ access_token: 'access-0', refresh_token: 'refresh-0', expires_in: fake.expires, scope: fake.scope ?? q.get('scope'),
        id_token: fake.idToken({ iss: 'https://auth.openai.com', aud: form.client_id, sub: fake.sub, email: fake.email, nonce: q.get('nonce'), exp: Date.now() / 1000 + 600, ...fake.claims }) });
    }
    if (pathname === '/v1/models') return json({ models: [{ slug: 'big', display_name: 'Big model', visibility: 'list', default_reasoning_level: 'medium', supported_reasoning_levels: ['low', 'medium', 'xhigh', 'ultra'].map(effort => ({ effort, description: '' })) }, { slug: 'secret', visibility: 'hide' }, { slug: 'small', display_name: 'Small model', visibility: 'list' }] });
    if (pathname === '/v1/responses') return fake.askError && (!fake.onlySearchFails || JSON.parse(options.body).tools) && (!fake.onlyEffortFails || JSON.parse(options.body).reasoning) && (!fake.onlyImagesFail || Array.isArray(JSON.parse(options.body).input[0].content)) ? json(...fake.askError)
      : new Response(new ReadableStream({ async start(c) { for (const event of fake.reply?.(JSON.parse(options.body)) ?? fake.events) { if (event.wait) await new Promise(r => setTimeout(r, event.wait)); else c.enqueue(Buffer.from(`event: ${event.type}\r\ndata: ${JSON.stringify(event)}\r\n\r\n`)); } try { c.close(); } catch {} } }));
    return json({}, 404);
  };
  return fake;
}
