/** Draws a page as it looks, without its annotations, `size` pixels along its longer side. */
export async function drawPage(source, number, size, canvas = document.createElement('canvas')) {
  const page = await source.getPage(number), view = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: size / Math.max(view.width, view.height) });
  canvas.width = Math.max(1, Math.ceil(viewport.width));
  canvas.height = Math.max(1, Math.ceil(viewport.height));
  await page.render({ canvasContext: canvas.getContext('2d'), viewport, annotationMode: 0 }).promise;
  return canvas;
}
