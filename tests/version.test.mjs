import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
test('the version shown beside the logo is the one being released', async () => {
  const read = name => readFile(new URL(`../${name}`, import.meta.url), 'utf8');
  const { version } = JSON.parse(await read('package.json')), label = `v${version.replace(/\.0$/, '')}`;
  const shown = [...(await read('dist/index.html')).matchAll(/class="app-version"[^>]*>([^<]*)</g)].map(m => m[1]);
  assert.deepEqual(shown, [label, label]);
  assert.equal(JSON.parse(await read('package-lock.json')).version, version);
});
