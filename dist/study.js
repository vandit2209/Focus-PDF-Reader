/** Study mode without its panel: reading ChatGPT's answers, and choosing what it is told. */
const text = (value, most = 400) => typeof value === 'string' ? value.trim().slice(0, most) : '';
const BLOCK = /\n?[ \t]*(`{3,})[ \t]*study\b/;

/** JSON as models write it: perhaps fenced, with LaTeX whose backslashes were not doubled. */
export function readJson(source) {
  const from = source.indexOf('{'), to = source.lastIndexOf('}');
  if (from < 0 || to < from) return null;
  const body = source.slice(from, to + 1);
  // "\beta" and "\theta" are valid JSON that mean something else, so words are mended first.
  for (const attempt of [body.replace(/(?<!\\)((?:\\\\)*)\\(?=[a-zA-Z]{2,})(?!u[0-9a-fA-F]{4})(?!n(?![eu]\b|abla|ot|eq))/g, '$1\\\\'), body, body.replace(/(?<!\\)((?:\\\\)*)\\(?!["\\/bfnrtu])/g, '$1\\\\')]) {
    try { const value = JSON.parse(attempt); if (value && typeof value === 'object') return value; } catch { /* Try the next reading. */ }
  }
  return null;
}
/** Parts an answer into what is read and what becomes buttons. Safe while it is still arriving. */
export function splitAnswer(source) {
  const found = BLOCK.exec(source);
  if (!found) {
    // A last line that may become the block waits, unless it closes a code block.
    const partial = /\n[ \t]*`{1,3}[ \t]*(?:s|st|stu|stud)?$/.exec(source), before = partial ? source.slice(0, partial.index) : source;
    const inside = (before.match(/^[ \t]*```/gm)?.length ?? 0) % 2;
    return { text: (inside ? source : before).trimEnd(), topics: [], predict: null };
  }
  const data = readJson(source.slice(found.index + found[0].length)) ?? {}, seen = new Set();
  const topics = (Array.isArray(data.topics) ? data.topics : []).map(t => ({ label: text(t?.label, 120), quote: text(t?.quote, 300) }))
    .filter(t => t.label && !seen.has(t.label) && seen.add(t.label)).slice(0, 4);
  const question = text(data.predict?.question, 600), answer = text(data.predict?.answer, 600);
  return { text: source.slice(0, found.index).trimEnd(), topics, predict: question && answer ? { question, answer } : null };
}
/** The map as it is kept: passages are named by id, so it survives a better division of the paper. */
export function readMap(source, passages) {
  const data = readJson(source);
  if (!data) return null;
  const id = n => passages[Number.isInteger(n) ? n : parseInt(n, 10)]?.id ?? null;
  const list = (value, most) => (Array.isArray(value) ? value : []).slice(0, most);
  const map = {
    gist: text(data.gist, 2000),
    claims: list(data.claims, 8).map(c => ({ text: text(c?.text), at: id(c?.at) })).filter(c => c.text),
    symbols: list(data.symbols, 25).map(s => ({ sign: text(s?.sign, 80), means: text(s?.means), at: id(s?.at) })).filter(s => s.sign && s.means),
    concepts: list(data.concepts, 25).map(c => ({ name: text(c?.name, 120), means: text(c?.means), at: id(c?.at), used: list(c?.used, 60).map(id).filter(Boolean) })).filter(c => c.name && c.means),
    look: Object.fromEntries(Object.entries(data.look && typeof data.look === 'object' ? data.look : {}).map(([n, q]) => [id(n), text(q, 300)]).filter(([at, q]) => at && q)),
  };
  return map.gist || map.concepts.length ? map : null;
}
const said = turn => ({ read: 'I have read this passage. Explain it.', stuck: 'I am stuck on this passage.', topic: `Explain further: ${turn.ask}`, sentence: `Explain this sentence: ${turn.ask}`, predict: `You asked: ${turn.question} My answer: ${turn.ask}` })[turn.kind] || turn.ask;
export const saidByReader = said;

const RECENT = 5; // Turns sent word for word; older ones only by name.
/** Everything ChatGPT is told about passage `at`, besides the question itself. */
export function contextFor({ passages, turns, map, at }) {
  const passage = passages[at], place = new Map(passages.map((p, i) => [p.id, i])), lower = passage.text.toLowerCase();
  const concepts = (map?.concepts || []).filter(c => c.used.includes(passage.id) || c.at === passage.id || lower.includes(c.name.toLowerCase())).slice(0, 12);
  const linked = new Set(), link = i => { if (i !== undefined && i >= 0 && i < at - 1 && linked.size < 3) linked.add(i); };
  // "Equation 2" is about the passage where that equation stands.
  for (const [, n] of passage.text.matchAll(/\b(?:equations?|eqs?\.?)\s*\(?(\d{1,3})/gi))
    link(passages.findIndex(p => p.visual && !p.caption && new RegExp(`\\(${n}\\)`).test(p.text)));
  for (const [, kind, n] of passage.text.matchAll(/\b(theorem|lemma|definition|assumption|proposition|corollary)\s+(\d+(?:\.\d+)*)/gi))
    link(passages.findIndex(p => new RegExp(`(?:^|\\n)${kind}\\s+${n.replaceAll('.', '\\.')}\\b`, 'i').test(p.text)));
  for (const concept of concepts) link(place.get(concept.at));
  const older = turns.slice(0, -RECENT), sections = [...new Set(passages.filter(p => !p.appendix).map(p => p.section).filter(Boolean))];
  return {
    passage: passage.text, page: passage.page + 1, section: passage.section, sections,
    before: at && !passages[at - 1].caption ? passages[at - 1].text.slice(-1200) : '',
    linked: [...linked].map(i => ({ page: passages[i].page + 1, text: passages[i].text.slice(0, 1500) })),
    map: map ? { gist: map.gist, concepts, symbols: map.symbols.slice(0, 20) } : null,
    turns: turns.slice(-RECENT).map(t => ({ ask: said(t), answer: t.text })),
    covered: [...new Set(older.slice(-60).map(t => ['read', 'stuck'].includes(t.kind) ? `Passage on page ${(passages[place.get(t.passage)]?.page ?? 0) + 1}: ${(passages[place.get(t.passage)]?.text || '').slice(0, 90)}` : t.ask.slice(0, 160)))],
  };
}
const KINDS = ['read', 'stuck', 'topic', 'sentence', 'ask', 'predict'];
/** A saved record with only known fields; an empty one when there is none. */
export function readRecord(saved) {
  const list = value => Array.isArray(value) ? value : [];
  const map = saved?.map && Array.isArray(saved.map.concepts) && Array.isArray(saved.map.symbols) ? saved.map : null;
  return { v: 1, rev: Number(saved?.rev) || 0, name: text(saved?.name, 300), started: saved?.started === true, at: text(saved?.at, 40) || null, map,
    done: list(saved?.done).filter(id => typeof id === 'string'),
    turns: list(saved?.turns).filter(t => t && KINDS.includes(t.kind) && typeof t.text === 'string' && typeof t.passage === 'string')
      .map(t => ({ ...t, ask: text(t.ask, 4000), topics: list(t.topics).filter(x => typeof x?.label === 'string'), predict: t.predict?.question ? t.predict : null })) };
}
/** Saved places as they are now, when the paper is divided differently than before. */
export function placeOf(passages, id) {
  const exact = passages.findIndex(p => p.id === id);
  if (exact >= 0 || !id) return Math.max(0, exact);
  const [page, item] = id.split(':').map(Number);
  let best = 0;
  passages.forEach((p, i) => { const [first] = p.parts; if (p.page < page || (p.page === page && (!first || first.from <= item))) best = i; });
  return best;
}
