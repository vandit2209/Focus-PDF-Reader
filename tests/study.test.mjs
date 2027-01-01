import test from 'node:test';
import assert from 'node:assert/strict';
import { findPassages, passageAt } from '../dist/passages.js';
import { conceptsAt, contextFor, placeOf, readJson, readMap, readRecord, namedIn, showVersion, splitAnswer, toldInFull } from '../dist/study.js';
import { addNotes, eventsOf, fitOf, forget, levelsOf, notesDue, overviewOf, readGroups, readSigns, readSpots, readTopics, readerFor, shakyIn, spotsDue, unsorted } from '../dist/study-progress.js';
import { studyRequest } from '../scripts/study.mjs';

/** Lines of [text, x, y, size, font] as a page. */
const page = lines => ({ width: 612, height: 792, items: lines.map(([str, x, y, size = 10, font = 'body']) => ({ str, x, y, size, w: str.length * size * .45, font, turned: false })) });
const prose = (n, start) => Array.from({ length: n }, (_, i) => `${i ? 'and' : start} the learned value stays below its true value for every policy we consider${i === n - 1 ? '.' : ''}`);
const column = (lines, x, top, indent = 0) => lines.map((text, i) => [text, x + (i ? 0 : indent), top - i * 12]);

test('sections, paragraphs and equations become passages in reading order', () => {
  const passages = findPassages([page([
    ['A Paper About Values', 200, 720, 17, 'bold'], ['Some Author', 260, 700],
    ['Abstract', 280, 670, 12, 'bold'], ...column(prose(7, 'First'), 100, 650),
    ['1 Introduction', 100, 550, 12, 'bold'], ...column(prose(7, 'Second'), 100, 530),
    ['Q = r + V', 250, 430], ['where the second term is the value of the next state in the data.', 100, 412],
    ['7', 300, 30],
  ]), page([
    ['References', 100, 720, 12, 'bold'], ...column(prose(5, 'Someone'), 100, 700),
    ['A Proofs', 100, 600, 12, 'bold'], ...column(prose(7, 'Third'), 100, 580),
  ])]);
  assert.deepEqual(passages.map(p => [p.section, p.appendix, p.text.split(' ')[0]]), [['Abstract', false, 'First'], ['1 Introduction', false, 'Second'], ['A Proofs', true, 'Third']]);
  assert.match(passages[1].text, /Q = r \+ V/);
  assert.match(passages[1].text, /data\.$/);
  assert.equal(passages[1].visual, true);
  assert.equal(passages[0].visual, false);
});
test('a paragraph goes on in the next column, and passages are found by place', () => {
  const left = prose(8, 'First'), right = prose(8, 'Then');
  left[7] = 'and this sentence is not finished here because it'; right[0] = 'continues at the top of the other column of the page';
  const passages = findPassages([page([...column(left, 60, 700), ...column(right, 330, 700), ...column(prose(8, 'Another'), 330, 590, 12)])]);
  assert.match(passages[0].text, /because it continues at the top/);
  assert.equal(passages.length, 2);
  assert.equal(passageAt(passages, 0, 9), 0);
  assert.equal(passageAt(passages, 0, 20), 1);
  assert.equal(placeOf(passages, passages[1].id), 1);
  assert.equal(placeOf(passages, '0:17'), 1); // Divided differently before.
  assert.equal(placeOf(passages, null), 0);
});
test('a scanned paper is studied page by page', () => {
  assert.deepEqual(findPassages([page([]), page([])]).map(p => [p.page, p.visual, p.text]), [[0, true, ''], [1, true, '']]);
});
test('the block of choices never shows, even half arrived or damaged', () => {
  const block = '```study\n{"topics":[{"label":"Why the max","quote":"the max"},{"label":"Why the max"},{"label":""}],"predict":{"question":"Up or down?","answer":"Down."}}\n```';
  const whole = `It is low.\n\n${block}`;
  assert.deepEqual(splitAnswer(whole), { text: 'It is low.', topics: [{ label: 'Why the max', quote: 'the max' }], predict: { question: 'Up or down?', answer: 'Down.' } });
  for (let i = 0; i <= whole.length; i++) assert.ok('It is low.'.startsWith(splitAnswer(whole.slice(0, i)).text), whole.slice(0, i));
  assert.deepEqual(splitAnswer('Fine.\n```study\n{"topics": [{'), { text: 'Fine.', topics: [], predict: null });
  assert.equal(splitAnswer('Code:\n```js\nx\n```').text, 'Code:\n```js\nx\n```');
});
test('JSON with LaTeX is read whether or not its backslashes were doubled', () => {
  assert.equal(readJson(String.raw`{"sign":"\\beta"}`).sign, String.raw`\beta`);
  assert.equal(readJson('Here:\n```json\n' + String.raw`{"sign":"\hat{\pi}_\beta \nabla \theta"}` + '\n```').sign, String.raw`\hat{\pi}_\beta \nabla \theta`);
  assert.equal(readJson('{"a":"one\\nTwo \\"x\\" \\u00e9"}').a, 'one\nTwo "x" é');
  assert.equal(readJson('no'), null);
});
const passages = ['We define the Bellman backup here.', 'Middle text.', 'More.', 'As in Theorem 3.1 and Equation 2, the Bellman backup shrinks.', 'x = y (2)'].map((text, i) => ({ id: `${i}:0`, page: i, section: `S${i}`, text, parts: [{ page: i, from: 0, to: 3 }], visual: i === 4 }));
test('a passage is explained with what it builds on and the recent conversation', () => {
  const map = readMap(JSON.stringify({ gist: 'G', concepts: [{ name: 'Bellman backup', means: 'm', at: 0, used: [3, 99] }, { name: 'Else', means: 'e', at: 1, used: [1] }], symbols: [], look: { 3: 'Why?', 99: 'No' } }), passages);
  assert.deepEqual(map.look, { '3:0': 'Why?' });
  const turns = Array.from({ length: 8 }, (_, i) => ({ passage: `${i % 3}:0`, kind: 'topic', ask: `Topic ${i}`, text: `Answer ${i}` }));
  const context = contextFor({ passages, turns, map, at: 3 });
  assert.deepEqual(context.map.concepts.map(c => c.name), ['Bellman backup']);
  assert.deepEqual(context.linked.map(p => p.page), [1]);
  assert.deepEqual(context.turns.map(t => t.answer), ['Answer 1', 'Answer 4', 'Answer 7', 'Answer 2', 'Answer 5']); // The nearest, in the order of the paper.
  assert.deepEqual(context.covered, ['Topic 0', 'Topic 3', 'Topic 6']);
  const { about, instructions } = studyRequest({ kind: 'topic', ask: 'Topic 9', quote: 'shrinks', title: 'T', ...context, questions: ['What is a backup?'] });
  for (const part of ['As in Theorem 3.1', 'Bellman backup: m', 'What is a backup?', '- Topic 0', 'You: Answer 7', 'Explain this further: Topic 9']) assert.ok(about.includes(part), part);
  assert.match(instructions, /```study/);
});
test('what was discussed out of order is told in the order of the paper', () => {
  const paper = Array.from({ length: 12 }, (_, i) => ({ id: `${i}:0`, page: i, section: '', text: `Passage ${i}`, parts: [{ page: i, from: 0, to: 5 }] }));
  const said = (...places) => places.map((p, i) => ({ id: `t${i}`, passage: `${p}:0`, kind: 'ask', ask: `Q${i}`, text: `A${i}` }));
  const order = (turns, at) => toldInFull({ passages: paper, turns, at }).map(t => t.id);
  assert.deepEqual(order(said(0, 1, 2, 3, 4, 5, 5), 5), ['t2', 't3', 't4', 't5', 't6']); // Read in order: the last five.
  // 1, 2, 5 and 6 were discussed; the reader comes back to 3, which was skipped.
  const turns = said(1, 2, 5, 6, 3), context = contextFor({ passages: paper, turns, map: null, at: 3 });
  assert.deepEqual(context.turns.map(t => [t.answer, t.page]), [['A0', 2], ['A1', 3], ['A4', undefined]]); // 1, 2, 3: nothing in between.
  assert.deepEqual(context.ahead.map(t => [t.answer, t.page, t.latest]), [['A2', 6, false], ['A3', 7, false]]);
  // Later passages are shortened, except when the reader comes straight from one.
  const wordy = said(2, 6, 5).map(t => ({ ...t, text: 'word '.repeat(200) })), back = contextFor({ passages: paper, turns: wordy, map: null, at: 3 });
  assert.deepEqual(back.ahead.map(t => [t.page, t.answer.length > 900, t.latest]), [[6, true, true], [7, false, false]]);
  assert.deepEqual(back.turns.map(t => t.page), [3]);
  const sent = studyRequest({ kind: 'ask', ask: 'Why?', ...context }).about;
  assert.match(sent, /## Background: discussed further on[^]*page 6[^]*page 7[^]*## The conversation so far[^]*page 2[^]*page 3[^]*You: A4[^]*My question: Why\?/);
  assert.doesNotMatch(studyRequest({ kind: 'ask', ask: 'Why?', ...contextFor({ passages: paper, turns: said(1, 2, 3), map: null, at: 3 }) }).about, /Background/);
  // Many later ones: the nearest few are shortened, the others only named, and none is lost.
  const many = contextFor({ passages: paper, turns: said(11, 10, 9, 8, 7, 6, 5, 3), map: null, at: 3 });
  assert.deepEqual([many.ahead.map(t => t.page), many.covered], [[6, 7, 8, 9, 10], ['Q1', 'Q0']]);
  assert.equal(context.skipped, false);
  // The latest exchange is never left out, and takes no room from the thread.
  assert.deepEqual(order(said(0, 0, 1, 2, 2, 1, 9, 10), 3), ['t7', 't1', 't2', 't5', 't3', 't4']);
  const ahead = contextFor({ passages: paper, turns: said(1, 2, 8), map: null, at: 5 }), { about } = studyRequest({ kind: 'read', ...ahead });
  assert.equal(ahead.skipped, true);
  assert.match(about, /The passage just before \(not discussed/);
  assert.match(about, /a later passage, page 9; this was your most recent[^]*an earlier passage, page 3\)/);
  // Notes too, and the exchanges in one note.
  const long = said(7, 7, 7, 1, 1, 1, 4, 4, 4, 4, 4), notes = [{ text: 'On 7', turns: ['t0', 't1', 't2'] }, { text: 'On 1', turns: ['t3', 't4', 't5'] }];
  assert.deepEqual(contextFor({ passages: paper, turns: long, notes, map: null, at: 4 }).notes, ['On 1', 'On 7']);
});
test('pages that are still to be read are left out, and passages keep their ids', () => {
  const pages = Array.from({ length: 6 }, (_, i) => page(column(prose(8, `Start${i}`), 100, 700))), all = findPassages(pages), some = findPassages(pages.map((p, i) => i > 1 && i < 5 ? p : null));
  assert.equal(all.length, 6);
  assert.deepEqual(some, all.slice(2, 5));
});
test('a wrong prediction gets a hint first, and the answer after a second try', () => {
  const given = { kind: 'predict', ask: 'It grows', question: 'Up or down?', expected: 'Down.' };
  const first = studyRequest(given).about, second = studyRequest({ ...given, again: true }).about;
  for (const about of [first, second]) assert.match(about, /which I have not seen: Down\./);
  assert.match(first, /do not give the answer yet/);
  assert.doesNotMatch(second, /do not give the answer yet/);
  assert.match(second, /Give the answer plainly/);
});
test('explaining again sends the rejected answer once, and later only its replacement', () => {
  const { about } = studyRequest({ kind: 'read', passage: 'x', rejected: 'Old words', wish: 'Shorter' });
  assert.match(about, /Old words/);
  assert.match(about, /What I want instead: Shorter/);
  assert.match(studyRequest({ kind: 'read', passage: 'x', rejected: 'Old words' }).about, /change the approach/);
  const { turns } = readRecord({ turns: [{ kind: 'read', passage: '0:0', text: 'New words', wish: 'Shorter', earlier: { text: 'Old words' } }] });
  assert.deepEqual(turns[0].earlier, { text: 'Old words', topics: [], predict: null });
  const sent = JSON.stringify(contextFor({ passages, turns, map: null, at: 0 }));
  assert.match(sent, /New words/);
  assert.match(sent, /Shorter/);
  assert.doesNotMatch(sent, /Old words/);
});
test('either skill can be chosen, and Claude Learn is used otherwise', () => {
  const given = { kind: 'predict', ask: 'Up', question: 'Up or down?', expected: 'Down.' }, off = studyRequest({ ...given, skill: 'original' });
  assert.match(off.about, /repair it briefly/);
  assert.doesNotMatch(off.about, /do not give the answer yet/);
  assert.match(off.instructions, /```study/);
  for (const skill of ['learn', undefined, 'toString']) assert.notEqual(studyRequest({ ...given, skill }).instructions, off.instructions);
  assert.match(studyRequest({ kind: 'read', passage: 'x', skill: 'original', rejected: 'Old', wish: 'Shorter' }).about, /Shorter/);
});
const paperOf = turns => ({ title: 'P', events: eventsOf(turns.map((t, i) => ({ time: i + 1, ...t }))) });
const levelOf = (turns, sets = {}) => levelsOf({ papers: { p: paperOf(turns) }, sets }).get('max')?.value;
const predicted = (verdict, again) => ({ kind: 'predict', idea: 'Max', verdict, ...(again ? { again } : {}) });
test('a level moves by degrees: up with right answers, and far down when the reader is lost', () => {
  assert.equal(levelOf([{ kind: 'read', ideas: ['Max'] }]), null); // Reading and moving on prove nothing.
  assert.equal(levelOf([{ kind: 'topic', ideas: ['Max'] }]), null); // One click may be curiosity.
  const rising = [1, 2, 3, 4].map(n => levelOf(Array(n).fill(predicted('right'))));
  assert.deepEqual(rising, [61, 77, 86, 92]);
  assert.ok(levelOf([predicted('wrong')]) < 35 && levelOf([predicted('wrong')]) > levelOf([predicted('wrong'), predicted('wrong', true)]));
  assert.ok(levelOf([predicted('wrong'), predicted('right', true)]) < levelOf([predicted('right')]));
  const good = Array(4).fill(predicted('right'));
  assert.ok(levelOf([...good, { kind: 'topic', ideas: ['max'] }]) > 85);
  for (const lost of [{ kind: 'ask', signs: [{ idea: 'max', shows: 'lost' }] }, { kind: 'stuck', ideas: ['Max'] }]) assert.equal(levelOf([...good, lost]), 20);
  assert.ok(levelOf(Array(40).fill(predicted('right'))) <= 98);
});
test('the reader can move a level or forget an idea, and later answers go on from there', () => {
  const set = (value, time) => ({ max: { name: 'Max', value, time } });
  assert.equal(levelOf([predicted('wrong')], set(90, 5)), 90);
  assert.equal(levelOf([{ ...predicted('wrong'), time: 6 }], set(90, 5)), 63);
  assert.equal(levelOf([predicted('right')], set(null, 5)), undefined);
  assert.equal(levelOf([{ ...predicted('right'), time: 6 }], set(null, 5)), 61);
});
test('levels and topics go on from one paper to the next', () => {
  const topics = readTopics({ papers: { a: { ...paperOf([predicted('right')]), title: 'CQL' }, b: { title: 'BCQ', events: [{ idea: 'max', did: 'right', time: 9 }, { idea: 'Prior', did: 'met', time: 9 }, { idea: 'x', did: 'toString', time: 1 }, null] } }, sets: { bad: 3 }, groups: { max: 'Reinforcement learning' } });
  assert.equal(levelsOf(topics).get('max').value, 77);
  assert.deepEqual(overviewOf(topics).map(g => [g.topic, g.value, g.ideas.map(i => [i.name, i.value, i.papers])]), [['Reinforcement learning', 77, [['Max', 77, ['CQL', 'BCQ']]]], ['', null, [['Prior', null, ['BCQ']]]]]);
  assert.deepEqual(unsorted(topics), ['Prior']);
  assert.deepEqual(readGroups('{"topics":[{"name":"Probability","ideas":["prior","Invented"]},{"ideas":["Prior"]}]}', ['Prior']), { prior: 'Probability' });
  assert.match(studyRequest({ kind: 'sort', names: ['Prior'], topics: ['Reinforcement learning'] }).about, /Reinforcement learning[^]*- Prior/);
  for (const bad of [null, 'x', { papers: [], sets: null, groups: 4 }]) assert.deepEqual(readTopics(bad), { papers: {}, sets: {}, groups: {} });
});
test('the room an explanation gets follows the level by degrees, and nothing of it is sent when switched off', () => {
  const known = new Map([['a', { value: 90 }], ['b', { value: 10 }]]);
  assert.deepEqual([fitOf(['A'], known), fitOf(['A', 'B'], known), fitOf([], known), fitOf(['A'], known, 'stuck')], [90, 34, 35, 15]);
  const map = { gist: '', symbols: [], concepts: [{ name: 'Bellman backup', means: 'm', at: '0:0', used: [] }] };
  const words = value => {
    const topics = readTopics({ sets: { 'bellman backup': { name: 'bellman backup', value, time: 1 } } });
    const request = studyRequest({ kind: 'read', passage: 'x', ...readerFor({ passages, map, at: 0, kind: 'read', topics, paper: 'p', turns: [{ kind: 'read', wish: 'Shorter' }, ...Array(5).fill({ kind: 'read' })] }) });
    assert.match(request.about, new RegExp(`bellman backup: ${value} of 100`));
    assert.match(request.about, /- Shorter/);
    return Number(/aim for about (\d+) words/.exec(request.instructions)[1]);
  };
  assert.deepEqual([5, 35, 65, 95].map(words), [230, 180, 120, 70]);
  const off = studyRequest({ kind: 'read', passage: 'x' });
  assert.doesNotMatch(off.instructions, /Fit the explanation|"signs"/);
});
test('tricky sentences are looked for ahead, once, and must stand in the passage', () => {
  const spots = {};
  assert.deepEqual(spotsDue({ passages, spots, at: 0 }), [0, 1, 2, 3, 4]);
  Object.assign(spots, readSpots('{"0":[{"quote":"the  Bellman backup","why":"Backup of what?"},{"quote":"Not in here at all","why":"No"}],"1":"x"}', passages, [0, 1]));
  assert.deepEqual(spots, { '0:0': [{ quote: 'the  Bellman backup', why: 'Backup of what?' }], '1:0': [] });
  assert.deepEqual(spotsDue({ passages, spots, at: 0 }), []); // Both this one and the next are known.
  assert.deepEqual(spotsDue({ passages, spots, at: 1 }), [2, 3, 4]);
  assert.equal(readSpots('no', passages, [0]), null);
  assert.match(studyRequest({ kind: 'spots', passages: [{ number: 3, text: 'Some text' }], levels: [{ name: 'Max', value: 20 }] }).about, /Max: 20 of 100[^]*\[3\] Some text/);
  assert.match(studyRequest({ kind: 'recap', passage: 'x', notes: ['They mixed up the max.'] }).about, /mixed up[^]*Catch me up/);
});
test('the tutor\u2019s signs are read by known names, and damaged ones are left out', () => {
  const reply = '```json\n{"ideas":["max","New idea",3],"signs":[{"idea":"MAX","shows":"unsure"},{"idea":"x","shows":"genius"},null],"verdict":"great","tests":"max"}\n```';
  assert.deepEqual(readSigns(reply, ['Max']), { ideas: ['Max', 'New idea'], signs: [{ idea: 'Max', shows: 'unsure' }], verdict: null, tests: 'Max' });
  assert.equal(readSigns('Nothing'), null);
  const { about } = studyRequest({ kind: 'signs', ideas: ['Max'], said: 'It drops', reply: 'Right.', question: 'Up or down?', expected: 'Down.' });
  for (const part of ['Ideas of the paper: Max', 'had asked: Up or down?', 'The reader: It drops', 'Right.']) assert.ok(about.includes(part), part);
  // Teaching itself knows nothing of this, so it cannot crowd out the suggestions.
  for (const skill of ['learn', 'original']) {
    const plain = studyRequest({ kind: 'read', passage: 'x', skill }), fitted = studyRequest({ kind: 'read', passage: 'x', skill, fit: 20 });
    assert.ok(fitted.instructions.startsWith(plain.instructions));
    assert.doesNotMatch(fitted.instructions, /"signs"|"verdict"/);
    assert.match(fitted.instructions, /choose "topics" and "predict" as you would without/);
  }
});
test('older steps become notes, notes are merged, and a removed step leaves them', () => {
  const record = { notes: [], turns: Array.from({ length: 12 }, (_, i) => ({ id: `t${i}`, passage: '0:0', kind: 'topic', ask: `Topic ${i}`, text: `Answer ${i}` })) };
  assert.equal(notesDue(record), null);
  record.turns.push({ id: 't12', passage: '0:0', kind: 'topic', ask: 'Topic 12', text: 'Answer 12' });
  const due = notesDue(record);
  assert.deepEqual(due.turns.map(t => t.id), ['t0', 't1', 't2', 't3', 't4', 't5', 't6', 't7']);
  assert.equal(addNotes({ ...record, turns: record.turns.slice(1) }, due, Array(8).fill(0), 'N'), null); // Removed meanwhile.
  assert.equal(addNotes(record, due, Array(8).fill(1), 'N'), null); // Explained again meanwhile.
  record.notes = addNotes(record, due, Array(8).fill(0), 'They mixed up the max.');
  assert.equal(notesDue(record), null);
  const context = turns => contextFor({ passages, turns, notes: record.notes, map: null, at: 0 });
  assert.deepEqual([context(record.turns).notes, context(record.turns).covered], [['They mixed up the max.'], []]);
  assert.deepEqual(context(record.turns.slice(0, 7)).notes, []); // Doing an early step again must not know later ones.
  assert.match(studyRequest({ kind: 'read', passage: 'x', ...context(record.turns) }).about, /They mixed up the max/);
  assert.deepEqual(forget(record.notes, 't3'), []);
  assert.equal(forget(record.notes, 't12').length, 1);
  const many = { turns: Array.from({ length: 61 }, (_, i) => ({ id: `t${i}` })), notes: Array.from({ length: 7 }, (_, i) => ({ text: `N${i}`, turns: Array.from({ length: 8 }, (_, j) => `t${i * 8 + j}`) })) };
  const merge = notesDue(many);
  assert.equal(merge.notes.length, 4);
  many.notes = addNotes(many, merge, [], 'Merged');
  assert.deepEqual(many.notes.map(n => [n.text, n.turns.length]), [['Merged', 32], ['N4', 8], ['N5', 8], ['N6', 8]]);
  assert.match(studyRequest({ kind: 'notes', notes: ['N1'], turns: [] }).about, /N1/);
  assert.equal(studyRequest({ kind: 'notes' }), null);
});
test('an answer keeps a version per skill, each with the one before it', () => {
  const turn = { id: 'a', kind: 'read', passage: '0:0', text: 'O1' }, seen = () => [turn.text, turn.earlier?.text, Object.fromEntries(Object.entries(turn.others).map(([k, v]) => [k, [v.text, v.earlier?.text]]))];
  showVersion(turn, { text: 'L1', skill: 'learn', wish: 'Short' });
  assert.deepEqual(seen(), ['L1', undefined, { original: ['O1', undefined] }]);
  showVersion(turn, { text: 'L2', skill: 'learn' });
  assert.deepEqual(seen(), ['L2', 'L1', { original: ['O1', undefined] }]);
  assert.equal(turn.wish, undefined);
  showVersion(turn, turn.others.original);
  assert.deepEqual(seen(), ['O1', undefined, { learn: ['L2', 'L1'] }]);
  showVersion(turn, turn.others.learn);
  showVersion(turn, turn.earlier);
  assert.deepEqual(seen(), ['L1', 'L2', { original: ['O1', undefined] }]);
  const [kept] = readRecord(JSON.parse(JSON.stringify({ turns: [turn] }))).turns;
  assert.deepEqual([kept.text, kept.earlier.text, kept.others.original.text], ['L1', 'L2', 'O1']);
  const [older] = readRecord({ turns: [{ kind: 'read', passage: '0:0', text: 'O', earlier: { text: 'L', skill: 'learn' } }] }).turns;
  assert.deepEqual([older.earlier, older.others.learn.text], [undefined, 'L']);
});
test('ideas are recognised by the words of a passage, though the overview left it out', () => {
  const abstract = 'Offline RL fails due to overestimation of values induced by the distributional shift between the dataset and the learned policy. We learn a Q-function that lower-bounds its true value, with a simple Q-value regularizer on top of the standard Bellman error objective.';
  const found = name => namedIn(abstract, name);
  assert.deepEqual(['Action distribution shift', 'Bellman backup and Bellman error', 'Conservative Q-value regularization', 'Expected versus pointwise lower bounds', 'Policy and behavior policy', 'Bootstrapping', 'Slow policy updates', 'Behavioral cloning', 'Entropy, KL divergence, and soft maximization'].map(found),
    ['distributional shift', 'Bellman error', 'Q-value regularizer'.slice(2), 'lower-bounds', '', '', '', '', '']);
  const pages = [{ ...passages[0], text: abstract }], map = { concepts: [{ name: 'Fixed points', at: '0:0', used: [] }, { name: 'Action distribution shift', at: null, used: [] }, { name: 'Bootstrapping', at: null, used: [] }] };
  assert.deepEqual(conceptsAt({ passages: pages, map, at: 0 }).map(c => c.name), ['Action distribution shift', 'Fixed points']);
});
test('an idea the reader struggled with is offered again where a passage needs it', () => {
  const map = { concepts: ['Bellman backup', 'Theorem', 'Equation', 'Policy'].map(name => ({ name, at: null, used: [] })) }, set = (name, value) => [name.toLowerCase(), { name, value, time: 1 }];
  const topics = readTopics({ sets: Object.fromEntries([set('Bellman backup', 20), set('Theorem', 80), set('Policy', 5)]) });
  assert.deepEqual(shakyIn({ passages, map, at: 3, topics }), [{ name: 'Bellman backup', value: 20, quote: 'Bellman backup' }]); // Not the known, the unknown or the unneeded.
});
test('requests without substance are refused, and saved records are cleaned', () => {
  for (const bad of [{}, { kind: 'toString' }, { kind: 'ask', ask: ' ' }, { kind: 'map', passages: [] }]) assert.equal(studyRequest(bad), null);
  assert.ok(studyRequest({ kind: 'read', passage: 'x' }));
  const record = readRecord({ rev: 5, turns: [{ kind: 'read', passage: '0:0', text: 'A' }, { kind: 'odd', passage: '0:0', text: 'B' }, null], done: ['0:0', 4], map: 'no' });
  assert.deepEqual([record.rev, record.turns.length, record.done, record.map, record.started], [5, 1, ['0:0'], null, false]);
  assert.deepEqual(readRecord(null).turns, []);
});
