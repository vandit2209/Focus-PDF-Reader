/** Sentence membership is shared by pointer navigation and range annotations. */
export function sentenceRanges(words) {
  const offsets = [];
  let text = "";
  for (const word of words) {
    offsets.push(text.length);
    text += word.text + " ";
  }
  const segments =
    typeof Intl.Segmenter === "function"
      ? [
          ...new Intl.Segmenter(undefined, { granularity: "sentence" }).segment(
            text,
          ),
        ]
      : [...text.matchAll(/[^.!?]+[.!?]*(?:\s+|$)/g)].map((m) => ({
          index: m.index,
          segment: m[0],
        }));
  const ranges = [];
  let cursor = 0;
  for (const segment of segments) {
    const start = cursor;
    while (
      cursor < words.length &&
      offsets[cursor] < segment.index + segment.segment.length
    )
      cursor++;
    if (cursor > start) ranges.push([start, cursor - 1]);
  }
  return ranges;
}
export function focusRange(index, mode, sentences) {
  return mode === "sentence"
    ? sentences.find(([a, b]) => index >= a && index <= b) || [index, index]
    : [index, index];
}
export function annotationRange(anchor, index, mode, sentences) {
  const a = focusRange(anchor, mode, sentences),
    b = focusRange(index, mode, sentences);
  return [Math.min(a[0], b[0]), Math.max(a[1], b[1])];
}
export function nextIndex(index, direction, mode, sentences, count) {
  const [start, end] = focusRange(index, mode, sentences);
  return Math.max(0, Math.min(count - 1, direction > 0 ? end + 1 : start - 1));
}
/** Lines of a page's words, in reading order; a line ends where a column or table cell does. */
function visualLines(words, page) {
  const lines = [];
  let line = null;
  words.forEach((word, i) => {
    if (word.page !== page) return;
    const r = word.rects[0], y = r.y + r.h / 2, last = line && words[line.ids.at(-1)].rects[0];
    const letter = r.w / word.text.length;
    if (!last || Math.abs(y - last.y - last.h / 2) > Math.max(r.h, last.h) * 0.65 || r.x < last.x || r.x - last.x - last.w > letter * 6) {
      line = { ids: [], left: r.x, right: r.x + r.w };
      lines.push(line);
    }
    line.ids.push(i);
    line.left = Math.min(line.left, r.x);
    line.right = Math.max(line.right, r.x + r.w);
  });
  return lines;
}
/** Up/down go to the nearest line above or below in the same column, then on in reading
 * order: from the foot of a column to the next one. */
export function verticalIndex(words, index, direction) {
  const lines = visualLines(words, words[index].page), own = lines.find(line => line.ids.includes(index));
  const middle = i => { const r = words[i].rects[0]; return { x: r.x + r.w / 2, y: r.y + r.h / 2, h: r.h }; };
  const from = middle(index), found = [];
  for (const line of lines) {
    if (line === own || line.right <= own.left || line.left >= own.right) continue;
    for (const id of line.ids) {
      const to = middle(id), dy = (to.y - from.y) * direction;
      if (dy >= Math.max(from.h, to.h) * 0.65) found.push({ id, dy, dx: Math.abs(to.x - from.x), h: to.h });
    }
  }
  if (!found.length) return Math.max(0, Math.min(words.length - 1, index + direction));
  const nearest = found.reduce((a, b) => b.dy < a.dy ? b : a);
  return found.filter(f => f.dy - nearest.dy < nearest.h * 0.65).reduce((a, b) => b.dx < a.dx ? b : a).id;
}
