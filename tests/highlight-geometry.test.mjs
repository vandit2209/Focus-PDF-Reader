import test from "node:test";
import assert from "node:assert/strict";
import { highlightRects } from "../dist/highlight-geometry.js";
const pages = [
  { width: 600, height: 800 },
  { width: 600, height: 800 },
];
const word = (
  text,
  x,
  y,
  w = 30,
  h = 14,
  baseline = y + 11,
  em = 14,
  page = 0,
) => ({
  text,
  page,
  baseline: baseline / 800,
  em: em / 800,
  rects: [{ x: x / 600, y: y / 800, w: w / 600, h: h / 800 }],
});
const bands = (words) => highlightRects(words, 0, words.length - 1, pages);
test("highlight fills the space between words in a single line", () => {
  const result = bands([word("hello", 10, 20), word("world", 50, 20)]);
  assert.equal(result.length, 1);
  assert.equal(result[0].x * 600, 10);
  assert.ok(Math.abs(result[0].w * 600 - 70) < 0.001);
});
test("wrapped lines and pages remain separate", () => {
  assert.equal(
    bands([
      word("first", 10, 20),
      word("next", 10, 40),
      word("page", 10, 20, 30, 14, 31, 14, 1),
    ]).length,
    3,
  );
});
test("same-baseline columns are not bridged", () => {
  assert.equal(bands([word("left", 10, 20), word("right", 300, 20)]).length, 2);
});
test("fractions and scripts fill one equation band, with no white holes", () => {
  const result = bands([
    word("f(x) =", 10, 30, 80, 16, 43, 16),
    word("a", 100, 20, 15, 14, 31, 14),
    word("b", 100, 42, 15, 14, 53, 14),
    word("2", 115, 13, 8, 9, 20, 9),
  ]);
  assert.equal(result.length, 1);
  assert.ok(Math.abs(result[0].y * 800 - 13) < 0.001);
  assert.ok(Math.abs(result[0].h * 800 - 43) < 0.001);
});
test("aligned equations remain linewise even with fractions and scripts", () => {
  const rows = [
    word("x =", 10, 30, 70, 16, 43, 16),
    word("a", 85, 22, 12, 14, 33, 14),
    word("b", 85, 43, 12, 14, 54, 14),
    word("y =", 10, 75, 70, 16, 88, 16),
    word("c", 85, 67, 12, 14, 78, 14),
    word("d", 85, 88, 12, 14, 99, 14),
  ];
  const result = bands(rows).sort((a, b) => a.y - b.y);
  assert.equal(result.length, 2);
  assert.ok(result[0].y + result[0].h < result[1].y);
});
test("partial selections never extend to unselected words", () => {
  const words = [
    word("before", 0, 20),
    word("chosen", 50, 20),
    word("after", 100, 20),
  ];
  const [r] = highlightRects(words, 1, 1, pages);
  assert.equal(r.x * 600, 50);
  assert.ok(Math.abs(r.w * 600 - 30) < 0.001);
});
test("full-sized equation continuation without equals stays on its own line", () => {
  const result = bands([
    word("x = y + z", 10, 30, 100, 16, 43, 16),
    word("+ a + b", 10, 49, 100, 16, 62, 16),
  ]);
  assert.equal(result.length, 2);
});
test("ordinary lines made of short words never become math satellites", () => {
  const result = bands([
    word("I am on my way", 10, 30, 100, 16, 43, 16),
    word("to go", 10, 49, 35, 16, 62, 16),
  ]);
  assert.equal(result.length, 2);
});
