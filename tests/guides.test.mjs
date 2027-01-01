import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { fingerprint, RECORD } from '../scripts/screenshots/interface.mjs';
const at = path => new URL(`../${path}`, import.meta.url), read = path => readFile(at(path), 'utf8');
const guides = (await readdir(at('features'))).filter(name => name.endsWith('.md'));
const pages = ['README.md', ...guides.map(name => `features/${name}`)];
/** Every file a page points to, and the heading in it: [{ page, file, heading }]. */
const links = (await Promise.all(pages.map(async page => [...(await read(page)).replace(/```[\s\S]*?```/g, '').matchAll(/\]\(([^)\s]+)\)|src="([^"]+)"/g)]
  .map(m => m[1] ?? m[2]).filter(to => !/^[a-z]+:/.test(to)).map(to => {
    const [path, heading] = to.split('#'), file = path ? new URL(path, at(page)) : at(page);
    return { page, to, file, heading };
  })))).flat();
const slug = line => line.replace(/^#+\s+/, '').trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');

test('the screenshots show the interface as it is now', async () => {
  const { interface: shown } = JSON.parse(await readFile(RECORD, 'utf8'));
  assert.equal(shown, await fingerprint(), 'The interface has changed. Run `npm run screenshots`, look at the new pictures, and bring the guides in features/ up to date.');
});
test('every guide is listed, and every link in the guides leads somewhere', async () => {
  const index = await read('features/README.md');
  for (const name of guides) if (name !== 'README.md') assert.ok(index.includes(`](${name})`), `features/README.md does not mention ${name}`);
  for (const { page, to, file, heading } of links) {
    assert.ok(existsSync(file), `${page} points to ${to}, which does not exist`);
    if (heading) assert.ok((await readFile(file, 'utf8')).split('\n').filter(l => l.startsWith('#')).map(slug).includes(heading), `${page} points to ${to}, but there is no such heading`);
  }
});
test('the links inside Margin lead to guides that exist', async () => {
  const found = [...(await read('dist/index.html')).matchAll(/Focus-PDF-Reader\/blob\/main\/([^"#]+)/g)].map(m => m[1]);
  assert.ok(found.some(path => path.startsWith('features/')));
  for (const path of found) assert.ok(existsSync(at(path)), `Margin links to ${path}, which does not exist`);
});
test('every screenshot is used, and every guide has a picture and a diagram', async () => {
  const used = new Set(links.map(l => l.file.pathname.split('/').at(-1)));
  const { pictures } = JSON.parse(await readFile(RECORD, 'utf8')), files = (await readdir(at('docs/screenshots'))).filter(n => n.endsWith('.png')).map(n => n.slice(0, -4)).sort();
  assert.deepEqual(files, pictures);
  for (const name of files) assert.ok(used.has(`${name}.png`), `No guide shows ${name}.png`);
  for (const name of guides) {
    const text = await read(`features/${name}`);
    assert.ok(text.includes('docs/screenshots/'), `${name} has no picture`);
    if (name !== 'README.md') assert.ok(text.includes('```mermaid'), `${name} has no diagram`);
  }
});
