/** The width of a panel beside the page, changed by dragging its edge or with the arrow keys. */
export function sizePanel({ panel, handle, store, onLayout }) {
  const bounds = () => [300, Math.max(300, Math.min(1100, document.getElementById('reader').clientWidth * .62))];
  let width = 400;
  try { width = Number(localStorage.getItem(store)) || 400; } catch {}
  /** Shows the chosen width as far as the window allows, without forgetting it. */
  function fitWidth() {
    const [least, most] = bounds(), fitted = Math.round(Math.max(least, Math.min(most, width)));
    panel.style.width = `${fitted}px`;
    handle.setAttribute('aria-valuenow', fitted);
    return fitted;
  }
  function setWidth(value) { width = value; width = fitWidth(); }
  function keepWidth() { try { localStorage.setItem(store, width); } catch {} onLayout(); }
  let sizing = null, frame = 0;
  handle.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    e.preventDefault();
    sizing = { x: e.clientX, width: fitWidth() };
    handle.setPointerCapture(e.pointerId);
  });
  handle.addEventListener('pointermove', e => {
    if (!sizing) return;
    setWidth(sizing.width + sizing.x - e.clientX);
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(onLayout);
  });
  for (const type of ['pointerup', 'pointercancel']) handle.addEventListener(type, () => { if (sizing) { sizing = null; keepWidth(); } });
  handle.addEventListener('keydown', e => {
    const move = { ArrowLeft: 40, ArrowRight: -40 }[e.key];
    if (!move) return;
    e.preventDefault();
    e.stopPropagation();
    setWidth(fitWidth() + move);
    keepWidth();
  });
  window.addEventListener('resize', fitWidth);
  return fitWidth;
}
