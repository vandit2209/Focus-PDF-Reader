import test from 'node:test';
import assert from 'node:assert/strict';
import { fitView, clampView, zoomAt, MAX_SCALE } from '../dist/pan-zoom.js';
const box = { w: 400, h: 300 }, image = { w: 2000, h: 1000 };
test('fit shows the whole image, centered', () => {
  assert.deepEqual(fitView(box, image), { scale: .2, x: 0, y: 50 });
  assert.equal(fitView(box, { w: 20, h: 20 }).scale, 2);
});
test('zoom keeps the point under the cursor, and stops at its limits', () => {
  const view = zoomAt(fitView(box, image), 10, 200, 150, box, image);
  const at = (v, p) => [(p[0] - v.x) / v.scale, (p[1] - v.y) / v.scale];
  const next = zoomAt(view, 1.5, 120, 80, box, image);
  for (const i of [0, 1]) assert.ok(Math.abs(at(view, [120, 80])[i] - at(next, [120, 80])[i]) < 1e-9);
  assert.equal(zoomAt(view, 1e6, 0, 0, box, image).scale, MAX_SCALE);
  assert.equal(zoomAt(view, 1e-6, 0, 0, box, image).scale, .2);
});
test('panning stops at the image edges and recenters what fits', () => {
  assert.deepEqual(clampView({ scale: 1, x: 500, y: -5000 }, box, image), { scale: 1, x: 0, y: -700 });
  assert.deepEqual(clampView({ scale: .2, x: 90, y: 0 }, box, image), { scale: .2, x: 0, y: 50 });
});
