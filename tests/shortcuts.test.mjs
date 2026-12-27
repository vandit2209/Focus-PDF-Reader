import test from 'node:test';
import assert from 'node:assert/strict';
import { comboOf, fromFile, GROUPS, toFile, label, normalize, refusal, resolve } from '../dist/shortcuts.js';
const press = (key, code = '', held = '') => comboOf({ key, code, ctrlKey: held.includes('c'), altKey: held.includes('a'), shiftKey: held.includes('s'), metaKey: held.includes('m') });
test('a key press is read the same way on every keyboard', () => {
  assert.equal(press('h', 'KeyH'), 'h');
  assert.equal(press('H', 'KeyH'), 'h', 'Caps Lock');
  assert.equal(press('H', 'KeyH', 's'), 'Shift+h');
  assert.equal(press('?', 'Slash', 's'), '?');
  assert.equal(press('ƒ', 'KeyF', 'a'), 'Alt+f', 'Option on a Mac');
  assert.equal(press('Dead', 'KeyE', 'a'), 'Alt+e');
  assert.equal(press('р', 'KeyH'), 'h', 'a Cyrillic layout');
  assert.equal(press('K', 'KeyK', 'csam'), 'Ctrl+Alt+Shift+Meta+k');
  assert.equal(press(' ', 'Space'), 'Space');
  assert.equal(press('+', 'Equal', 'cs'), 'Ctrl++');
  for (const key of ['Shift', 'Meta', 'Control', 'Alt']) assert.equal(press(key), null);
});
test('Command + F searches on Apple devices and Control + F elsewhere', () => {
  assert.equal(resolve({}, true).owner.get('Meta+f'), 'search');
  assert.equal(resolve({}, true).owner.get('Ctrl+f'), undefined);
  assert.equal(resolve({}, false).owner.get('Ctrl+f'), 'search');
  assert.equal(label('Meta+f', true), '⌘F');
  assert.equal(label('Ctrl+Shift+s', false), 'Ctrl + Shift + S');
  assert.equal(label('Ctrl++', false), 'Ctrl + +');
});
test('the usual keys never clash, and each can be assigned', () => {
  for (const apple of [true, false]) {
    const all = GROUPS.flatMap(([, actions]) => actions.flatMap(([, , keys]) => [...new Set(keys.map(k => normalize(k, apple)))]));
    assert.equal(new Set(all).size, all.length);
    for (const combo of all) assert.equal(refusal(combo, apple), '');
  }
  for (const combo of ['Escape', 'Tab', 'Shift+Tab', 'Enter', 'Meta+c', 'Meta+w', 'Meta+q']) assert.notEqual(refusal(combo, true), '');
});
test('a chosen key leaves its old action; damaged settings are ignored', () => {
  const { keys, owner } = resolve({ note: ['h'], underline: [], save: 'x', mode: [5, null, ''], unknown: ['q'] }, true);
  assert.equal(owner.get('h'), 'note');
  assert.deepEqual(keys.get('highlight'), []);
  assert.deepEqual(keys.get('underline'), []);
  assert.deepEqual(keys.get('mode'), []);
  assert.deepEqual(keys.get('save'), ['Meta+s', 'Ctrl+Shift+s']);
  assert.equal(owner.get('q'), 'question');
});
test('keys travel between keyboards in a file, and other files are refused', () => {
  const mine = { search: ['Meta+k'], note: [], highlight: ['j', 'Ctrl+Alt+h'] };
  assert.deepEqual(fromFile(toFile(mine, true), true), mine);
  assert.deepEqual(fromFile(toFile(mine, true), false), { search: ['Ctrl+k'], note: [], highlight: ['j', 'Ctrl+Alt+h'] });
  assert.deepEqual(fromFile(toFile({ save: ['Ctrl+Shift+k'] }, false), true), { save: ['Shift+Meta+k'] });
  assert.deepEqual(fromFile(toFile({ note: ['Tab', 7, 'Meta+w', 'm', 'm'], evil: ['x'], mode: 'x' }, true), true), { note: ['m'] });
  for (const text of ['', 'x', '[]', 'null', '{}', '{"app":"Margin","kind":"shortcuts","shortcuts":[]}']) assert.throws(() => fromFile(text, true), /not a Margin shortcuts file/);
});
