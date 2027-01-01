import * as pdfjs from "./vendor/pdf.mjs";
import {
  sentenceRanges,
  focusRange,
  nextIndex,
  verticalIndex,
} from "./reading.js";
import { highlightRects } from "./highlight-geometry.js";
import { pageWindow, comparePosition } from "./page-window.js";
import { createBookTurn } from "./book-turn.js";
import { createRecentFiles } from "./recent-files.js";
import { connectLibrary } from "./local-files.js";
import { createClaude } from "./claude.js";
import { drawPage } from "./page-image.js";
import { createDesktop } from "./desktop.js";
import { createSettings } from "./settings.js";
import { createNews } from "./whats-new.js";
import { marksJob } from "./marks-client.js";
import { placeMarker } from "./marker-layout.js";
import { charStops, collectWidths } from "./word-fit.js";
import { createImageStore, IMAGE_TYPES } from "./image-store.js";
import { createAskPanel } from "./ask-panel.js";
import { createAssistant } from "./assistant.js";
import { createStudy } from "./study-panel.js";
import { measure } from "./passages.js";
import { plainText } from "./rich-text.js";
import { createShortcuts, label as comboLabel, normalize as normalizeCombo } from "./shortcuts.js";
import { buildIndex, findAll, findQuote, matchParts, snippet, normalizeQuery } from "./search.js";
pdfjs.GlobalWorkerOptions.workerSrc = "./vendor/pdf.worker.mjs";
const $ = (id) => document.getElementById(id);
const settings = createSettings();
const shortcuts = createShortcuts({ list: $("shortcutList"), message: $("shortcutMessage"), resetAll: $("shortcutReset"),
  exportButton: $("shortcutExport"), importButton: $("shortcutImport"), importInput: $("shortcutFile"), place: $("shortcutPlace"), download });
const palette = {
  yellow: "#f3d669",
  red: "#ef9498",
  blue: "#81b9ed",
  green: "#a3cf94",
};
// Questions and notes have their own ink, so they never blend with a reading color.
const QUESTION_FILL = '#c5aaf2', QUESTION_INK = '#7a54c7', NOTE_INK = '#c9701f';
const state = {
  pdf: null,
  task: null,
  pages: [],
  words: [],
  sentences: [],
  index: 0,
  mode: "word",
  color: "yellow",
  pending: null,
  marks: [],
  history: [],
  redo: [],
  base: null, // Id of the last save this browser's marks are built on.
  inFile: false, // The open file itself holds every mark, so nothing else has to.
  dirty: false, // Marks differ from what the open PDF file contains.
  target: null, // { id, etag, location }: the file on disk, through the local server.
  handle: null, stamp: null, recentId: null, saving: false, signed: false, locked: false, saveProblem: null,
  textBox: null,
  generation: 0,
  ready: false,
  zoom: null,
  key: null,
  current: 0,
  desired: new Set(),
  loading: null,
  navigating: false,
  legacy: null,
  counts: [],
  thumbDesired: new Set(),
  thumbLoading: null,
  layout: "single",
  turnSlots: null,
  turnSize: null,
};
try { state.layout = localStorage.getItem("margin:book-layout") === "spread" ? "spread" : "single"; } catch {}
$("bookLayout").value = state.layout;
let dragSensitivity = 1, sidebarCollapsed = innerWidth <= 900, fitMode = 'auto';
try {
  const savedSensitivity = Number(localStorage.getItem('margin:drag-sensitivity'));
  if (savedSensitivity >= .5 && savedSensitivity <= 2) dragSensitivity = savedSensitivity;
  const savedSidebar = localStorage.getItem('margin:sidebar-collapsed');
  if (savedSidebar !== null) sidebarCollapsed = savedSidebar === 'true';
  const savedFit = localStorage.getItem('margin:fit-mode');
  if (['auto', 'page', 'width'].includes(savedFit)) fitMode = savedFit;
} catch {}
$("dragSensitivity").value = dragSensitivity * 100;
$("dragSensitivityValue").value = `${dragSensitivity}×`;
$("fitMode").value = fitMode;
function syncSidebar() {
  $("reader").classList.toggle('sidebar-collapsed', sidebarCollapsed);
  $("sidebarToggle").setAttribute('aria-expanded', String(!sidebarCollapsed));
  $("sidebarToggle").setAttribute('aria-label', sidebarCollapsed ? 'Show page sidebar' : 'Hide page sidebar');
  $("sidebarToggle").dataset.title = sidebarCollapsed ? 'Show page sidebar' : 'Hide page sidebar';
  describeKeys($("sidebarToggle"));
}
syncSidebar();
// ---- The sidebar's width follows a drag on its edge and is remembered.
const SIDEBAR_MIN = 140;
let sidebarWidth = null; // null: the stylesheet's width
try {
  const saved = Number(localStorage.getItem('margin:sidebar-width'));
  if (saved >= SIDEBAR_MIN) sidebarWidth = saved;
} catch {}
const sidebarMax = () => Math.max(SIDEBAR_MIN, Math.min(640, Math.round(innerWidth * .5)));
function applySidebarWidth() {
  const reader = $("reader"), resizer = $("sidebarResizer");
  if (sidebarWidth) reader.style.setProperty('--sidebar-width', `${Math.min(sidebarWidth, sidebarMax())}px`);
  else reader.style.removeProperty('--sidebar-width');
  resizer.setAttribute('aria-valuemin', SIDEBAR_MIN);
  resizer.setAttribute('aria-valuemax', sidebarMax());
  resizer.setAttribute('aria-valuenow', Math.round($("documentSidebar").getBoundingClientRect().width) || SIDEBAR_MIN);
}
function sidebarResized(final) {
  applySidebarWidth();
  if (final) try {
    if (sidebarWidth) localStorage.setItem('margin:sidebar-width', sidebarWidth);
    else localStorage.removeItem('margin:sidebar-width');
  } catch {}
  if (state.ready && !state.navigating) layoutPages();
  requestThumbnails();
}
applySidebarWidth();
$("sidebarResizer").addEventListener('pointerdown', e => {
  if (e.button !== 0) return;
  e.preventDefault();
  const resizer = e.currentTarget, start = e.clientX, from = $("documentSidebar").getBoundingClientRect().width;
  resizer.setPointerCapture(e.pointerId);
  document.body.classList.add('resizing-sidebar');
  let frame = 0;
  const move = event => {
    sidebarWidth = Math.round(Math.max(SIDEBAR_MIN, Math.min(sidebarMax(), from + event.clientX - start)));
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; sidebarResized(false); });
  };
  const end = () => {
    resizer.removeEventListener('pointermove', move);
    resizer.removeEventListener('lostpointercapture', end);
    cancelAnimationFrame(frame);
    document.body.classList.remove('resizing-sidebar');
    sidebarResized(true);
  };
  resizer.addEventListener('pointermove', move);
  resizer.addEventListener('lostpointercapture', end);
});
$("sidebarResizer").addEventListener('dblclick', () => { sidebarWidth = null; sidebarResized(true); });
$("sidebarResizer").addEventListener('keydown', e => {
  const step = e.shiftKey ? 48 : 16;
  const delta = { ArrowLeft: -step, ArrowRight: step }[e.key];
  if (!delta && !['Home', 'End'].includes(e.key)) return;
  e.preventDefault();
  e.stopPropagation(); // Arrows here size the sidebar rather than move the reading focus.
  const now = $("documentSidebar").getBoundingClientRect().width;
  sidebarWidth = e.key === 'Home' ? SIDEBAR_MIN : e.key === 'End' ? sidebarMax()
    : Math.round(Math.max(SIDEBAR_MIN, Math.min(sidebarMax(), now + delta)));
  sidebarResized(true);
});
// Keep in step with the phone block in styles.css.
const phone = matchMedia('(max-width: 650px), (max-height: 480px)');
function arrangeControls() {
  const reading = document.body.classList.contains('reading');
  if (phone.matches) {
    $("morePanel").append($("focusControl"), $("viewControls"));
    if (reading) $("morePanel").append($("headerActions"));
    document.querySelector('.statusbar').append($("markTools"));
  } else {
    closeMore();
    $("saveButton").before($("focusControl"), $("markTools"));
    if (reading) $("moreButton").before($("headerActions"));
    document.querySelector('.statusbar').append($("viewControls"));
  }
  if (!reading) document.querySelector('.topbar').append($("headerActions"));
}
function closeMore() {
  $("morePanel").hidden = true;
  $("moreButton").setAttribute('aria-expanded', 'false');
}
$("moreButton").onclick = () => {
  $("morePanel").hidden = !$("morePanel").hidden;
  $("moreButton").setAttribute('aria-expanded', String(!$("morePanel").hidden));
};
document.addEventListener('pointerdown', e => {
  if (!$("morePanel").hidden && !e.target.closest('#morePanel, #moreButton')) closeMore();
});
arrangeControls();
phone.addEventListener('change', () => { arrangeControls(); if (state.ready) layoutPages(); });
let toastTimer,
  dragDepth = 0;
function toast(message) {
  $("toast").textContent = message;
  $("toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("toast").hidden = true), 4800);
}
// The local server can read and write real files; null when it cannot.
let library = null;
const libraryReady = connectLibrary().then(found => {
  library = found;
  if (found) moveToDisk();
  if (found) shortcuts.useDisk(found).catch(() => {}); // An older server; the browser keeps them.
  return found;
});
/** Records left in this browser, by an older version or an interrupted session. */
function moveToDisk() {
  try {
    for (const key of Object.keys(localStorage)) {
      if (!/^margin:v2:[0-9a-f]{8,128}$/.test(key) || key === state.key) continue;
      const text = localStorage.getItem(key);
      library.putState(stateId(key), text).then(() => { if (localStorage.getItem(key) === text && key !== state.key) localStorage.removeItem(key); }).catch(() => {});
    }
  } catch { /* Storage is unavailable; nothing to move. */ }
}
const recentFiles = createRecentFiles({
  library: () => libraryReady,
  onOpenOnDisk: id => openFromDisk(id),
  onOpen: (file, metadata) => openPDF(file, metadata),
  onError: toast,
});
function status(message) {
  $("status").textContent = message;
}
function save() {
  if (!state.key) return;
  // Once the file on disk holds the marks, it is the only copy that matters.
  const inFile = state.inFile && !state.dirty;
  const record = {
    rev: Math.max(Date.now(), (save.rev || 0) + 1),
    // The name lets Margin say which PDFs still have marks of their own here.
    ...(inFile ? { inFile } : { marks: state.marks, ...(state.recentId === 'built-in-sample' ? {} : { name: $("fileName").textContent }) }),
    base: state.base,
    dirty: state.dirty,
    position: state.words[state.index]?.page === state.current
      ? positionOf(state.words[state.index]) : { page: state.current, offset: 0 },
    legacy: state.legacy,
    mode: state.mode,
  };
  save.rev = record.rev;
  const text = JSON.stringify(record);
  // Written here at once, and cleared as soon as the disk confirms it has it.
  try { localStorage.setItem(state.key, text); }
  catch {
    if (!library) toast("Browser storage is unavailable or full. Marks will only last for this session.");
  }
  if (library) {
    unsent.set(state.key, { text, rev: record.rev });
    clearTimeout(sendTimer);
    sendTimer = setTimeout(sendState, 400);
  }
}
const unsent = new Map();
let sendTimer, sending = Promise.resolve();
const stateId = key => key.replace('margin:v2:', '');
function sendState(closing = false) {
  clearTimeout(sendTimer);
  for (const [key, { text, rev }] of unsent) {
    unsent.delete(key);
    const send = () => library.putState(stateId(key), text, closing).then(() => {
      try { if (JSON.parse(localStorage.getItem(key))?.rev === rev) localStorage.removeItem(key); } catch {}
    }).catch(() => {}); // The browser's copy stays until a later send succeeds.
    if (closing) void send(); else sending = sending.then(send);
  }
}
/** The newest record of a document, whether it reached the disk or not. */
async function loadState(key) {
  let here = null, there = null;
  try { here = JSON.parse(localStorage.getItem(key)); } catch { /* Stale storage must never stop reading. */ }
  if (library) { await sending; there = await library.getState(stateId(key)).catch(() => null); }
  return (there?.rev ?? -1) > (here?.rev ?? 0) || !here ? there : here;
}
const newId = () => [...crypto.getRandomValues(new Uint8Array(12))].map(b => b.toString(16).padStart(2, '0')).join('');
function positionOf(word) {
  return word ? { page: word.page, offset: word.offset } : null;
}
function validPosition(p) {
  return p && Number.isInteger(p.page) && p.page >= 0 && p.page < state.pages.length &&
    Number.isInteger(p.offset) && p.offset >= 0;
}
function validMark(m) {
  return m && ["highlight", "underline"].includes(m.type) && Object.hasOwn(palette, m.color);
}
function validAnchored(m) {
  return validMark(m) && validPosition(m.start) && validPosition(m.end) && comparePosition(m.start, m.end) <= 0;
}
// Records can come from storage or from inside a PDF, so keep only known fields.
function cleanMark(m, synced) {
  const mark = { id: typeof m.id === 'string' && /^[\w-]{1,64}$/.test(m.id) ? m.id : newId(),
    type: m.type, color: m.color, start: { page: m.start.page, offset: m.start.offset },
    end: { page: m.end.page, offset: m.end.offset }, synced };
  if (typeof m.note === 'string' && m.note) mark.note = m.note.slice(0, 20000);
  if (m.question === true) {
    mark.question = true;
    if (m.pageQuestion === true && m.start.page === m.end.page) mark.pageQuestion = true;
    if (m.answered === true) mark.answered = true;
    if (typeof m.answer === 'string' && m.answer) mark.answer = m.answer.slice(0, 50000);
    const images = (Array.isArray(m.images) ? m.images : []).filter(i => i && typeof i.id === 'string' && /^[\w-]{1,64}$/.test(i.id)
      && IMAGE_TYPES.includes(i.type) && i.width > 0 && i.height > 0).slice(0, 40)
      .map(i => ({ id: i.id, name: String(i.name || 'image').slice(0, 120), type: i.type, width: Number(i.width), height: Number(i.height) }));
    if (images.length) mark.images = images;
  }
  if (typeof m.text === 'string' && m.text) mark.text = m.text.slice(0, 4000);
  return mark;
}
/** @param embedded marks lifted from the PDF itself: { saveId, marks } or null */
function restore(saved, embedded = null) {
  let legacy = null;
  try { legacy = saved?.legacy || (!saved && JSON.parse(localStorage.getItem(state.key.replace(':v2:', ':v1:')))); }
  catch { /* Unavailable or stale storage must never stop reading. */ }
  const local = (Array.isArray(saved?.marks) ? saved.marks : []).filter(validAnchored).map(m => cleanMark(m, m.synced === true));
  const inFile = [...(embedded?.marks || [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    .filter(validAnchored).map(m => cleanMark(m, true));
  if (!embedded) {
    state.marks = local;
    state.base = typeof saved?.base === 'string' ? saved.base : null;
    state.dirty = local.length > 0; // This file does not contain them.
  } else if (saved?.base === embedded.saveId && saved.dirty === true) {
    // Edits and removals made after that save, but not yet written to the file.
    state.marks = local;
    state.base = embedded.saveId;
    state.dirty = true;
  } else {
    // The file speaks for itself, plus anything here never saved to a file.
    const ids = new Set(inFile.map(m => m.id));
    const extra = saved?.base === embedded.saveId ? [] : local.filter(m => !m.synced && !ids.has(m.id));
    state.marks = [...inFile, ...extra];
    state.base = embedded.saveId;
    state.dirty = extra.length > 0;
  }
  state.inFile = Boolean(embedded) && !state.dirty && Boolean(state.target || state.handle);
  if (saved) state.restorePosition = validPosition(saved.position) ? saved.position : null;
  if (legacy) {
    state.legacy = { ...legacy, marks: (Array.isArray(legacy.marks) ? legacy.marks : []).filter(m =>
      validMark(m) && Number.isInteger(m.start) && m.start >= 0 && Number.isInteger(m.end) && m.end >= m.start) };
  }
  state.mode = (saved || legacy)?.mode === 'sentence' ? 'sentence' : 'word';
}
// Old global word offsets are resolved only when their preceding pages are known.
// Keep unresolved data intact rather than forcing a whole-document text scan.
function migrateLegacy() {
  if (!state.legacy) return;
  function locate(index) {
    if (!Number.isInteger(index) || index < 0) return null;
    for (let page = 0; page < state.counts.length; page++) {
      const count = state.counts[page];
      if (count === undefined) return null;
      if (index < count) return { page, offset: index };
      index -= count;
    }
    return null;
  }
  state.legacy.marks = state.legacy.marks.filter(m => {
    const start = locate(m.start), end = locate(m.end);
    if (!start || !end) return true;
    state.marks.push(cleanMark({ ...m, start, end }, false));
    state.dirty = true;
    return false;
  });
  const position = locate(state.legacy.index);
  if (position && !state.userMoved) {
    state.restorePosition = position;
    state.legacy.index = null;
  }
  if (!state.legacy.marks.length && state.legacy.index == null) state.legacy = null;
}
function updateControls() {
  for (const id of [
    "highlightButton",
    "underlineButton",
    "noteButton",
    "wordMode",
    "sentenceMode",
  ])
    $(id).disabled = !state.ready || state.navigating || !state.pages[state.current]?.wordIds.length;
  $("undoButton").disabled = !state.ready || state.navigating || (!state.marks.length && !state.history.length && !state.pending);
  document.body.classList.toggle('marking', Boolean(state.pending));
  $("saveButton").disabled = !state.ready || state.saving;
  $("unsavedDot").hidden = !state.dirty;
  $("saveLabel").textContent = state.saving ? 'Saving…' : state.inFile && !state.dirty ? 'Saved' : 'Save';
  $("autoSaveRow").hidden = !state.target && !state.handle;
  $("highlightButton").classList.toggle(
    "active",
    state.pending?.type === "highlight",
  );
  $("underlineButton").classList.toggle(
    "active",
    state.pending?.type === "underline",
  );
  $("noteButton").classList.toggle("active", state.pending?.type === "note");
  for (const mode of ["word", "sentence"]) {
    const b = $(mode + "Mode");
    b.classList.toggle("active", state.mode === mode);
    b.setAttribute("aria-pressed", state.mode === mode);
  }
  $("annotationCount").textContent =
    `${state.marks.length} ${state.marks.length === 1 ? "mark" : "marks"}`;
}
function spreadStart(index = state.current) {
  return state.layout === 'spread' ? index - index % 2 : index;
}
function visiblePages(index = state.current) {
  const start = spreadStart(index);
  return state.layout === 'spread' ? [start, start + 1].filter(i => i < state.pages.length) : [index];
}
function pageTarget(direction) {
  return spreadStart() + direction * (state.layout === 'spread' ? 2 : 1);
}
function cacheWindow(target, previous = null) {
  const required = [...visiblePages(target), ...(previous === null ? [] : visiblePages(previous))];
  return [...new Set([...required, ...pageWindow(target, state.pages.length)])].slice(0, 5);
}
// Below this width a single page (or each facing page) is uncomfortable to read,
// so Auto prefers scrolling over shrinking; above it Auto shows the whole page.
const COMFORT = { single: 1200, spread: 740 };
const gutter = () => phone.matches ? 8 : 16, edge = () => phone.matches ? 6 : 12;
const TEXT_PAD = 16; // Must exceed the 15px that keepVisible reserves beside a word.
function fitKind(spread) {
  // A phone has no room for printed margins: let the text fill its width instead.
  return fitMode === 'auto' && phone.matches && !spread ? 'text' : fitMode;
}
function fitScale(page, spread) {
  const viewport = $("viewport");
  const width = Math.max(80, viewport.clientWidth - 2 * edge() - (spread ? 0 : gutter())) / (spread ? 2 : 1);
  const height = Math.max(80, viewport.clientHeight - 2 * edge());
  const fitWidth = width / page.width, fitPage = Math.min(fitWidth, height / page.height);
  const kind = fitKind(spread);
  if (kind === 'page') return fitPage;
  if (kind === 'text' && !spread && state.textBox && page.words?.length) {
    const text = (state.textBox.right - state.textBox.left) * page.width;
    return Math.max(fitWidth, Math.min(fitWidth * 2.2, (viewport.clientWidth - 2 * TEXT_PAD) / text));
  }
  if (kind !== 'auto') return fitWidth;
  return Math.min(fitWidth, Math.max(fitPage, COMFORT[spread ? 'spread' : 'single'] / page.width));
}
// Widest horizontal text seen so far. It only grows, so every visited page stays readable.
function growTextBox(p) {
  const box = { left: 1, right: 0, ...state.textBox };
  for (const word of p.words) if (word.horizontal) for (const r of word.rects) {
    box.left = Math.min(box.left, Math.max(0, r.x));
    box.right = Math.max(box.right, Math.min(1, r.x + r.w));
  }
  if (box.right - box.left < .2) return false;
  const grew = !state.textBox || box.left < state.textBox.left - .004 || box.right > state.textBox.right + .004;
  if (grew) state.textBox = box;
  return grew;
}
const showsText = () => fitKind(state.layout === 'spread') === 'text' && state.layout !== 'spread' && !state.zoom;
function alignText() {
  const viewport = $("viewport"), p = state.pages[state.current];
  if (!showsText() || !state.textBox || !p?.words?.length) return false;
  viewport.scrollLeft = p.shell.getBoundingClientRect().left - viewport.getBoundingClientRect().left + viewport.scrollLeft
    + state.textBox.left * p.width * p.scale - TEXT_PAD;
  return true;
}
// Smallest CSS length that is a whole number of device pixels, also under browser zoom.
function pixelStep() {
  const dpr = devicePixelRatio || 1;
  for (let css = 1; css <= 10; css++)
    if (Math.abs(css * dpr - Math.round(css * dpr)) < .001) return css;
  return 1 / dpr;
}
function layoutPages() {
  const spread = state.layout === 'spread';
  $("pages").classList.toggle('two-sided', spread);
  // At a fitted size every horizontal swipe can belong to the book.
  $("pages").classList.toggle('swipe', !state.zoom);
  const step = pixelStep(), snap = length => Math.round(length / step) * step;
  const visible = visiblePages().map(i => state.pages[i]).filter(p => p?.shell);
  const active = state.pages[state.current];
  if (!active?.shell) return;
  const base = {
    width: Math.max(...visible.map(p => p.width), active.width),
    height: Math.max(...visible.map(p => p.height), active.height),
    words: active.words,
  };
  // Whole pixels keep the resting page and the lifted sheet on one grid.
  const scale = snap(base.width * (state.zoom ?? fitScale(base, spread))) / base.width;
  const size = state.turnSize || { width: snap(base.width * scale), height: snap(base.height * scale) };
  for (const p of state.pages) {
    if (!p.shell) continue;
    const fitted = spread || state.turnSize ? Math.min(size.width / p.width, size.height / p.height)
      : state.zoom ?? fitScale(p, false);
    p.scale = snap(p.width * fitted) / p.width;
    p.shell.style.width = `${snap(p.width * p.scale)}px`;
    p.shell.style.height = `${snap(p.height * p.scale)}px`;
    p.inner.style.transform = `scale(${p.scale})`;
  }
  const spine = spread ? size.width : gutter();
  const center = (room, length) => snap(Math.max(edge(), (room - length) / 2));
  for (const [name, value] of [['page-width', size.width], ['page-height', size.height], ['spine-x', spine],
    ['page-left', center($("viewport").clientWidth, spine + size.width)],
    ['page-top', center($("viewport").clientHeight, size.height)]])
    $("pages").style.setProperty(`--${name}`, `${value}px`);
  $("zoomLabel").textContent = state.zoom ? `${Math.round(state.zoom * 100)}%` : "Fit";
  if (!state.navigating) alignText();
  scheduleRefine();
}
function drawRange(start, end, type, color, extra, mark = null, question = mark?.question) {
  // One band or line per row of text; only the word pointer hugs single words.
  const continuous = type !== "focus" || state.mode === "sentence";
  const rects = continuous
    ? highlightRects(state.words, start, end, state.pages)
    : state.words
        .slice(start, end + 1)
        .flatMap((word) => word.rects.map((r) => ({ page: word.page, ...r })));
  for (const r of rects) {
    const node = document.createElement("div");
    node.className = `mark ${type} ${extra || ""}`;
    Object.assign(node.style, {
      left: `${r.x * 100}%`,
      top: `${r.y * 100}%`,
      width: `${r.w * 100}%`,
      height: `${r.h * 100}%`,
      background: question ? QUESTION_FILL : palette[color] || "",
    });
    if (mark) node.dataset.mark = mark.id;
    state.pages[r.page].marks.append(node);
  }
  if (mark && (mark.question || mark.note)) drawMarker(mark, start, end, rects);
}
/** Make it unmistakable which sentence a question or note is about: a line under
 * exactly its words, brackets where it starts and ends, and a badge beside it. */
function drawMarker(mark, start, end, rects) {
  const ink = mark.question ? QUESTION_INK : NOTE_INK;
  const words = state.words.slice(start, end + 1);
  function stroke(page, x, y, w, h) {
    const p = state.pages[page], node = document.createElement('div');
    node.className = 'mark ask';
    node.dataset.mark = mark.id;
    Object.assign(node.style, { left: `${x / p.width * 100}%`, top: `${y / p.height * 100}%`, width: `${w / p.width * 100}%`, height: `${h / p.height * 100}%`, background: ink });
    p.marks.append(node);
  }
  const unit = r => { const p = state.pages[r.page]; return { page: r.page, x: r.x * p.width, y: r.y * p.height, w: r.w * p.width, h: r.h * p.height }; };
  const boxes = rects.map(unit);
  if (mark.type === 'highlight') for (const r of boxes) stroke(r.page, r.x, r.y + r.h - 1.2, r.w, 1.6);
  const row = r => boxes.find(b => b.page === r.page && r.y + r.h / 2 > b.y && r.y + r.h / 2 < b.y + b.h) || r;
  const first = words[0], last = words.at(-1);
  const opening = unit({ page: first.page, ...first.rects[0] }), closing = unit({ page: last.page, ...last.rects.at(-1) });
  if (first.offset === mark.start.offset && first.page === mark.start.page) stroke(first.page, opening.x - 2.4, row(opening).y, 2, row(opening).h);
  if (last.offset === mark.end.offset && last.page === mark.end.page) stroke(last.page, closing.x + closing.w + .6, row(closing).y, 2, row(closing).h);
  if (first.page !== mark.start.page || first.offset !== mark.start.offset) return;
  const p = state.pages[first.page], label = markLabel(mark), flag = document.createElement('button');
  // Legible at any fit, but never so large that it cannot find room.
  const grow = Math.max(1, Math.min(1.5, 1 / p.scale));
  const size = { w: (label.length * 6.2 + 7) * grow, h: 13 * grow };
  const limits = { left: 0, right: p.width };
  if (showsText() && state.textBox) {
    limits.left = state.textBox.left * p.width - TEXT_PAD / p.scale;
    limits.right = limits.left + $("viewport").clientWidth / p.scale;
  }
  const box = placeMarker({ words: p.words.filter(w => w.horizontal).flatMap(w => w.rects.map(r => unit({ page: first.page, ...r }))),
    own: words.filter(w => w.page === first.page).flatMap(w => w.rects.map(r => unit({ page: w.page, ...r }))),
    width: p.width, height: p.height, size, limits, taken: p.badges ||= [] });
  p.badges.push(box);
  flag.className = `note-flag ${box.side}${mark.question ? ' question' : ''}${mark.answered ? ' answered' : ''}`;
  flag.dataset.mark = mark.id;
  flag.textContent = label;
  flag.title = mark.note || (mark.question ? 'Question' : 'Note');
  flag.setAttribute('aria-label', `${mark.question ? 'Question' : 'Note'} ${label.slice(1)}: ${mark.note || ''}`);
  Object.assign(flag.style, { left: `${box.x / p.width * 100}%`, top: `${box.y / p.height * 100}%`, width: `${box.w / p.width * 100}%`, height: `${box.h / p.height * 100}%`, fontSize: `${box.h * .68}px` });
  flag.onclick = event => { event.stopPropagation(); editAt(mark); };
  flag.onpointerdown = event => event.stopPropagation(); // A badge is not a place to lift the page.
  flag.onpointerenter = () => emphasize(mark.id, true);
  flag.onpointerleave = () => emphasize(mark.id, false);
  p.flags.append(flag);
}
function emphasize(id, on) {
  for (const node of $("pages").querySelectorAll(`[data-mark="${id}"]`)) node.classList.toggle('emphasis', on || ask.id === id);
}
function markLabel(mark) {
  const peers = sortedMarks().filter(m => mark.question ? m.question : m.note && !m.question);
  return `${mark.question ? 'Q' : 'N'}${peers.indexOf(mark) + 1}`;
}
function anchoredRange(start, end) {
  const indices = state.words.flatMap((w, i) =>
    comparePosition(positionOf(w), start) >= 0 && comparePosition(positionOf(w), end) <= 0 ? [i] : []);
  return indices.length ? [indices[0], indices.at(-1)] : null;
}
const atAnchor = () => comparePosition(positionOf(state.words[state.index]), state.pending.at) === 0;
function pendingRange() {
  // A note or question that has not been stretched yet is about its whole sentence.
  if (state.pending.around && atAnchor()) return state.pending.around;
  const focus = focusRange(state.index, state.mode, state.sentences);
  const hereStart = positionOf(state.words[focus[0]]), hereEnd = positionOf(state.words[focus[1]]);
  return [comparePosition(state.pending.start, hereStart) < 0 ? state.pending.start : hereStart,
    comparePosition(state.pending.end, hereEnd) > 0 ? state.pending.end : hereEnd];
}
function paint() {
  for (const p of state.pages) { p.marks?.replaceChildren(); p.flags?.replaceChildren(); p.badges = []; }
  for (const m of state.marks) {
    if (m.pageQuestion) continue;
    const range = anchoredRange(m.start, m.end);
    if (range) drawRange(...range, m.type, m.color, "saved", m);
  }
  paintStudy();
  paintHits();
  if (state.words.length && state.pages[state.current]?.wordIds.length) {
    const focus = focusRange(state.index, state.mode, state.sentences);
    drawRange(...focus, "focus");
    if (state.pending) {
      const range = anchoredRange(...pendingRange());
      if (range) drawRange(...range, state.pending.type === 'underline' ? 'underline' : 'highlight', state.color, "preview", null, state.pending.type === 'question');
    }
  }
  if (ask.id) emphasize(ask.id, true);
  updateControls();
}
// In sentence mode a finger moving up or down steps through sentences instead of
// scrolling. Pages without text, and a pinched-in screen, still need to be panned.
function syncLineSwipe() {
  $("viewport").classList.toggle('line-swipe', state.ready && state.mode === 'sentence'
    && Boolean(state.pages[state.current]?.wordIds.length) && (window.visualViewport?.scale ?? 1) < 1.01);
}
window.visualViewport?.addEventListener('resize', syncLineSwipe);
function moveHint() {
  const keys = ['previous', 'next'].map(shortcuts.text);
  return keys.join(' ') === '← →' ? ' · Arrow keys to move' : keys.every(Boolean) ? ` · ${keys.join(' and ')} to move` : '';
}
function updatePosition() {
  const word = state.words[state.index];
  $("position").textContent = `Page ${state.current + 1} of ${state.pages.length}`;
  if (document.activeElement !== $("pageNumber")) $("pageNumber").value = state.current + 1;
  $("pageNumber").max = state.pages.length;
  $("previousPage").disabled = !state.ready || state.navigating || pageTarget(-1) < 0;
  $("nextPage").disabled = !state.ready || state.navigating || pageTarget(1) >= state.pages.length;
  $("turnHandle").setAttribute("aria-disabled", String(!state.ready || state.navigating || pageTarget(1) >= state.pages.length));
  $("bookLayout").disabled = !state.ready || state.navigating;
  $("sidebarToggle").disabled = state.navigating;
  $("fitMode").disabled = state.navigating;
  $("dragSensitivity").disabled = state.navigating;
  for (const button of $("pageList").querySelectorAll('.page-link')) {
    const active = Number(button.dataset.page) === state.current;
    button.classList.toggle('active', active);
    button.setAttribute('aria-current', active ? 'page' : 'false');
  }
  syncLineSwipe();
  const [name, button] = { highlight: ['Highlight', '▰'], underline: ['Underline', 'U'], question: ['Question', shortcuts.text('question') || '?'], note: ['Note', '✎'] }[state.pending?.type] || [];
  status(name && phone.matches
    ? `Tap the last word, then ${button} again`
    : name
    ? `${name} preview · move to the end, then ${shortcuts.text(state.pending.type) || 'the same button'} to finish · Esc to cancel`
    : word && word.page === state.current
      ? `${state.mode === 'word' ? 'Word' : 'Sentence'} focus · ${word.text.slice(0, 65)}${moveHint()}`
      : 'No selectable text on this page · use the page controls to continue.');
  study.moved();
}
/** Screen boxes of the focused word or sentence, on the current page only. */
function focusBoxes() {
  const [start, end] = focusRange(state.index, state.mode, state.sentences);
  const boxes = [];
  for (let i = start; i <= end; i++) {
    const word = state.words[i],
      page = state.pages[word.page];
    if (word.page !== state.current) continue;
    const pageBox = page.shell.getBoundingClientRect();
    for (const r of word.rects)
      boxes.push({
        top: pageBox.top + r.y * page.height * page.scale,
        bottom: pageBox.top + (r.y + r.h) * page.height * page.scale,
        left: pageBox.left + r.x * page.width * page.scale,
        right: pageBox.left + (r.x + r.w) * page.width * page.scale,
      });
  }
  return boxes;
}
function keepVisible() {
  if (!state.words.length || !state.pages[state.current]?.wordIds.length) return;
  const viewport = $("viewport"),
    viewBox = viewport.getBoundingClientRect();
  const visibleTop = viewBox.top;
  const boxes = focusBoxes();
  if (!boxes.length) return;
  const top = Math.min(...boxes.map((b) => b.top)),
    bottom = Math.max(...boxes.map((b) => b.bottom));
  const left = Math.min(...boxes.map((b) => b.left)),
    right = Math.max(...boxes.map((b) => b.right));
  const margin = Math.max(
    8,
    Math.min(60, (viewport.clientHeight - (bottom - top)) / 2),
  );
  if (bottom - top > viewport.clientHeight - 16) {
    // Long or cross-page sentences start at their leading word; the rest can be scrolled.
    viewport.scrollTop += boxes[0].top - visibleTop - 16;
  } else if (top < visibleTop + margin)
    viewport.scrollTop += top - visibleTop - margin;
  else if (bottom > viewBox.bottom - margin)
    viewport.scrollTop += bottom - viewBox.bottom + margin;
  if (right - left > viewport.clientWidth - 30)
    viewport.scrollLeft += boxes[0].left - viewBox.left - 15;
  else if (left < viewBox.left + 15)
    viewport.scrollLeft += left - viewBox.left - 15;
  else if (right > viewBox.right - 15)
    viewport.scrollLeft += right - viewBox.right + 15;
}
function setIndex(index, scroll = true) {
  if (!state.ready || !state.words.length || state.navigating) return;
  index = Math.max(0, Math.min(state.words.length - 1, index));
  const word = state.words[index];
  state.userMoved = true;
  if (word.page !== state.current) {
    void navigatePage(word.page, { position: positionOf(word), scroll });
    return;
  }
  state.index = index;
  paint();
  updatePosition();
  if (scroll) keepVisible();
  save();
}
/** One step of the arrow keys, or of a vertical swipe. */
function moveFocus(direction, vertical) {
  if (!state.pages[state.current]?.wordIds.length) {
    void navigatePage(state.current + direction);
    return;
  }
  const next = state.mode === "word" && vertical
    ? verticalIndex(state.words, state.index, direction)
    : nextIndex(state.index, direction, state.mode, state.sentences, state.words.length);
  if (next === state.index) void navigatePage(state.current + direction, { lastWord: direction < 0 });
  else setIndex(next);
}
function setMode(mode) {
  state.mode = mode;
  paint();
  updatePosition();
  keepVisible();
  save();
}
// ---- Marks: every change goes through commit() so it can be undone.
function apply(op, backwards) {
  if (op.kind === 'edit') {
    const mark = state.marks.find(m => m.id === op.id);
    if (mark) Object.assign(mark, backwards ? op.before : op.after, { synced: false });
  } else if ((op.kind === 'add') !== backwards) {
    state.marks.splice(Math.min(op.index, state.marks.length), 0, op.mark);
  } else state.marks = state.marks.filter(m => m.id !== op.mark.id);
}
function marksChanged() {
  state.dirty = true;
  askToWrite();
  images.keep(state.marks.flatMap(m => (m.images || []).map(i => i.id)), state.key);
  scheduleAutosave();
  if (menuMark && !state.marks.some(m => m.id === menuMark)) closeMarkMenu();
  save();
  ask.sync();
  paint();
  updatePosition();
  renderMarks();
}
function commit(op) {
  apply(op, false);
  state.history.push(op);
  state.redo = [];
  marksChanged();
}
function addMark(type, start, end, extra = {}) {
  const mark = { id: newId(), type, color: state.color, start, end, synced: false, ...extra };
  mark.text = loadedText(mark);
  commit({ kind: 'add', mark, index: state.marks.length });
  return mark;
}
function removeMark(mark) {
  commit({ kind: 'remove', mark, index: state.marks.indexOf(mark) });
}
function editMark(mark, after, merge = null) {
  const before = Object.fromEntries(Object.keys(after).map(key => [key, mark[key]]));
  if (!Object.keys(after).some(key => (after[key] || '') !== (before[key] || ''))) return;
  const last = state.history.at(-1);
  if (merge && last?.merge === merge) {
    // Continued typing extends the previous undo step.
    Object.assign(last.after, after);
    apply(last, false);
    marksChanged();
  } else commit({ kind: 'edit', id: mark.id, before, after, merge });
}
function loadedText(mark) {
  if (mark.pageQuestion) return 'Page ' + (mark.start.page + 1);
  // Only trustworthy when every page of the range is in memory.
  for (let i = mark.start.page; i <= mark.end.page; i++) if (!state.pages[i]?.loaded) return undefined;
  return state.words.filter(w => comparePosition(positionOf(w), mark.start) >= 0 && comparePosition(positionOf(w), mark.end) <= 0)
    .map(w => w.text).join(' ').slice(0, 4000) || undefined;
}
function toggleMark(type) {
  if (!state.ready || state.navigating || !state.pages[state.current]?.wordIds.length) return null;
  closeMarkMenu();
  let mark = null;
  if (state.pending?.type === type) {
    const [start, end] = pendingRange();
    state.pending = null;
    mark = addMark(type, start, end);
  } else {
    const [start, end] = focusRange(state.index, state.mode, state.sentences);
    state.pending = { start: positionOf(state.words[start]), end: positionOf(state.words[end]), type };
  }
  paint();
  updatePosition();
  return mark;
}
function marksAt(position) {
  return state.marks.filter(m => comparePosition(m.start, position) <= 0 && comparePosition(m.end, position) >= 0);
}
function askAboutPage(page) {
  if (!state.ready || state.navigating) return;
  state.pending = null;
  const at = { page, offset: 0 };
  const existing = state.marks.find(mark => mark.pageQuestion && mark.start.page === page);
  editAt(existing || addMark('highlight', at, at, { question: true, pageQuestion: true }), true);
  $('claudePanel').open = true;
}
/** N and Q start a note or question and finish it, like the other marks. */
function writeHere(type) {
  if (!state.ready || state.navigating) return;
  if (!state.pages[state.current]?.wordIds.length) {
    if (type === 'question') askAboutPage(state.current);
    return;
  }
  const { pending } = state, extra = type === 'question' ? { question: true } : {};
  if (pending) { // Any unfinished mark can become the note or question.
    const [start, end] = pendingRange();
    let mark = pending.around && atAnchor() && state.marks.find(m => m.id === pending.mark);
    state.pending = null;
    if (!mark) mark = addMark(pending.type === 'underline' ? 'underline' : 'highlight', start, end, extra);
    else if (extra.question) editMark(mark, extra);
    paint();
    updatePosition();
    editAt(mark, true);
    return;
  }
  const at = positionOf(state.words[state.index]), here = marksAt(at).at(-1);
  // One that is already written opens; a plain highlight can still be given one.
  if (here?.question || (here?.note && type === 'note')) { editAt(here, true); return; }
  closeMarkMenu();
  const place = ([start, end]) => [positionOf(state.words[start]), positionOf(state.words[end])];
  const [start, end] = place(focusRange(state.index, state.mode, state.sentences));
  state.pending = { type, start, end, at, mark: here?.id,
    around: here ? [here.start, here.end] : place(focusRange(state.index, 'sentence', state.sentences)) };
  paint();
  updatePosition();
}
function editAt(mark, focusNote = false) {
  if (mark.question) {
    closeMarkMenu();
    study.close();
    ask.open(mark.id, focusNote ? (mark.note ? 'answer' : 'question') : null);
    emphasizeOnly(mark.id);
    return;
  }
  const boxes = [...document.querySelectorAll(`.visible-page .mark[data-mark="${mark.id}"]`)].map(node => node.getBoundingClientRect());
  openMarkMenu(mark, boxes.length ? { left: boxes.at(-1).left, top: Math.min(...boxes.map(b => b.top)),
    bottom: Math.max(...boxes.map(b => b.bottom)) } : null, focusNote);
}
function emphasizeOnly(id) {
  for (const node of $("pages").querySelectorAll('.emphasis')) node.classList.remove('emphasis');
  if (id) emphasize(id, true);
}
// ---- Questions: a panel beside the page, with a written answer and images
const images = createImageStore({ newId, library: () => libraryReady, onMemoryOnly: () => toast('This browser will not keep images. Save into the PDF to keep them.') });
/** Text of the marked page and its neighbours, or of the marked page alone. */
async function pagesAround(mark, scope) {
  const center = mark.start.page, pages = [];
  const first = Math.max(0, center - (scope === 'wide' ? 5 : scope === 'near' ? 1 : 0));
  let last = center;
  if (scope === 'wide') last = center + 5;
  if (scope === 'near') last = first + 2;
  if (scope === 'selection') last = Math.min(mark.end.page, first + 2);
  const generation = state.generation;
  for (let i = first; i <= Math.min(state.pages.length - 1, last); i++) {
    const { items } = await pageIndex(i);
    if (state.generation !== generation) throw Error('Document changed');
    pages.push({ number: i + 1, text: items.map(({ str, hasEOL }) => str + (hasEOL ? '\n' : '')).join('') });
  }
  return pages;
}
const assistant = createAssistant({ toast, settings, ready: libraryReady.then(found => found?.chatgpt ?? null), claudeReady: libraryReady.then(found => found?.claudeCode ?? null),
  document: () => state.pdf, download,
  context: async (mark, scope) => ({ title: $("fileName").textContent, sentence: mark.text, pages: await pagesAround(mark, scope) }) });
const ask = createAskPanel({
  images, toast, assistant,
  find: id => state.marks.find(m => m.id === id && m.question),
  documentKey: () => state.key,
  edit(id, after, merge) {
    const last = state.history.at(-1);
    if (id === null) { if (last) last.merge = null; return; }
    const mark = state.marks.find(m => m.id === id);
    if (mark) editMark(mark, after, merge);
  },
  remove: mark => removeMark(mark),
  goTo: mark => goTo(mark.start),
  list(mark, direction = 0) {
    const all = sortedMarks().filter(m => m.question), at = all.indexOf(mark);
    return { label: markLabel(mark), page: pageLabel(mark), position: at + 1, total: all.length,
      next: direction && all.length > 1 ? all[(at + direction + all.length) % all.length] : null };
  },
  onLayout() {
    emphasizeOnly(ask.id);
    if (!state.ready) return;
    layoutPages();
    if (!state.navigating) keepVisible();
  },
});
// ---- Study mode: the paper passage by passage (study-panel.js)
let studyQuote = null, studySpots = [];
/** Words of a passage that are on loaded pages, as runs of state.words. */
function passageRuns({ parts }, within = () => true) {
  const runs = [];
  for (const { page, from, to } of parts) for (const id of state.pages[page]?.wordIds || []) {
    const word = state.words[id];
    if (word.item < from || word.item > to || !within(word)) continue;
    if (runs.at(-1)?.[1] === id - 1) runs.at(-1)[1] = id; else runs.push([id, id]);
  }
  return runs;
}
function paintStudy() {
  const { passage } = study;
  if (!passage) return;
  for (const run of passageRuns(passage)) drawRange(...run, 'passage');
  const held = parts => word => parts.some(q => q.page === word.page && q.item === word.item && word.start < q.end && word.start + word.text.length > q.start);
  if (studySpots.length) for (const run of passageRuns(passage, held(studySpots))) drawRange(...run, 'passage-spot');
  if (!Array.isArray(studyQuote)) return; // None, or still being looked up.
  for (const run of passageRuns(passage, held(studyQuote))) drawRange(...run, 'passage-quote');
}
/** Where words of a passage, or the whole sentence they open, stand on its pages; empty when they are not found. */
async function findInPassage(passage, words, sentence = false) {
  const items = [], places = [];
  for (const { page, from, to } of passage.parts) {
    const own = (await pageIndex(page).catch(() => null))?.items.slice(from, to + 1) ?? [];
    // A part ends with a line, also where the PDF does not say so.
    own.forEach((item, i) => { items.push(i === own.length - 1 ? { ...item, hasEOL: true } : item); places.push({ page, item: from + i }); });
  }
  return findQuote(items, words, sentence).map(({ item, start, end }) => ({ ...places[item], start, end }));
}
const study = createStudy({ assistant, toast,
  onOpen: () => ask.close(),
  onLayout() {
    if (!state.ready) return;
    layoutPages();
    if (!state.navigating) keepVisible();
  },
  doc: {
    key: () => state.ready ? state.key : null,
    pdf: () => state.pdf,
    title: () => $("fileName").textContent,
    load: async key => { await libraryReady; return library.getStudy(stateId(key)); },
    id: stateId,
    topics: async () => { await libraryReady; return library.getTopics(); },
    addTopics: update => library.addTopics(update),
    save: (key, text) => library.putStudy(stateId(key), text),
    /** Where the text stands on pages `from` to `to`; null for other pages, unless they are in `known`. */
    async geometry(from = 0, to = Infinity, known = []) {
      const { generation, pdf } = state, pages = Array.from({ length: pdf.numPages }, (_, i) => known[i] ?? null);
      for (let i = Math.max(0, from); i <= Math.min(to, pages.length - 1); i++) {
        if (pages[i]) continue;
        const page = await pdf.getPage(i + 1), { width, height } = page.getViewport({ scale: 1, rotation: 0 });
        if (generation !== state.generation) throw Error('Document changed');
        pages[i] = { width, height, items: measure((await page.getTextContent()).items) };
      }
      return pages;
    },
    paint: () => { if (state.ready && !state.navigating) paint(); },
    focus: () => $("viewport").focus({ preventScroll: true }),
    /** Moves the reading focus to the first sentence of a passage. */
    async show(passage) {
      studyQuote = null;
      if (state.ready && !state.navigating && state.mode !== 'sentence') setMode('sentence');
      if (state.current !== passage.page && !await goTo({ page: passage.page, offset: 0 })) return;
      const [first] = passageRuns(passage);
      if (first) setIndex(first[0]); else paint();
    },
    here() {
      const word = state.words[focusRange(state.index, state.mode, state.sentences)[1]];
      return word && word.page >= state.current ? { page: word.page, item: word.item } : { page: state.current, item: 0 };
    },
    sentence() {
      if (!state.pages[state.current]?.wordIds.length) return '';
      const [start, end] = focusRange(state.index, 'sentence', state.sentences);
      // A title or heading above has no full stop, so it can seem part of the first sentence.
      const all = state.words.slice(start, end + 1), own = word => study.passage?.parts.some(p => p.page === word.page && word.item >= p.from && word.item <= p.to);
      return (all.some(own) ? all.filter(own) : all).map(w => w.text).join(' ').slice(0, 4000);
    },
    /** Faintly marks sentences that may need a second look. */
    async spots(passage, quotes) {
      const wanted = studySpots = [];
      for (const words of quotes) wanted.push(...await findInPassage(passage, words));
      if (studySpots === wanted && state.ready && !state.navigating) paint();
    },
    /** Shows where the words of a choice stand on the page; null takes that away. */
    async quote(passage, words) {
      const had = studyQuote, wanted = words && {};
      studyQuote = wanted;
      if (wanted) {
        const found = await findInPassage(passage, words, true);
        if (studyQuote !== wanted) return;
        studyQuote = found.length ? found : null;
      }
      if ((had || studyQuote) && state.ready && !state.navigating) paint();
    },
    questions: page => state.marks.filter(m => m.question && m.note).sort((a, b) => Math.abs(a.start.page - page) - Math.abs(b.start.page - page)).slice(0, 12).map(m => m.note),
  } });
// ---- The Claude app may read along, once switched on (claude.js)
const claude = createClaude({ ready: libraryReady, toast, download, settings,
  doc: {
    id: () => state.ready ? stateId(state.key).slice(0, 16) : null,
    title: () => $("fileName").textContent,
    pages: () => state.pages.length,
    place() {
      const place = { page: state.current + 1, marks: state.marks.length, unanswered: state.marks.filter(m => m.question && !m.answer).length };
      const open = ask.id && state.marks.find(m => m.id === ask.id);
      if (open) place.openQuestion = { id: open.id, label: markLabel(open), question: open.note || '' };
      if (!state.pages[state.current]?.wordIds.length) return { ...place, note: 'This page has no selectable text. Use see_page.' };
      const text = (from, to) => state.words.slice(Math.max(0, from), to).map(w => w.text).join(' ');
      const [start, end] = focusRange(state.index, 'sentence', state.sentences);
      return { ...place, before: text(start - 120, start), sentence: text(start, end + 1), after: text(end + 1, end + 121),
        ...state.mode === 'word' ? { word: state.words[state.index].text } : {} };
    },
    text: async i => (await pageIndex(i)).items.map(({ str, hasEOL }) => str + (hasEOL ? '\n' : '')).join(''),
    async picture(i) {
      const canvas = await drawPage(state.pdf, i + 1, 1500, undefined, 'print');
      const [, data] = canvas.toDataURL('image/jpeg', .85).split(',');
      canvas.width = canvas.height = 0;
      return { type: 'image/jpeg', data };
    },
    async search(query, most) {
      const { generation } = state, found = [];
      for (let page = 0; page < state.pages.length && found.length < most; page++) {
        const { items, index } = await pageIndex(page);
        if (generation !== state.generation) break;
        for (const range of findAll(index, query, most - found.length)) found.push({ page, ...snippet(items, index, range, 120) });
      }
      return found;
    },
    marks: () => sortedMarks().map(m => ({ id: m.id, kind: m.question ? 'question' : m.note ? 'note' : m.type, ...m.question || m.note ? { label: markLabel(m) } : {},
      page: m.start.page + 1, ...m.text ? { text: m.text } : {}, ...m.note ? { [m.question ? 'question' : 'note']: m.note } : {}, ...m.answer ? { answer: m.answer } : {} })),
    /** Adds to an answer; null when there is no such question. */
    answer(id, text) {
      const mark = state.marks.find(m => m.id === id && m.question);
      if (!mark) return null;
      if (ask.id === id) ask.flush();
      if ((mark.answer || '').length + text.length > 49000) throw Error('The answer would become too long for Margin.');
      if (ask.id === id) ask.append(id, { text });
      else editMark(mark, { answer: mark.answer ? `${mark.answer.trimEnd()}\n\n${text}` : text });
      return markLabel(mark);
    },
    /** Highlights words and attaches a note; null when the words are not on that page. */
    async note(i, quote, note) {
      const { generation } = state, { index } = await pageIndex(i), [hit] = findAll(index, quote, 1);
      if (!hit) return null;
      const parts = matchParts(index, hit), { words } = await pageWords(i, generation);
      if (generation !== state.generation) throw Error('The reader opened another PDF meanwhile.');
      const held = words.filter(w => parts.some(q => q.item === w.item && w.start < q.end && w.start + w.text.length > q.start));
      if (!held.length) return null;
      const at = word => ({ page: i, offset: word.offset });
      const mark = { id: newId(), type: 'highlight', color: state.color, start: at(held[0]), end: at(held.at(-1)), synced: false, note, text: held.map(w => w.text).join(' ').slice(0, 4000) };
      commit({ kind: 'add', mark, index: state.marks.length });
      return markLabel(mark);
    },
  } });
function undo(redo = false) {
  if (state.pending) {
    state.pending = null;
    paint();
    updatePosition();
    return;
  }
  let op = redo ? state.redo.pop() : state.history.pop();
  // After reopening there is no session history, but the newest mark can still be undone.
  if (!op && !redo && state.marks.length)
    op = { kind: 'add', mark: state.marks.at(-1), index: state.marks.length - 1 };
  if (!op) return;
  apply(op, !redo);
  (redo ? state.history : state.redo).push(op);
  marksChanged();
}
// ---- A small editor beside a mark
let menuMark = null;
function openMarkMenu(mark, box, focusNote = false) {
  if (menuMark && menuMark !== mark.id) closeMarkMenu();
  menuMark = mark.id;
  const menu = $("markMenu");
  menu.hidden = false;
  $("markNote").value = mark.note || '';
  $("markColors").hidden = mark.type === 'underline'; // Underlines are always blue.
  for (const b of $("markColors").children) b.classList.toggle('active', b.dataset.markColor === mark.color);
  const view = $("viewport").getBoundingClientRect();
  box ||= { left: view.left + 40, right: view.left + 40, top: view.top + 40, bottom: view.top + 40 };
  const below = box.bottom + 8 + menu.offsetHeight < innerHeight - 50;
  menu.style.left = `${Math.max(8, Math.min(innerWidth - menu.offsetWidth - 8, box.left))}px`;
  menu.style.top = `${Math.max(8, below ? box.bottom + 8 : box.top - menu.offsetHeight - 8)}px`;
  if (focusNote) $("markNote").focus();
}
$("questionToggle").onclick = () => {
  const mark = state.marks.find(m => m.id === menuMark);
  if (!mark) return;
  editMark(mark, { question: true, note: $("markNote").value.trim() || undefined });
  editAt(mark, true);
};
function commitNote() {
  const mark = state.marks.find(m => m.id === menuMark);
  if (mark) editMark(mark, { note: $("markNote").value.trim() || undefined });
}
function closeMarkMenu() {
  if (!menuMark) return;
  commitNote();
  menuMark = null;
  $("markMenu").hidden = true;
}
$("markNote").onchange = commitNote;
$("closeMarkMenu").onclick = () => { closeMarkMenu(); $("viewport").focus({ preventScroll: true }); };
$("removeMark").onclick = () => {
  const mark = state.marks.find(m => m.id === menuMark);
  menuMark = null;
  $("markMenu").hidden = true;
  if (mark) removeMark(mark);
  $("viewport").focus({ preventScroll: true });
};
$("markMenu").addEventListener('keydown', e => {
  if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) {
    e.preventDefault();
    e.stopPropagation();
    $("closeMarkMenu").click();
  }
});
for (const b of $("markColors").children) b.onclick = () => {
  const mark = state.marks.find(m => m.id === menuMark);
  if (!mark) return;
  editMark(mark, { color: b.dataset.markColor });
  for (const other of $("markColors").children) other.classList.toggle('active', other === b);
};
document.addEventListener('pointerdown', e => {
  if (menuMark && !e.target.closest('#markMenu, .note-flag')) closeMarkMenu();
});
$("viewport").addEventListener('scroll', () => { if (document.activeElement !== $("markNote")) closeMarkMenu(); }, { passive: true });
// ---- Sidebar tabs and the list of marks
function showTab(tab, open = true) {
  if (open && sidebarCollapsed) { sidebarCollapsed = false; syncSidebar(); }
  $("documentSidebar").dataset.tab = tab;
  for (const name of ['pages', 'marks', 'search']) {
    $(`${name}Panel`).hidden = name !== tab;
    $(`${name}Tab`).setAttribute('aria-selected', String(name === tab));
  }
  if (tab === 'marks') renderMarks();
  if (state.ready && !state.navigating) layoutPages();
  if (tab === 'pages') requestThumbnails();
}
for (const tab of document.querySelectorAll('.sidebar-tabs button')) tab.onclick = () => showTab(tab.dataset.tab);
// Choosing something from the drawer should reveal it.
function afterSidebarChoice() {
  if (!phone.matches || sidebarCollapsed) return;
  sidebarCollapsed = true;
  syncSidebar();
}
const sortedMarks = () => [...state.marks].sort((a, b) => comparePosition(a.start, b.start));
const pageLabel = mark => mark.start.page === mark.end.page ? `Page ${mark.start.page + 1}` : `Pages ${mark.start.page + 1}–${mark.end.page + 1}`;
const filters = {
  all: () => true,
  notes: mark => Boolean(mark.note) && !mark.question,
  questions: mark => Boolean(mark.question),
  open: mark => mark.question && !mark.answered,
};
let filter = 'all';
for (const b of $("markFilters").children) b.onclick = () => { filter = b.dataset.filter; renderMarks(); };
function renderMarks() {
  $("marksTab").textContent = state.marks.length ? `Review ${state.marks.length}` : 'Review';
  $("exportButton").hidden = $("markFilters").hidden = !state.marks.length;
  for (const b of $("markFilters").children) {
    b.setAttribute('aria-pressed', String(b.dataset.filter === filter));
    b.querySelector('span').textContent = state.marks.filter(filters[b.dataset.filter]).length;
  }
  const listed = sortedMarks().filter(filters[filter]);
  $("marksEmpty").hidden = listed.length > 0;
  $("marksEmpty").textContent = !state.marks.length
    ? `Highlights, notes and questions are listed here. Press ${shortcuts.text('note') || '✎'} at the start and end of what you want to note${shortcuts.text('question') ? `, or ${shortcuts.text('question')} to ask a question about it` : ''}.`
    : filter === 'open' && state.marks.some(m => m.question) ? 'Every question is answered.' : 'Nothing here yet.';
  if ($("marksPanel").hidden) return;
  $("markList").replaceChildren(...listed.map(mark => {
    const item = document.createElement('li'), button = document.createElement('button');
    button.className = 'mark-entry';
    button.dataset.entry = mark.id;
    button.style.setProperty('--entry-color', mark.question ? QUESTION_INK : mark.type === 'underline' ? '#2265c8' : palette[mark.color]);
    const where = document.createElement('small');
    where.textContent = `${mark.question || mark.note ? `${markLabel(mark)} · ` : ''}${pageLabel(mark)} · ${mark.question ? (mark.answered ? 'Answered question' : 'Question')
      : mark.note ? 'Note' : mark.type === 'underline' ? 'Underline' : 'Highlight'}`;
    const excerpt = document.createElement('span');
    excerpt.className = 'excerpt';
    excerpt.textContent = mark.text || 'Open the page to see this text';
    button.append(where, excerpt);
    if (mark.note) { const note = document.createElement('em'); note.textContent = mark.note; button.append(note); }
    const count = mark.images?.length || 0;
    if (mark.answer || count) {
      const answer = document.createElement('span');
      answer.className = 'entry-answer';
      answer.textContent = [mark.answer && plainText(mark.answer), count && `${count} ${count === 1 ? 'image' : 'images'}`].filter(Boolean).join(' · ');
      button.append(answer);
    }
    button.classList.toggle('answered', Boolean(mark.answered));
    button.onclick = async () => {
      afterSidebarChoice();
      if (await goTo(mark.start)) editAt(mark);
    };
    const remove = document.createElement('button');
    remove.className = 'icon-button remove-entry';
    remove.textContent = '×';
    remove.setAttribute('aria-label', `Remove ${mark.type} on ${pageLabel(mark).toLowerCase()}`);
    remove.onclick = () => removeMark(mark);
    item.append(button, remove);
    if (mark.question) {
      const label = document.createElement('label'), box = document.createElement('input');
      label.className = 'answer-check';
      box.type = 'checkbox';
      box.checked = Boolean(mark.answered);
      box.onchange = () => editMark(mark, { answered: box.checked || undefined });
      label.append(box, 'Answered');
      item.append(label);
    }
    return item;
  }));
}
function fillMarkTexts() {
  let filled = false;
  for (const mark of state.marks) if (!mark.text) filled = Boolean(mark.text = loadedText(mark)) || filled;
  if (filled) renderMarks();
}
async function goTo(position) {
  if (!state.ready || state.navigating) return false;
  const generation = state.generation;
  await navigatePage(position.page, { position, instant: true });
  return generation === state.generation && state.current === position.page;
}
// ---- Search
const search = { query: '', hits: [], active: -1, token: 0, done: true };
async function pageIndex(i) {
  const p = state.pages[i];
  if (p.search) return p.search;
  const generation = state.generation;
  const pdfPage = await state.pdf.getPage(i + 1);
  const text = await pdfPage.getTextContent();
  const items = text.items.filter(item => typeof item.str === 'string').map(({ str, hasEOL }) => ({ str, hasEOL }));
  if (!p.shell && !p.thumbTask && generation === state.generation) pdfPage.cleanup();
  return p.search = { items, index: buildIndex(items) };
}
function resetSearch() {
  search.token++;
  Object.assign(search, { query: '', hits: [], active: -1, done: true });
  $("searchInput").value = '';
  renderResults();
}
async function runSearch(query) {
  const token = ++search.token, generation = state.generation;
  Object.assign(search, { query: normalizeQuery(query), hits: [], active: -1, done: false });
  if (!search.query || !state.ready) { search.done = true; renderResults(); paint(); return; }
  let drawn = 0;
  for (let i = 0; i < state.pages.length; i++) {
    let page;
    try { page = await pageIndex(i); }
    catch { if (generation !== state.generation) return; continue; } // One unreadable page must not stop the rest.
    if (token !== search.token || generation !== state.generation) return;
    for (const range of findAll(page.index, search.query)) search.hits.push({ page: i, range, ...snippet(page.items, page.index, range) });
    if (performance.now() - drawn > 150) {
      drawn = performance.now();
      renderResults(i + 1);
      await new Promise(resolve => setTimeout(resolve));
      if (token !== search.token || generation !== state.generation) return;
    }
  }
  search.done = true;
  renderResults();
  paint();
}
const SHOWN_RESULTS = 300;
function renderResults(scanned = 0) {
  const { hits, query, done } = search;
  const count = `${hits.length} ${hits.length === 1 ? 'match' : 'matches'}`;
  $("searchStatus").textContent = !query ? 'Searches the text of every page.'
    : !done ? `${count} · searching page ${scanned} of ${state.pages.length}…`
    : !hits.length ? 'No matches. Scanned pages have no searchable text.'
    : (search.active >= 0 ? `Match ${search.active + 1} of ${hits.length}` : count)
      + (hits.length > SHOWN_RESULTS ? ` · first ${SHOWN_RESULTS} listed` : '');
  $("searchPrevious").disabled = $("searchNext").disabled = !hits.length;
  const list = $("searchResults");
  if (!hits.length) list.replaceChildren();
  // Results only ever grow while one query runs, so append instead of rebuilding.
  if (list.dataset.token !== String(search.token)) { list.replaceChildren(); list.dataset.token = search.token; }
  for (let i = list.children.length; i < Math.min(hits.length, SHOWN_RESULTS); i++) {
    const hit = hits[i], item = document.createElement('li'), button = document.createElement('button');
    button.className = 'search-result';
    const where = document.createElement('small'), match = document.createElement('mark');
    where.textContent = `Page ${hit.page + 1}`;
    match.textContent = hit.match;
    button.append(where, hit.before, match, hit.after);
    button.onclick = () => { afterSidebarChoice(); void goToHit(i); };
    item.append(button);
    list.append(item);
  }
  for (const [i, item] of [...list.children].entries()) item.firstChild.classList.toggle('active', i === search.active);
}
async function goToHit(i) {
  const { hits, token } = search;
  if (!hits.length || state.navigating) return;
  search.active = (i + hits.length) % hits.length;
  const hit = hits[search.active];
  renderResults();
  $("searchResults").children[search.active]?.scrollIntoView({ block: 'nearest' });
  if (state.current !== hit.page) await navigatePage(hit.page, { instant: true, keepFocus: true });
  if (token !== search.token || state.current !== hit.page) return;
  const p = state.pages[hit.page], [part] = matchParts(p.search.index, hit.range);
  const id = p.wordIds.find(id => { const w = state.words[id];
    return w.item > part.item || w.item === part.item && w.start + w.text.length > part.start; });
  if (id !== undefined) setIndex(id); else paint();
}
function stepHit(direction) {
  if (search.active < 0) {
    const first = search.hits.findIndex(hit => hit.page >= state.current);
    return goToHit(first < 0 ? 0 : first);
  }
  return goToHit(search.active + direction);
}
// Matches are drawn from the text layer itself, so they are exact even inside words.
function paintHits() {
  if (!search.query) return;
  for (const p of state.pages) {
    if (!p.loaded || !p.search || !p.textLayer) continue;
    const bounds = p.inner.getBoundingClientRect();
    search.hits.forEach((hit, i) => {
      if (hit.page !== p.number - 1) return;
      for (const part of matchParts(p.search.index, hit.range)) {
        const node = p.textLayer.textDivs[part.item]?.firstChild;
        if (node?.nodeType !== Node.TEXT_NODE) continue;
        const range = document.createRange();
        range.setStart(node, Math.min(part.start, node.length));
        range.setEnd(node, Math.min(part.end, node.length));
        for (const r of range.getClientRects()) {
          const mark = document.createElement('div');
          mark.className = `mark search${i === search.active ? ' active' : ''}`;
          Object.assign(mark.style, { left: `${(r.left - bounds.left) / bounds.width * 100}%`, top: `${(r.top - bounds.top) / bounds.height * 100}%`,
            width: `${r.width / bounds.width * 100}%`, height: `${r.height / bounds.height * 100}%` });
          p.marks.append(mark);
        }
      }
    });
  }
}
function openSearch() {
  showTab('search');
  $("searchInput").focus();
  $("searchInput").select();
}
let searchTimer;
$("searchButton").onclick = openSearch;
$("searchInput").oninput = e => { clearTimeout(searchTimer); searchTimer = setTimeout(() => void runSearch(e.target.value), 180); };
$("searchInput").onkeydown = async e => {
  if (e.key === 'Enter') {
    e.preventDefault();
    if (normalizeQuery(e.target.value) !== search.query) { clearTimeout(searchTimer); await runSearch(e.target.value); }
    void stepHit(e.shiftKey ? -1 : 1);
  } else if (e.key === 'Escape') {
    e.preventDefault();
    resetSearch();
    paint();
    if (phone.matches) afterSidebarChoice(); else showTab('pages', false);
    $("viewport").focus({ preventScroll: true });
  }
};
$("searchPrevious").onclick = () => void stepHit(-1);
$("searchNext").onclick = () => void stepHit(1);
// ---- Saving marks into the PDF, and exporting them as text
/** Words of any page, laid out off screen when the page is not in memory. */
async function pageWords(i, generation) {
  const p = state.pages[i];
  if (p.loaded) { await p.fitted; return p; }
  const pdfPage = await state.pdf.getPage(i + 1);
  const viewport = pdfPage.getViewport({ scale: 1.35 });
  const host = document.createElement('div'), inner = document.createElement('div'), layer = document.createElement('div');
  host.className = 'offscreen-page';
  inner.className = 'page-inner';
  layer.className = 'textLayer';
  Object.assign(inner.style, { width: `${viewport.width}px`, height: `${viewport.height}px` });
  inner.style.setProperty('--scale-factor', viewport.scale);
  inner.style.setProperty('--total-scale-factor', viewport.scale);
  inner.append(layer);
  host.append(inner);
  document.body.append(host);
  try {
    const source = await pdfPage.getTextContent();
    const textLayer = new pdfjs.TextLayer({ textContentSource: source, container: layer, viewport });
    await textLayer.render();
    if (generation !== state.generation) throw Error('Another document was opened.');
    const copy = { number: i + 1, viewport, inner, width: viewport.width, height: viewport.height, words: [] };
    extractWords(copy, textLayer, source);
    state.counts[i] = copy.words.length;
    await fitWords(copy, pdfPage, source).catch(() => {});
    return copy;
  } finally {
    host.remove();
    if (!p.shell && !p.thumbTask) pdfPage.cleanup();
  }
}
const geometry = new WeakMap();
async function resolveMarks(generation) {
  // Marks from the first storage format count words from the start of the document.
  if (state.legacy?.marks.length) {
    for (let i = 0; i < state.pages.length && state.legacy?.marks.length; i++) {
      if (state.counts[i] === undefined) await pageWords(i, generation);
      migrateLegacy();
    }
  }
  const pages = new Map(), resolved = [];
  for (const mark of state.marks) {
    // A mark's place never changes, so repeated saves need not lay pages out again.
    const place = JSON.stringify([mark.type, mark.start, mark.end]), known = geometry.get(mark);
    if (known?.place === place && mark.text) { resolved.push({ mark, areas: known.areas }); continue; }
    if (mark.pageQuestion) {
      // A scan has no word geometry. Anchor its PDF comment in the upper corner.
      const page = mark.start.page;
      const pdfPage = await state.pdf.getPage(page + 1);
      if (generation !== state.generation) throw Error('Document changed');
      const view = pdfPage.getViewport({ scale: 1 });
      const point = (x, y) => view.convertToPdfPoint(x, y);
      const size = Math.min(10, view.width / 4, view.height / 4);
      const quad = [point(0, 0), point(size, 0), point(0, size), point(size, size)];
      resolved.push({ mark, areas: [{ page, quads: [quad] }] });
      continue;
    }
    const words = [], sizes = {};
    for (let i = mark.start.page; i <= mark.end.page; i++) {
      if (!pages.has(i)) pages.set(i, await pageWords(i, generation));
      const p = pages.get(i);
      sizes[i] = p;
      words.push(...p.words.filter(w => comparePosition(positionOf(w), mark.start) >= 0 && comparePosition(positionOf(w), mark.end) <= 0));
    }
    mark.text ||= words.map(w => w.text).join(' ').slice(0, 4000) || undefined;
    const rects = highlightRects(words, 0, words.length - 1, sizes);
    const areas = [];
    for (const r of rects) {
      let area = areas.find(a => a.page === r.page);
      if (!area) areas.push(area = { page: r.page, quads: [] });
      const p = sizes[r.page], point = (x, y) => p.viewport.convertToPdfPoint(x * p.width, y * p.height);
      area.quads.push([point(r.x, r.y), point(r.x + r.w, r.y), point(r.x, r.y + r.h), point(r.x + r.w, r.y + r.h)]);
    }
    geometry.set(mark, { place, areas });
    resolved.push({ mark, areas });
  }
  return resolved;
}
function download(blob, name) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}
const homeTitle = document.title;
/** Names the open PDF in the toolbar and in the browser tab. */
function showName(name) {
  $("fileName").textContent = name;
  document.title = `${baseName() || name} – Margin`;
}
const baseName = () => $("fileName").textContent.replace(/\.pdf$/i, '');
// ---- Autosave: changes go back into the same file, a moment after they are made
let autoSave = true, outage = false, retryTimer, autoTimer, autoSince = 0, saveCost = 400;
try { autoSave = localStorage.getItem('margin:auto-save') !== 'off'; } catch {}
$("autoSave").checked = autoSave;
$("autoSave").onchange = e => {
  autoSave = e.target.checked;
  try { localStorage.setItem('margin:auto-save', autoSave ? 'on' : 'off'); } catch {}
  scheduleAutosave();
};
const canAutosave = () => Boolean(autoSave && (state.target || state.handle && state.writable) && state.ready
  && !state.signed && !state.locked && !state.saveProblem);
/** A website may only ask to change a file right after the reader does something, and
 * the first mark is when it matters. Refusing is remembered until Save is pressed. */
function askToWrite() {
  const { handle } = state, generation = state.generation;
  if (!handle || state.target || state.writable || state.askedToWrite || !autoSave || state.signed || state.locked) return;
  state.askedToWrite = true;
  handle.queryPermission({ mode: 'readwrite' })
    .then(now => now === 'granted' ? now : handle.requestPermission({ mode: 'readwrite' }))
    .then(answer => {
      if (generation !== state.generation) return;
      state.writable = answer === 'granted';
      showFileInfo();
      if (state.writable) scheduleAutosave();
      else toast('Your marks are kept in this browser. Press Save to put them in the PDF.');
    }).catch(() => { if (generation === state.generation) state.askedToWrite = false; }); // Asked at a bad moment; ask again next time.
}
let askedToPersist = false;
function scheduleAutosave() {
  // Marks with no file to live in yet depend on this browser; ask it not to clear them.
  if (state.dirty && !state.target && !askedToPersist) {
    askedToPersist = true;
    void navigator.storage?.persist?.().catch(() => {});
  }
  if (!state.dirty || !canAutosave()) { clearTimeout(autoTimer); return; }
  autoSince ||= performance.now();
  clearTimeout(autoTimer);
  // Wait for a pause, but not forever; large files that save slowly are saved less often.
  const pause = Math.max(1200, Math.min(20000, saveCost * 4));
  const wait = Math.max(100, Math.min(pause, autoSince + Math.max(10000, pause * 2) - performance.now()));
  autoTimer = setTimeout(() => {
    if (state.saving || state.navigating || drag) { scheduleAutosave(); return; }
    void saveToPDF(true);
  }, wait);
}
/** Where a save should go. Asks the user only when they pressed Save. */
async function chooseTarget() {
  const copyName = `${baseName().replace(/ \(marked\)$/, '')} (marked).pdf`;
  let notice = '';
  if (state.signed && (state.target || state.handle)) notice = 'This PDF is digitally signed, so the original was left alone. ';
  else if (state.target) return { disk: state.target, name: $("fileName").textContent, notice };
  else if (state.handle) {
    const handle = state.handle;
    const allowed = await handle.queryPermission({ mode: 'readwrite' }) === 'granted'
      || await handle.requestPermission({ mode: 'readwrite' }) === 'granted';
    const disk = allowed ? await handle.getFile().catch(() => null) : null;
    if (disk) {
      state.writable = true;
      return { handle, name: handle.name, notice };
    }
    notice = !allowed ? 'Without permission to change the original, Margin saved a copy. '
      : 'The original has moved, so Margin saved a copy. ';
  }
  if (library?.picker) {
    const chosen = await library.saveAs(copyName);
    return chosen.cancelled ? null : { disk: { id: chosen.id, etag: '*', location: chosen.location }, name: chosen.name, notice };
  }
  if (window.showSaveFilePicker) {
    try {
      const handle = await window.showSaveFilePicker({ suggestedName: copyName,
        types: [{ description: 'PDF document', accept: { 'application/pdf': ['.pdf'] } }] });
      return { handle, name: handle.name, notice };
    } catch (error) { if (error.name === 'AbortError') return null; } // Otherwise no picker right now: download.
  }
  return { name: copyName, notice };
}
async function saveToPDF(automatic = false) {
  if (!state.ready || state.saving) return;
  if (!automatic) { closeMarkMenu(); ask.flush(); state.saveProblem = null; }
  clearTimeout(autoTimer);
  clearTimeout(retryTimer);
  autoSince = 0;
  const generation = state.generation, started = performance.now();
  state.saving = true;
  updateControls();
  try {
    if (state.locked) throw Error('encrypted');
    // Ask first: browser pickers and permission prompts only work right after the click.
    const target = !automatic ? await chooseTarget()
      : state.target ? { disk: state.target, notice: '' } : { handle: state.handle, name: state.handle.name, notice: '' };
    if (!target || generation !== state.generation) return;
    let { notice } = target;
    if (target.disk) await library.ping(); // Workers load from the same server, so find out now.
    if (generation !== state.generation) return;
    const resolved = await resolveMarks(generation);
    const snapshot = JSON.stringify(state.marks);
    const saveId = newId() + newId().slice(0, 8);
    const records = resolved.filter(r => r.areas.length).map(({ mark: { synced, ...record }, areas }, order) => ({
      record: { ...record, order }, areas, color: record.type === 'underline' ? '#2265c8' : record.question ? QUESTION_FILL : palette[record.color] }));
    let missing = 0;
    for (const entry of records) {
      entry.images = [];
      for (const picture of entry.record.images || []) {
        const blob = await images.get(picture.id);
        if (blob) entry.images.push({ id: picture.id, type: picture.type, bytes: new Uint8Array(await blob.arrayBuffer()) });
        else missing++;
      }
    }
    if (missing && automatic) throw Error('an answer image is missing; press Save to write the rest');
    if (missing) notice += `${missing} ${missing === 1 ? 'image is' : 'images are'} no longer available and could not be included. `;
    const fingerprint = state.pdf.fingerprints[0], pageCount = state.pages.length;
    const { bytes } = await marksJob('embed', { bytes: await state.pdf.getData(), marks: records, options: { saveId, fingerprint } });
    // Never hand over a file that has not been read back successfully.
    const check = pdfjs.getDocument({ ...documentOptions(), data: bytes.slice() });
    try {
      const copy = await check.promise;
      if (copy.numPages !== pageCount || copy.fingerprints[0] !== fingerprint) throw Error('the result did not match the original');
      await copy.getPage(pageCount);
    } finally { await check.destroy(); }
    if (generation !== state.generation) return;
    let { name } = target, written = null;
    if (target.disk) written = await library.write(target.disk.id, bytes, target.disk.etag);
    else if (target.handle) {
      const now = target.handle === state.handle && await target.handle.getFile();
      if (now && (now.size !== state.stamp.size || now.lastModified !== state.stamp.lastModified))
        throw Object.assign(Error('changed on disk'), { status: 412 });
      const writable = await target.handle.createWritable(); // Replaces the file only on close().
      try { await writable.write(bytes); await writable.close(); }
      catch (error) { await writable.abort?.().catch(() => {}); throw error; }
    } else download(new Blob([bytes], { type: 'application/pdf' }), name);
    if (generation !== state.generation) return;
    state.base = saveId;
    // A downloaded copy is not the open file, whose marks must still be kept here.
    state.inFile = Boolean(written || target.handle);
    if (JSON.stringify(state.marks) === snapshot) {
      state.dirty = false;
      for (const mark of state.marks) mark.synced = true;
    }
    if (written) {
      const moved = state.target?.id !== written.id;
      state.target = { id: written.id, etag: written.etag, location: written.location };
      showName(name = written.name);
      showFileInfo();
      if (moved) recentFiles.remember({ name, size: -1 }, { onDisk: true, id: state.recentId }).catch(() => {});
    } else if (target.handle) {
      const file = await target.handle.getFile();
      state.handle = target.handle;
      state.writable = true;
      state.stamp = { size: file.size, lastModified: file.lastModified };
      showName(name);
      showFileInfo();
      recentFiles.remember(file, { handle: target.handle, id: state.recentId }).catch(() => {});
    }
    outage = false;
    saveCost = performance.now() - started;
    save();
    if (automatic) return;
    renderMarks();
    toast(`${notice}Saved ${records.length} ${records.length === 1 ? 'mark' : 'marks'} in ${name}. You can still undo or remove them here.`);
  } catch (error) {
    if (generation !== state.generation) return;
    if (error.status === 412 && (state.target || state.handle)) {
      // Another app saved this file. Take its version, then put our unsaved marks back on top.
      toast('This PDF changed on disk, so Margin reopened it and kept your unsaved marks.');
      save();
      state.saving = false;
      if (state.target) void openFromDisk(state.target.id);
      else void reopenHandle(state.handle, state.recentId);
      return;
    }
    if (error.status === 0) {
      // The server stopped. Keep trying quietly; everything is in the browser meanwhile.
      if (!outage) toast('Margin’s local server is not running. Your changes are kept here and will be saved when it is back.');
      outage = true;
      retryTimer = setTimeout(() => { if (generation === state.generation) void saveToPDF(true); }, 4000);
      return;
    }
    state.saveProblem = error.message;
    if (error.name === 'NotAllowedError') { state.writable = false; state.askedToWrite = true; }
    const kept = library ? `Your marks are kept in ${library.folder}` : 'Your marks are still kept in this browser';
    toast(/encrypt/i.test(error.message)
      ? `Password-protected PDFs cannot be rewritten. ${kept}, and can be exported.`
      : `The PDF was not saved: ${error.message}. ${kept}.`);
  } finally {
    state.saving = false;
    if (generation === state.generation) { updateControls(); if (!outage) scheduleAutosave(); }
  }
}
async function reopenHandle(handle, id) {
  try { await openPDF(await handle.getFile(), { handle, id }); }
  catch { toast('The PDF could not be read again. Your marks are kept in this browser.'); }
}
function showFileInfo() {
  const count = `${state.pages.length} ${state.pages.length === 1 ? 'page' : 'pages'}`;
  $("fileInfo").textContent = !state.target && !(state.handle && state.writable) ? `${count} · saved locally`
    : state.signed || state.locked ? `${count} · protected file, marks kept beside it` : `${count} · saves to this file`;
  $("fileInfo").title = $("fileName").title = state.target?.location || '';
  desktop.report(state.target?.id ?? '');
}
async function openFromDisk(id) {
  try {
    const { file, target } = await library.read(id);
    await openPDF(file, { target });
  } catch (error) { toast(`This PDF could not be opened: ${error.message}.`); }
}
async function exportNotes() {
  ask.flush();
  const generation = state.generation;
  try {
    await resolveMarks(generation);
    const marks = sortedMarks(), pictures = marks.some(m => m.images?.length);
    // Markdown cannot carry pictures, so notes with images become one self-contained page.
    const escape = text => text.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
    const lines = [], add = (markdown, html) => lines.push(pictures ? html() : `${markdown()}\n`);
    const block = (tag, text, label = '') => `<${tag}>${label}${escape(text).replace(/\n/g, '<br>')}</${tag}>`;
    add(() => `# ${baseName()}`, () => block('h1', baseName()));
    let page = -1;
    for (const mark of marks) {
      const answer = mark.answer?.replace(/!\[([^\]\n]*)\]\(margin:[^)\n]*\)/g, pictures ? '[$1]' : '').trim(); // Pictures follow the answer.
      if (mark.start.page !== page) { page = mark.start.page; add(() => `## Page ${page + 1}`, () => block('h2', `Page ${page + 1}`)); }
      add(() => `> ${mark.text || '(no text)'}`, () => block('blockquote', mark.text || '(no text)'));
      const title = `Question${mark.answered ? ' (answered)' : ''}:`;
      if (mark.question) add(() => `**${title}** ${mark.note || ''}`, () => block('p', mark.note || '', `<strong>${title}</strong> `));
      else if (mark.note) add(() => mark.note, () => block('p', mark.note));
      if (answer) add(() => `**Answer:**${/\n/.test(answer) ? '\n\n' : ' '}${answer}`, () => block('p', answer, '<strong>Answer:</strong> '));
      for (const picture of mark.images || []) {
        const blob = await images.get(picture.id);
        if (!blob) continue;
        const data = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(blob); });
        lines.push(`<p><img src="${data}" alt="${escape(picture.name)}"></p>`);
      }
    }
    if (generation !== state.generation) return;
    if (pictures) download(new Blob([`<!doctype html><meta charset="utf-8"><title>${escape(baseName())} – notes</title><style>body{font:16px/1.6 system-ui,sans-serif;max-width:760px;margin:40px auto;padding:0 20px;color:#253d37}blockquote{border-left:4px solid #c5aaf2;margin:24px 0 8px;padding:2px 14px;color:#577264}img{max-width:100%}</style>${lines.join('\n')}`], { type: 'text/html' }), `${baseName()} – notes.html`);
    else download(new Blob([lines.join('\n')], { type: 'text/markdown' }), `${baseName()} – notes.md`);
  } catch (error) { if (generation === state.generation) toast(`Notes could not be exported: ${error.message}`); }
}
$("saveButton").onclick = () => void saveToPDF();
$("exportButton").onclick = () => void exportNotes();
$("noteButton").onclick = () => writeHere('note');
const MAX_PIXELS = 48e6; // Largest bitmap for a page being read (about 192 MB).
const SMOOTH_PIXELS = 12e6; // Budget for oversampling 1x displays.
const NEIGHBOR_PIXELS = 3e6; // Four hidden pages together use at most 48 MB of bitmap data.
function rasterRatio(p) {
  const dpr = devicePixelRatio || 1;
  const area = p.width * p.height * p.scale ** 2;
  // A bent page samples between pixels, so ordinary displays get a doubled raster when
  // it is affordable. Only whole multiples: anything between would soften resting text.
  const doubled = dpr * Math.ceil(2 / dpr);
  const density = area * doubled ** 2 <= SMOOTH_PIXELS ? Math.max(dpr, doubled) : dpr;
  const budget = p.shell.classList.contains('visible-page') || p.turning ? MAX_PIXELS : NEIGHBOR_PIXELS;
  return Math.min(p.scale * density, 16384 / Math.max(p.width, p.height), Math.sqrt(budget / (p.width * p.height)));
}
/** Rasterize into a detached canvas and swap it in only when complete. The
 * previous image stays on screen meanwhile, so zooming, resizing or a failed
 * render can never leave the reader looking at an empty page. */
function renderCanvas(p, generation) {
  if (generation !== state.generation || !p.shell) return Promise.resolve();
  const ratio = rasterRatio(p);
  const matches = value => Math.abs(value / ratio - 1) < .005;
  if (p.job && matches(p.job.ratio)) return p.job.promise;
  p.job?.task?.cancel();
  p.job = null;
  if (p.rendered && matches(p.wanted)) return Promise.resolve();
  const job = { ratio, task: null };
  p.job = job;
  job.promise = (async () => {
    let attempt = ratio;
    for (;;) {
      const canvas = document.createElement('canvas');
      canvas.setAttribute('aria-hidden', 'true');
      canvas.width = Math.max(1, Math.round(p.width * attempt));
      canvas.height = Math.max(1, Math.round(p.height * attempt));
      try {
        const canvasContext = canvas.getContext('2d');
        if (!canvasContext) throw Error('the browser is out of drawing memory');
        job.task = p.pdfPage.render({ canvasContext, viewport: p.viewport,
          transform: [attempt, 0, 0, attempt, 0, 0] });
        await job.task.promise;
        if (p.job !== job) { canvas.width = canvas.height = 0; return; }
        // An integer-sized box scaled by the inverse density maps bitmap pixels straight
        // onto device pixels. Fractional CSS sizes would be snapped, blurring the text.
        canvas.style.width = `${canvas.width}px`;
        canvas.style.height = `${canvas.height}px`;
        canvas.style.transform = `scale(${1 / attempt})`;
        const old = p.canvas;
        old.replaceWith(canvas);
        old.width = old.height = 0;
        Object.assign(p, { canvas, rendered: true, quality: attempt, wanted: ratio });
        p.shell.dataset.rendered = 'true';
        return;
      } catch (error) {
        canvas.width = canvas.height = 0;
        if (p.job !== job || error.name === 'RenderingCancelledException') return;
        // Usually memory pressure: a softer page is far better than a blank one.
        if (attempt > ratio / 5) { attempt /= 2; continue; }
        toast(`Page ${p.number} could not render: ${error.message}`);
        return;
      }
    }
  })().finally(() => { if (p.job === job) p.job = null; });
  return job.promise;
}
// Sharpen after layout settles: what is on screen first, then its neighbors.
let refineTimer, refineToken = 0;
function scheduleRefine() {
  clearTimeout(refineTimer);
  const token = ++refineToken;
  refineTimer = setTimeout(async () => {
    const generation = state.generation;
    // Badges are sized and placed for the scale they are seen at.
    if (state.ready && !state.navigating && state.marks.some(m => m.question || m.note)) paint();
    const order = state.pages.filter(p => p.shell && p.rendered)
      .sort((a, b) => Math.abs(a.number - 1 - state.current) - Math.abs(b.number - 1 - state.current));
    const seen = p => p.shell?.classList.contains('visible-page');
    for (const p of [...order.filter(seen), ...order.filter(p => !seen(p))]) {
      if (token !== refineToken || generation !== state.generation || state.navigating) return;
      if (p.shell) await renderCanvas(p, generation);
    }
  }, 80);
}
function extractWords(p, textLayer, content) {
  const items = content.items.filter((item) => typeof item.str === "string");
  const parent = p.inner.getBoundingClientRect();
  for (const [itemIndex, span] of textLayer.textDivs.entries()) {
    const tx = pdfjs.Util.transform(
      p.viewport.transform,
      items[itemIndex].transform,
    );
    const baseline = tx[5] / p.height,
      em = Math.hypot(tx[2], tx[3]) / p.height;
    const horizontal = Math.abs(tx[1]) < Math.hypot(tx[0], tx[1]) * 0.05;
    const node = span.firstChild;
    if (!node || node.nodeType !== Node.TEXT_NODE) continue;
    for (const match of node.textContent.matchAll(/\S+/gu)) {
      const range = document.createRange();
      range.setStart(node, match.index);
      range.setEnd(node, match.index + match[0].length);
      const rects = [...range.getClientRects()]
        .filter((r) => r.width > 0.1 && r.height > 0.1)
        .map((r) => ({
          x: (r.left - parent.left) / parent.width,
          y: (r.top - parent.top) / parent.height,
          w: r.width / parent.width,
          h: r.height / parent.height,
        }));
      if (rects.length) {
        const id = p.words.length;
        p.words.push({
          offset: id,
          text: match[0],
          page: p.number - 1,
          rects,
          span,
          baseline,
          em,
          horizontal,
          item: itemIndex,
          start: match.index,
        });

      }
    }
  }
}
const glyphWidths = new WeakMap(); // Per open PDF: the widths seen so far, by font.
/** Moves words to where the PDF's own font puts them. */
async function fitWords(p, pdfPage, content) {
  const { pdf } = state, items = content.items.filter(item => typeof item.str === 'string');
  if (!glyphWidths.has(pdf)) glyphWidths.set(pdf, new Map());
  const fonts = glyphWidths.get(pdf), runs = new Map();
  for (const word of p.words) if (word.horizontal && word.rects.length === 1) {
    if (!runs.has(word.item)) runs.set(word.item, []);
    runs.get(word.item).push(word);
  }
  const waiting = [];
  function fit([id, words]) {
    const { str, transform, width, fontName, dir } = items[id];
    const [a, b,,, x] = pdfjs.Util.transform(p.viewport.transform, transform);
    if (dir !== 'ltr' || a <= 0) return true;
    const length = width * p.viewport.scale, stops = charStops(str, fonts.get(fontName), length / Math.hypot(a, b));
    if (!stops) return false;
    for (const { start, text, rects: [r] } of words) {
      r.x = (x + stops[start] * length) / p.width;
      r.w = (stops[start + text.length] - stops[start]) * length / p.width;
    }
    return true;
  }
  for (const run of runs) if (!fit(run)) waiting.push(run);
  // Fonts come back on page after page, so most pages need not be read again for this.
  if (waiting.length) {
    collectWidths(await pdfPage.getOperatorList(), pdfjs.OPS, fonts);
    waiting.forEach(fit);
  }
}
function hitWord(p, event) {
  const bounds = p.inner.getBoundingClientRect(),
    x = (event.clientX - bounds.left) / bounds.width,
    y = (event.clientY - bounds.top) / bounds.height;
  const targetSpan = event.target.closest(".textLayer span");
  const candidates = targetSpan
    ? p.wordIds.filter((id) => state.words[id].span === targetSpan)
    : p.wordIds;
  let best = -1,
    distance = Infinity;
  for (const id of candidates)
    for (const r of state.words[id].rects) {
      const dx = Math.max(r.x - x, 0, x - r.x - r.w),
        dy = Math.max(r.y - y, 0, y - r.y - r.h);
      if (dy > 0.009 || dx > 0.015) continue;
      const d = dx * dx + dy * dy;
      if (d < distance) {
        best = id;
        distance = d;
      }
    }
  return best;
}
async function askPassword(updatePassword, reason, generation) {
  const dialog = $("passwordDialog");
  $("passwordTitle").textContent =
    reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD
      ? "Incorrect password. Try again."
      : "Enter the PDF password";
  $("passwordInput").value = "";
  dialog.returnValue = "";
  dialog.showModal();
  $("passwordInput").focus();
  dialog.addEventListener(
    "close",
    () => {
      if (generation !== state.generation) return;
      if (dialog.returnValue === "open")
        updatePassword($("passwordInput").value);
      else {
        void state.task?.destroy();
        toast("Opening the protected PDF was cancelled.");
      }
    },
    { once: true },
  );
}
const book = createBookTurn($("pages"), () => matchMedia('(prefers-reduced-motion: reduce)').matches);
function rebuildWords() {
  const selected = positionOf(state.words[state.index]);
  state.words = [];
  for (const p of state.pages) {
    p.wordIds = [];
    for (const w of p.words) {
      p.wordIds.push(state.words.length);
      state.words.push(w);
    }
  }
  // Segment separately across cache gaps so unrelated pages never form a sentence.
  state.sentences = [];
  let start = 0;
  for (let i = 1; i <= state.words.length; i++) {
    if (i === state.words.length || state.words[i].page > state.words[i - 1].page + 1) {
      state.sentences.push(...sentenceRanges(state.words.slice(start, i)).map(([a, b]) => [a + start, b + start]));
      start = i;
    }
  }
  const index = selected ? state.words.findIndex(w => w.page === selected.page && w.offset === selected.offset) : -1;
  state.index = index >= 0 ? index : (state.pages[state.current]?.wordIds[0] ?? 0);
}
function applyRestoredPosition() {
  const pos = state.restorePosition;
  if (!pos || state.userMoved) return;
  const p = state.pages[pos.page];
  if (!p?.loaded) return;
  state.current = pos.page;
  state.index = p.wordIds[Math.min(pos.offset, p.wordIds.length - 1)] ?? 0;
  state.restorePosition = null;
  state.desired = new Set(cacheWindow(state.current));
  showCurrent();
}
function showCurrent() {
  for (const direction of [-1, 1]) {
    let edge = $("pages").querySelector(`[data-turn-direction="${direction}"]`);
    if (!edge) {
      edge = document.createElement('div');
      edge.className = `page-turn-edge ${direction < 0 ? 'previous' : 'next'}`;
      edge.dataset.turnDirection = direction;
      edge.setAttribute('aria-hidden', 'true');
      $("pages").append(edge);
    }
    const target = pageTarget(direction);
    edge.hidden = !state.ready || target < 0 || target >= state.pages.length;
  }
  const visible = state.turnSlots || (state.layout === 'spread'
    ? { left: spreadStart(), right: spreadStart() + 1 }
    : { left: null, right: state.current });
  for (const p of state.pages) if (p.shell) {
    const index = p.number - 1;
    const active = index === state.current;
    const shown = index === visible.left || index === visible.right;
    p.shell.classList.toggle('current-page', active);
    p.shell.classList.toggle('visible-page', shown);
    p.shell.classList.toggle('left-page', index === visible.left);
    p.shell.classList.toggle('right-page', index === visible.right);
    p.shell.setAttribute('aria-hidden', String(!shown));
    p.shell.inert = !shown || state.navigating;
  }
  layoutPages();
}
function releasePage(p) {
  p.job?.task?.cancel();
  p.job = null;
  p.textLayer?.cancel();
  p.shell?.remove();
  if (p.canvas) p.canvas.width = p.canvas.height = 0;
  Object.assign(p, { shell: null, inner: null, canvas: null, marks: null, flags: null, textLayer: null,
    words: [], wordIds: [], loaded: false, rendered: false, quality: 0, wanted: 0 });
  if (!p.thumbTask) p.pdfPage?.cleanup();
  p.pdfPage = null;
}
function evictPages() {
  for (const p of state.pages) if (p.shell && !state.desired.has(p.number - 1)) releasePage(p);
  rebuildWords();
}
async function loadPage(p, generation) {
  if (p.loaded) return;
  if (p.shell) releasePage(p);
  const pdf = state.pdf;
  const pdfPage = await pdf.getPage(p.number);
  if (generation !== state.generation) return;
  const viewport = pdfPage.getViewport({ scale: 1.35 });
  const shell = document.createElement('section');
  shell.className = 'pdf-page';
  shell.dataset.page = p.number - 1;
  shell.setAttribute('aria-label', `Page ${p.number}`);
  const inner = document.createElement('div');
  inner.className = 'page-inner';
  Object.assign(inner.style, { width: `${viewport.width}px`, height: `${viewport.height}px` });
  inner.style.setProperty('--scale-factor', viewport.scale);
  inner.style.setProperty('--total-scale-factor', viewport.scale);
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  const layer = document.createElement('div');
  layer.className = 'textLayer';
  const marks = document.createElement('div');
  marks.className = 'marks-layer';
  marks.setAttribute('aria-hidden', 'true');
  const flags = document.createElement('div');
  flags.className = 'flags-layer';
  inner.append(canvas, layer, marks, flags);
  shell.append(inner);
  $("pages").append(shell);
  Object.assign(p, { pdfPage, viewport, width: viewport.width, height: viewport.height,
    shell, inner, canvas, marks, flags, scale: 1, words: [] });
  showCurrent();
  // Hidden neighbors still have layout so PDF.js character ranges stay accurate.
  const content = await pdfPage.getTextContent();
  if (generation !== state.generation) return;
  p.textLayer = new pdfjs.TextLayer({ textContentSource: content, container: layer, viewport });
  await p.textLayer.render();
  if (generation !== state.generation) return;
  extractWords(p, p.textLayer, content);
  state.counts[p.number - 1] = p.words.length;
  // The page is usable meanwhile; words settle by a pixel or so when their widths are known.
  p.fitted = fitWords(p, pdfPage, content).catch(() => {}).then(() => {
    if (generation === state.generation && p.shell && state.ready && !state.navigating) paint();
  });
  if (growTextBox(p) && !state.navigating) layoutPages();
  if (!p.words.length) {
    const message = document.createElement('div');
    message.className = 'page-message';
    message.textContent = 'This page has no selectable text. Reading focus and text marks need an OCR text layer.';
    const question = document.createElement('button');
    question.className = 'button';
    question.textContent = 'Ask about this page';
    question.onpointerdown = event => event.stopPropagation();
    question.onclick = () => askAboutPage(p.number - 1);
    message.append(' ', question);
    shell.append(message);
  }
  inner.addEventListener('click', e => {
    if (pageSelection()) return; // The end of a text selection, not a word choice.
    const id = hitWord(p, e);
    if (id >= 0) {
      const marking = state.pending;
      setIndex(id, false);
      $("viewport").focus({ preventScroll: true });
      const mark = marking ? null : marksAt(positionOf(state.words[id])).at(-1);
      if (mark?.question) editAt(mark);
      else if (mark) openMarkMenu(mark, { left: e.clientX - 40, top: e.clientY - 14, bottom: e.clientY + 14 });
    }
  });
  inner.addEventListener('mousemove', e => {
    if (!state.pending || !state.ready) return;
    const id = hitWord(p, e);
    if (id >= 0 && id !== state.index) setIndex(id, false);
  });
  await renderCanvas(p, generation);
  if (generation !== state.generation) return;
  p.loaded = true;
  shell.dataset.loaded = 'true';
  rebuildWords();
  migrateLegacy();
  applyRestoredPosition();
  fillMarkTexts();
  paint();
}
async function warmPages() {
  if (state.loading) return state.loading;
  const generation = state.generation;
  const work = async () => {
    while (generation === state.generation) {
      evictPages();
      const next = [...state.desired].sort((a, b) => Math.abs(a - state.current) - Math.abs(b - state.current))
        .find(i => !state.pages[i].loaded);
      if (next === undefined) break;
      await loadPage(state.pages[next], generation);
    }
  };
  const promise = work().catch(error => {
    if (generation === state.generation) toast(`Page could not load: ${error.message}. Try opening it again.`);
  }).finally(() => {
    if (generation === state.generation) {
      state.loading = null;
      updatePosition();
    }
  });
  state.loading = promise;
  return promise;
}
// The turning sheet only needs pixels where it can be seen, which keeps the GPU
// surface at full display density even when the page itself is zoomed far larger.
function visibleRegion() {
  const viewport = $("viewport"), box = viewport.getBoundingClientRect(), page = $("pages").getBoundingClientRect();
  return { left: box.left - page.left, top: box.top - page.top,
    right: box.left + viewport.clientWidth - page.left, bottom: box.top + viewport.clientHeight - page.top };
}
async function navigatePage(target, options = {}) {
  if (!state.ready || state.navigating || target < 0 || target >= state.pages.length) return;
  closeMarkMenu();
  state.userMoved = true;
  state.restorePosition = null;
  const generation = state.generation, previous = state.current;
  const previousPosition = positionOf(state.words[state.index]);
  const previousScroll = { top: $("viewport").scrollTop, left: $("viewport").scrollLeft };
  const backwards = target < previous;
  const turning = !options.instant && spreadStart(target) !== spreadStart(previous);
  let cancelled = false, turners = [];
  state.navigating = true;
  if (turning) state.turnSize = {
    width: parseFloat($("pages").style.getPropertyValue('--page-width')),
    height: parseFloat($("pages").style.getPropertyValue('--page-height')),
  };
  updatePosition();
  updateControls();
  try {
    // Both spreads fit in four slots, leaving one neighbor within the five-page budget.
    state.desired = new Set(cacheWindow(target, previous));
    await warmPages();
    if (generation !== state.generation) return;
    const to = state.pages[target];
    if (!to.loaded) throw Error(`Page ${target + 1} is unavailable`);
    if (turning) {
      const spread = state.layout === 'spread';
      const previousStart = spreadStart(previous), nextStart = spreadStart(target);
      const fromLeaf = spread ? state.pages[previousStart + 1] : state.pages[previous];
      const toLeaf = spread ? state.pages[nextStart + 1] : to;
      const backPage = spread ? state.pages[backwards ? previousStart : nextStart] : null;
      // Hidden neighbors may be held at a smaller raster; lift only full-resolution leaves.
      layoutPages();
      turners = [fromLeaf, toLeaf, backPage].filter(p => p?.shell);
      for (const p of turners) p.turning = true;
      await Promise.all(turners.map(p => renderCanvas(p, generation)));
      if (generation !== state.generation) return;
      // A held sheet must stay under the pointer, including midway down a zoomed page.
      if (!options.drag) {
        $("viewport").scrollTop = 0;
        if (!alignText()) $("viewport").scrollLeft = 0;
      }
      book.prepare(fromLeaf || null, toLeaf || null, backwards, {
        ...state.turnSize, backPage,
        clip: visibleRegion(), step: pixelStep(), corner: options.drag?.corner || 'bottom', originY: options.drag?.originY ?? 1,
      });
      state.turnSlots = spread
        ? { left: backwards ? nextStart : previousStart, right: backwards ? previousStart + 1 : nextStart + 1 }
        : { left: null, right: backwards ? previous : target };
      showCurrent();
      if (options.drag) {
        options.drag.ready = true;
        book.seek(options.drag.progress, { y: options.drag.y, corner: options.drag.corner });
        await options.drag.released;
        if (generation !== state.generation) return;
        book.seek(options.drag.progress, { y: options.drag.y, corner: options.drag.corner });
        await book.finish(options.drag.commit);
        if (!options.drag.commit) { target = previous; cancelled = true; }
      } else await book.finish(true);
    }
    if (generation !== state.generation) return;
    state.current = target;
    state.turnSlots = null;
    state.turnSize = null;
    showCurrent();
    state.index = cancelled
      ? state.pages[previous].wordIds[previousPosition?.offset ?? 0] ?? 0
      : options.position
      ? to.wordIds[Math.min(options.position.offset, to.wordIds.length - 1)] ?? 0
      : options.lastWord ? to.wordIds.at(-1) ?? 0 : state.pages[target].wordIds[0] ?? 0;
    state.desired = new Set(cacheWindow(target));
    paint();
    if (cancelled) {
      $("viewport").scrollTop = previousScroll.top;
      $("viewport").scrollLeft = previousScroll.left;
    } else if (options.scroll !== false) keepVisible();
    save();
    scrollSidebarToPage(target);
  } catch (error) {
    if (generation === state.generation) {
      book.clear();
      state.current = previous;
      state.turnSlots = null;
      state.turnSize = null;
      state.desired = new Set(cacheWindow(previous));
      toast(error.message);
    }
  } finally {
    for (const p of turners) p.turning = false;
    if (generation === state.generation) {
      state.navigating = false;
      showCurrent();
      updatePosition();
      updateControls();
      void warmPages();
      if (!options.keepFocus) $("viewport").focus({ preventScroll: true });
    }
  }
}
// Previews take the sidebar's width and the first page's shape. Every row has the same
// height so the list can stay virtual: only the previews in view exist.
const thumbs = { width: 0, height: 0, row: 202, aspect: 1.294, timer: 0 };
const thumbKey = () => `${thumbs.width}x${thumbs.height}@${devicePixelRatio || 1}`;
/** Fit previews to the sidebar as it is now; true when their size changed. */
function measureThumbs() {
  const list = $("pageList");
  if (!list.clientWidth) return false; // Hidden: keep the last size.
  // The row's padding (16) and the preview's border (2), plus a little air.
  const width = Math.max(60, list.clientWidth - 22), height = Math.round(width * thumbs.aspect);
  if (width === thumbs.width && height === thumbs.height) return false;
  const top = list.scrollTop / thumbs.row;
  // Inside a row: padding 16, border 2, gap 7, label 14; then 5 between rows.
  Object.assign(thumbs, { width, height, row: height + 44 });
  list.style.setProperty('--thumb-width', `${width + 2}px`);
  list.style.setProperty('--thumb-height', `${height + 2}px`);
  list.style.setProperty('--thumb-row', `${thumbs.row - 5}px`);
  const spacer = list.firstChild;
  if (spacer) spacer.style.height = `${state.pages.length * thumbs.row}px`;
  for (const p of state.pages) if (p.button) p.button.style.top = `${(p.number - 1) * thumbs.row}px`;
  list.scrollTop = top * thumbs.row; // The same page stays at the top.
  return true;
}
function buildPageList() {
  const spacer = document.createElement('div');
  spacer.className = 'page-list-spacer';
  $("pageList").replaceChildren(spacer);
  thumbs.width = thumbs.height = 0;
  measureThumbs();
  spacer.style.height = `${state.pages.length * thumbs.row}px`;
  scrollSidebarToPage(state.current);
}
function scrollSidebarToPage(index) {
  const list = $("pageList");
  if (index * thumbs.row < list.scrollTop || (index + 1) * thumbs.row > list.scrollTop + list.clientHeight)
    list.scrollTop = Math.max(0, index * thumbs.row - thumbs.row);
  requestThumbnails();
}
function requestThumbnails() {
  if (!state.pdf || !$("pageList").clientHeight) return;
  const resized = measureThumbs();
  const first = Math.min(state.pages.length - 1, Math.floor($("pageList").scrollTop / thumbs.row));
  const count = Math.min(state.pages.length, Math.max(5, Math.ceil($("pageList").clientHeight / thumbs.row) + 1));
  const start = Math.max(0, Math.min(first, state.pages.length - count));
  state.thumbDesired = new Set(Array.from({ length: count }, (_, i) => start + i));
  for (const p of state.pages) {
    if (p.button && !state.thumbDesired.has(p.number - 1)) {
      p.thumbTask?.cancel();
      p.button.remove();
      p.button = null;
      if (p.thumbnail) p.thumbnail.width = p.thumbnail.height = 0;
      p.thumbnail = null;
      p.thumbKey = null;
    }
  }
  for (const i of state.thumbDesired) {
    const p = state.pages[i];
    if (p.button) continue;
    const button = document.createElement('button');
    button.className = 'page-link';
    button.dataset.page = i;
    button.style.top = `${i * thumbs.row}px`;
    button.setAttribute('aria-label', `Page ${i + 1}`);
    const preview = document.createElement('div');
    preview.className = 'thumbnail';
    preview.textContent = i + 1;
    const label = document.createElement('span');
    label.textContent = `Page ${i + 1}`;
    button.append(preview, label);
    button.onclick = () => { afterSidebarChoice(); void navigatePage(i); };
    $("pageList").firstChild.append(button);
    p.button = button;
  }
  if (state.ready) updatePosition();
  // While the sidebar is being resized, shown previews stretch; redraw once it settles.
  clearTimeout(thumbs.timer);
  if (resized && state.pages.some(p => p.thumbKey)) thumbs.timer = setTimeout(() => void warmThumbnails(), 160);
  else void warmThumbnails();
}
// A preview may zoom in on the content at most this much, so a sparse page is not blown up.
const THUMB_ZOOM = 2;
/** The page's inked area: blank margins are left out of the preview, where they only shrink the text. */
function contentBox(canvas) {
  const { width, height } = canvas;
  const data = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, width, height).data;
  let left = width, right = -1, top = height, bottom = -1;
  for (let y = 0; y < height; y++) {
    let row = y * width * 4;
    for (let x = 0; x < width; x++, row += 4) {
      if (data[row + 3] < 16 || (data[row] > 236 && data[row + 1] > 236 && data[row + 2] > 236)) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      bottom = y;
    }
  }
  if (right < 0) return { x: 0, y: 0, w: width, h: height }; // A blank page shows whole.
  // A little paper around the content, and never closer than THUMB_ZOOM allows.
  const pad = Math.round(Math.min(width, height) * .03);
  const fit = (start, end, size) => {
    let a = Math.max(0, start - pad), b = Math.min(size, end + 1 + pad);
    const least = Math.ceil(size / THUMB_ZOOM);
    if (b - a < least) {
      a = Math.max(0, Math.min(size - least, Math.round((a + b - least) / 2)));
      b = a + least;
    }
    return [a, b - a];
  };
  const [x, w] = fit(left, right, width), [y, h] = fit(top, bottom, height);
  return { x, y, w, h };
}
function thumbnailFrom(source, density) {
  const box = contentBox(source);
  const scale = Math.min(thumbs.width / box.w, thumbs.height / box.h); // CSS pixels per source pixel
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  // Sized for the box; CSS fits it while a resize waits for a redraw.
  canvas.width = Math.max(1, Math.round(box.w * scale * density));
  canvas.height = Math.max(1, Math.round(box.h * scale * density));
  const context = canvas.getContext('2d');
  context.imageSmoothingQuality = 'high';
  context.drawImage(source, box.x, box.y, box.w, box.h, 0, 0, canvas.width, canvas.height);
  source.width = source.height = 0;
  return canvas;
}
async function warmThumbnails() {
  if (state.thumbLoading || !thumbs.width) return;
  const generation = state.generation, pdf = state.pdf;
  state.thumbLoading = true;
  try {
    while (generation === state.generation) {
      const key = thumbKey();
      const i = [...state.thumbDesired].find(i => state.pages[i].thumbKey !== key && !state.pages[i].thumbFailed);
      if (i === undefined) break;
      const p = state.pages[i], button = p.button;
      const pdfPage = await pdf.getPage(i + 1);
      if (generation !== state.generation) return;
      if (button !== p.button) continue;
      // Render with room to zoom in on the content, then draw a sharp, cropped preview from it.
      const base = pdfPage.getViewport({ scale: 1 });
      const density = Math.min(Math.max(devicePixelRatio || 1, 1), 3);
      const fit = Math.min(thumbs.width / base.width, thumbs.height / base.height);
      // Room to zoom in on the content, within a bounded bitmap for very wide sidebars.
      const viewport = pdfPage.getViewport({ scale: fit * Math.min(density * THUMB_ZOOM, 2400 / (fit * Math.max(base.width, base.height))) });
      const source = document.createElement('canvas');
      source.width = Math.ceil(viewport.width);
      source.height = Math.ceil(viewport.height);
      p.thumbnail = source;
      try {
        p.thumbTask = pdfPage.render({ canvasContext: source.getContext('2d', { willReadFrequently: true }), viewport });
        await p.thumbTask.promise;
        if (generation === state.generation && button === p.button) {
          const canvas = thumbnailFrom(source, density);
          p.thumbnail = canvas;
          p.thumbKey = key;
          button.querySelector('.thumbnail').replaceChildren(canvas);
          button.dataset.rendered = 'true';
        }
      } catch (error) {
        if (error.name !== 'RenderingCancelledException' && generation === state.generation) {
          p.thumbFailed = true;
          button.querySelector('.thumbnail').textContent = 'Preview unavailable';
        }
      } finally {
        p.thumbTask = null;
        if (!p.shell) pdfPage.cleanup();
      }
    }
  } catch (error) {
    if (generation === state.generation) toast(`Preview could not load: ${error.message}`);
  } finally {
    if (generation === state.generation) state.thumbLoading = null;
  }
}
$("pageList").addEventListener('scroll', requestThumbnails, { passive: true });
$("previousPage").onclick = () => void navigatePage(pageTarget(-1));
$("nextPage").onclick = () => void navigatePage(pageTarget(1));
$("pageNumber").onchange = e => {
  const page = Number(e.target.value);
  if (Number.isInteger(page) && page >= 1 && page <= state.pages.length) void navigatePage(page - 1);
  else e.target.value = state.current + 1;
};
$("sidebarToggle").onclick = () => {
  if (state.navigating) return;
  sidebarCollapsed = !sidebarCollapsed;
  try { localStorage.setItem('margin:sidebar-collapsed', sidebarCollapsed); } catch {}
  syncSidebar();
  layoutPages();
  requestThumbnails();
};
$("fitMode").onchange = e => {
  fitMode = e.target.value;
  state.zoom = null;
  try { localStorage.setItem('margin:fit-mode', fitMode); } catch {}
  layoutPages();
  keepVisible();
  $("viewport").focus({ preventScroll: true });
};
$("dragSensitivity").oninput = e => {
  dragSensitivity = Number(e.target.value) / 100;
  $("dragSensitivityValue").value = `${dragSensitivity}×`;
  try { localStorage.setItem('margin:drag-sensitivity', dragSensitivity); } catch {}
};
$("bookLayout").onchange = async e => {
  if (state.navigating) return;
  state.layout = e.target.value === 'spread' ? 'spread' : 'single';
  try { localStorage.setItem('margin:book-layout', state.layout); } catch {}
  state.desired = new Set(cacheWindow(state.current));
  showCurrent();
  updatePosition();
  await warmPages();
  showCurrent();
  keepVisible();
  $("viewport").focus({ preventScroll: true });
};
// ---- Text selection. A drag on the page turns it, so selecting is a mode,
// or Option/Alt held for a single drag. A selection keeps the text selectable
// until it is cleared, so the copy that follows still sees it.
let selectMode = false, altHeld = false;
try { selectMode = localStorage.getItem('margin:select-text') === 'true'; } catch {}
function pageSelection() {
  const selection = getSelection();
  return selection && !selection.isCollapsed && $("pages").contains(selection.anchorNode) ? selection : null;
}
function syncSelecting() {
  $("pages").classList.toggle('selecting-text', selectMode || altHeld || Boolean(pageSelection()));
}
function setSelectMode(on) {
  selectMode = on;
  try { localStorage.setItem('margin:select-text', on); } catch {}
  $("selectTextButton").classList.toggle('active', on);
  $("selectTextButton").setAttribute('aria-pressed', String(on));
  if (!on) pageSelection()?.removeAllRanges();
  syncSelecting();
}
$("selectTextButton").onclick = () => {
  setSelectMode(!selectMode);
  $("viewport").focus({ preventScroll: true });
};
for (const type of ['keydown', 'keyup']) window.addEventListener(type, e => {
  if (e.altKey !== altHeld) { altHeld = e.altKey; syncSelecting(); }
});
window.addEventListener('blur', () => { altHeld = false; syncSelecting(); });
document.addEventListener('selectionchange', syncSelecting);
// Copy what the page means rather than its font tricks (ligatures, compatibility forms).
document.addEventListener('copy', e => {
  const selection = pageSelection();
  if (!selection) return;
  e.preventDefault();
  e.clipboardData.setData('text/plain', pdfjs.normalizeUnicode(selection.toString()).replaceAll('\0', ''));
  toast('Copied to the clipboard.');
});
const selectingText = e => selectMode || e.altKey;
setSelectMode(selectMode);
let drag = null, pendingDrag = null, suppressTurnClick = false;
function cancelPendingDrag() {
  if (!pendingDrag) return;
  clearTimeout(pendingDrag.timer);
  pendingDrag = null;
}
function beginDrag(e, direction, originY, capture = e.currentTarget) {
  const target = pageTarget(direction);
  if (e.button !== 0 || state.navigating || !state.ready || target < 0 || target >= state.pages.length) return;
  e.preventDefault();
  cancelPendingDrag();
  suppressTurnClick = true;
  try { capture.setPointerCapture(e.pointerId); } catch { return; } // Already released.
  let release;
  const released = new Promise(resolve => { release = resolve; });
  const bounds = $("pages").getBoundingClientRect();
  drag = { startX: e.clientX, startY: e.clientY, startedAt: performance.now(), moved: false, direction, pointerId: e.pointerId, sensitivity: dragSensitivity,
    // A finger cannot travel farther than the screen, however wide the page is.
    travel: Math.min(e.pointerType === 'touch' ? $("viewport").clientWidth : Infinity,
      (state.layout === 'spread' ? 2 : 1) * parseFloat($("pages").style.getPropertyValue('--page-width'))),
    pageTop: bounds.top, height: bounds.height, originY, y: originY,
    corner: originY < .5 ? 'top' : 'bottom',
    tapToTurn: capture === $("turnHandle") || Boolean(e.target.closest('.page-turn-edge')),
    progress: .035, ready: false, released, release, commit: false };
  void navigatePage(target, { drag });
}
$("turnHandle").addEventListener('pointerdown', e => beginDrag(e, 1, 1));
$("pages").addEventListener('pointerdown', e => {
  suppressTurnClick = false;
  cancelPendingDrag();
  const edge = e.target.closest('.page-turn-edge');
  const leaf = e.target.closest('.visible-page');
  const bounds = $("pages").getBoundingClientRect();
  const originY = (e.clientY - bounds.top) / bounds.height;
  if (originY < 0 || originY > 1) return;
  if (e.altKey !== altHeld) { altHeld = e.altKey; syncSelecting(); } // Alt pressed while away.
  // A plain left click outside select mode drops an old selection before the page reacts.
  if (e.button === 0 && !e.ctrlKey && !edge && !selectingText(e) && pageSelection()) {
    getSelection().removeAllRanges();
    syncSelecting();
  }
  if (edge && e.pointerType === 'touch' && e.isPrimary && lineSwipes() && !state.navigating) {
    // Wait for a direction: up or down is a sentence, sideways or a tap turns the page.
    pendingDrag = { event: e, direction: Number(edge.dataset.turnDirection), originY, edge: true };
  } else if (edge) {
    beginDrag(e, Number(edge.dataset.turnDirection), originY);
  } else if (selectingText(e)) {
    // The drag belongs to the text selection.
  } else if (leaf && e.pointerType === 'touch' && e.isPrimary && $("pages").classList.contains('swipe')
    && !state.pending && !state.navigating && state.ready) {
    pendingDrag = { event: e, direction: 1, originY, eitherWay: true };
  } else if (leaf && e.pointerType === 'mouse' && e.button === 0 && !state.pending && !state.navigating && state.ready) {
    // Delay page-body grabs so ordinary word clicks keep their reading behavior.
    const leafBounds = leaf.getBoundingClientRect();
    const single = state.layout === 'single';
    queueDrag(e, single ? (e.clientX < leafBounds.x + leafBounds.width / 2 ? -1 : 1)
      : leaf.classList.contains('left-page') ? -1 : 1, originY, single);
  }
});
const LINE_SWIPE = 30; // Pixels of travel for one step; each swipe moves one sentence.
let lineSwipe = null;
const lineSwipes = () => $("viewport").classList.contains('line-swipe') && !$("pages").classList.contains('selecting-text');
$("viewport").addEventListener('pointerdown', e => {
  if (e.pointerType !== 'touch') return;
  // A second finger makes it a pinch.
  lineSwipe = e.isPrimary && lineSwipes() && !state.navigating ? { id: e.pointerId, x: e.clientX, y: e.clientY } : null;
});
window.addEventListener('pointermove', e => {
  if (!lineSwipe || e.pointerId !== lineSwipe.id) return;
  const dx = e.clientX - lineSwipe.x, dy = e.clientY - lineSwipe.y;
  // Some touch screens also send a click for a short swipe.
  if (Math.abs(dy) > 8) suppressTurnClick = true;
  if (drag || (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy))) lineSwipe = null;
  else if (Math.abs(dy) >= LINE_SWIPE) {
    lineSwipe = null;
    swipeSentence(dy < 0 ? 1 : -1);
  }
});
for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, e => {
  if (e.pointerId !== lineSwipe?.id) return;
  if (type === 'pointerup' && Math.abs(e.clientY - lineSwipe.y) > 8) suppressTurnClick = true;
  lineSwipe = null;
});
function swipeSentence(direction) {
  if (!state.ready || state.navigating) return;
  // A sentence taller than the screen is read to its end before moving on.
  const viewport = $("viewport"), view = viewport.getBoundingClientRect(), boxes = focusBoxes();
  const top = Math.min(...boxes.map(b => b.top)), bottom = Math.max(...boxes.map(b => b.bottom));
  if (bottom - top > viewport.clientHeight - 16) {
    const hidden = direction > 0 ? bottom - view.top - viewport.clientHeight : view.top - top;
    const before = viewport.scrollTop;
    if (hidden > 1) viewport.scrollTop += direction * Math.min(hidden + 16, viewport.clientHeight * .8);
    if (Math.abs(viewport.scrollTop - before) > 1) return;
  }
  moveFocus(direction, true);
}
// A still hold lifts the nearest side. In One side a drag names its own direction.
function queueDrag(event, direction, originY, eitherWay) {
  pendingDrag = { event, direction, originY, eitherWay, timer: setTimeout(() => {
    const pending = pendingDrag;
    if (pending) beginDrag(pending.event, pending.direction, pending.originY, $("pages"));
  }, 180) };
}
// The empty space beside the page belongs to the book too.
$("viewport").addEventListener('pointerdown', e => {
  if (e.target !== $("viewport") || e.pointerType !== 'mouse' || e.button !== 0 ||
    state.pending || state.navigating || !state.ready) return;
  const viewport = $("viewport"), box = viewport.getBoundingClientRect(), page = $("pages").getBoundingClientRect();
  if (e.clientX > box.left + viewport.clientWidth || e.clientY > box.top + viewport.clientHeight) return;
  const side = e.clientX < page.left ? -1 : e.clientX > page.right ? 1 : 0;
  if (!side) return;
  cancelPendingDrag();
  queueDrag(e, side, Math.max(0, Math.min(1, (e.clientY - page.top) / page.height)), state.layout === 'single');
});
// The lifted sheet is drawn for the current scroll position, so hold it still.
$("viewport").addEventListener('wheel', e => { if (book.active) e.preventDefault(); }, { passive: false });
$("pages").addEventListener('click', e => {
  if (!suppressTurnClick) return;
  e.preventDefault();
  e.stopPropagation();
  suppressTurnClick = false;
}, true);
window.addEventListener('pointermove', e => {
  const pending = pendingDrag;
  if (!pending || e.pointerId !== pending.event.pointerId) return;
  const dx = e.clientX - pending.event.clientX, dy = e.clientY - pending.event.clientY;
  if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy)) {
    beginDrag(pending.event, pending.eitherWay ? (dx < 0 ? 1 : -1) : pending.direction, pending.originY, $("pages"));
    moveDrag(e);
  } else if (Math.abs(dy) > 8) cancelPendingDrag();
});
for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, e => {
  if (pendingDrag?.event.pointerId !== e.pointerId) return;
  const { edge, direction } = pendingDrag;
  cancelPendingDrag();
  if (edge && type === 'pointerup') void navigatePage(pageTarget(direction));
});
window.addEventListener('blur', () => {
  cancelPendingDrag();
  if (drag) releaseDrag({ pointerId: drag.pointerId, type: 'pointercancel' });
});
function moveDrag(e) {
  if (!drag || e.pointerId !== drag.pointerId) return;
  drag.moved ||= Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > 6;
  drag.progress = Math.max(0, Math.min(1, drag.direction * (drag.startX - e.clientX) * drag.sensitivity / drag.travel));
  drag.y = Math.max(-.25, Math.min(1.25, (e.clientY - drag.pageTop) / drag.height));
  if (e.currentTarget === $("turnHandle")) drag.y = drag.originY;
  if (drag.ready) book.seek(drag.progress, { y: drag.y, corner: drag.corner });
}
function releaseDrag(e) {
  if (!drag || e.pointerId !== drag.pointerId) return;
  // Touch starts out captured by the text under the finger; handing it over is not a release.
  if (e.type === 'lostpointercapture' && e.target !== e.currentTarget) return;
  const tap = drag.tapToTurn && !drag.moved && performance.now() - drag.startedAt < 450;
  drag.commit = e.type === 'pointerup' && (drag.progress > 0.10 || tap);
  drag.release();
  drag = null;
}
for (const element of [$("turnHandle"), $("pages")]) {
  element.addEventListener('pointermove', moveDrag);
  element.addEventListener('pointerup', releaseDrag);
  element.addEventListener('pointercancel', releaseDrag);
  element.addEventListener('lostpointercapture', releaseDrag);
}
$("turnHandle").onclick = e => { if (e.detail === 0) void navigatePage(pageTarget(1)); };

function documentOptions() {
  return {
    cMapUrl: "./vendor/cmaps/",
    cMapPacked: true,
    standardFontDataUrl: "./vendor/standard_fonts/",
    wasmUrl: "./vendor/wasm/",
    isEvalSupported: false,
  };
}
/** Marks Margin saved into this PDF, with a copy of the file that no longer draws them. */
async function liftMarks(pdf) {
  try {
    const { info } = await pdf.getMetadata();
    state.signed = Boolean(info.IsSignaturesPresent);
    state.locked = Boolean(info.EncryptFilterName);
    const saveId = info.Custom?.get?.('MarginReader') ?? info.Custom?.MarginReader;
    if (typeof saveId !== 'string') return null;
    return { saveId, ...await marksJob('extract', { bytes: await pdf.getData() }) };
  } catch {
    toast('Marks saved in this PDF are shown, but could not be made editable.');
    return null;
  }
}
/**
 * Let go of the open document. Its marks are kept first (save() journals them),
 * so it reopens exactly as it was. Null when a newer open or close took over.
 */
async function releaseDocument() {
  closeMarkMenu();
  ask.close();
  study.release();
  save();
  sendState();
  clearTimeout(autoTimer);
  autoSince = 0;
  const generation = ++state.generation;
  state.ready = false;
  claude.changed();
  syncLineSwipe();
  resetSearch();
  cancelPendingDrag();
  if (drag) { drag.commit = false; drag.release(); drag = null; }
  book.clear();
  for (const p of state.pages) {
    p.thumbTask?.cancel();
    if (p.thumbnail) p.thumbnail.width = p.thumbnail.height = 0;
    if (p.shell) releasePage(p);
  }
  if ($("passwordDialog").open) $("passwordDialog").close("cancel");
  await state.task?.destroy();
  if (generation !== state.generation) return null;
  Object.assign(state, {
    pages: [],
    words: [],
    sentences: [],
    marks: [],
    history: [],
    redo: [],
    base: null, inFile: false, dirty: false, target: null, handle: null, stamp: null, recentId: null, writable: false, askedToWrite: false, signed: false, locked: false, saveProblem: null, textBox: null,
    pending: null,
    index: 0,
    key: null,
    pdf: null,
    current: 0, desired: new Set(), loading: null, navigating: false, turnSlots: null, turnSize: null,
    thumbDesired: new Set(), thumbLoading: null, counts: [], legacy: null,
    restorePosition: null, userMoved: false,
  });
  return generation;
}
async function openPDF(file, metadata = {}) {
  if (!file) return;
  if (!/\.pdf$/i.test(file.name) && file.type !== "application/pdf") {
    toast("Please choose a PDF file.");
    return;
  }
  const generation = await releaseDocument();
  if (generation === null) return;
  $("welcome").hidden = true;
  $("reader").hidden = false;
  document.body.classList.add('reading');
  if (history.state?.margin !== 'reader') history.pushState({ margin: 'reader' }, '', '#read');
  arrangeControls();
  closeMore();
  $("pages").replaceChildren();
  $("viewport").scrollTop = 0;
  $("pageList").replaceChildren();
  showName(file.name);
  $("fileInfo").textContent = "Opening document…";
  $("fileInfo").title = $("fileName").title = '';
  $("pageCount").textContent = "";
  $("position").textContent = "";
  updateControls();
  status("Opening PDF…");
  try {
    const data = new Uint8Array(await file.arrayBuffer());
    if (generation !== state.generation) return;
    state.task = pdfjs.getDocument({ ...documentOptions(), data });
    state.task.onPassword = (update, reason) =>
      askPassword(update, reason, generation);
    let pdf = await state.task.promise;
    await libraryReady;
    if (generation !== state.generation) return;
    const embedded = await liftMarks(pdf);
    if (generation !== state.generation) return;
    if (embedded) {
      await state.task.destroy();
      if (generation !== state.generation) return;
      state.task = pdfjs.getDocument({ ...documentOptions(), data: embedded.bytes });
      pdf = await state.task.promise;
      if (generation !== state.generation) return;
    }
    state.target = metadata.target || null;
    state.handle = metadata.handle || null;
    state.stamp = { size: file.size, lastModified: file.lastModified };
    state.pdf = pdf;
    state.pages = Array.from({ length: pdf.numPages }, (_, i) => ({ number: i + 1, wordIds: [], words: [] }));
    const firstPage = (await pdf.getPage(1)).getViewport({ scale: 1 });
    if (generation !== state.generation) return;
    thumbs.aspect = Math.max(.5, Math.min(2, firstPage.height / firstPage.width));
    state.key = `margin:v2:${pdf.fingerprints[0]}`;
    $("pageCount").textContent = pdf.numPages;
    images.forget();
    for (const image of embedded?.images || [])
      if (IMAGE_TYPES.includes(image.type)) images.hold(image.id, new Blob([image.bytes], { type: image.type }));
    const saved = await loadState(state.key);
    if (generation !== state.generation) return;
    restore(saved, embedded);
    void images.sweep(state.key, new Set(state.marks.flatMap(m => (m.images || []).map(i => i.id))));
    renderMarks();
    state.current = state.restorePosition?.page ?? 0;
    buildPageList();
    state.desired = new Set(cacheWindow(state.current));
    await loadPage(state.pages[state.current], generation);
    if (generation !== state.generation) return;
    state.ready = true;
    claude.changed();
    showCurrent();
    applyRestoredPosition();
    paint();
    updatePosition();
    $("fileInfo").textContent = `${pdf.numPages} ${pdf.numPages === 1 ? 'page' : 'pages'}`;
    void settleFile(file, metadata, generation);
    if (state.legacy?.marks.length) toast('Older marks are preserved and will appear as their preceding pages are visited.');
    void warmPages();
    requestThumbnails();
    keepVisible();
    $("viewport").focus({ preventScroll: true });
  } catch (error) {
    if (generation !== state.generation) return;
    state.ready = false;
    updateControls();
    $("fileInfo").textContent = "Could not open document";
    status("Choose another PDF to try again.");
    toast(
      `Could not open PDF: ${error.message || "Invalid or unsupported file."}`,
    );
  }
}
/** Tie the document to its file on disk, or keep a reopenable copy. Reading never waits for this. */
async function settleFile(file, metadata, generation) {
  if (library && !state.target && metadata.id !== 'built-in-sample') {
    const found = await library.locate(file).catch(() => null);
    if (generation !== state.generation) return;
    if (found && !state.target) state.target = { id: found.id, etag: found.etag, location: found.location };
  }
  try {
    const id = await recentFiles.remember(file, { ...metadata, onDisk: Boolean(state.target) });
    if (generation === state.generation) state.recentId = id;
  } catch {
    if (generation === state.generation && !state.target)
      toast('This PDF opened, but could not be saved to Recents. Browser storage may be unavailable or full.');
  }
  if (generation !== state.generation) return;
  showFileInfo();
  updateControls();
  if (state.handle && !state.target) {
    state.writable = await state.handle.queryPermission({ mode: 'readwrite' }).catch(() => 'prompt') === 'granted';
    if (generation !== state.generation) return;
    showFileInfo();
  }
  if (state.inFile) save();
  scheduleAutosave();
}
// A file handle (Chrome, Edge, Brave) lets Save update the original in place.
async function chooseFile() {
  await libraryReady;
  if (library?.picker) {
    try {
      const chosen = await library.open();
      if (!chosen.cancelled) await openFromDisk(chosen.id);
    } catch (error) { toast(`The file could not be opened: ${error.message}.`); }
    return;
  }
  if (!window.showOpenFilePicker) { $("fileInput").click(); return; }
  try {
    const [handle] = await window.showOpenFilePicker({ types: [{ description: 'PDF documents', accept: { 'application/pdf': ['.pdf'] } }] });
    await openPDF(await handle.getFile(), { handle });
  } catch (error) {
    if (error.name !== 'AbortError') $("fileInput").click();
  }
}
/** Before an app window closes: keep the marks, call `kept`, then put them in the PDF. */
async function leave(kept) {
  const keep = async () => { save(); sendState(); await sending; await study.settled(); };
  ask.flush();
  await keep();
  kept();
  const saved = async () => { while (state.saving) await new Promise(done => setTimeout(done, 50)); };
  await saved();
  if (state.dirty && canAutosave()) { await saveToPDF(true); await saved(); }
  await keep(); // Also after a save that was under way already: these marks are in the PDF now.
}
/** Close the document and show the welcome page. */
async function goHome() {
  if (!document.body.classList.contains('reading')) return;
  // A file that saves itself gets the last marks now; otherwise they wait in this browser as usual.
  if (state.dirty && canAutosave() && !state.saving) await saveToPDF(true);
  if (await releaseDocument() === null) return;
  $("pages").replaceChildren();
  $("pageList").replaceChildren();
  $("reader").hidden = true;
  $("welcome").hidden = false;
  document.body.classList.remove('reading');
  document.title = homeTitle;
  desktop.report(null);
  arrangeControls();
  closeMore();
  status('');
  updateControls();
}
// The address says whether a document is open (#read), so the logo and Back both lead home.
const homeAddress = () => location.pathname + location.search;
if (history.state?.margin === 'reader' || location.hash === '#read') history.replaceState(null, '', homeAddress()); // Nothing is open after a reload.
$("homeLink").onclick = (e) => {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return; // A new tab or window opens home.
  e.preventDefault();
  if (history.state?.margin === 'reader') history.back();
  else { history.replaceState(null, '', homeAddress()); void goHome(); }
};
window.addEventListener('popstate', () => {
  if (history.state?.margin !== 'reader') void goHome();
  else if (!document.body.classList.contains('reading')) history.replaceState(null, '', homeAddress()); // Forward to a closed document.
});
$("openButton").onclick = $("dropZone").onclick = () => void chooseFile();
$("fileInput").onchange = (e) => {
  void openPDF(e.target.files[0]);
  e.target.value = "";
};
$("demoButton").onclick = async () => {
  try {
    const response = await fetch("./sample.pdf");
    if (!response.ok) throw Error("Sample unavailable");
    await openPDF(
      new File([await response.blob()], "A little more focus.pdf", {
        type: "application/pdf",
      }),
      { location: "Built-in sample · /sample.pdf", id: "built-in-sample" },
    );
  } catch (error) {
    toast(error.message);
  }
};
$("wordMode").onclick = () => setMode("word");
$("sentenceMode").onclick = () => setMode("sentence");
$("highlightButton").onclick = () => toggleMark("highlight");
$("underlineButton").onclick = () => toggleMark("underline");
$("undoButton").onclick = () => undo();
for (const swatch of $("colors").children)
  swatch.onclick = () => {
    state.color = swatch.dataset.color;
    for (const b of $("colors").children) {
      b.classList.toggle("active", b === swatch);
      b.setAttribute("aria-pressed", b === swatch);
    }
    paint();
  };
function zoom(delta) {
  state.zoom = Math.max(
    0.1,
    Math.min(5, (state.zoom ?? state.pages[state.current]?.scale ?? 1) + delta),
  );
  layoutPages();
  keepVisible();
}
$("zoomIn").onclick = () => zoom(0.15);
$("zoomOut").onclick = () => zoom(-0.15);
$("zoomLabel").onclick = () => {
  state.zoom = null;
  layoutPages();
  keepVisible();
};
// ---- Full screen: the same window with all its controls, on the whole display.
$("fullscreenButton").hidden = !document.fullscreenEnabled; // iPhones offer it for videos only.
async function toggleFullscreen() {
  if (!document.fullscreenEnabled) return;
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch { toast('This browser did not allow full screen.'); }
}
$("fullscreenButton").onclick = () => void toggleFullscreen();
document.addEventListener('fullscreenchange', () => {
  const label = document.fullscreenElement ? 'Exit full screen' : 'Full screen';
  $("fullscreenButton").setAttribute('aria-label', label);
  $("fullscreenButton").dataset.title = label;
  describeKeys($("fullscreenButton"));
});
settings.onShow('keys', () => shortcuts.render());
window.addEventListener("resize", () => {
  applySidebarWidth();
  layoutPages();
  requestThumbnails();
});
window.addEventListener("pagehide", () => { ask.flush(); save(); if (library) sendState(true); });
document.addEventListener("visibilitychange", () => { if (document.hidden && state.dirty && canAutosave() && !state.saving) void saveToPDF(true); });
// ---- Keyboard: shortcuts.js decides which keys mean what; this is what they do.
const press = id => { const button = $(id); if (!button.disabled) button.click(); };
const RUN = {
  next: () => moveFocus(1, false), previous: () => moveFocus(-1, false),
  down: () => moveFocus(1, true), up: () => moveFocus(-1, true),
  nextPage: () => void navigatePage(pageTarget(1)), previousPage: () => void navigatePage(pageTarget(-1)),
  mode: () => setMode(state.mode === 'word' ? 'sentence' : 'word'),
  highlight: () => toggleMark('highlight'), underline: () => toggleMark('underline'),
  note: () => writeHere('note'), question: () => writeHere('question'),
  undo: () => undo(), redo: () => undo(true),
  ...Object.fromEntries(Object.keys(palette).map(color => [color, () => $("colors").querySelector(`[data-color="${color}"]`).click()])),
  nextQuestion: () => nextQuestion(1), previousQuestion: () => nextQuestion(-1),
  askChatGPT: () => { if (ask.id && !$("aiPanel").hidden && !$("aiAskBox").hidden) press('aiAsk'); },
  study: () => { if (!$("studyButton").hidden) press('studyButton'); },
  search: () => openSearch(), save: () => void saveToPDF(), select: () => setSelectMode(!selectMode),
  open: () => void chooseFile(), recents: () => press('recentsButton'), home: () => press('homeLink'),
  exportNotes: () => { if (state.marks.length) void exportNotes(); else toast('There are no notes to export yet.'); },
  fullscreen: () => void toggleFullscreen(), sidebar: () => press('sidebarToggle'),
  zoomIn: () => zoom(.15), zoomOut: () => zoom(-.15), zoomFit: () => press('zoomLabel'),
  layout: () => { const layout = $("bookLayout"); if (layout.disabled) return; layout.value = layout.value === 'single' ? 'spread' : 'single'; layout.dispatchEvent(new Event('change')); },
  help: () => settings.open('keys'), settings: () => settings.open(),
};
const REPEATS = new Set(['next', 'previous', 'down', 'up', 'nextPage', 'previousPage', 'undo', 'redo', 'zoomIn', 'zoomOut']);
const AT_HOME = new Set(['open', 'recents', 'help', 'settings', 'fullscreen']); // Without an open PDF.
const WHILE_TYPING = new Set(['search', 'save', 'askChatGPT', 'fullscreen']);
/** The question after or before the open one, or after the reading place. */
function nextQuestion(direction) {
  if (ask.id) { press(direction > 0 ? 'askNext' : 'askPrevious'); return; }
  const all = sortedMarks().filter(m => m.question), here = state.words[state.index];
  if (!all.length || !here) return;
  const at = positionOf(here), next = direction > 0 ? all.find(m => comparePosition(m.start, at) > 0) : all.findLast(m => comparePosition(m.start, at) < 0);
  const mark = next || all.at(direction > 0 ? 0 : -1);
  void goTo(mark.start).then(() => editAt(mark));
}
document.addEventListener("keydown", (e) => {
  if (e.defaultPrevented || document.querySelector("dialog[open]")) return;
  const typing = e.target.matches('input,textarea,select,[contenteditable="true"]');
  const id = shortcuts.action(e);
  if (id) {
    // In a field, plain keys are text; only combinations and function keys can be shortcuts.
    if (typing && !(WHILE_TYPING.has(id) && (e.ctrlKey || e.metaKey || /^F\d+$/.test(e.key)))) return;
    if (/^( |Enter)$/.test(e.key) && e.target.closest('button,a,summary')) return; // These press the focused control.
    if (state.ready ? state.navigating && !WHILE_TYPING.has(id) : !(AT_HOME.has(id) && !document.body.classList.contains('reading'))) return;
    e.preventDefault();
    if (!e.repeat || REPEATS.has(id)) RUN[id]();
    return;
  }
  if (e.key === 'Escape' && !typing && state.ready && !state.navigating) {
    pageSelection()?.removeAllRanges();
    closeMarkMenu();
    state.pending = null;
    paint();
    updatePosition();
  }
});
/** From the app's own menus. */
function menuCommand(name) {
  const field = document.activeElement?.matches('input,textarea,[contenteditable="true"]');
  if (field && (name === 'undo' || name === 'redo')) document.execCommand(name);
  else if (!document.querySelector('dialog[open]') && (state.ready ? !state.navigating : AT_HOME.has(name))) RUN[name]?.();
}
const desktop = createDesktop({ leave, toast, settings, news: createNews({ settings }), command: menuCommand, folder: () => library?.folder,
  open: id => libraryReady.then(() => openFromDisk(id)) });
/** Tooltips and hints name the keys in use. */
function describeKeys(node) {
  node.dataset.title ??= node.title;
  const keys = shortcuts.all(node.dataset.keys);
  node.title = keys.length ? `${node.dataset.title} (${keys.join(' or ')})` : node.dataset.title;
}
shortcuts.onChange(() => {
  for (const node of document.querySelectorAll('[data-keys]')) describeKeys(node);
  for (const node of document.querySelectorAll('[data-key]')) node.textContent = shortcuts.text(node.dataset.key) || '–';
  for (const node of document.querySelectorAll('[data-combo]')) node.textContent = comboLabel(normalizeCombo(node.dataset.combo));
  if (state.ready) updatePosition();
  renderMarks();
});
const draggingImages = transfer => {
  const files = [...transfer.items].filter(item => item.kind === 'file');
  return files.length > 0 && files.every(item => item.type.startsWith('image/'));
};
document.addEventListener("dragenter", (e) => {
  if (draggingImages(e.dataTransfer)) {
    e.preventDefault();
    $("askPanel").classList.toggle('dropping', Boolean(ask.id));
    return;
  }
  if (e.dataTransfer.types.includes("Files")) {
    e.preventDefault();
    dragDepth++;
    $("dropOverlay").hidden = false;
  }
});
document.addEventListener("dragover", (e) => {
  if (e.dataTransfer.types.includes("Files")) {
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  }
});
document.addEventListener("dragleave", (e) => {
  e.preventDefault();
  if (!e.relatedTarget) $("askPanel").classList.remove('dropping');
  if (--dragDepth <= 0) {
    dragDepth = 0;
    $("dropOverlay").hidden = true;
  }
});
document.addEventListener("drop", async (e) => {
  e.preventDefault();
  dragDepth = 0;
  $("dropOverlay").hidden = true;
  $("askPanel").classList.remove('dropping');
  const files = [...e.dataTransfer.files];
  if (files.length && files.every(f => f.type.startsWith('image/'))) {
    if (ask.id) void ask.addFiles(files);
    else toast('Open a question first, then drop images into its answer.');
    return;
  }
  if (files.length > 1)
    toast("Opening the first PDF. Open one document at a time.");
  const index = Math.max(0, files.findIndex((f) => /\.pdf$/i.test(f.name) || f.type === "application/pdf"));
  // Must be requested before the event ends; only real file drops provide one.
  const item = [...e.dataTransfer.items].filter(i => i.kind === 'file')[index];
  const pending = item?.getAsFileSystemHandle?.();
  const handle = pending ? await Promise.race([pending.catch(() => null), new Promise(r => setTimeout(r, 800, null))]) : null;
  void openPDF(files[index], handle?.kind === 'file' ? { handle } : {});
});
renderResults();
renderMarks();
updateControls();
