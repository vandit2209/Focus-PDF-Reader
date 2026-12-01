import test from 'node:test';
import assert from 'node:assert/strict';
import { placeMarker } from '../dist/marker-layout.js';
const size = { w: 19, h: 13 };
// Words of a justified block: `lines` rows, each `count` words wide.
const block = (x, y, lines, count = 10, w = 36) => Array.from({ length: lines }, (_, l) =>
  Array.from({ length: count }, (_, i) => ({ x: x + i * (w + 5), y: y + l * 18, w, h: 14 }))).flat();
const hits = (box, words) => words.some(w => box.x < w.x + w.w && w.x < box.x + box.w && box.y < w.y + w.h && w.y < box.y + box.h);
const gapTo = (box, own) => Math.min(...own.map(o => Math.max(o.x - box.x - box.w, box.x - o.x - o.w, 0)));

test('sits beside its own narrow block, not the widest text on the page', () => {
  const abstract = block(200, 100, 6, 8), wide = block(80, 400, 6, 15);
  const own = abstract.slice(12, 28); // From the middle of one line into another.
  const box = placeMarker({ words: [...abstract, ...wide], own, width: 800, height: 1000, size });
  assert.equal(box.side, 'right');
  assert.ok(gapTo(box, own) <= 6);
  assert.ok(Math.abs(box.y + 6.5 - (own[0].y + 7)) < 1, 'on the sentence’s first line');
});
test('without room on the right it moves left, beside a line the sentence starts', () => {
  const words = block(60, 100, 5, 18); // Runs into the right edge.
  const own = words.slice(25, 50);
  const box = placeMarker({ words, own, width: 800, height: 1000, size });
  assert.equal(box.side, 'left');
  assert.ok(!hits(box, words));
  assert.ok(gapTo(box, own) <= 6);
});
test('with no margins at all it becomes a small tab on the sentence’s first word', () => {
  const words = block(2, 100, 5, 19);
  const own = words.slice(25, 50);
  const box = placeMarker({ words, own, width: 780, height: 1000, size });
  assert.equal(box.side, 'tab');
  assert.ok(box.w < size.w && box.x <= own[0].x && box.x + box.w > own[0].x && box.y < own[0].y);
});
test('two columns: the badge stays with its column and off the other', () => {
  const left = block(50, 100, 8, 8), right = block(420, 100, 8, 8);
  const words = [...left, ...right], own = right.slice(10, 22);
  const box = placeMarker({ words, own, width: 800, height: 1000, size });
  assert.ok(!hits(box, words));
  assert.ok(gapTo(box, own) <= 6);
  const tight = [...left, ...block(398, 100, 8, 9, 38)];
  const inner = placeMarker({ words: tight, own: left.slice(10, 22), width: 800, height: 1000, size });
  assert.ok(!hits(inner, tight));
});
test('visible limits and badges already placed are respected', () => {
  const words = block(200, 100, 6, 8), own = words.slice(8, 24);
  const free = placeMarker({ words, own, width: 800, height: 1000, size });
  const limited = placeMarker({ words, own, width: 800, height: 1000, size, limits: { left: 150, right: 530 } });
  assert.equal(limited.side, 'left');
  const second = placeMarker({ words, own, width: 800, height: 1000, size, taken: [free] });
  assert.notDeepEqual([second.x, second.y], [free.x, free.y]);
});

test('a sentence buried mid-line gets a tab rather than a badge beside its neighbors', () => {
  const words = block(200, 100, 5, 12), own = words.slice(28, 31);
  const box = placeMarker({ words, own, width: 900, height: 1000, size });
  assert.equal(box.side, 'tab');
});
