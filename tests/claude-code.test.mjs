import test from 'node:test';
import assert from 'node:assert/strict';
import { withVersions } from '../scripts/claude-code.mjs';

const listed = [['claude-opus-5', 'Claude Opus 5'], ['claude-sonnet-5', 'Claude Sonnet 5'], ['claude-haiku-4-5', 'Claude Haiku 4.5']].map(([id, name]) => ({ id, name, usual: null, efforts: ['low'] }));
const names = (models, version) => withVersions(models, version).map(m => m.name.replace('Claude ', ''));
test('adding model versions respects usage-credit exclusions even in the same family', () => {
  const excluded = new Set(['claude-opus-5-6']);
  assert.deepEqual(withVersions([listed[0]], '2.1.245', excluded), [listed[0]]);
  excluded.add('claude-opus-5');
  assert.deepEqual(withVersions([listed[0]], '2.1.245', excluded), []);
});
test('older and newer versions join those listed, when Claude Code can run them', () => {
  assert.deepEqual(names(listed, '2.1.245 (Claude Code)'), ['Sonnet 5.6', 'Sonnet 5.5', 'Sonnet 5', 'Opus 5.6', 'Opus 5', 'Haiku 5.5', 'Haiku 4.5']);
  assert.ok(names(listed, '2.1.280 (Claude Code)').includes('Opus 5.5'));
  assert.ok(!names(listed, '').includes('Opus 5.5'));
  assert.deepEqual(withVersions(listed, '').find(m => m.id === 'claude-opus-5').efforts, ['low']); // What it lists itself counts.
});
test('a kind the plan does not list is not offered, and an unknown kind comes last', () => {
  const fable = { id: 'claude-fable-9', name: 'Claude Fable 9', usual: null, efforts: [] };
  assert.deepEqual(names([fable, listed[1]], '2.1.300'), ['Sonnet 5.6', 'Sonnet 5.5', 'Sonnet 5', 'Fable 9']);
});
