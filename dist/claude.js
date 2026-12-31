/** The page's side of the connection to the Claude app or Claude Code (scripts/claude.mjs): the switch, and
 * what Claude may ask of the open PDF. Without a local server or the app there is none. */
const LONGEST = 60000;
const clip = (text, most) => text.length > most ? `${text.slice(0, most)}\n[Cut here: ask for fewer pages.]` : text;

export function createClaude({ ready, doc, toast, download, settings }) {
  const $ = id => document.getElementById(id), me = crypto.randomUUID();
  const others = 'BroadcastChannel' in window ? new BroadcastChannel('margin:claude') : null;
  let api = null, on = false, at = 0, waiting = null;

  // ---- What Claude may ask
  function open(args) {
    if (!doc.id()) throw Error('No PDF is open in Margin.');
    if (args.document !== doc.id()) throw Error('Another PDF is in front in Margin now. Call reading_place again.');
  }
  function pageOf(value, name = 'page') {
    if (!Number.isInteger(value) || value < 1 || value > doc.pages()) throw Error(`${name} must be a page from 1 to ${doc.pages()}.`);
    return value - 1;
  }
  function words(value, name, most) {
    if (typeof value !== 'string' || !value.trim() || value.length > most) throw Error(`${name} must be text of at most ${most} characters.`);
    return value.trim();
  }
  const tools = {
    reading_place() {
      if (!doc.id()) throw Error('No PDF is open in Margin.');
      return { text: JSON.stringify({ document: doc.id(), title: doc.title(), pages: doc.pages(), ...doc.place() }, null, 1) };
    },
    async read_pages({ from, to = from }) {
      const first = pageOf(from, 'from'), last = pageOf(to, 'to');
      if (last < first || last - first > 9) throw Error('Ask for 1 to 10 pages, first to last.');
      const texts = [];
      for (let i = first; i <= last; i++) texts.push(`[Page ${i + 1}]\n${(await doc.text(i)).trim() || '(No selectable text. Use see_page.)'}`);
      return { text: clip(texts.join('\n\n'), LONGEST) };
    },
    see_page: async ({ page }) => ({ image: await doc.picture(pageOf(page)) }),
    async search({ query }) {
      const found = await doc.search(words(query, 'query', 200), 30);
      return { text: found.length ? found.map(hit => `Page ${hit.page + 1}: ${hit.before}**${hit.match}**${hit.after}`).join('\n') : 'Nothing found.' };
    },
    list_marks({ only = 'all' }) {
      const marks = doc.marks().filter(m => only === 'all' || m.kind === 'question' && (only === 'questions' || !m.answer));
      return { text: marks.length ? clip(JSON.stringify(marks, null, 1), LONGEST) : 'None.' };
    },
    answer_question({ question, answer }) {
      const label = doc.answer(question, words(answer, 'answer', 40000));
      if (!label) throw Error('There is no question with that id. Call list_marks.');
      toast(`Claude answered ${label}. Undo takes it back.`);
      return { text: `Added to ${label}.` };
    },
    async add_note({ page, words: quote, note }) {
      const i = pageOf(page), text = words(note, 'note', 10000);
      const label = await doc.note(i, words(quote, 'words', 1000), text);
      if (!label) throw Error('Those words are not on that page. Copy them exactly, or use fewer.');
      toast(`Claude added a note on page ${page}. Undo takes it back.`);
      return { text: `Added as ${label}.` };
    },
  };
  async function carryOut({ id, tool, args }) {
    const before = doc.id();
    let answer;
    try {
      if (tool !== 'reading_place') open(args);
      const result = await tools[tool](args);
      if (doc.id() !== before) throw Error('The reader opened another PDF meanwhile.');
      answer = { id, result };
    } catch (error) { answer = { id, error: error?.message || 'Margin could not do that.' }; }
    await api.answer(answer).catch(() => {});
  }

  // ---- Waiting for work, while a PDF is open and the switch is on
  async function listen() {
    waiting?.abort();
    if (!on || !doc.id()) { waiting = null; return; }
    const mine = waiting = new AbortController();
    for (let failures = 0; waiting === mine && failures < 5;) {
      try {
        const { calls = [], off, later } = await api.next({ id: me, at }, mine.signal);
        failures = 0;
        if (waiting !== mine) return;
        if (off) { on = false; show(); return; }
        if (later) return; // Another window is in front; this one asks again when it is used.
        for (const call of calls) void carryOut(call);
      } catch {
        failures++;
        if (waiting === mine) await new Promise(done => setTimeout(done, 2000));
      }
    }
  }
  const front = () => { at = Date.now(); if (api) void refresh(); };
  async function refresh() {
    try {
      const status = await api.status();
      on = status.on;
      show(status.seen);
    } catch { /* The server has stopped. */ }
    void listen();
  }

  // ---- The switch
  function show(seen = 0) {
    $('claudeOn').checked = on;
    $('claudeState').textContent = !on ? 'Off. Claude cannot see anything in Margin.'
      : seen ? `On. Claude last asked at ${new Date(seen).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.` : 'On. Waiting for Claude.';
  }
  async function showCommand() {
    try {
      $('claudeCommand').textContent = (await api.command()).command;
      $('claudeCommandCopy').disabled = false;
    } catch { $('claudeCommand').textContent = 'The command could not be made. Close Settings and try again.'; }
  }
  $('claudeCommandCopy').onclick = async () => {
    try { await navigator.clipboard.writeText($('claudeCommand').textContent); toast('Copied. Paste it into a terminal.'); }
    catch { getSelection().selectAllChildren($('claudeCommand')); toast('Copy the selected command yourself.'); }
  };
  settings.onShow('claude', () => { void refresh(); void showCommand(); });
  $('claudeOn').onchange = async event => {
    try { on = (await api.switch(event.target.checked)).on; }
    catch { toast('The connection could not be changed. Try again.'); }
    show();
    at = Date.now();
    void listen();
  };
  $('claudeConnect').onclick = () => settings.open('claude');
  $('claudeFile').onclick = async () => {
    try {
      const response = await fetch('./margin.mcpb', { cache: 'no-store' });
      if (!response.ok) throw Error();
      download(new Blob([await response.arrayBuffer()], { type: 'application/octet-stream' }), 'Margin.mcpb');
    } catch { toast('The extension could not be saved. Try again.'); }
  };
  window.addEventListener('focus', front);
  window.addEventListener('pagehide', () => { waiting?.abort(); waiting = null; others?.postMessage('left'); });
  window.addEventListener('pageshow', event => { if (event.persisted) front(); });
  others?.addEventListener('message', () => { if (api) setTimeout(() => void listen(), 500); }); // The one in front was closed.
  void ready.then(library => {
    api = library?.claude ?? null;
    $('claudeConnect').hidden = !api;
    settings.offer('claude', Boolean(api));
    if (api) front();
  });
  return {
    /** A PDF was opened or closed here. */
    changed() { if (api) { at = Date.now(); void listen(); } },
  };
}
