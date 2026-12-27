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
/** Up/down follow visual lines; fall back to sequential navigation at page edges. */
export function verticalIndex(words, index, direction) {
  const word = words[index],
    r = word.rects[0];
  const x = r.x + r.w / 2,
    y = r.y + r.h / 2;
  let best = -1,
    score = Infinity;
  for (let i = 0; i < words.length; i++) {
    const candidate = words[i];
    if (candidate.page !== word.page) continue;
    const box = candidate.rects[0],
      dy = (box.y + box.h / 2 - y) * direction;
    if (dy < Math.max(r.h, box.h) * 0.65) continue;
    const distance = dy * 8 + Math.abs(box.x + box.w / 2 - x);
    if (distance < score) {
      best = i;
      score = distance;
    }
  }
  return best < 0
    ? Math.max(0, Math.min(words.length - 1, index + direction))
    : best;
}
