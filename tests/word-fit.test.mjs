import test from 'node:test';
import assert from 'node:assert/strict';
import { charStops, collectWidths } from '../dist/word-fit.js';
const OPS = { save: 1, restore: 2, setFont: 3, showText: 4, setGState: 5 };
const glyphs = (text, width) => [...text].map(unicode => ({ unicode, width }));
test('widths are kept per font, also after a font set for a while', () => {
  const fonts = collectWidths({ fnArray: [3, 4, 1, 3, 4, 2, 4],
    argsArray: [['a', 10], [[...glyphs('i', 300), -250]], null, ['b', 10], [glyphs('i', 500)], null, [[{ unicode: 'ﬁ', width: 550 }]]] }, OPS);
  assert.deepEqual([...fonts.get('a')], [['i', 300], ['fi', 550]]);
  assert.deepEqual([...fonts.get('b')], [['i', 500]]);
});
test('letters take their own width and spaces share what is left', () => {
  const widths = new Map([['i', 250], ['m', 750], ['fi', 500]]);
  assert.deepEqual(charStops('i m', widths, 2), [0, .125, .625, 1]);
  assert.deepEqual(charStops('fi m', widths, 2), [0, .125, .25, .625, 1]);
  assert.deepEqual(charStops('im', widths, 1.1), [0, .25, 1]);
});
test('a run its widths do not explain is left alone', () => {
  const widths = new Map([['m', 750]]);
  assert.equal(charStops('mx', widths, 1.5), null);
  assert.equal(charStops('m m', widths, 1), null);
  assert.equal(charStops('m', widths, 3), null);
  assert.equal(charStops('m', undefined, 1), null);
});
