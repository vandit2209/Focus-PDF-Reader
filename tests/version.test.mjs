import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
globalThis.window ??= {}; // whats-new.js asks it whether this is the app.
const { newerThan } = await import('../dist/whats-new.js');
test('the version shown beside the logo is the one being released', async () => {
  const read = name => readFile(new URL(`../${name}`, import.meta.url), 'utf8');
  const { version } = JSON.parse(await read('package.json')), label = `v${version.replace(/\.0$/, '')}`;
  const shown = [...(await read('dist/index.html')).matchAll(/class="app-version"[^>]*>([^<]*)</g)].map(m => m[1]);
  assert.deepEqual(shown, [label, label]);
  assert.equal(JSON.parse(await read('package-lock.json')).version, version);
  assert.ok((await read('dist/whats-new.md')).startsWith(`## Margin ${label.slice(1)}\n`), 'Describe this version at the top of dist/whats-new.md');
});
test('only the notes after the version in use are new', () => {
  const text = '## Margin 2.0.10\nc\n\n## Margin 2.0.2\nb\n\n## Margin 2.0\na\n';
  assert.equal(newerThan(text, '2.0.2'), '## Margin 2.0.10\nc\n\n');
  assert.equal(newerThan(text, '2.0'), '## Margin 2.0.10\nc\n\n## Margin 2.0.2\nb\n\n');
  assert.equal(newerThan(text, '2.1'), '');
});
