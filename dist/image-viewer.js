import { fitView, clampView, zoomAt } from './pan-zoom.js';

/** Drag to move, wheel or pinch to zoom, double-click to toggle. */
export function createViewer(element, onZoom = () => {}) {
  const img = document.createElement('img');
  img.draggable = false;
  img.alt = '';
  element.append(img);
  let size = null, view = null, fitted = true;
  const pointers = new Map();
  const box = () => ({ w: element.clientWidth, h: element.clientHeight });
  function show(next) {
    view = next;
    img.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
    element.dataset.scale = view.scale.toFixed(4);
    element.classList.toggle('can-pan', size.w * view.scale > box().w + 1 || size.h * view.scale > box().h + 1);
    onZoom(view.scale);
  }
  function fit() { if (size && box().w) { fitted = true; show(fitView(box(), size)); } }
  function zoom(factor, px = box().w / 2, py = box().h / 2) {
    if (!size) return;
    fitted = false;
    show(zoomAt(view, factor, px, py, box(), size));
  }
  function pan(dx, dy) {
    if (!size) return;
    fitted = false;
    show(clampView({ ...view, x: view.x + dx, y: view.y + dy }, box(), size));
  }
  const local = e => { const r = element.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  element.addEventListener('wheel', e => {
    if (!size) return;
    e.preventDefault();
    const { x, y } = local(e);
    zoom(Math.exp(-Math.max(-120, Math.min(120, e.deltaY * (e.deltaMode ? 24 : 1))) * (e.ctrlKey ? .01 : .0025)), x, y);
  }, { passive: false });
  element.addEventListener('pointerdown', e => {
    if (!size || e.button !== 0 || e.target.closest('button')) return;
    e.preventDefault();
    element.focus({ preventScroll: true });
    element.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, local(e));
    element.classList.add('panning');
  });
  element.addEventListener('pointermove', e => {
    const before = pointers.get(e.pointerId);
    if (!before) return;
    const now = local(e);
    if (pointers.size === 2) {
      const other = [...pointers].find(([id]) => id !== e.pointerId)[1];
      const spread = p => Math.hypot(p.x - other.x, p.y - other.y);
      pan((now.x - before.x) / 2, (now.y - before.y) / 2);
      if (spread(before) > 4) zoom(spread(now) / spread(before), (now.x + other.x) / 2, (now.y + other.y) / 2);
    } else pan(now.x - before.x, now.y - before.y);
    pointers.set(e.pointerId, now);
  });
  for (const type of ['pointerup', 'pointercancel']) element.addEventListener(type, e => {
    pointers.delete(e.pointerId);
    if (!pointers.size) element.classList.remove('panning');
  });
  element.addEventListener('dblclick', e => {
    if (e.target.closest('button')) return;
    const { x, y } = local(e);
    if (fitted) zoom(2.5, x, y); else fit();
  });
  element.addEventListener('keydown', e => {
    const step = 60, keys = { '+': () => zoom(1.3), '=': () => zoom(1.3), '-': () => zoom(1 / 1.3), 0: fit,
      ArrowLeft: () => pan(step, 0), ArrowRight: () => pan(-step, 0), ArrowUp: () => pan(0, step), ArrowDown: () => pan(0, -step) };
    if (!keys[e.key] || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key.startsWith('Arrow') && !element.classList.contains('can-pan')) return;
    e.preventDefault();
    e.stopPropagation();
    keys[e.key]();
  });
  new ResizeObserver(() => {
    if (!size || !box().w) return;
    if (fitted) fit(); else show(clampView(view, box(), size));
  }).observe(element);
  return {
    fit, zoom,
    /** @param info { url, width, height, name } or null */
    load(info) {
      pointers.clear();
      size = info && { w: info.width, h: info.height };
      img.hidden = !info;
      if (!info) { img.removeAttribute('src'); return; }
      Object.assign(img.style, { width: `${info.width}px`, height: `${info.height}px` });
      img.src = info.url;
      img.alt = info.name || 'Answer image';
      fit();
    },
  };
}
