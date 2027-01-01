/** Study mode: what the reader seems to know, over all papers, and notes on the older conversation.
 * Levels go from 0 to 100. They are worked out from what happened, never stored, so removing
 * or redoing a step corrects them. The topics file keeps, per paper, what happened there. */
import { RECENT, conceptsAt, namedIn, readJson, saidByReader, toldInFull } from './study.js';

const text = (value, most) => typeof value === 'string' ? value.trim().slice(0, most) : '';
const list = value => Array.isArray(value) ? value : [];
const plain = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
export const ideaKey = name => name.trim().toLowerCase();

// ---- Levels
const START = 35, MOST_SURE = 98;
/** Where a level goes from `v`. Right answers close part of the gap, so no single one makes an expert. */
const MOVES = {
  right: v => v + (100 - v) * .4, rightLater: v => v + (100 - v) * .2, knows: v => v + (100 - v) * .2, partly: v => v,
  wrong: v => v * .7, wrongAgain: v => v * .5, unsure: v => v * .75,
  lost: v => Math.min(v, 50) * .4, // Brings the detail back at once, however well it went before.
  curious: v => v * .95, met: v => v, // These two alone do not show a level.
};
const SHOWS = new Set(Object.keys(MOVES).filter(did => !['curious', 'met'].includes(did)));

/** ChatGPT's notes on one step. `names` are the ideas already known by name. */
export function readSigns(source, names = []) {
  const data = readJson(source), known = new Map(names.map(n => [ideaKey(n), n]));
  if (!data) return null;
  const name = value => { const found = text(value, 60); return known.get(ideaKey(found)) ?? found; };
  return {
    ideas: [...new Set(list(data.ideas).map(name).filter(Boolean))].slice(0, 3),
    signs: list(data.signs).map(s => ({ idea: name(s?.idea), shows: s?.shows })).filter(s => s.idea && ['knows', 'unsure', 'lost'].includes(s.shows)).slice(0, 5),
    verdict: ['right', 'partly', 'wrong'].includes(data.verdict) ? data.verdict : null,
    tests: name(data.tests),
  };
}
/** What the steps say about the ideas in them: [{ idea, did, time }]. Moving on to the next passage says nothing. */
export function eventsOf(turns) {
  return turns.flatMap(turn => {
    const found = new Map(), ideas = list(turn.ideas), put = (idea, did) => { if (idea && !found.has(ideaKey(idea))) found.set(ideaKey(idea), { idea, did, time: turn.time || 0 }); };
    if (turn.kind === 'predict' && turn.verdict) put(turn.idea || ideas[0], { right: turn.again ? 'rightLater' : 'right', partly: 'partly', wrong: turn.again ? 'wrongAgain' : 'wrong' }[turn.verdict]);
    for (const sign of list(turn.signs)) put(sign.idea, sign.shows);
    if (turn.kind === 'stuck') put(ideas[0], 'lost');
    if (['topic', 'sentence'].includes(turn.kind)) put(ideas[0], 'curious');
    for (const idea of ideas) put(idea, 'met');
    return [...found.values()];
  });
}
/** The topics file with only known fields. */
export function readTopics(saved) {
  const papers = Object.entries(plain(saved?.papers)).map(([id, p]) => [id, { title: text(p?.title, 300), events: list(p?.events).filter(e => text(e?.idea, 200) && Object.hasOwn(MOVES, e.did) && Number.isFinite(e.time)) }]);
  const sets = Object.entries(plain(saved?.sets)).filter(([, s]) => text(s?.name, 200) && (s.value === null || Number.isFinite(s.value)) && Number.isFinite(s.time));
  return { papers: Object.fromEntries(papers), sets: Object.fromEntries(sets), groups: Object.fromEntries(Object.entries(plain(saved?.groups)).filter(([, g]) => text(g, 80))) };
}
/** Every idea met in any paper: Map of its key to { name, value, papers, time }. The value is null while unknown. */
export function levelsOf({ papers, sets = {} }) {
  const ideas = new Map();
  const steps = [...Object.entries(papers).flatMap(([paper, { events }]) => events.map(e => ({ ...e, paper }))), ...Object.values(sets).map(s => ({ idea: s.name, set: s.value, time: s.time }))].sort((a, b) => a.time - b.time);
  for (const { idea, did, set, time, paper } of steps) {
    const key = ideaKey(idea);
    if (set === null) { ideas.delete(key); continue; } // Forgotten by the reader.
    const known = ideas.get(key) ?? { name: idea, at: START, sure: false, papers: new Set(), time };
    ideas.set(key, known);
    known.at = set ?? Math.min(MOST_SURE, MOVES[did](known.at));
    known.sure ||= set !== undefined || SHOWS.has(did);
    known.time = time;
    if (paper) known.papers.add(paper);
  }
  for (const known of ideas.values()) known.value = known.sure ? Math.round(known.at) : null;
  return ideas;
}
/** How well the reader knows what a passage rests on, 0 to 100. The weakest idea counts extra. */
export function fitOf(names, levels, kind) {
  const values = names.map(n => levels.get(ideaKey(n))?.value ?? START), mean = values.length ? values.reduce((a, b) => a + b) / values.length : START;
  const fit = Math.round(.6 * mean + .4 * Math.min(...values, mean));
  return kind === 'stuck' ? Math.min(fit, 15) : fit;
}
/** The names ideas go by: those of this paper, then those met elsewhere. */
export function namesFor(map, topics, paper) {
  const names = new Map((map?.concepts || []).map(c => [ideaKey(c.name), c.name]));
  for (const [key, { name }] of [...levelsOf(topics)].sort(([, a], [, b]) => b.papers.has(paper) - a.papers.has(paper) || b.time - a.time)) if (!names.has(key)) names.set(key, name);
  return [...names.values()].slice(0, 60);
}
const SHAKY = 50;
/** Ideas that this passage needs and that the reader has had trouble with, the weakest first. */
export function shakyIn({ passages, map, at, topics }) {
  const known = levelsOf(topics);
  return conceptsAt({ passages, map, at }).map(c => ({ name: c.name, value: known.get(ideaKey(c.name))?.value ?? null, quote: namedIn(passages[at].text, c.name) }))
    .filter(i => i.value !== null && i.value < SHAKY).sort((a, b) => a.value - b.value).slice(0, 2);
}
/** What ChatGPT is told of the reader for one step. `topics` holds what happened before that step. */
export function readerFor({ passages, map, at, turns, topics, paper, kind }) {
  const known = levelsOf(topics), here = conceptsAt({ passages, map, at }).map(c => c.name), own = new Set((map?.concepts || []).map(c => ideaKey(c.name)));
  const told = new Set(toldInFull({ passages, turns, at }));
  const matters = ([key, k]) => k.papers.has(paper) || own.has(key);
  return { fit: fitOf(here, known, kind),
    levels: [...known].filter(([, k]) => k.value !== null).sort((a, b) => matters(b) - matters(a)).slice(0, 40).map(([, { name, value }]) => ({ name, value })),
    wishes: [...new Set(turns.filter(t => !told.has(t)).map(t => t.wish).filter(Boolean))].slice(-5) };
}

// ---- The overview of topics
/** [{ topic, value, ideas }] for the overview, the latest first; ideas without a topic come last, under ''. */
export function overviewOf(topics) {
  const groups = new Map();
  for (const [key, idea] of levelsOf(topics)) {
    const topic = topics.groups[key] || '';
    if (!groups.has(topic)) groups.set(topic, []);
    groups.get(topic).push({ ...idea, papers: [...idea.papers].map(id => topics.papers[id]?.title).filter(Boolean) });
  }
  return [...groups].map(([topic, ideas]) => {
    const values = ideas.map(i => i.value).filter(v => v !== null);
    return { topic, value: values.length ? Math.round(values.reduce((a, b) => a + b) / values.length) : null, time: Math.max(...ideas.map(i => i.time)), ideas: ideas.sort((a, b) => (a.value ?? 101) - (b.value ?? 101)) };
  }).sort((a, b) => !a.topic - !b.topic || b.time - a.time);
}
export const unsorted = topics => [...levelsOf(topics)].filter(([key]) => !topics.groups[key]).map(([, { name }]) => name);
/** Which topic each of `names` belongs to, from ChatGPT's answer. */
export function readGroups(source, names) {
  const asked = new Set(names.map(ideaKey));
  return Object.fromEntries(list(readJson(source)?.topics).flatMap(t => text(t?.name, 80) ? list(t.ideas).filter(i => typeof i === 'string' && asked.has(ideaKey(i))).map(i => [ideaKey(i), text(t.name, 80)]) : []));
}

// ---- Sentences likely to need a second look
const AHEAD = 8;
/** The next passages to look through, when this one or the one after it has not been. */
export function spotsDue({ passages, spots, at }) {
  const open = i => passages[i]?.text && !spots[passages[i].id] && passages[i].appendix === passages[at].appendix;
  if (!open(at) && !open(at + 1)) return [];
  return passages.map((_, i) => i).filter(i => i >= at && open(i)).slice(0, AHEAD);
}
/** { passage id: [{ quote, why }] } for every passage asked about. Words that are not in the passage are dropped. */
export function readSpots(source, passages, asked) {
  const data = readJson(source), same = value => value.toLowerCase().replace(/\s+/g, ' ');
  if (!data) return null;
  return Object.fromEntries(asked.map(i => [passages[i].id, list(data[i]).map(s => ({ quote: text(s?.quote, 300), why: text(s?.why, 100) }))
    .filter(s => s.why && s.quote.length > 7 && same(passages[i].text).includes(same(s.quote))).slice(0, 2)]));
}

// ---- Notes on the older conversation
const BATCH = 8, MOST = 6, MERGE = 4;
/** The next notes to write: on steps that are no longer sent in full, or several notes made into one. */
export function notesDue({ turns, notes }) {
  const noted = new Set(notes.flatMap(n => n.turns)), loose = turns.slice(0, -RECENT).filter(t => !noted.has(t.id));
  if (loose.length >= BATCH) return { turns: loose.slice(0, BATCH), notes: [] };
  return notes.length > MOST ? { turns: [], notes: notes.slice(0, MERGE) } : null;
}
export function notesRequest({ turns, notes }, passages, placeOf) {
  // Noted in the order of the paper; sorting keeps the order of time within a passage.
  return { turns: [...turns].sort((a, b) => placeOf(a) - placeOf(b)).map(t => ({ page: passages[placeOf(t)].page + 1, ask: saidByReader(t), answer: t.text })), notes: notes.map(n => n.text) };
}
/** Puts finished notes in place, in the order of the conversation. Null when a step changed meanwhile. */
export function addNotes(record, due, versions, source) {
  const written = text(source, 4000), order = new Map(record.turns.map((t, i) => [t.id, i]));
  if (!written || due.turns.some((t, i) => !order.has(t.id) || (t.version || 0) !== versions[i]) || due.notes.some(n => !record.notes.includes(n))) return null;
  const made = { turns: [...due.turns.map(t => t.id), ...due.notes.flatMap(n => n.turns)], text: written };
  return [...record.notes.filter(n => !due.notes.includes(n)), made].sort((a, b) => order.get(a.turns[0]) - order.get(b.turns[0]));
}
/** A removed or changed step also leaves the notes; what else they covered is noted again later. */
export const forget = (notes, id) => notes.filter(n => !n.turns.includes(id));
