/** Where to put a question or note badge so it clearly belongs to its sentence.
 * All lengths are page units. Order of preference: beside a line of the sentence
 * that reaches its own column's edge, then beside one that nearly does, and
 * otherwise a small tab on the sentence's first word. */
const FAR = 4; // In line heights.
const overlaps = (a, b, pad = 0) => a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad;

function ownLines(own) {
  const lines = [];
  for (const r of own) {
    const line = lines.at(-1), middle = r.y + r.h / 2;
    // Same row and moving right; jumping back left or down starts a new line.
    if (line && middle > line.y && middle < line.y + line.h && r.x >= line.x) {
      line.right = Math.max(line.right, r.x + r.w);
      line.h = Math.max(line.y + line.h, r.y + r.h) - Math.min(line.y, r.y);
      line.y = Math.min(line.y, r.y);
    } else lines.push({ x: r.x, right: r.x + r.w, y: r.y, h: r.h });
  }
  return lines;
}
/** Extent of the text column a line sits in: neighbors no farther than a wide word gap. */
function column(line, words) {
  let left = line.x, right = line.right, grew = true;
  const gap = line.h * 1.6;
  const row = words.filter(w => { const middle = w.y + w.h / 2; return middle > line.y && middle < line.y + line.h; });
  while (grew) {
    grew = false;
    for (const w of row) {
      if (w.x + w.w > right && w.x <= right + gap) { right = w.x + w.w; grew = true; }
      if (w.x < left && w.x + w.w >= left - gap) { left = w.x; grew = true; }
    }
  }
  return { left, right };
}
export function placeMarker({ words, own, width, height, size, limits = { left: 0, right: width }, taken = [], gap = 5 }) {
  const lines = ownLines(own).map(line => ({ ...line, ...Object.fromEntries(Object.entries(column(line, words)).map(([k, v]) => [`column${k}`, v])) }));
  const at = (line, side) => ({ side, w: size.w, h: size.h, y: line.y + line.h / 2 - size.h / 2,
    x: side === 'right' ? line.columnright + gap : line.columnleft - gap - size.w });
  const near = line => line.h * .6;
  const candidates = [
    ...lines.filter(l => l.columnright - l.right < near(l)).map(l => at(l, 'right')),
    ...lines.filter(l => l.x - l.columnleft < near(l)).map(l => at(l, 'left')),
    // Past a few words of another sentence the badge would seem to belong to that one.
    ...lines.filter(l => l.columnright - l.right < FAR * l.h).map(l => at(l, 'right')),
    ...lines.filter(l => l.x - l.columnleft < FAR * l.h).map(l => at(l, 'left')),
  ];
  const free = box => box.x >= Math.max(0, limits.left) && box.x + box.w <= Math.min(width, limits.right) &&
    box.y >= 0 && box.y + box.h <= height && !words.some(w => overlaps(box, w)) && !taken.some(t => overlaps(box, t, 1));
  const found = candidates.find(free);
  if (found) return found;
  // No usable margin: perch above the first word, mostly in the gap between lines.
  const first = own[0], w = size.w * .7, h = size.h * .7;
  const tab = { side: 'tab', w, h, x: Math.max(0, Math.min(width - w, first.x - 1)), y: Math.max(0, first.y - h * .72) };
  while (taken.some(t => overlaps(tab, t)) && tab.x + w < width) tab.x += w + 1;
  return tab;
}
