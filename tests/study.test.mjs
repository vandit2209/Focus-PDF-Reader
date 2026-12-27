import test from 'node:test';
import assert from 'node:assert/strict';
import { findPassages, passageAt } from '../dist/passages.js';
import { contextFor, placeOf, readJson, readMap, readRecord, splitAnswer } from '../dist/study.js';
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
  assert.deepEqual(context.turns.map(t => t.answer), ['Answer 3', 'Answer 4', 'Answer 5', 'Answer 6', 'Answer 7']);
  assert.deepEqual(context.covered, ['Topic 0', 'Topic 1', 'Topic 2']);
  const { about, instructions } = studyRequest({ kind: 'topic', ask: 'Topic 9', quote: 'shrinks', title: 'T', ...context, questions: ['What is a backup?'] });
  for (const part of ['As in Theorem 3.1', 'Bellman backup: m', 'What is a backup?', '- Topic 0', 'You: Answer 7', 'Explain this further: Topic 9']) assert.ok(about.includes(part), part);
  assert.match(instructions, /```study/);
});
test('requests without substance are refused, and saved records are cleaned', () => {
  for (const bad of [{}, { kind: 'toString' }, { kind: 'ask', ask: ' ' }, { kind: 'map', passages: [] }]) assert.equal(studyRequest(bad), null);
  assert.ok(studyRequest({ kind: 'read', passage: 'x' }));
  const record = readRecord({ rev: 5, turns: [{ kind: 'read', passage: '0:0', text: 'A' }, { kind: 'odd', passage: '0:0', text: 'B' }, null], done: ['0:0', 4], map: 'no' });
  assert.deepEqual([record.rev, record.turns.length, record.done, record.map, record.started], [5, 1, ['0:0'], null, false]);
  assert.deepEqual(readRecord(null).turns, []);
});
