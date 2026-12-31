/** Every keyboard shortcut: what it does, its usual keys, and the reader's own choices.
 * A shortcut is written as its modifiers in a fixed order and one key: "Ctrl+Shift+s",
 * "Meta+f", "ArrowLeft", "?". Only changes are stored, so new defaults still arrive. */
const STORE = 'margin:shortcuts', TIME = 'margin:shortcuts-at';
export const isApple = /Mac|iPhone|iPad|iPod/.test(globalThis.navigator?.platform || '');
const MODIFIERS = ['Ctrl', 'Alt', 'Shift', 'Meta'];

/** [id, name, usual keys]; `Mod` is Command on Apple devices and Control elsewhere. */
export const GROUPS = [
  ['Move', [
    ['next', 'Next word or sentence', ['ArrowRight']],
    ['previous', 'Previous word or sentence', ['ArrowLeft']],
    ['down', 'Line below', ['ArrowDown']],
    ['up', 'Line above', ['ArrowUp']],
    ['nextPage', 'Next page', ['PageDown', 'Shift+ArrowRight']],
    ['previousPage', 'Previous page', ['PageUp', 'Shift+ArrowLeft']],
    ['mode', 'Switch word / sentence', ['s']],
  ]],
  ['Mark', [
    ['highlight', 'Start / finish a highlight', ['h']],
    ['underline', 'Start / finish an underline', ['u']],
    ['note', 'Start / finish a note', ['n']],
    ['question', 'Start / finish a question', ['q']],
    ['undo', 'Undo', isApple ? ['Meta+z', 'Ctrl+z'] : ['Mod+z']],
    ['redo', 'Redo', isApple ? ['Shift+Meta+z', 'Ctrl+Shift+z'] : ['Mod+Shift+z']],
    ['yellow', 'Yellow highlighter', []],
    ['green', 'Green highlighter', []],
    ['blue', 'Blue highlighter', []],
    ['red', 'Red highlighter', []],
  ]],
  ['Questions', [
    ['nextQuestion', 'Next question', []],
    ['previousQuestion', 'Previous question', []],
    ['askChatGPT', 'Ask AI / stop', []],
    ['study', 'Study mode (beta), on / off', []],
  ]],
  ['Document', [
    ['search', 'Search the document', ['Mod+f']],
    ['save', 'Save marks into the PDF', ['Mod+s', 'Ctrl+Shift+s']],
    ['select', 'Select text to copy, on / off', ['t']],
    ['open', 'Open a PDF', []],
    ['recents', 'Recent PDFs', []],
    ['exportNotes', 'Export notes', []],
    ['home', 'Go home', []],
  ]],
  ['View', [
    ['fullscreen', 'Full screen, on / off', ['f']],
    ['sidebar', 'Show / hide the sidebar', []],
    ['zoomIn', 'Zoom in', []],
    ['zoomOut', 'Zoom out', []],
    ['zoomFit', 'Back to fit', []],
    ['layout', 'Switch one side / both sides', []],
    ['settings', 'Settings', []],
    ['help', 'Shortcuts (this list)', ['?']],
  ]],
];
const ACTIONS = new Map(GROUPS.flatMap(([, actions]) => actions.map(([id, name, keys]) => [id, { name, keys }])));

/** Puts the modifiers in order; null when it is not a usable shortcut. */
export function normalize(combo, apple = isApple) {
  if (typeof combo !== 'string') return null;
  const [, prefix, key] = /^((?:(?:Ctrl|Alt|Shift|Meta|Mod)\+)*)(.+)$/s.exec(combo) || [];
  if (!key || key.length > 20) return null;
  const held = new Set(prefix.split('+').filter(Boolean).map(m => m === 'Mod' ? (apple ? 'Meta' : 'Ctrl') : m));
  return [...MODIFIERS.filter(m => held.has(m)), key.length === 1 ? key.toLowerCase() : key].join('+');
}
/** The shortcut being pressed, or null while only modifiers are down. */
export function comboOf(e) {
  let { key } = e;
  if (!key || e.isComposing || ['Control', 'Alt', 'Shift', 'Meta', 'CapsLock', 'Fn', 'AltGraph', 'Unidentified', 'Process'].includes(key)) return null;
  // Option types another character, and other alphabets have other letters; the key itself is meant.
  const printed = /^(?:Key([A-Z])|Digit(\d))$/.exec(e.code || '');
  if (printed && (e.altKey || key === 'Dead' || /[^\x00-\x7f]/.test(key))) key = printed[1] || printed[2];
  if (key === 'Dead') return null;
  if (key === ' ') key = 'Space';
  if (key.length === 1) key = key.toLowerCase();
  // "?" already says that Shift was needed; letters and named keys do not.
  const shift = e.shiftKey && (key.length > 1 || /[a-z]/.test(key) || (e.altKey && /\d/.test(key)));
  return [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', shift && 'Shift', e.metaKey && 'Meta', key].filter(Boolean).join('+');
}
/** Why a shortcut cannot be used, or an empty string. */
export function refusal(combo, apple = isApple) {
  const key = combo.replace(/^(?:(?:Ctrl|Alt|Shift|Meta)\+)+(?=.)/, ''), mod = apple ? 'Meta' : 'Ctrl';
  if (['Escape', 'Tab', 'Enter', 'Backspace'].includes(key) && key === combo || combo === 'Shift+Tab') return `${label(combo, apple)} is needed for getting around.`;
  if (['a', 'c', 'v', 'x'].some(k => combo === `${mod}+${k}`)) return `${label(combo, apple)} is needed for copying and pasting.`;
  if (['n', 't', 'w', ...(apple ? ['q', 'h', 'm'] : [])].some(k => combo === `${mod}+${k}`)) return `${label(combo, apple)} belongs to the browser.`;
  return '';
}
const NAMES = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', PageUp: 'Page Up', PageDown: 'Page Down', Escape: 'Esc', Delete: 'Del' };
/** How a shortcut is written for people. */
export function label(combo, apple = isApple) {
  const parts = [];
  let key = combo;
  for (let m; (m = /^(Ctrl|Alt|Shift|Meta)\+(?=.)/.exec(key)); key = key.slice(m[0].length)) parts.push(m[1]);
  key = NAMES[key] || (key.length === 1 ? key.toUpperCase() : key);
  if (!apple) return [...parts.map(p => p === 'Meta' ? 'Win' : p), key].join(' + ');
  return parts.map(p => ({ Ctrl: '⌃', Alt: '⌥', Shift: '⇧', Meta: '⌘' })[p]).join('') + key;
}

/** The keys in force: a shortcut the reader gave to one action is no longer another's. */
export function resolve(changes = {}, apple = isApple) {
  const keys = new Map([...ACTIONS.keys()].map(id => [id, []])), owner = new Map();
  const give = (id, combo) => { if (combo && !owner.has(combo)) { owner.set(combo, id); keys.get(id).push(combo); } };
  for (const id of keys.keys()) if (Array.isArray(changes[id])) for (const combo of changes[id].slice(0, 6)) give(id, normalize(combo, apple));
  for (const [id, action] of ACTIONS) if (!Array.isArray(changes[id])) for (const combo of action.keys) give(id, normalize(combo, apple));
  return { keys, owner };
}

/** A file for another browser or computer. */
export const toFile = (changes, apple = isApple) => JSON.stringify({ app: 'Margin', kind: 'shortcuts', version: 1, keyboard: apple ? 'apple' : 'other', shortcuts: changes }, null, 2);
/** The choices in such a file, cleaned; throws with a message for people. */
export function fromFile(text, apple = isApple) {
  let file;
  try { file = JSON.parse(text); } catch { /* Explained below. */ }
  const given = file?.shortcuts;
  if (file?.app !== 'Margin' || file.kind !== 'shortcuts' || !given || typeof given !== 'object' || Array.isArray(given)) throw Error('That is not a Margin shortcuts file.');
  // Command on one kind of keyboard is Control on the other.
  const from = file.keyboard === 'apple' ? 'Meta+' : 'Ctrl+', to = apple ? 'Meta+' : 'Ctrl+';
  const local = combo => typeof combo === 'string' && (file.keyboard === 'apple') !== apple ? combo.replace(from, to) : combo;
  const changes = {};
  for (const id of ACTIONS.keys()) if (Array.isArray(given[id]))
    changes[id] = [...new Set(given[id].slice(0, 6).map(k => normalize(local(k), apple)).filter(k => k && !refusal(k, apple)))];
  return changes;
}

export function createShortcuts({ list, message, resetAll, exportButton, importButton, importInput, place: placeText, download }) {
  let changes = {}, now, recording = null, disk = null;
  const listeners = [];
  function load() {
    try { const saved = JSON.parse(localStorage.getItem(STORE)); changes = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {}; }
    catch { changes = {}; }
    now = resolve(changes);
  }
  const savedAt = () => { try { return Number(localStorage.getItem(TIME)) || 0; } catch { return 0; } };
  function store(at = Date.now()) {
    now = resolve(changes);
    try {
      localStorage.setItem(TIME, at);
      if (Object.keys(changes).length) localStorage.setItem(STORE, JSON.stringify(changes));
      else localStorage.removeItem(STORE);
    } catch { /* They still apply until the page closes. */ }
    if (disk && at > disk.at) { disk.at = at; disk.put({ shortcuts: changes, at }).catch(() => say('Margin’s local server is not running, so this is only kept in the browser for now.')); }
    changed();
  }
  /** Keep them in Margin's folder too, where the browser cannot forget them. The newer copy wins. */
  async function useDisk(library) {
    const saved = await library.getShortcuts();
    disk = { put: library.putShortcuts, at: saved?.at || 0 };
    placeText.textContent = 'Margin’s folder on this computer';
    if (disk.at > savedAt()) { changes = saved.shortcuts; store(disk.at); }
    else if (Object.keys(changes).length || savedAt() > disk.at) store(savedAt() || Date.now());
  }
  function changed() { for (const listener of listeners) listener(); if (list.closest('dialog').open) render(); }
  /** Replace `old` (or add, when null) and take the shortcut from any other action. */
  function assign(id, old, combo) {
    const other = now.owner.get(combo), keys = now.keys.get(id).filter(k => k !== combo || k === old);
    if (other && other !== id) changes[other] = now.keys.get(other).filter(k => k !== combo);
    const at = keys.indexOf(old);
    changes[id] = [...new Set(at < 0 ? [...keys, combo] : keys.with(at, combo))];
    store();
  }
  function reset(id) {
    const own = ACTIONS.get(id).keys.map(k => normalize(k));
    for (const other of Object.keys(changes)) if (other !== id && Array.isArray(changes[other])) changes[other] = changes[other].filter(k => !own.includes(normalize(k)));
    delete changes[id];
    store();
  }

  // ---- The list, where a key is changed by pressing the new one.
  const make = (tag, className, text) => Object.assign(document.createElement(tag), { className, ...(text === undefined ? {} : { textContent: text }) });
  function button(className, text, name, action) {
    const node = make('button', className, text);
    node.type = 'button';
    node.setAttribute('aria-label', name);
    node.title = name;
    node.onclick = action;
    return node;
  }
  function say(text, ...actions) { message.replaceChildren(text, ...actions); }
  function render(focus = null) {
    // Rebuilding the list must not lose the reader's place in it.
    const place = focus || document.activeElement?.closest?.('.shortcut-row')?.dataset.action;
    list.replaceChildren(...GROUPS.map(([title, actions]) => {
      const group = make('section', 'shortcut-group');
      group.append(make('h3', '', title), ...actions.map(([id, name]) => {
        const row = make('div', 'shortcut-row'), keys = make('div', 'shortcut-keys');
        row.dataset.action = id;
        for (const combo of now.keys.get(id)) {
          const chip = make('span', 'shortcut-chip');
          chip.append(button('shortcut-key', label(combo), `Change ${label(combo)} for ${name}`, e => record(id, combo, e.currentTarget)),
            button('shortcut-drop', '×', `Remove ${label(combo)} from ${name}`, () => { stop(); changes[id] = now.keys.get(id).filter(k => k !== combo); say(`${label(combo)} no longer does anything.`); store(); }));
          keys.append(chip);
        }
        if (now.keys.get(id).length < 6) keys.append(button('shortcut-add', now.keys.get(id).length ? '＋' : 'Set keys', `Add keys for ${name}`, e => record(id, null, e.currentTarget)));
        if (changes[id]) keys.append(button('shortcut-reset', '↺', `Put back the usual keys for ${name}`, () => { stop(); reset(id); say(`${name} is back to its usual keys.`); }));
        row.append(make('span', 'shortcut-name', name), keys);
        return row;
      }));
      return group;
    }));
    resetAll.disabled = !Object.keys(changes).length;
    if (place && document.activeElement === document.body || focus) list.querySelector(`[data-action="${place}"] button`)?.focus({ preventScroll: true });
  }
  function stop() {
    if (!recording) return;
    recording.node.classList.remove('recording');
    recording.node.textContent = recording.text;
    recording = null;
  }
  function record(id, old, node) {
    stop();
    recording = { id, old, node, text: node.textContent };
    node.classList.add('recording');
    node.textContent = 'Press keys…';
    say(`Press the new keys for “${ACTIONS.get(id).name}”. Esc cancels.`);
  }
  const dialog = list.closest('dialog');
  document.addEventListener('keydown', e => {
    if (!recording) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.key === 'Escape') { stop(); say('Nothing was changed.'); return; }
    const combo = comboOf(e);
    if (!combo) { // Show the modifiers held so far.
      const held = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Meta'].filter(Boolean);
      if (held.length) recording.node.textContent = label([...held, '…'].join('+'));
      return;
    }
    if (e.repeat) return;
    const no = refusal(combo), { id, old } = recording, name = ACTIONS.get(id).name, other = now.owner.get(combo);
    if (no) { recording.node.textContent = 'Press keys…'; say(`${no} Try other keys, or Esc to cancel.`); return; }
    stop();
    const finish = () => { assign(id, old, combo); render(id); say(`${label(combo)} is now “${name}”.`); };
    if (!other || other === id) { finish(); return; }
    const use = button('button', 'Use it here', `Use ${label(combo)} for ${name}`, finish);
    say(`${label(combo)} already does “${ACTIONS.get(other).name}”. `, use, button('button', 'Leave it', 'Leave it', () => { say('Nothing was changed.'); render(id); }));
    use.focus();
  }, true);
  document.addEventListener('keyup', e => { if (recording && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) recording.node.textContent = 'Press keys…'; }, true);
  document.addEventListener('pointerdown', e => { if (recording && !recording.node.contains(e.target)) { stop(); say(''); } }, true);
  dialog.addEventListener('cancel', e => { if (recording) e.preventDefault(); });
  dialog.addEventListener('close', () => { stop(); say(''); });
  resetAll.onclick = () => { stop(); changes = {}; store(); say('All shortcuts are back to the usual ones.'); };
  exportButton.onclick = () => { stop(); download(new Blob([toFile(changes)], { type: 'application/json' }), 'margin-shortcuts.json'); say('Your keys were exported to margin-shortcuts.json. Import that file in another browser to use them there.'); };
  importButton.onclick = () => { stop(); importInput.click(); };
  importInput.onchange = async () => {
    const [file] = importInput.files, before = changes;
    importInput.value = '';
    if (!file) return;
    try {
      if (file.size > 1e5) throw Error('That is not a Margin shortcuts file.');
      changes = fromFile(await file.text());
      store();
      say('The keys from the file are now in use. ', button('button', 'Undo', 'Go back to the keys from before', () => { changes = before; store(); say('Your earlier keys are back.'); }));
    } catch (error) { say(error.message); }
  };
  window.addEventListener('storage', e => { if (e.key === STORE || e.key === null) { load(); changed(); } }); // Changed in another tab.
  load();
  return {
    render, useDisk,
    action: e => now.owner.get(comboOf(e)),
    /** The first shortcut of an action as text; empty when it has none. */
    text: id => { const [first] = now.keys.get(id); return first ? label(first) : ''; },
    all: id => now.keys.get(id).map(k => label(k)),
    onChange(listener) { listeners.push(listener); listener(); },
  };
}
