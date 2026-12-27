/** Shows an answer written in Markdown: headings, tables, maths, code, diagrams,
 * drawings and small interactive demos. Libraries load on first use.
 * Answers can be steered by text inside a PDF, so nothing here is trusted:
 *  - HTML in the text is shown as text, and the output is sanitized.
 *  - Web images become links; loading them could tell another site what is being read.
 *    Pictures Margin has stored itself are written ![caption](margin:ID "source").
 *  - The page's own policy (index.html) blocks anything a diagram tries to load.
 *  - Drawings are shown as images, where scripts and outside files do not work.
 *  - Demos run only on request, in a sandboxed frame with no network or access to Margin. */
const vendor = path => new URL(`./vendor/${path}`, import.meta.url).href;
const escape = text => String(text).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const DEMO_POLICY = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'"; // Also in demo.html.
let tools = null, diagrams = null, serial = 0;

/** An answer as one line of plain words, for lists. */
export function plainText(markdown) {
  return markdown.replace(/!\[[^\]\n]*\]\(margin:[^)\n]*\)/g, '').replace(/^ {0,3}(`{3,}|~{3,})[ \t]*([\w-]*)[^\n]*\n[^]*?(?:^ {0,3}\1[ \t]*$|$(?![^]))/gm, (_, fence, kind) =>
    ({ mermaid: '[diagram]', svg: '[drawing]', html: '[interactive demo]' })[kind] || '[code]')
    .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, '$1').replace(/^ {0,3}(?:#{1,6}|>|[-*+])[ \t]+/gm, '')
    .replace(/\*\*|__|`|\$\$/g, '').replace(/\s+/g, ' ').trim();
}

/** Puts found pictures into an answer: where it names them, otherwise the first few on top.
 * `name` gives the stored name of a picture. Returns the pictures that were used. */
export function placePictures(markdown, pictures, name) {
  const used = new Set(), clean = text => text.replace(/[[\]\\\s]+/g, ' ').trim();
  const source = p => /^https?:\/\//i.test(p.source) ? p.source.replace(/[\s"()<>\\]/g, encodeURIComponent).replace(/[()]/g, c => c === '(' ? '%28' : '%29') : '';
  const write = (p, caption) => { used.add(p); return `![${clean(caption || p.caption || 'Picture')}](margin:${name(p)}${source(p) ? ` "${source(p)}"` : ''})`; };
  let text = markdown;
  for (const p of pictures) for (const url of p.urls) {
    const exact = url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    text = text.replace(new RegExp(`!\\[([^\\]\\n]*)\\]\\(<?${exact}>?(?:\\s+"[^"\\n]*")?\\)`, 'g'), (_, caption) => write(p, caption));
  }
  if (!used.size && pictures.length) text = `${pictures.slice(0, 3).map(p => write(p)).join(' ')}\n\n${text}`;
  return { text, used: [...used] };
}

function mathExtensions() {
  const token = (match, display) => match && { type: 'math', raw: match[0], text: match[1].trim(), display };
  const renderer = t => `<span class="rich-math" data-display="${t.display ? 1 : ''}">${escape(t.text)}</span>`;
  const at = (src, pattern) => { const i = src.search(pattern); return i < 0 ? undefined : i; };
  return [
    { name: 'mathBlock', level: 'block', start: src => at(src, /(?:^|\n) {0,3}(?:\$\$|\\\[)/), renderer: t => `<div>${renderer(t)}</div>`,
      tokenizer(src) { const t = token(/^ {0,3}\$\$([^]+?)\$\$[ \t]*(?:\n|$)/.exec(src) || /^ {0,3}\\\[([^]+?)\\\][ \t]*(?:\n|$)/.exec(src), true); if (t) return { ...t, type: 'mathBlock' }; } },
    { name: 'math', level: 'inline', start: src => at(src, /\$|\\\(|\\\[/), renderer,
      tokenizer(src) {
        return token(/^\$\$([^]+?)\$\$/.exec(src) || /^\\\[([^]+?)\\\]/.exec(src), true)
          // "$5 and $10" is money: a closing $ follows no space and precedes no digit.
          || token(/^\\\(([^]+?)\\\)/.exec(src) || /^\$(?!\s)((?:\\[^]|[^$\\\n])+?)(?<!\s)\$(?!\d)/.exec(src), false) || undefined;
      } },
  ];
}
function loadTools() {
  return tools ||= (async () => {
    if (!document.querySelector('link[data-katex]')) {
      const link = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: vendor('katex/katex.min.css') });
      link.dataset.katex = '';
      document.head.append(link);
    }
    const [{ Marked }, { default: purify }, { default: katex }, { default: highlight }] = await Promise.all(
      ['marked.esm.js', 'purify.es.mjs', 'katex/katex.mjs', 'highlight.min.js'].map(name => import(vendor(name))));
    const marked = new Marked({ gfm: true, breaks: true, extensions: mathExtensions(), renderer: {
      html: ({ text }) => escape(text),
      image: ({ href, text, title }) => /^margin:[\w-]{1,64}$/.test(href)
        ? `<span class="rich-picture" data-picture="${href.slice(7)}" data-source="${escape(title || '')}">${escape(text)}</span>` : `<a href="${escape(href)}">${escape(text || 'Image')}</a>`,
      code: ({ text, lang }) => `<pre data-kind="${escape((lang || '').trim().split(/\s/)[0].toLowerCase())}"><code>${escape(text)}</code></pre>`,
    } });
    return { marked, purify, katex, highlight };
  })().catch(error => { tools = null; throw error; });
}
function loadDiagrams() {
  return diagrams ||= new Promise((resolve, reject) => {
    const script = Object.assign(document.createElement('script'), { src: vendor('mermaid.min.js'), onload: resolve, onerror: () => reject(Error('Diagrams could not be loaded')) });
    document.head.append(script);
  }).then(() => {
    globalThis.mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: 'neutral', suppressErrorRendering: true });
    return globalThis.mermaid;
  }).catch(error => { diagrams = null; throw error; });
}
const make = (tag, className, text) => Object.assign(document.createElement(tag), { className, ...(text === undefined ? {} : { textContent: text }) });

/** A stored picture with its caption and a link to where it came from. */
function showPicture(node, picture, onPicture) {
  const { picture: id, source } = node.dataset, caption = node.textContent || 'Picture';
  const open = make('button', 'rich-picture-open'), note = make('span', 'rich-caption', caption);
  open.type = 'button';
  open.setAttribute('aria-label', `Enlarge picture: ${caption}`);
  open.onclick = () => onPicture?.(id);
  if (/^https?:\/\//i.test(source) && URL.canParse(source)) {
    const link = make('a', '', new URL(source).hostname.replace(/^www\./, ''));
    link.href = link.title = source;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    note.append(' · ', link);
  }
  node.replaceChildren(open, note);
  Promise.resolve(picture?.(id)).catch(() => null).then(url => {
    if (url) open.append(Object.assign(make('img', ''), { src: url, alt: caption }));
    else open.replaceWith(make('span', 'rich-wait', 'This picture is not available here.'));
  });
}
function drawing(code) {
  const figure = make('div', 'rich-figure'), img = make('img', '');
  const root = new DOMParser().parseFromString(code, 'image/svg+xml').documentElement;
  if (root.nodeName !== 'svg') return null;
  root.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  if (!root.hasAttribute('font-family')) root.setAttribute('font-family', 'system-ui, sans-serif');
  // Without a size of its own an image would collapse or fill the panel oddly.
  const box = (root.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
  if (box.length === 4 && box[2] > 0 && box[3] > 0) { root.setAttribute('width', box[2]); root.setAttribute('height', box[3]); }
  img.alt = root.querySelector('title')?.textContent || 'Drawing';
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(root))}`;
  figure.append(img);
  return figure;
}
function demo(code) {
  const box = make('div', 'rich-demo'), run = make('button', 'button', '▶ Run interactive demo');
  run.onclick = () => {
    const frame = make('iframe', '');
    frame.title = 'Interactive demo';
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.referrerPolicy = 'no-referrer';
    // Margin's own page allows no written-in scripts, so demos have a page that does.
    frame.src = new URL('demo.html', import.meta.url).href;
    frame.onload = () => { frame.onload = null; frame.contentWindow.postMessage(page, '*'); };
    const page = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${DEMO_POLICY}"><style>body{font:14px system-ui;margin:12px;color:#2f2745}</style>${code}`;
    const stop = make('button', 'tool-button', 'Close demo');
    stop.onclick = () => box.replaceChildren(run);
    box.replaceChildren(frame, stop);
  };
  box.append(run);
  return box;
}
function codeBlock(pre, kind, highlight) {
  const code = pre.querySelector('code'), source = code.textContent;
  if (kind && highlight.getLanguage(kind)) code.innerHTML = highlight.highlight(source, { language: kind, ignoreIllegals: true }).value;
  const box = make('div', 'rich-code'), bar = make('div', 'rich-code-bar'), copy = make('button', 'tool-button', 'Copy');
  copy.onclick = () => navigator.clipboard.writeText(source).then(() => { copy.textContent = 'Copied'; }, () => { copy.textContent = 'Could not copy'; });
  bar.append(make('span', '', kind || 'text'), copy);
  pre.replaceWith(box);
  box.append(bar, pre);
}

/** Replaces the contents of `host`. While an answer is still arriving pass
 * `done: false`: pictures wait until their source is complete.
 * `picture(id)` gives the address of a stored picture; `onPicture(id)` enlarges it. */
export async function renderRich(host, markdown, { done = true, picture, onPicture } = {}) {
  const turn = host.richTurn = (host.richTurn || 0) + 1, stale = () => host.richTurn !== turn;
  let loaded;
  try { loaded = await loadTools(); }
  catch { if (!stale()) host.textContent = markdown; return; } // Still readable.
  if (stale()) return;
  const { marked, purify, katex, highlight } = loaded, body = make('div', 'rich');
  body.innerHTML = purify.sanitize(marked.parse(markdown), { USE_PROFILES: { html: true }, FORBID_TAGS: ['style', 'form', 'img', 'video', 'audio'], FORBID_ATTR: ['style', 'id', 'name'] });
  for (const link of body.querySelectorAll('a')) {
    if (/^(https?|mailto):/i.test(link.getAttribute('href') || '')) { link.target = '_blank'; link.rel = 'noopener noreferrer'; link.title = link.href; }
    else link.removeAttribute('href');
  }
  for (const node of body.querySelectorAll('.rich-math'))
    katex.render(node.textContent, node, { displayMode: Boolean(node.dataset.display), throwOnError: false, strict: 'ignore', trust: false, maxExpand: 500, maxSize: 20 });
  for (const node of body.querySelectorAll('.rich-picture')) {
    const row = node.parentElement;
    if (row.matches('p') && [...row.childNodes].every(n => n.nodeName === 'BR' || (n.nodeType === 3 ? !n.data.trim() : n.matches?.('.rich-picture')))) row.className = 'rich-pictures';
    showPicture(node, picture, onPicture);
  }
  for (const table of body.querySelectorAll('table')) { const wrap = make('div', 'rich-table'); table.replaceWith(wrap); wrap.append(table); }
  const pending = [];
  for (const pre of body.querySelectorAll('pre')) {
    const kind = pre.dataset.kind, source = pre.textContent;
    if (!['mermaid', 'svg', 'html'].includes(kind)) { codeBlock(pre, kind, highlight); continue; }
    if (!done) { pre.replaceWith(make('p', 'rich-wait', kind === 'html' ? 'Building a demo…' : 'Drawing…')); continue; }
    if (kind === 'mermaid') { const figure = make('div', 'rich-figure', 'Drawing…'); pre.replaceWith(figure); pending.push([figure, pre, source]); continue; }
    const made = kind === 'svg' ? drawing(source) : demo(source);
    if (made) pre.replaceWith(made); else codeBlock(pre, 'xml', highlight);
  }
  host.replaceChildren(body);
  for (const [figure, pre, source] of pending) {
    try {
      const mermaid = await loadDiagrams();
      if (stale()) return;
      const { svg } = await mermaid.render(`richDiagram${++serial}`, source);
      if (stale()) return;
      figure.innerHTML = svg;
      // Wide diagrams scroll rather than shrink until their labels cannot be read.
      const drawn = figure.querySelector('svg'), natural = parseFloat(drawn?.style.maxWidth);
      if (natural) drawn.style.minWidth = `${Math.round(natural * .75)}px`;
    } catch {
      if (stale()) return;
      figure.replaceWith(pre); // A diagram that does not parse is still readable as text.
      codeBlock(pre, 'mermaid', highlight);
    }
  }
}
