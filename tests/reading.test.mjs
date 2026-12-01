import test from "node:test";
import assert from "node:assert/strict";
import {
  sentenceRanges,
  focusRange,
  annotationRange,
  nextIndex,
  verticalIndex,
} from "../dist/reading.js";
const words = "Read this slowly. Then move on! The final thought crosses pages."
  .split(" ")
  .map((text, i) => ({
    text,
    page: i < 8 ? 0 : 1,
    rects: [
      { x: (i % 3) * 0.1, y: Math.floor(i / 3) * 0.03, w: 0.08, h: 0.02 },
    ],
  }));
const sentences = sentenceRanges(words);
test("sentences span text runs and page boundaries", () =>
  assert.deepEqual(sentences, [
    [0, 2],
    [3, 5],
    [6, 10],
  ]));
test("sentence focus includes the whole sentence", () =>
  assert.deepEqual(focusRange(4, "sentence", sentences), [3, 5]));
test("ranges include both endpoints in either direction", () => {
  assert.deepEqual(annotationRange(5, 1, "word", sentences), [1, 5]);
  assert.deepEqual(annotationRange(1, 5, "word", sentences), [1, 5]);
});
test("sentence ranges expand both endpoints, including reversed ranges", () => {
  assert.deepEqual(annotationRange(4, 1, "sentence", sentences), [0, 5]);
  assert.deepEqual(annotationRange(7, 7, "sentence", sentences), [6, 10]);
});
test("same word can be highlighted", () =>
  assert.deepEqual(annotationRange(3, 3, "word", sentences), [3, 3]));
test("navigation clamps at document edges", () => {
  assert.equal(nextIndex(0, -1, "word", sentences, words.length), 0);
  assert.equal(nextIndex(10, 1, "word", sentences, words.length), 10);
});
test("sentence navigation advances to the next/previous sentence", () => {
  assert.equal(nextIndex(1, 1, "sentence", sentences, 12), 3);
  assert.equal(nextIndex(4, -1, "sentence", sentences, 12), 2);
});
test("up and down choose nearby visual lines", () => {
  assert.equal(verticalIndex(words, 1, 1), 4);
  assert.equal(verticalIndex(words, 4, -1), 1);
});
test("empty documents have no sentence ranges", () =>
  assert.deepEqual(sentenceRanges([]), []));
