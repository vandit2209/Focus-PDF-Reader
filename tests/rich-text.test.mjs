import test from 'node:test';
import assert from 'node:assert/strict';
import { plainText } from '../dist/rich-text.js';
test('lists show an answer as plain words, naming its pictures', () => {
  assert.equal(plainText('## Why\n\n- **Because** of `x`\n- see [this](https://a.b)\n\n```svg\n<svg/>\n```\n\nDone.'), 'Why Because of x see this [drawing] Done.');
  assert.equal(plainText('Before\n```mermaid\ngraph TD'), 'Before [diagram]');
  assert.equal(plainText('Because of <b>that</b>.\nSecond line.'), 'Because of <b>that</b>. Second line.');
});
