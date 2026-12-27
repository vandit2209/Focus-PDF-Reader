import test from 'node:test';
import assert from 'node:assert/strict';
import { isPublic, loadPicture, pictureType } from '../scripts/pictures.mjs';
import { placePictures, plainText } from '../dist/rich-text.js';
import { png } from './fake-openai.mjs';
test('pictures are never fetched from this computer or its network', async () => {
  for (const address of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '::1', '::', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '64:ff9b::7f00:1', '2002:7f00:1::', 'x'])
    assert.equal(isPublic(address), false, address);
  for (const address of ['93.184.215.14', '172.32.0.1', '2606:4700::1111']) assert.equal(isPublic(address), true, address);
  for (const url of ['http://example.com/a.png', 'https://127.0.0.1/a.png', 'https://[::1]/a.png', 'https://2130706433/a.png', 'https://example.com:8443/a.png', 'https://a:b@example.com/a.png', 'file:///etc/hosts'])
    await assert.rejects(loadPicture(url), /not allowed/, url);
  await assert.rejects(loadPicture('https://localhost/a.png'), /Not a public address/);
});
test('the type of a picture comes from its bytes', () => {
  assert.equal(pictureType(png(2, 2)), 'image/png');
  assert.equal(pictureType(Buffer.from('RIFF1234WEBPVP8 ')), 'image/webp');
  for (const text of ['<svg xmlns="http://www.w3.org/2000/svg"/>', '<html>', '']) assert.equal(pictureType(Buffer.from(text)), null);
});
test('pictures go where the answer names them, or on top', () => {
  const a = { urls: ['https://a.b/x_(1).png?q=1', 'https://a.b/t.png'], caption: 'A [cell]\nwall', source: 'https://a.b/wiki/Cell_(plant)"x' }, b = { urls: ['https://c.d/y.png'], caption: '', source: 'javascript:alert(1)' };
  const name = p => p === a ? 'one' : 'two';
  const placed = placePictures('Text.\n\n![The wall](https://a.b/x_(1).png?q=1)\n\n![Other](https://e.f/z.png)', [a, b], name);
  assert.equal(placed.text, 'Text.\n\n![The wall](margin:one "https://a.b/wiki/Cell_%28plant%29%22x")\n\n![Other](https://e.f/z.png)');
  assert.deepEqual(placed.used, [a]);
  const top = placePictures('Text.', [a, b], name);
  assert.equal(top.text, '![A cell wall](margin:one "https://a.b/wiki/Cell_%28plant%29%22x") ![Picture](margin:two)\n\nText.');
  assert.equal(plainText(top.text), 'Text.');
  assert.deepEqual(placePictures('Text.', [], name), { text: 'Text.', used: [] });
});
