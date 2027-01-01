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
export const saidByReader = turn => ({ read: 'I have read this passage. Explain it.', stuck: 'I am stuck on this passage.', topic: `Explain further: ${turn.ask}`, sentence: `Explain this sentence: ${turn.ask}`, predict: `You asked: ${turn.question} My answer: ${turn.ask}` })[turn.kind] || turn.ask;
/** Which skill explained it; the first explanations did not say. */
export const skillOf = version => version.skill || 'original';
/** The part of a turn that explaining again replaces. */
const versionOf = ({ text, topics, predict, ideas, signs, verdict, skill, wish, cut }) => ({ text, topics, predict, ideas, signs, verdict, ...(skill ? { skill } : {}), ...(wish ? { wish } : {}), ...(cut ? { cut } : {}) });

const VERSION = ['text', 'topics', 'predict', 'ideas', 'signs', 'verdict', 'skill', 'wish', 'cut', 'earlier'];
/** Shows another version. A turn keeps one version per skill in `others`, and the one before it in `earlier`.
 * Only the version shown is sent to ChatGPT later. */
export function showVersion(turn, version) {
  const own = versionOf(turn), from = skillOf(turn), to = skillOf(version), others = { ...turn.others };
  if (from === to) version = { ...version, earlier: own };
  else { others[from] = { ...own, ...(turn.earlier ? { earlier: turn.earlier } : {}) }; delete others[to]; }
  for (const field of VERSION) delete turn[field];
  Object.assign(turn, version, { others, version: (turn.version || 0) + 1 });
}
const stem = word => word.length > 5 ? word.slice(0, 5) : word.replace(/s$/, '');
/** The words by which a text names an idea, or ''. "Action distribution shift" is also "distributional shift",
 * and "Bellman backup and Bellman error" is there when either of the two is. */
export function namedIn(text, name) {
  const words = part => part.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [], parts = name.split(/,|\band\b|\bor\b|\bversus\b|\bvs\b/i).map(words);
  for (const part of [words(name), ...parts.filter(p => p.length > 1)]) {
    if (!part.length || (part.length === 1 && part[0].length < 4)) continue;
    const found = new RegExp(`(?<![\\p{L}\\p{N}])${part.slice(-2).map(w => `${stem(w)}\\p{L}*`).join('[\\s\\-‐–]+')}`, 'iu').exec(text);
    if (found) return found[0];
  }
  return '';
}
/** The ideas a passage needs, those it names first. For following the reader; ChatGPT is told of them as in contextFor. */
export function conceptsAt({ passages, map, at }) {
  const { id, text } = passages[at], all = (map?.concepts || []).map(c => ({ c, named: Boolean(namedIn(text, c.name)) }));
  return all.filter(({ c, named }) => named || c.used.includes(id) || c.at === id).sort((a, b) => b.named - a.named).map(({ c }) => c).slice(0, 12);
}
export const RECENT = 5; // Turns sent word for word; others as notes, or by name until those are written.
/** The turns sent word for word about passage `at`: the thread that leads to it, in the order of the paper
 * and ending with those on `at` itself. The reader may skip passages and come back, so nearness in the paper
 * decides and not the time. What was discussed further on would break the thread, so it is left to
 * contextFor(); only when it was the very last turn does it go along, in front.
 * Read from start to end, these are simply the last ones. */
export function toldInFull({ passages, turns, at }) {
  const places = placesOf(passages, turns), last = turns.length - 1, far = i => i === last ? -1 : at - places[i];
  const thread = turns.map((_, i) => i).filter(i => places[i] <= at).sort((a, b) => far(a) - far(b) || b - a).slice(0, RECENT).sort((a, b) => places[a] - places[b] || a - b);
  return (places[last] > at ? [last, ...thread] : thread).map(i => turns[i]);
}
const shorten = (value, most = 300) => value.length > most ? `${value.slice(0, most).replace(/\s+\S*$/, '')} …` : value;
function placesOf(passages, turns) {
  const known = new Map(passages.map((p, i) => [p.id, i]));
  return turns.map(({ passage: id }) => { if (!known.has(id)) known.set(id, placeOf(passages, id)); return known.get(id); });
}
/** Everything ChatGPT is told about passage `at`, besides the question itself. */
export function contextFor({ passages, turns, notes = [], map, at }) {
  const passage = passages[at], place = new Map(passages.map((p, i) => [p.id, i]));
  const lower = passage.text.toLowerCase(), concepts = (map?.concepts || []).filter(c => c.used.includes(passage.id) || c.at === passage.id || lower.includes(c.name.toLowerCase())).slice(0, 12);
  const linked = new Set(), link = i => { if (i !== undefined && i >= 0 && i < at - 1 && linked.size < 3) linked.add(i); };
  // "Equation 2" is about the passage where that equation stands.
  for (const [, n] of passage.text.matchAll(/\b(?:equations?|eqs?\.?)\s*\(?(\d{1,3})/gi))
    link(passages.findIndex(p => p.visual && !p.caption && new RegExp(`\\(${n}\\)`).test(p.text)));
  for (const [, kind, n] of passage.text.matchAll(/\b(theorem|lemma|definition|assumption|proposition|corollary)\s+(\d+(?:\.\d+)*)/gi))
    link(passages.findIndex(p => new RegExp(`(?:^|\\n)${kind}\\s+${n.replaceAll('.', '\\.')}\\b`, 'i').test(p.text)));
  for (const concept of concepts) link(place.get(concept.at));
  // Everything told is in the order of the paper, also when it was discussed in another.
  const places = placesOf(passages, turns), where = new Map(turns.map((t, i) => [t, places[i]])), byId = new Map(turns.map(t => [t.id, t]));
  const full = toldInFull({ passages, turns, at }), told = new Set(full), first = n => Math.min(...n.turns.map(id => where.get(byId.get(id))));
  const fits = notes.filter(n => n.turns.every(id => byId.has(id)) && n.turns.some(id => !told.has(byId.get(id)))).sort((a, b) => first(a) - first(b));
  const noted = new Set(fits.flatMap(n => n.turns)), later = t => where.get(t) > at, inOrder = (a, b) => where.get(a) - where.get(b), said = t => saidByReader(t) + (t.wish ? ` (I asked for it this way: ${t.wish})` : '');
  // Discussed further on: the nearest few, shortened. The last turn stays whole, as the reader may come back because of it.
  const brief = new Set(turns.filter(t => later(t) && !told.has(t) && !noted.has(t.id)).sort(inOrder).slice(0, RECENT));
  const ahead = turns.filter(t => brief.has(t) || later(t) && told.has(t)).sort(inOrder);
  const older = turns.filter(t => !told.has(t) && !brief.has(t) && !noted.has(t.id)).slice(-60).sort(inOrder);
  const sections = [...new Set(passages.filter(p => !p.appendix).map(p => p.section).filter(Boolean))];
  return {
    passage: passage.text, page: passage.page + 1, section: passage.section, sections,
    before: at && !passages[at - 1].caption ? passages[at - 1].text.slice(-1200) : '',
    skipped: at > 0 && !places.includes(at - 1),
    linked: [...linked].map(i => ({ page: passages[i].page + 1, text: passages[i].text.slice(0, 1500) })),
    map: map ? { gist: map.gist, concepts, symbols: map.symbols.slice(0, 20) } : null,
    ahead: ahead.map(t => ({ page: passages[where.get(t)].page + 1, latest: told.has(t), ...(told.has(t) ? { ask: said(t), answer: t.text } : { ask: shorten(saidByReader(t)), answer: shorten(t.text) }) })),
    turns: full.filter(t => !later(t)).map(t => ({ ...(where.get(t) === at ? {} : { page: passages[where.get(t)].page + 1, latest: t === turns.at(-1) }), ask: said(t), answer: t.text })),
    notes: fits.map(n => n.text),
    covered: [...new Set(older.map(t => ['read', 'stuck'].includes(t.kind) ? `Passage on page ${passages[where.get(t)].page + 1}: ${passages[where.get(t)].text.slice(0, 90)}` : t.ask.slice(0, 160)))],
  };
}
const LOOKED = 2; // Raised when tricky sentences are chosen in another way, so that they are looked for again.
const KINDS = ['read', 'stuck', 'topic', 'sentence', 'ask', 'predict'];
/** A saved record with only known fields; an empty one when there is none. */
export function readRecord(saved) {
  const list = value => Array.isArray(value) ? value : [];
  const version = t => ({ ...t, topics: list(t.topics).filter(x => typeof x?.label === 'string'), predict: t.predict?.question ? t.predict : null });
  const whole = ({ earlier, ...t }) => ({ ...version(t), ...(typeof earlier?.text === 'string' ? { earlier: version(earlier) } : {}) });
  const map = saved?.map && Array.isArray(saved.map.concepts) && Array.isArray(saved.map.symbols) ? saved.map : null;
  const turns = list(saved?.turns).filter(t => t && KINDS.includes(t.kind) && typeof t.text === 'string' && typeof t.passage === 'string')
    .map(({ others, ...t }) => {
      const turn = { ...whole(t), ask: text(t.ask, 4000) }, kept = Object.entries(others && typeof others === 'object' ? others : {}).filter(([, o]) => typeof o?.text === 'string').map(([skill, o]) => [skill, whole(o)]);
      // Before versions were kept per skill, the other skill's could be the earlier one.
      if (turn.earlier && skillOf(turn.earlier) !== skillOf(turn)) { kept.push([skillOf(turn.earlier), turn.earlier]); delete turn.earlier; }
      return kept.length ? { ...turn, others: Object.fromEntries(kept) } : turn;
    });
  const ids = new Set(turns.map(t => t.id));
  return { v: 1, rev: Number(saved?.rev) || 0, name: text(saved?.name, 300), started: saved?.started === true, at: text(saved?.at, 40) || null, map,
    done: list(saved?.done).filter(id => typeof id === 'string'),
    turns,
    looked: LOOKED, spots: saved?.looked === LOOKED && saved.spots && typeof saved.spots === 'object' ? Object.fromEntries(Object.entries(saved.spots).filter(([, s]) => Array.isArray(s)).map(([id, s]) => [id, s.filter(x => typeof x?.quote === 'string' && typeof x.why === 'string')])) : {},
    notes: list(saved?.notes).filter(n => typeof n?.text === 'string' && list(n.turns).length && n.turns.every(id => ids.has(id))) };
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
