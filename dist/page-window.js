/** A bounded neighborhood, including extra pages at either document edge. */
export function pageWindow(center, count, size = 5) {
  const start = Math.max(0, Math.min(center - Math.floor(size / 2), count - size));
  return Array.from({ length: Math.min(size, count) }, (_, i) => start + i);
}
export function comparePosition(a, b) {
  return a.page - b.page || a.offset - b.offset;
}
