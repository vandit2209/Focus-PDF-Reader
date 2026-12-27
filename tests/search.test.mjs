import test from 'node:test';
import assert from 'node:assert/strict';
import { buildIndex, findAll, matchParts, snippet } from '../dist/search.js';
const items = (...list) => list.map(entry => typeof entry === 'string' ? { str: entry } : entry);
test('matches across split items, case, accents and whitespace', () => {
  const source = items('Atten', 'tion  is', ' ', 'ALL you Né', 'ed');
  const index = buildIndex(source);
  const [match] = findAll(index, 'attention IS all');
  assert.ok(match);
  assert.deepEqual(matchParts(index, match).map(p => p.item), [0, 1, 2, 3]);
  assert.equal(findAll(index, 'need').length, 1);
});
test('line-break hyphenation joins, real hyphens and line breaks stay', () => {
  const index = buildIndex(items({ str: 'transduc-', hasEOL: true }, { str: 'tion models', hasEOL: true }, { str: 'state-of-the-', hasEOL: true }, { str: 'Art' }));
  assert.equal(findAll(index, 'transduction models').length, 1);
  assert.equal(findAll(index, 'models state').length, 1);
  assert.equal(findAll(index, 'the- art').length, 1);
});
test('ligatures and typographic punctuation fold, and map to their source character', () => {
  const source = items('the ﬁrst “quote” isn’t');
  const index = buildIndex(source);
  const [match] = findAll(index, 'first "quote" isn\'t');
  const [part] = matchParts(index, match);
  assert.equal(source[0].str.slice(part.start, part.end), 'ﬁrst “quote” isn’t');
  assert.equal(snippet(source, index, match).match, 'ﬁrst “quote” isn’t');
});
test('empty queries, limits and non-overlapping matches', () => {
  const index = buildIndex(items('aaaa'));
  assert.equal(findAll(index, '  ').length, 0);
  assert.equal(findAll(index, 'aa').length, 2);
  assert.equal(findAll(index, 'a', 3).length, 3);
});
