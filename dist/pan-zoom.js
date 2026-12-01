/** Image view math: { scale, x, y } places an image inside a box, in CSS pixels. */
export const MAX_SCALE = 16;
export function fitView(box, image) {
  const scale = Math.min(box.w / image.w, box.h / image.h, 2); // Small images may grow, modestly.
  return center({ scale }, box, image);
}
function center(view, box, image) {
  return { ...view, x: (box.w - image.w * view.scale) / 2, y: (box.h - image.h * view.scale) / 2 };
}
/** Keep the image in the box: centered on an axis it fits, edge to edge on one it overflows. */
export function clampView(view, box, image) {
  const axis = (at, room, length) => length <= room ? (room - length) / 2 : Math.min(0, Math.max(room - length, at));
  return { scale: view.scale, x: axis(view.x, box.w, image.w * view.scale), y: axis(view.y, box.h, image.h * view.scale) };
}
/** Zoom by a factor while the image point under (px, py) stays there. */
export function zoomAt(view, factor, px, py, box, image) {
  const least = Math.min(fitView(box, image).scale, 1);
  const scale = Math.max(least, Math.min(MAX_SCALE, view.scale * factor)), k = scale / view.scale;
  return clampView({ scale, x: px - (px - view.x) * k, y: py - (py - view.y) * k }, box, image);
}
