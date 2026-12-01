import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pageWindow, comparePosition } from '../dist/page-window.js';
test('five-page windows stay bounded at both edges and around distant jumps', () => {
  assert.deepEqual(pageWindow(0, 100), [0, 1, 2, 3, 4]);
  assert.deepEqual(pageWindow(50, 100), [48, 49, 50, 51, 52]);
  assert.deepEqual(pageWindow(99, 100), [95, 96, 97, 98, 99]);
  assert.deepEqual(pageWindow(1, 3), [0, 1, 2]);
  assert.deepEqual(pageWindow(0, 0), []);
});
test('annotation positions follow document order regardless of cache contents', () => {
  assert.ok(comparePosition({ page: 2, offset: 900 }, { page: 20, offset: 0 }) < 0);
  assert.ok(comparePosition({ page: 2, offset: 9 }, { page: 2, offset: 2 }) > 0);
});
