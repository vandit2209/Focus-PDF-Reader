import { app } from './desktop.js';
import { renderRich } from './rich-text.js';

const numbers = version => { const [a = 0, b = 0, c = 0] = String(version).split('.').map(Number); return a * 1e8 + b * 1e4 + c; };
/** The parts of whats-new.md about versions after `current`. */
export const newerThan = (text, current) => text.split(/^(?=## Margin )/m)
  .filter(part => numbers(/^## Margin ([\d.]+)/.exec(part)?.[1] ?? 0) > numbers(current)).join('');

/** What changed, shown in Settings. Margin carries the notes of its own version; those of a
 * newer one are fetched by the app, since the page itself may not contact other sites. */
export function createNews({ settings }) {
  const $ = id => document.getElementById(id), own = () => document.querySelector('.app-version').textContent.slice(1);
  let latest = null, shown;
  async function show() {
    const wanted = latest ?? '';
    if (shown === wanted) return;
    shown = wanted;
    let text = '';
    if (latest) text = newerThan(await app.notes().catch(() => '') || '', own());
    const missing = latest && !text;
    try { if (!text) { const response = await fetch('./whats-new.md', { cache: 'no-cache' }); if (response.ok) text = await response.text(); } } catch { /* Said below. */ }
    if ((latest ?? '') !== wanted) return; // Another version was found meanwhile.
    if (missing || !text) shown = undefined; // Tried again next time.
    $('newsMessage').textContent = missing ? `The notes for Margin ${latest} could not be loaded. These are the ones for your version.` : text ? '' : 'The notes could not be loaded.';
    await renderRich($('newsText'), text);
  }
  settings.onShow('updates', () => void show());
  settings.offer('updates', true);
  if (!app) $('settingsUpdatesTab').textContent = $('updatesTitle').textContent = 'What’s new';
  return { /** The version that can be installed, or null. */ found(version) { if (latest === version) return; latest = version; if ($('settingsDialog').open && !$('settingsUpdates').hidden) void show(); } };
}
