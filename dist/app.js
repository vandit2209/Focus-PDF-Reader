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
pdfjs.GlobalWorkerOptions.workerSrc = "./vendor/pdf.worker.mjs";
const $ = (id) => document.getElementById(id);
const palette = {
  yellow: "#f3d669",
  red: "#ef9498",
  blue: "#81b9ed",
  green: "#a3cf94",
};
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
  redo: [],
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
  $("sidebarToggle").title = sidebarCollapsed ? 'Show page sidebar' : 'Hide page sidebar';
}
syncSidebar();
let toastTimer,
  dragDepth = 0;
function toast(message) {
  $("toast").textContent = message;
  $("toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("toast").hidden = true), 4800);
}
const recentFiles = createRecentFiles({
  onOpen: (file, metadata) => openPDF(file, metadata),
  onError: toast,
});
function status(message) {
  $("status").textContent = message;
}
function save() {
  if (!state.key) return;
  try {
    localStorage.setItem(
      state.key,
      JSON.stringify({
        marks: state.marks,
        position: state.words[state.index]?.page === state.current
          ? positionOf(state.words[state.index]) : { page: state.current, offset: 0 },
        legacy: state.legacy,
        mode: state.mode,
      }),
    );
  } catch {
    toast(
      "Browser storage is unavailable or full. Marks will only last for this session.",
    );
  }
}
function positionOf(word) {
  return word ? { page: word.page, offset: word.offset } : null;
}
function validPosition(p) {
  return p && Number.isInteger(p.page) && p.page >= 0 && p.page < state.pages.length &&
    Number.isInteger(p.offset) && p.offset >= 0;
}
function validMark(m) {
  return ["highlight", "underline"].includes(m.type) && Object.hasOwn(palette, m.color);
}
function restore() {
  try {
    const saved = JSON.parse(localStorage.getItem(state.key));
    const legacy = saved?.legacy || (!saved && JSON.parse(localStorage.getItem(state.key.replace(':v2:', ':v1:'))));
    if (saved) {
      state.marks = (Array.isArray(saved.marks) ? saved.marks : []).filter(m =>
        validMark(m) && validPosition(m.start) && validPosition(m.end) && comparePosition(m.start, m.end) <= 0);
      state.restorePosition = validPosition(saved.position) ? saved.position : null;
    }
    if (legacy) {
      state.legacy = { ...legacy, marks: (Array.isArray(legacy.marks) ? legacy.marks : []).filter(m =>
        validMark(m) && Number.isInteger(m.start) && m.start >= 0 && Number.isInteger(m.end) && m.end >= m.start) };
    }
    state.mode = (saved || legacy)?.mode === 'sentence' ? 'sentence' : 'word';
  } catch { /* Unavailable or stale storage must never stop reading. */ }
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
    state.marks.push({ ...m, start, end });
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
    "wordMode",
    "sentenceMode",
    "undoButton",
  ])
    $(id).disabled = !state.ready || state.navigating || !state.pages[state.current]?.wordIds.length;
  $("undoButton").disabled ||= !state.marks.length;
  $("highlightButton").classList.toggle(
    "active",
    state.pending?.type === "highlight",
  );
  $("underlineButton").classList.toggle(
    "active",
    state.pending?.type === "underline",
  );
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
const GUTTER = 16, EDGE = 12;
function fitScale(page, spread) {
  const viewport = $("viewport");
  const width = Math.max(80, viewport.clientWidth - 2 * EDGE - (spread ? 0 : GUTTER)) / (spread ? 2 : 1);
  const height = Math.max(80, viewport.clientHeight - 2 * EDGE);
  const fitWidth = width / page.width, fitPage = Math.min(fitWidth, height / page.height);
  if (fitMode === 'width') return fitWidth;
  if (fitMode === 'page') return fitPage;
  return Math.min(fitWidth, Math.max(fitPage, COMFORT[spread ? 'spread' : 'single'] / page.width));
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
  const step = pixelStep(), snap = length => Math.round(length / step) * step;
  const visible = visiblePages().map(i => state.pages[i]).filter(p => p?.shell);
  const active = state.pages[state.current];
  if (!active?.shell) return;
  const base = {
    width: Math.max(...visible.map(p => p.width), active.width),
    height: Math.max(...visible.map(p => p.height), active.height),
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
  const spine = spread ? size.width : GUTTER;
  const center = (room, length) => snap(Math.max(EDGE, (room - length) / 2));
  for (const [name, value] of [['page-width', size.width], ['page-height', size.height], ['spine-x', spine],
    ['page-left', center($("viewport").clientWidth, spine + size.width)],
    ['page-top', center($("viewport").clientHeight, size.height)]])
    $("pages").style.setProperty(`--${name}`, `${value}px`);
  $("zoomLabel").textContent = state.zoom ? `${Math.round(state.zoom * 100)}%` : "Fit";
  scheduleRefine();
}
function drawRange(start, end, type, color, extra) {
  const continuous =
    type === "highlight" || (type === "focus" && state.mode === "sentence");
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
      background: palette[color] || "",
    });
    state.pages[r.page].marks.append(node);
  }
}
function anchoredRange(start, end) {
  const indices = state.words.flatMap((w, i) =>
    comparePosition(positionOf(w), start) >= 0 && comparePosition(positionOf(w), end) <= 0 ? [i] : []);
  return indices.length ? [indices[0], indices.at(-1)] : null;
}
function pendingRange() {
  const focus = focusRange(state.index, state.mode, state.sentences);
  const hereStart = positionOf(state.words[focus[0]]), hereEnd = positionOf(state.words[focus[1]]);
  return [comparePosition(state.pending.start, hereStart) < 0 ? state.pending.start : hereStart,
    comparePosition(state.pending.end, hereEnd) > 0 ? state.pending.end : hereEnd];
}
function paint() {
  for (const p of state.pages) p.marks?.replaceChildren();
  for (const m of state.marks) {
    const range = anchoredRange(m.start, m.end);
    if (range) drawRange(...range, m.type, m.color, "saved");
  }
  if (state.words.length && state.pages[state.current]?.wordIds.length) {
    const focus = focusRange(state.index, state.mode, state.sentences);
    drawRange(...focus, "focus");
    if (state.pending) {
      const range = anchoredRange(...pendingRange());
      if (range) drawRange(...range, state.pending.type, state.color, "preview");
    }
  }
  updateControls();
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
  status(state.pending
    ? `${state.pending.type === 'highlight' ? 'Highlight' : 'Underline'} preview · move to the end, then Ctrl+${state.pending.type === 'highlight' ? 'H' : 'U'} to finish · Esc to cancel`
    : word && word.page === state.current
      ? `${state.mode === 'word' ? 'Word' : 'Sentence'} focus · ${word.text.slice(0, 65)} · Arrow keys to move`
      : 'No selectable text on this page · use the page controls to continue.');
}
function keepVisible() {
  if (!state.words.length || !state.pages[state.current]?.wordIds.length) return;
  const viewport = $("viewport"),
    viewBox = viewport.getBoundingClientRect();
  const visibleTop = viewBox.top;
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
function setMode(mode) {
  state.mode = mode;
  paint();
  updatePosition();
  keepVisible();
  save();
}
function toggleMark(type) {
  if (!state.ready || state.navigating || !state.pages[state.current]?.wordIds.length) return;
  if (state.pending?.type === type) {
    const [start, end] = pendingRange();
    state.marks.push({ start, end, type, color: state.color });
    state.pending = null;
    state.redo = [];
    save();
  } else {
    const [start, end] = focusRange(state.index, state.mode, state.sentences);
    state.pending = { start: positionOf(state.words[start]), end: positionOf(state.words[end]), type };
  }
  paint();
  updatePosition();
}
function undo(redo = false) {
  if (state.pending) {
    state.pending = null;
    paint();
    updatePosition();
    return;
  }
  const from = redo ? state.redo : state.marks,
    to = redo ? state.marks : state.redo;
  if (from.length) {
    to.push(from.pop());
    save();
    paint();
    updatePosition();
  }
}
const MAX_PIXELS = 48e6; // Largest bitmap for a page being read (about 192 MB).
const SMOOTH_PIXELS = 12e6; // Budget for hidden neighbors and for oversampling 1x displays.
function rasterRatio(p) {
  const dpr = devicePixelRatio || 1;
  const area = p.width * p.height * p.scale ** 2;
  // A bent page samples between pixels, so ordinary displays get a doubled raster when
  // it is affordable. Only whole multiples: anything between would soften resting text.
  const doubled = dpr * Math.ceil(2 / dpr);
  const density = area * doubled ** 2 <= SMOOTH_PIXELS ? Math.max(dpr, doubled) : dpr;
  const budget = p.shell.classList.contains('visible-page') || p.turning ? MAX_PIXELS : SMOOTH_PIXELS;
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
        });

      }
    }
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
  Object.assign(p, { shell: null, inner: null, canvas: null, marks: null, textLayer: null,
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
  inner.append(canvas, layer, marks);
  shell.append(inner);
  $("pages").append(shell);
  Object.assign(p, { pdfPage, viewport, width: viewport.width, height: viewport.height,
    shell, inner, canvas, marks, scale: 1, words: [] });
  showCurrent();
  // Hidden neighbors still have layout so PDF.js character ranges stay accurate.
  const content = await pdfPage.getTextContent();
  if (generation !== state.generation) return;
  p.textLayer = new pdfjs.TextLayer({ textContentSource: content, container: layer, viewport });
  await p.textLayer.render();
  if (generation !== state.generation) return;
  extractWords(p, p.textLayer, content);
  state.counts[p.number - 1] = p.words.length;
  if (!p.words.length) {
    const message = document.createElement('div');
    message.className = 'page-message';
    message.textContent = 'This page has no selectable text. Reading focus and text marks need an OCR text layer.';
    shell.append(message);
  }
  inner.addEventListener('click', e => {
    const id = hitWord(p, e);
    if (id >= 0) {
      setIndex(id, false);
      $("viewport").focus({ preventScroll: true });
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
  state.userMoved = true;
  state.restorePosition = null;
  const generation = state.generation, previous = state.current;
  const previousPosition = positionOf(state.words[state.index]);
  const previousScroll = { top: $("viewport").scrollTop, left: $("viewport").scrollLeft };
  const backwards = target < previous;
  const turning = spreadStart(target) !== spreadStart(previous);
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
        $("viewport").scrollLeft = 0;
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
      $("viewport").focus({ preventScroll: true });
    }
  }
}
const THUMB_ROW = 158;
function buildPageList() {
  const spacer = document.createElement('div');
  spacer.className = 'page-list-spacer';
  spacer.style.height = `${state.pages.length * THUMB_ROW}px`;
  $("pageList").replaceChildren(spacer);
  scrollSidebarToPage(state.current);
}
function scrollSidebarToPage(index) {
  const list = $("pageList");
  if (index * THUMB_ROW < list.scrollTop || (index + 1) * THUMB_ROW > list.scrollTop + list.clientHeight)
    list.scrollTop = Math.max(0, index * THUMB_ROW - THUMB_ROW);
  requestThumbnails();
}
function requestThumbnails() {
  if (!state.pdf || !$("pageList").clientHeight) return;
  const first = Math.min(state.pages.length - 1, Math.floor($("pageList").scrollTop / THUMB_ROW));
  const count = Math.min(state.pages.length, Math.max(5, Math.ceil($("pageList").clientHeight / THUMB_ROW) + 1));
  const start = Math.max(0, Math.min(first, state.pages.length - count));
  state.thumbDesired = new Set(Array.from({ length: count }, (_, i) => start + i));
  for (const p of state.pages) {
    if (p.button && !state.thumbDesired.has(p.number - 1)) {
      p.thumbTask?.cancel();
      p.button.remove();
      p.button = null;
      if (p.thumbnail) p.thumbnail.width = p.thumbnail.height = 0;
      p.thumbnail = null;
    }
  }
  for (const i of state.thumbDesired) {
    const p = state.pages[i];
    if (p.button) continue;
    const button = document.createElement('button');
    button.className = 'page-link';
    button.dataset.page = i;
    button.style.top = `${i * THUMB_ROW}px`;
    button.setAttribute('aria-label', `Page ${i + 1}`);
    const preview = document.createElement('div');
    preview.className = 'thumbnail';
    preview.textContent = i + 1;
    const label = document.createElement('span');
    label.textContent = `Page ${i + 1}`;
    button.append(preview, label);
    button.onclick = () => void navigatePage(i);
    $("pageList").firstChild.append(button);
    p.button = button;
  }
  if (state.ready) updatePosition();
  void warmThumbnails();
}
async function warmThumbnails() {
  if (state.thumbLoading) return;
  const generation = state.generation, pdf = state.pdf;
  state.thumbLoading = true;
  try {
    while (generation === state.generation) {
      const i = [...state.thumbDesired].find(i => !state.pages[i].thumbnail && !state.pages[i].thumbFailed);
      if (i === undefined) break;
      const p = state.pages[i], button = p.button;
      const pdfPage = await pdf.getPage(i + 1);
      if (generation !== state.generation) return;
      if (button !== p.button) continue;
      const base = pdfPage.getViewport({ scale: 1 });
      const viewport = pdfPage.getViewport({ scale: Math.min(108 / base.width, 116 / base.height) * Math.min(devicePixelRatio || 1, 2) });
      const canvas = document.createElement('canvas');
      canvas.setAttribute('aria-hidden', 'true');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      p.thumbnail = canvas;
      try {
        p.thumbTask = pdfPage.render({ canvasContext: canvas.getContext('2d'), viewport });
        await p.thumbTask.promise;
        if (generation === state.generation && button === p.button) {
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
    travel: (state.layout === 'spread' ? 2 : 1) * parseFloat($("pages").style.getPropertyValue('--page-width')),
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
  if (edge) {
    beginDrag(e, Number(edge.dataset.turnDirection), originY);
  } else if (leaf && e.pointerType === 'mouse' && e.button === 0 && !state.pending && !state.navigating && state.ready) {
    // Delay page-body grabs so ordinary word clicks keep their reading behavior.
    const leafBounds = leaf.getBoundingClientRect();
    const single = state.layout === 'single';
    queueDrag(e, single ? (e.clientX < leafBounds.x + leafBounds.width / 2 ? -1 : 1)
      : leaf.classList.contains('left-page') ? -1 : 1, originY, single);
  }
});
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
  if (pendingDrag?.event.pointerId === e.pointerId) cancelPendingDrag();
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

async function openPDF(file, metadata = {}) {
  if (!file) return;
  if (!/\.pdf$/i.test(file.name) && file.type !== "application/pdf") {
    toast("Please choose a PDF file.");
    return;
  }
  save();
  const generation = ++state.generation;
  state.ready = false;
  cancelPendingDrag();
  if (drag) { drag.commit = false; drag.release(); drag = null; }
  book.clear();
  for (const p of state.pages) { p.job?.task?.cancel(); p.job = null; p.thumbTask?.cancel(); p.textLayer?.cancel(); }
  if ($("passwordDialog").open) $("passwordDialog").close("cancel");
  await state.task?.destroy();
  if (generation !== state.generation) return;
  Object.assign(state, {
    pages: [],
    words: [],
    sentences: [],
    marks: [],
    redo: [],
    pending: null,
    index: 0,
    key: null,
    pdf: null,
    current: 0, desired: new Set(), loading: null, navigating: false, turnSlots: null, turnSize: null,
    thumbDesired: new Set(), thumbLoading: null, counts: [], legacy: null,
    restorePosition: null, userMoved: false,
  });
  $("welcome").hidden = true;
  $("reader").hidden = false;
  document.body.classList.add('reading');
  $("readerToolbar").append($("headerActions"));
  $("pages").replaceChildren();
  $("viewport").scrollTop = 0;
  $("pageList").replaceChildren();
  $("fileName").textContent = file.name;
  $("fileInfo").textContent = "Opening document…";
  $("pageCount").textContent = "";
  $("position").textContent = "";
  updateControls();
  status("Opening PDF…");
  try {
    const data = new Uint8Array(await file.arrayBuffer());
    if (generation !== state.generation) return;
    state.task = pdfjs.getDocument({
      data,
      cMapUrl: "./vendor/cmaps/",
      cMapPacked: true,
      standardFontDataUrl: "./vendor/standard_fonts/",
      wasmUrl: "./vendor/wasm/",
      isEvalSupported: false,
    });
    state.task.onPassword = (update, reason) =>
      askPassword(update, reason, generation);
    const pdf = await state.task.promise;
    if (generation !== state.generation) return;
    state.pdf = pdf;
    state.pages = Array.from({ length: pdf.numPages }, (_, i) => ({ number: i + 1, wordIds: [], words: [] }));
    state.key = `margin:v2:${pdf.fingerprints[0]}`;
    $("pageCount").textContent = pdf.numPages;
    restore();
    state.current = state.restorePosition?.page ?? 0;
    buildPageList();
    state.desired = new Set(cacheWindow(state.current));
    await loadPage(state.pages[state.current], generation);
    if (generation !== state.generation) return;
    state.ready = true;
    showCurrent();
    applyRestoredPosition();
    paint();
    updatePosition();
    const summary = `${pdf.numPages} ${pdf.numPages === 1 ? 'page' : 'pages'}`;
    $("fileInfo").textContent = summary;
    // Browser storage can be slow or stuck. Reading never waits for it.
    recentFiles.remember(file, metadata)
      .catch(() => {
        if (generation === state.generation)
          toast('This PDF opened, but could not be saved to Recents. Browser storage may be unavailable or full.');
      })
      .then(() => { if (generation === state.generation) $("fileInfo").textContent = `${summary} · saved locally`; });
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
$("openButton").onclick = $("dropZone").onclick = () => $("fileInput").click();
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
$("helpButton").onclick = () => $("helpDialog").showModal();
$("closeHelp").onclick = () => $("helpDialog").close();
window.addEventListener("resize", () => {
  layoutPages();
  requestThumbnails();
});
window.addEventListener("pagehide", save);
document.addEventListener("keydown", (e) => {
  if (
    document.querySelector("dialog[open]") ||
    e.target.matches('input,textarea,select,[contenteditable="true"]') ||
    !state.ready || state.navigating
  )
    return;
  const key = e.key.toLowerCase();
  if (['pagedown', 'pageup'].includes(key)) {
    e.preventDefault();
    void navigatePage(pageTarget(key === 'pagedown' ? 1 : -1));
    return;
  }
  if (e.ctrlKey && !e.metaKey && !e.altKey && ["h", "s", "u"].includes(key)) {
    e.preventDefault();
    if (e.repeat) return;
    if (key === "s") setMode(state.mode === "word" ? "sentence" : "word");
    else toggleMark(key === "h" ? "highlight" : "underline");
    return;
  }
  if ((e.ctrlKey || e.metaKey) && key === "z") {
    e.preventDefault();
    undo(e.shiftKey);
    return;
  }
  if (key === "escape") {
    state.pending = null;
    paint();
    updatePosition();
    return;
  }
  if (
    !e.ctrlKey &&
    !e.metaKey &&
    !e.altKey &&
    ["arrowleft", "arrowright", "arrowup", "arrowdown"].includes(key)
  ) {
    e.preventDefault();
    const direction = ["arrowleft", "arrowup"].includes(key) ? -1 : 1;
    if (!state.pages[state.current]?.wordIds.length) {
      void navigatePage(state.current + direction);
      return;
    }
    const next =
      state.mode === "word" && ["arrowup", "arrowdown"].includes(key)
        ? verticalIndex(state.words, state.index, direction)
        : nextIndex(
            state.index,
            direction,
            state.mode,
            state.sentences,
            state.words.length,
          );
    if (next === state.index) void navigatePage(state.current + direction, { lastWord: direction < 0 });
    else setIndex(next);
  }
});
document.addEventListener("dragenter", (e) => {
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
  if (--dragDepth <= 0) {
    dragDepth = 0;
    $("dropOverlay").hidden = true;
  }
});
document.addEventListener("drop", (e) => {
  e.preventDefault();
  dragDepth = 0;
  $("dropOverlay").hidden = true;
  const files = [...e.dataTransfer.files];
  if (files.length > 1)
    toast("Opening the first PDF. Open one document at a time.");
  void openPDF(
    files.find((f) => /\.pdf$/i.test(f.name) || f.type === "application/pdf") ||
      files[0],
  );
});
updateControls();
