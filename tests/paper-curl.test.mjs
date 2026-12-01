import { test } from 'node:test';
import assert from 'node:assert/strict';
import { curlShape, curlPoint } from '../dist/paper-curl.js';
const W = 600, H = 800;
test('paper rests exactly on either side with the correct face up', () => {
  for (const u of [0, .3, 1]) for (const v of [0, .5, 1]) {
    const start = curlPoint(u, v, W, H, curlShape(0, W, H));
    const end = curlPoint(u, v, W, H, curlShape(1, W, H));
    assert.equal(start.x, u * W); assert.equal(end.x, -u * W);
    assert.equal(start.y, v * H); assert.equal(end.y, v * H);
    assert.equal(start.z, 0); assert.equal(end.z, 0);
    assert.equal(start.nz, 1); assert.equal(end.nz, -1);
  }
});
test('a moving bend preserves sheet length and keeps the spine attached', () => {
  for (const p of [.05, .25, .5, .75, .95]) {
    const shape = curlShape(p, W, H, .9);
    for (const v of [0, .5, 1]) {
      const spine = curlPoint(0, v, W, H, shape);
      assert.equal(spine.x, 0); assert.equal(spine.z, 0);
      let length = 0, last = spine;
      for (let i = 1; i <= 3000; i++) {
        const point = curlPoint(i / 3000, v, W, H, shape);
        length += Math.hypot(point.x - last.x, point.y - last.y, point.z - last.z);
        assert.ok(Math.abs(Math.hypot(point.nx, point.ny, point.nz) - 1) < 1e-10);
        last = point;
      }
      assert.ok(Math.abs(length - W) < .02, `${p}: ${length}`);
    }
  }
});
test('the corner changes curl direction and the surface bends through many normals', () => {
  const top = curlShape(.5, W, H, 0), bottom = curlShape(.5, W, H, 1);
  assert.ok(top.ny < 0 && bottom.ny > 0);
  const normals = new Set(Array.from({ length: 50 }, (_, i) => curlPoint(i / 49, .5, W, H, bottom).nz.toFixed(2)));
  assert.ok(normals.size > 15);
  assert.ok(curlPoint(1, .5, W, H, bottom).z > 100);
});
