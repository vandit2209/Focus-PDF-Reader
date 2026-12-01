import * as pdfjs from "./vendor/pdf.mjs";
import {
  sentenceRanges,
  focusRange,
  annotationRange,
  nextIndex,
  verticalIndex,
} from "./reading.js";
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
  observer: null,
};
let toastTimer,
  dragDepth = 0;
function toast(message) {
  $("toast").textContent = message;
  $("toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("toast").hidden = true), 4800);
}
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
        index: state.index,
        mode: state.mode,
      }),
    );
  } catch {
    toast(
      "Browser storage is unavailable or full. Marks will only last for this session.",
    );
  }
}
function restore() {
  try {
    const saved = JSON.parse(localStorage.getItem(state.key));
    if (!saved) return;
    state.marks = (Array.isArray(saved.marks) ? saved.marks : []).filter(
      (m) =>
        Number.isInteger(m.start) &&
        Number.isInteger(m.end) &&
        m.start >= 0 &&
        m.end >= m.start &&
        m.end < state.words.length &&
        ["highlight", "underline"].includes(m.type) &&
        Object.hasOwn(palette, m.color),
    );
    state.index = Number.isInteger(saved.index)
      ? Math.max(0, Math.min(state.words.length - 1, saved.index))
      : 0;
    state.mode = saved.mode === "sentence" ? "sentence" : "word";
  } catch {
    /* A stale or unavailable cache must never stop opening a PDF. */
  }
}
function updateControls() {
  for (const id of [
    "highlightButton",
    "underlineButton",
    "wordMode",
    "sentenceMode",
    "undoButton",
  ])
    $(id).disabled = !state.ready || !state.words.length;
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
function layoutPages() {
  const available = Math.max(
    180,
    $("viewport").clientWidth - (innerWidth < 650 ? 32 : 64),
  );
  for (const p of state.pages) {
    p.scale = state.zoom ?? Math.min(available / p.width, 1.2);
    p.shell.style.width = `${p.width * p.scale}px`;
    p.shell.style.height = `${p.height * p.scale}px`;
    p.inner.style.transform = `scale(${p.scale})`;
    if (
      p.rendered &&
      p.shell.getBoundingClientRect().bottom > 0 &&
      p.shell.getBoundingClientRect().top < innerHeight
    )
      void renderCanvas(p, state.generation);
  }
  $("zoomLabel").textContent = state.zoom
    ? `${Math.round(state.zoom * 100)}%`
    : "Fit";
}
function drawRange(start, end, type, color, extra) {
  for (let i = start; i <= end; i++) {
    const word = state.words[i];
    if (!word) continue;
    for (const r of word.rects) {
      const node = document.createElement("div");
      node.className = `mark ${type} ${extra || ""}`;
      Object.assign(node.style, {
        left: `${r.x * 100}%`,
        top: `${r.y * 100}%`,
        width: `${r.w * 100}%`,
        height: `${r.h * 100}%`,
        background: palette[color] || "",
      });
      state.pages[word.page].marks.append(node);
    }
  }
}
function paint() {
  for (const p of state.pages) p.marks.replaceChildren();
  for (const m of state.marks)
    drawRange(m.start, m.end, m.type, m.color, "saved");
  if (state.words.length) {
    const focus = focusRange(state.index, state.mode, state.sentences);
    drawRange(...focus, "focus");
    if (state.pending) {
      const range = annotationRange(
        state.pending.anchor,
        state.index,
        state.mode,
        state.sentences,
      );
      drawRange(...range, state.pending.type, state.color, "preview");
    }
  }
  updateControls();
}
function updatePosition() {
  const word = state.words[state.index];
  if (!word) return;
  $("position").textContent = `Page ${word.page + 1} of ${state.pages.length}`;
  for (const button of $("pageList").children)
    button.classList.toggle(
      "active",
      Number(button.dataset.page) === word.page,
    );
  status(
    state.pending
      ? `${state.pending.type === "highlight" ? "Highlight" : "Underline"} preview · move to the end, then Ctrl+${state.pending.type === "highlight" ? "H" : "U"} to finish · Esc to cancel`
      : `${state.mode === "word" ? "Word" : "Sentence"} focus · ${word.text.slice(0, 65)} · Arrow keys to move`,
  );
}
function keepVisible() {
  if (!state.words.length) return;
  const viewport = $("viewport"),
    viewBox = viewport.getBoundingClientRect();
  const [start, end] = focusRange(state.index, state.mode, state.sentences);
  const boxes = [];
  for (let i = start; i <= end; i++) {
    const word = state.words[i],
      page = state.pages[word.page];
    const pageBox = page.shell.getBoundingClientRect();
    for (const r of word.rects)
      boxes.push({
        top: pageBox.top + r.y * page.height * page.scale,
        bottom: pageBox.top + (r.y + r.h) * page.height * page.scale,
        left: pageBox.left + r.x * page.width * page.scale,
        right: pageBox.left + (r.x + r.w) * page.width * page.scale,
      });
  }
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
    viewport.scrollTop += boxes[0].top - viewBox.top - 16;
  } else if (top < viewBox.top + margin)
    viewport.scrollTop += top - viewBox.top - margin;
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
  if (!state.ready || !state.words.length) return;
  state.index = Math.max(0, Math.min(state.words.length - 1, index));
  paint();
  updatePosition();
  if (scroll) keepVisible();
}
function setMode(mode) {
  state.mode = mode;
  paint();
  updatePosition();
  keepVisible();
  save();
}
function toggleMark(type) {
  if (!state.ready || !state.words.length) return;
  if (state.pending?.type === type) {
    const [start, end] = annotationRange(
      state.pending.anchor,
      state.index,
      state.mode,
      state.sentences,
    );
    state.marks.push({ start, end, type, color: state.color });
    state.pending = null;
    state.redo = [];
    save();
  } else state.pending = { anchor: state.index, type };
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
async function renderCanvas(p, generation) {
  const ratio = Math.min(4, (devicePixelRatio || 1) * Math.max(1, p.scale));
  if ((p.rendered && p.quality >= ratio) || p.rendering) return;
  p.rendering = true;
  try {
    p.canvas.width = Math.ceil(p.width * ratio);
    p.canvas.height = Math.ceil(p.height * ratio);
    p.renderTask = p.pdfPage.render({
      canvasContext: p.canvas.getContext("2d"),
      viewport: p.viewport,
      transform: ratio === 1 ? null : [ratio, 0, 0, ratio, 0, 0],
    });
    await p.renderTask.promise;
    if (generation === state.generation) {
      p.rendered = true;
      p.quality = ratio;
      p.shell.dataset.rendered = "true";
    }
  } catch (error) {
    if (
      generation === state.generation &&
      error.name !== "RenderingCancelledException"
    ) {
      toast(`Page ${p.number} could not render: ${error.message}`);
    }
  } finally {
    p.rendering = false;
  }
}
function extractWords(p, textLayer) {
  const parent = p.inner.getBoundingClientRect();
  for (const span of textLayer.textDivs) {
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
        const id = state.words.length;
        state.words.push({ text: match[0], page: p.number - 1, rects, span });
        p.wordIds.push(id);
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
async function openPDF(file) {
  if (!file) return;
  if (!/\.pdf$/i.test(file.name) && file.type !== "application/pdf") {
    toast("Please choose a PDF file.");
    return;
  }
  save();
  const generation = ++state.generation;
  state.ready = false;
  state.observer?.disconnect();
  for (const p of state.pages) p.renderTask?.cancel();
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
  });
  $("welcome").hidden = true;
  $("reader").hidden = false;
  $("pages").replaceChildren();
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
    state.key = `margin:v1:${pdf.fingerprints[0]}`;
    $("pageCount").textContent = pdf.numPages;
    state.observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries)
          if (e.isIntersecting) {
            const p = state.pages[Number(e.target.dataset.page)];
            if (p) void renderCanvas(p, generation);
          }
      },
      { root: $("viewport"), rootMargin: "900px 0px" },
    );
    for (let number = 1; number <= pdf.numPages; number++) {
      if (generation !== state.generation) return;
      status(`Preparing page ${number} of ${pdf.numPages}…`);
      const pdfPage = await pdf.getPage(number);
      if (generation !== state.generation) return;
      const viewport = pdfPage.getViewport({ scale: 1.35 });
      const shell = document.createElement("section");
      shell.className = "pdf-page";
      shell.dataset.page = number - 1;
      shell.setAttribute("aria-label", `Page ${number}`);
      const inner = document.createElement("div");
      inner.className = "page-inner";
      Object.assign(inner.style, {
        width: `${viewport.width}px`,
        height: `${viewport.height}px`,
      });
      inner.style.setProperty("--scale-factor", viewport.scale);
      inner.style.setProperty("--total-scale-factor", viewport.scale);
      const canvas = document.createElement("canvas");
      canvas.setAttribute("aria-hidden", "true");
      const layer = document.createElement("div");
      layer.className = "textLayer";
      const marks = document.createElement("div");
      marks.className = "marks-layer";
      marks.setAttribute("aria-hidden", "true");
      inner.append(canvas, layer, marks);
      shell.append(inner);
      $("pages").append(shell);
      const p = {
        number,
        pdfPage,
        viewport,
        width: viewport.width,
        height: viewport.height,
        shell,
        inner,
        canvas,
        marks,
        wordIds: [],
        scale: 1,
      };
      state.pages.push(p);
      layoutPages();
      const button = document.createElement("button");
      button.className = "page-link";
      button.dataset.page = number - 1;
      const numberLabel = document.createElement("span");
      numberLabel.textContent = number;
      button.append(numberLabel, document.createTextNode(`Page ${number}`));
      button.onclick = () => {
        if (p.wordIds.length && state.ready) setIndex(p.wordIds[0]);
        else shell.scrollIntoView({ block: "start" });
      };
      $("pageList").append(button);
      const content = await pdfPage.getTextContent();
      if (generation !== state.generation) return;
      const textLayer = new pdfjs.TextLayer({
        textContentSource: content,
        container: layer,
        viewport,
      });
      await textLayer.render();
      if (generation !== state.generation) return;
      extractWords(p, textLayer);
      if (!p.wordIds.length) {
        const message = document.createElement("div");
        message.className = "page-message";
        message.textContent =
          "This page has no selectable text. Reading focus and text marks need an OCR text layer.";
        shell.append(message);
      }
      inner.addEventListener("click", (e) => {
        const id = hitWord(p, e);
        if (id >= 0) {
          setIndex(id, false);
          $("viewport").focus({ preventScroll: true });
        }
      });
      inner.addEventListener("mousemove", (e) => {
        if (!state.pending || !state.ready) return;
        const id = hitWord(p, e);
        if (id >= 0 && id !== state.index) setIndex(id, false);
      });
      state.observer.observe(shell);
      if (number === 1) await renderCanvas(p, generation);
      // Yield between pages so loading progress and file replacement remain responsive.
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    if (generation !== state.generation) return;
    state.sentences = sentenceRanges(state.words);
    state.ready = true;
    restore();
    paint();
    $("fileInfo").textContent =
      `${pdf.numPages} ${pdf.numPages === 1 ? "page" : "pages"} · ${state.words.length.toLocaleString()} words · saved locally`;
    if (state.words.length) {
      updatePosition();
      keepVisible();
    } else
      status(
        "Image-only PDF · page viewing is available; text focus requires OCR.",
      );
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
    0.3,
    Math.min(2.5, (state.zoom ?? state.pages[0]?.scale ?? 1) + delta),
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
});
window.addEventListener("pagehide", save);
document.addEventListener("keydown", (e) => {
  if (
    document.querySelector("dialog[open]") ||
    e.target.matches('input,textarea,select,[contenteditable="true"]') ||
    !state.ready
  )
    return;
  const key = e.key.toLowerCase();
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
    ["arrowleft", "arrowright", "arrowup", "arrowdown"].includes(key) &&
    state.words.length
  ) {
    e.preventDefault();
    const direction = ["arrowleft", "arrowup"].includes(key) ? -1 : 1;
    setIndex(
      state.mode === "word" && ["arrowup", "arrowdown"].includes(key)
        ? verticalIndex(state.words, state.index, direction)
        : nextIndex(
            state.index,
            direction,
            state.mode,
            state.sentences,
            state.words.length,
          ),
    );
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
