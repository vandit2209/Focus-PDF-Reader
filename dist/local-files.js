/** Client for the file library in scripts/library.mjs, in the local version and the app.
 * Resolves to null when there is none; Margin then falls back to what the browser allows. */
export class LibraryError extends Error { constructor(status, message) { super(message); this.status = status; } }

export async function connectLibrary() {
  // A published site has no local server to ask.
  const app = window.marginApp;
  if (!app && !['127.0.0.1', 'localhost'].includes(location.hostname)) return null;
  let session = null;
  async function connect() {
    const response = await fetch('./api/session', { cache: 'no-store', signal: AbortSignal.timeout(2500) });
    if (!response.ok) throw Error('No library');
    session = await response.json();
    if (typeof session.token !== 'string') throw Error('No library');
  }
  try { await connect(); } catch { return null; }
  async function call(path, { method = 'GET', headers = {}, body, keepalive = false, signal } = {}, retried = false) {
    let response;
    try {
      response = await fetch(`./api/${path}`, { method, body, keepalive, signal, cache: 'no-store', headers: { ...headers, 'X-Margin-Token': session.token } });
    } catch { throw new LibraryError(0, 'Margin’s local server is not running'); }
    if (response.status === 401 && !retried) { await connect(); return call(path, { method, headers, body, keepalive, signal }, true); } // Server restarted.
    if (!response.ok) throw new LibraryError(response.status, (await response.json().catch(() => ({}))).error || 'The request failed');
    return response;
  }
  const json = async (path, options) => (await call(path, options)).json();
  const post = (path, value) => json(path, { method: 'POST', body: JSON.stringify(value ?? {}) });
  async function stream(path, request, { signal, onText, onPicture, onNotice }) {
    const response = await call(path, { method: 'POST', body: JSON.stringify(request), signal });
    const reader = response.body.getReader(), decoder = new TextDecoder();
    for (let buffer = '', done = false; !done;) {
      const chunk = await reader.read();
      done = chunk.done;
      buffer += decoder.decode(chunk.value, { stream: !done });
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        const event = JSON.parse(line);
        if (event.error) throw new LibraryError(502, event.error);
        if (event.done) return event.tokens ?? null;
        if (event.picture) onPicture?.(event.picture);
        else if (event.notice) onNotice?.(event.notice);
        else onText(event.text);
      }
    }
    throw new LibraryError(0, 'The answer was interrupted');
  }
  return {
    get folder() { return session.folder; },
    get picker() { return session.picker; },
    /** Throws with status 0 when the server has stopped. */
    ping: () => connect().catch(() => { throw new LibraryError(0, 'Margin’s local server is not running'); }),
    open: () => post('open'),
    saveAs: name => post('save-as', { name }),
    list: () => json('files'),
    async read(id) {
      const response = await call(`files/${id}`), header = name => decodeURIComponent(response.headers.get(name) || '');
      const file = new File([await response.blob()], header('X-Name'), { type: 'application/pdf' });
      return { file, target: { id, etag: response.headers.get('ETag'), location: header('X-Location') } };
    },
    write: (id, bytes, etag) => json(`files/${id}`, { method: 'PUT', headers: { 'If-Match': etag, 'Content-Type': 'application/pdf' }, body: bytes }),
    /** Find the one file on disk that a dropped or uploaded File came from. */
    async locate(file) {
      if (!crypto.subtle || file.size > 400e6) return null;
      await app?.offer(file); // The app can see where a dropped file is; the check below still decides.
      const hash = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
      const found = await post('locate', { name: file.name, size: file.size, sha256: [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, '0')).join('') });
      return found.found ? found : null;
    },
    getState: key => json(`state/${key}`),
    putState: (key, text, keepalive) => call(`state/${key}`, { method: 'PUT', body: text, keepalive: keepalive && text.length < 60000 }),
    getStudy: key => json(`study/${key}`),
    putStudy: (key, text) => call(`study/${key}`, { method: 'PUT', body: text }),
    getTopics: () => json('topics'),
    addTopics: update => post('topics', update),
    getShortcuts: () => json('shortcuts'),
    putShortcuts: value => call('shortcuts', { method: 'PUT', body: JSON.stringify(value), keepalive: true }),
    putImage: (id, blob) => call(`images/${id}`, { method: 'PUT', body: blob }),
    getImage: async id => (await call(`images/${id}`)).blob(),
    /** Questions answered by the Claude Code on this computer; null when the server has no support. */
    claudeCode: session.claudeCode ? {
      status: () => json('claude-code/status'),
      ask: (request, handlers) => stream('claude-code/ask', request, handlers),
      study: (request, handlers) => stream('claude-code/study', request, handlers),
    } : null,
    /** The connection to the Claude app (claude.js); null when the server has no support. */
    claude: session.claude ? {
      status: () => json('claude/status'),
      command: () => post('claude/command'),
      switch: on => post('claude/switch', { on }),
      next: (request, signal) => json('claude/next', { method: 'POST', body: JSON.stringify(request), signal }),
      answer: value => post('claude/answer', value),
    } : null,
    /** Questions answered with the reader's own ChatGPT plan; null when the server has no support. */
    chatgpt: session.chatgpt ? {
      status: () => json('chatgpt/status'),
      models: () => json('chatgpt/models'),
      login: account => post('chatgpt/login', { account }),
      cancel: () => post('chatgpt/cancel'),
      logout: () => post('chatgpt/logout'),
      logoutAll: () => post('chatgpt/logout-all'),
      forget: account => post('chatgpt/forget', { account }),
      /** Calls onText with each piece of the answer and onPicture with each picture found; resolves with its token count, if known, once complete. */
      ask: (request, handlers) => stream('chatgpt/ask', request, handlers),
      study: (request, handlers) => stream('chatgpt/study', request, handlers),
    } : null,
  };
}
