import { createViewer } from './image-viewer.js';
import { placePictures, renderRich } from './rich-text.js';

/** The question panel: one question, its written answer and its images, beside the page. */
export function createAskPanel({ find, list, edit, remove, goTo, images, documentKey, onLayout, toast, assistant }) {
  const $ = id => document.getElementById(id);
  const panel = $('askPanel'), dialog = $('imageDialog');
  let id = null, editing = false, viewed = null, shown = 0, loading = 0, adding = 0;
  const zoomText = scale => `${Math.round(scale * 100)}%`;
  const viewer = createViewer($('answerViewer'), scale => { $('viewerZoom').textContent = zoomText(scale); });
  const large = createViewer($('largeViewer'), scale => { $('largeZoom').textContent = zoomText(scale); });
  const current = () => id && find(id);
  const inAnswer = (mark, picture) => Boolean(mark?.answer?.includes(`](margin:${picture.id}`));
  /** Images below the answer; or, while one from the answer is enlarged, those in it. */
  let fromAnswer = false;
  const pictures = () => (current()?.images || []).filter(p => inAnswer(current(), p) === fromAnswer);

  async function showImage() {
    const turn = ++loading, all = pictures();
    shown = Math.max(0, Math.min(shown, all.length - 1));
    const picture = all[shown];
    if (!fromAnswer) $('answerViewer').hidden = $('viewerBar').hidden = !picture;
    const url = picture && await images.url(picture.id);
    if (turn !== loading) return;
    const info = picture && url ? { ...picture, url } : null;
    if (!fromAnswer) {
      $('imageMissing').hidden = !picture || Boolean(url);
      viewer.load(info);
    }
    if (dialog.open) {
      large.load(info);
      $('largeTitle').textContent = picture ? `${shown + 1} of ${all.length} · ${picture.name}` : '';
      $('largePrevious').disabled = $('largeNext').disabled = all.length < 2;
    }
    if (!fromAnswer) for (const [i, node] of [...$('answerThumbs').children].entries()) node.classList.toggle('active', i === shown);
  }
  function renderThumbs() {
    if (fromAnswer) return;
    const all = pictures();
    const signature = all.map(p => p.id).join();
    if ($('answerThumbs').dataset.signature === `${id}:${signature}`) return;
    $('answerThumbs').dataset.signature = `${id}:${signature}`;
    $('answerThumbs').replaceChildren(...all.map((picture, i) => {
      const item = document.createElement('div'), button = document.createElement('button'), drop = document.createElement('button');
      item.className = 'answer-thumb';
      button.className = 'thumb-image';
      button.setAttribute('aria-label', `Show image ${i + 1}: ${picture.name}`);
      button.onclick = () => { shown = i; void showImage(); };
      images.url(picture.id).then(url => {
        if (url) { const img = document.createElement('img'); img.src = url; img.alt = ''; button.append(img); }
        else button.textContent = '!';
      });
      drop.className = 'remove-thumb';
      drop.textContent = '×';
      drop.setAttribute('aria-label', `Remove image ${i + 1}`);
      drop.onclick = () => edit(id, { images: current().images.filter(p => p.id !== picture.id) });
      item.append(button, drop);
      return item;
    }));
    void showImage();
  }
  /** An answer is read formatted and written as text; an empty one is ready to write. */
  function showAnswer() {
    const text = $('askAnswer').value;
    if (!text.trim()) editing = true;
    $('askAnswer').hidden = !editing;
    $('answerView').hidden = editing;
    $('answerEdit').hidden = !text.trim();
    $('answerEdit').textContent = editing ? 'Show formatted' : 'Edit';
    if (editing) { viewed = null; $('answerView').replaceChildren(); }
    else if (viewed !== text) { viewed = text; void renderRich($('answerView'), text, { picture: images.url, onPicture: enlarge }); }
  }
  /** Reflect the mark without disturbing a field being typed in. */
  function sync() {
    const mark = current();
    if (!mark) { if (id) close(); return; }
    const { label, page, position, total } = list(mark);
    $('askTitle').textContent = label;
    $('askWhere').textContent = `${page} · ${position} of ${total}`;
    $('askPrevious').disabled = $('askNext').disabled = total < 2;
    $('askExcerpt').textContent = mark.text || 'Go to this sentence';
    $('askAnswered').checked = Boolean(mark.answered);
    for (const [field, key] of [['askQuestion', 'note'], ['askAnswer', 'answer']]) {
      if (document.activeElement === $(field) || $(field).value === (mark[key] || '')) continue;
      $(field).value = mark[key] || '';
      if (key === 'note') assistant?.questionChanged();
    }
    showAnswer();
    renderThumbs();
  }
  function open(next, focus = null) {
    const opening = !id, changed = id !== next;
    if (changed) { flush(); assistant?.stop(true); }
    id = next;
    panel.hidden = $('askResize').hidden = false;
    if (changed) {
      shown = 0;
      const mark = current();
      $('askQuestion').value = mark?.note || '';
      $('askAnswer').value = mark?.answer || '';
      panel.scrollTop = 0;
      editing = false;
      viewed = null;
    }
    sync();
    if (opening) { fitWidth(); onLayout(); }
    if (focus) $(focus !== 'answer' ? 'askQuestion' : editing ? 'askAnswer' : 'answerView').focus({ preventScroll: true });
  }
  function close() {
    if (!id) return;
    flush();
    assistant?.stop(true);
    if (dialog.open) dialog.close();
    id = null;
    loading++;
    panel.hidden = $('askResize').hidden = true;
    viewer.load(null);
    onLayout();
  }
  function flush() {
    if (!current()) return;
    const mark = current(), question = $('askQuestion').value.trim(), answer = $('askAnswer').value.replace(/\s+$/, '');
    if (question !== (mark.note || '')) edit(id, { note: question || undefined });
    if (answer !== (mark.answer || '')) edit(id, { answer: answer || undefined });
  }
  for (const [field, key] of [['askQuestion', 'note'], ['askAnswer', 'answer']]) {
    let timer;
    const store = () => {
      clearTimeout(timer);
      const mark = current();
      // One undo step per visit to a field, however many pauses there were while typing.
      if (mark && $(field).value !== (mark[key] || '')) edit(id, { [key]: $(field).value || undefined }, `${key}:${id}`);
    };
    $(field).addEventListener('input', () => { if (key === 'answer') $('answerEdit').hidden = !$(field).value.trim(); clearTimeout(timer); timer = setTimeout(store, 500); });
    $(field).addEventListener('change', store);
    $(field).addEventListener('blur', () => { store(); edit(null); });
  }
  assistant?.attach({
    current,
    mark() { flush(); return current(); },
    /** Keeps the pictures an answer uses and refers to them by their stored names. */
    async store(text, found) {
      const names = new Map(), added = [];
      for (const picture of placePictures(text, found, p => p.key).used) {
        try {
          const image = await images.add(picture.file, documentKey(), { compact: true });
          added.push(image);
          names.set(picture, image.id);
        } catch { /* Unreadable; the answer goes without it. */ }
      }
      return { text: placePictures(text, [...names.keys()], p => names.get(p)).text, images: added };
    },
    /** Adds below anything already written, as one undoable change. */
    answer(target, { text, images: added }) {
      if (id !== target) return;
      const written = $('askAnswer').value.trimEnd(), answer = written ? `${written}\n\n${text}` : text;
      $('askAnswer').value = answer;
      editing = false;
      edit(target, { answer, ...(added.length ? { images: [...(current().images || []), ...added].slice(0, 40) } : {}) });
      showAnswer();
    },
  });
  async function addFiles(files) {
    const target = id, wanted = [...files].filter(file => file.type.startsWith('image/'));
    if (!target || !wanted.length) return false;
    adding++;
    $('addImage').disabled = true;
    const added = [];
    for (const file of wanted) {
      try { added.push(await images.add(file, documentKey())); }
      catch (error) { toast(`${file.name || 'Image'} was not added: ${error.message}.`); }
    }
    $('addImage').disabled = --adding > 0;
    const mark = find(target);
    if (!mark || !added.length) return true;
    const all = [...(mark.images || []), ...added].slice(0, 40);
    if (id === target) shown = all.filter(p => !inAnswer(mark, p)).length - added.length;
    edit(target, { images: all });
    return true;
  }
  function step(direction) {
    const { next } = list(current(), direction);
    if (next) void goTo(next).then(() => open(next.id));
  }
  function openLarge() {
    if (!pictures().length) return;
    dialog.showModal();
    void showImage().then(() => $('largeViewer').focus());
  }
  function enlarge(name) {
    fromAnswer = true;
    shown = pictures().findIndex(p => p.id === name);
    if (shown < 0) { fromAnswer = false; shown = 0; return; }
    openLarge();
  }
  function cycle(direction) {
    const count = pictures().length;
    if (!count) return;
    shown = (shown + direction + count) % count;
    void showImage();
  }
  $('answerEdit').onclick = () => {
    flush();
    editing = !editing;
    showAnswer();
    if (editing) $('askAnswer').focus({ preventScroll: true });
  };
  $('askClose').onclick = () => { close(); $('viewport').focus({ preventScroll: true }); };
  $('askPrevious').onclick = () => step(-1);
  $('askNext').onclick = () => step(1);
  $('askExcerpt').onclick = () => { const mark = current(); if (mark) void goTo(mark); };
  $('askAnswered').onchange = e => edit(id, { answered: e.target.checked || undefined });
  $('askRemove').onclick = () => { const mark = current(); if (mark) { close(); remove(mark); $('viewport').focus({ preventScroll: true }); } };
  $('addImage').onclick = () => $('imageInput').click();
  $('imageInput').onchange = e => { void addFiles([...e.target.files]); e.target.value = ''; };
  $('viewerIn').onclick = () => viewer.zoom(1.4);
  $('viewerOut').onclick = () => viewer.zoom(1 / 1.4);
  $('viewerZoom').onclick = () => viewer.fit();
  $('viewerLarge').onclick = openLarge;
  $('largeIn').onclick = () => large.zoom(1.4);
  $('largeOut').onclick = () => large.zoom(1 / 1.4);
  $('largeZoom').onclick = () => large.fit();
  $('largePrevious').onclick = () => cycle(-1);
  $('largeNext').onclick = () => cycle(1);
  $('largeClose').onclick = () => dialog.close();
  dialog.addEventListener('keydown', e => {
    // Arrow keys move a zoomed image first; otherwise they change image.
    if (e.key === 'ArrowLeft') cycle(-1); else if (e.key === 'ArrowRight') cycle(1); else return;
    e.preventDefault();
  });
  dialog.addEventListener('close', () => {
    large.load(null);
    if (!fromAnswer) return;
    fromAnswer = false;
    shown = 0;
    if (current()) { renderThumbs(); void showImage(); }
  });
  panel.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    $('askClose').click();
  });
  document.addEventListener('paste', e => {
    const files = [...(e.clipboardData?.files || [])].filter(file => file.type.startsWith('image/'));
    if (!id || !files.length || document.querySelector('dialog[open]')) return;
    e.preventDefault();
    void addFiles(files);
  });
  // ---- Panel width
  const bounds = () => [300, Math.max(300, Math.min(1100, $('reader').clientWidth * .62))];
  let width = 400;
  try { width = Number(localStorage.getItem('margin:ask-width')) || 400; } catch {}
  /** Shows the chosen width as far as the window allows, without forgetting it. */
  function fitWidth() {
    const [least, most] = bounds(), fitted = Math.round(Math.max(least, Math.min(most, width)));
    panel.style.width = `${fitted}px`;
    $('askResize').setAttribute('aria-valuenow', fitted);
    return fitted;
  }
  function setWidth(value) { width = value; width = fitWidth(); }
  function keepWidth() { try { localStorage.setItem('margin:ask-width', width); } catch {} onLayout(); }
  let sizing = null, frame = 0;
  $('askResize').addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    e.preventDefault();
    sizing = { x: e.clientX, width: fitWidth() };
    $('askResize').setPointerCapture(e.pointerId);
  });
  $('askResize').addEventListener('pointermove', e => {
    if (!sizing) return;
    setWidth(sizing.width + sizing.x - e.clientX);
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(onLayout);
  });
  for (const type of ['pointerup', 'pointercancel']) $('askResize').addEventListener(type, () => { if (sizing) { sizing = null; keepWidth(); } });
  $('askResize').addEventListener('keydown', e => {
    const move = { ArrowLeft: 40, ArrowRight: -40 }[e.key];
    if (!move) return;
    e.preventDefault();
    e.stopPropagation();
    setWidth(fitWidth() + move);
    keepWidth();
  });
  window.addEventListener('resize', fitWidth);
  return { open, close, sync, flush, addFiles, get id() { return id; } };
}
