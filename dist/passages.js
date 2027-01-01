/** Finds what a reader would call the next thing to read: a paragraph or two, with the
 * equations inside it. A PDF only stores pieces of text and where they are, so lines,
 * columns, headings and paragraphs are worked out from positions and sizes.
 * A page is { width, height, items: [{ str, x, y, size, w, font, turned }] } with y upwards,
 * and items in the order PDF.js gives them; passages point back to those items.
 * A page that has not been read yet is null. Passages on the others are found all the same. */
const HEADING = /^(?:(?:[A-Z]|\d{1,2})(?:\.\d{1,2}){0,3}\.?|[IVX]{1,5}\.)\s+\p{Lu}/u;
const NAMED = /^(?:abstract|introduction|background|preliminaries|related work|conclusions?|discussion|acknowledge?ments?|references|bibliography|appendix|appendices|supplementary material)\b[\s.:]*$/i;
const CAPTION = /^(?:figure|fig\.|table|algorithm)\s*\d+\s*[:.]?/i;
const REFERENCES = /^(?:[\dIVX]+\.?\s+)?(?:references|bibliography)\s*$/i;
const LEAST = 60, MOST = 190; // Words in a comfortable passage.
const wordsIn = text => text.match(/\p{L}{2,}/gu)?.length ?? 0;

/** Pieces of text that share a line, in reading order. Raised and lowered signs stay with their line. */
function linesOf({ items }, page) {
  const lines = [];
  let line = null;
  items.forEach((item, index) => {
    if (!item.str.trim() || item.turned || !item.size) return;
    const bottom = item.y - item.size * .2, top = item.y + item.size * .75;
    const shared = line ? Math.min(top, line.top) - Math.max(bottom, line.bottom) : 0;
    const joins = line && shared > .35 * Math.min(top - bottom, line.top - line.bottom) && item.x > line.right - item.size * 2 && item.x - line.right < 60;
    if (!joins) lines.push(line = { page, from: index, to: index, x: item.x, right: item.x, bottom, top, y: item.y, size: item.size, text: '', fonts: new Map() });
    if (line.text && item.x - line.right > item.size * .12 && !line.text.endsWith(' ')) line.text += ' ';
    line.text += item.str;
    line.to = index;
    line.x = Math.min(line.x, item.x);
    line.right = Math.max(line.right, item.x + item.w);
    if (item.size > line.size) { line.size = item.size; line.y = item.y; }
    line.bottom = Math.min(line.bottom, bottom);
    line.top = Math.max(line.top, top);
    line.fonts.set(item.font, (line.fonts.get(item.font) || 0) + item.str.length);
  });
  for (const l of lines) { l.text = l.text.replace(/\s+/g, ' ').trim(); l.font = commonest(l.fonts); }
  return lines;
}
const commonest = counts => [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
function tally(values) {
  const counts = new Map();
  for (const [value, weight] of values) counts.set(value, (counts.get(value) || 0) + weight);
  return commonest(counts);
}
/** Mostly signs and single letters: a displayed equation, or a piece of one. */
const looksMath = line => { const letters = wordsIn(line.text); return letters < 3 || letters * 4 < line.text.replace(/\s/g, '').length / 3; };

export function findPassages(pages) {
  const all = pages.map((page, i) => page ? linesOf(page, i) : []), flat = all.flat();
  if (wordsIn(flat.map(l => l.text).join(' ')) < 20)
    return pages.map((_, page) => ({ id: `${page}:0`, page, section: '', text: '', parts: [], visual: true })); // Scanned: one page at a time.
  const size = tally(flat.map(l => [Math.round(l.size * 2) / 2, l.text.length])), font = tally(flat.filter(l => Math.abs(l.size - size) < .3).map(l => [l.font, l.text.length]));
  const gaps = [];
  for (const lines of all) lines.forEach((l, i) => { const gap = i && lines[i - 1].y - l.y; if (gap > size * .8 && gap < size * 2.2) gaps.push([Math.round(gap * 2) / 2, 1]); });
  const step = tally(gaps) || size * 1.2;

  // Running titles and page numbers repeat near the edges of pages.
  const edge = l => { const { height } = pages[l.page]; return l.bottom < height * .075 || l.top > height * .93; };
  const plain = l => l.text.replace(/\d+/g, '#').toLowerCase(), repeats = new Map();
  for (const l of flat) if (edge(l)) repeats.set(plain(l), (repeats.get(plain(l)) || 0) + 1);

  const blocks = [];
  for (const lines of all) {
    // The left edge of each line's column: where most lines near it begin.
    const starts = new Map();
    for (const l of lines) if (Math.abs(l.size - size) < .8 && !looksMath(l)) starts.set(Math.round(l.x / 4), (starts.get(Math.round(l.x / 4)) || 0) + 1);
    // Paragraph openings line up too, a little further in; they are not a column.
    const edges = [...starts].filter(([x, n]) => n > 3 && ![...starts].some(([o, m]) => m > n && x > o && (x - o) * 4 < size * 3.2)).map(([x]) => x * 4);
    const left = l => edges.filter(x => x <= l.x + 6).sort((a, b) => b - a)[0] ?? l.x;
    let block = null, before = null;
    for (const line of lines) {
      if (edge(line) && (repeats.get(plain(line)) > 1 || /^\W*\d*\W*$/.test(line.text) || line.size < size - .5)) continue;
      const math = looksMath(line), small = line.size < size - .7;
      const named = NAMED.test(line.text);
      const goesOn = before?.kind === 'heading' && line.font === before.font && Math.abs(line.size - before.size) < .3 && before.y - line.y < step * 1.7 && before.y > line.y;
      const heading = goesOn || !small && line.text.length < 110 && !/[=∑∈←|\]]/.test(line.text) && !/[.,;]$/.test(line.text.replace(/^\S+\s/, '')) && (line.size > size + .8 ? !math || named || HEADING.test(line.text) && wordsIn(line.text) > 0 : line.font !== font && (HEADING.test(line.text) || named));
      const kind = heading ? 'heading' : CAPTION.test(line.text) && (!before || Math.abs(before.y - line.y) > step * 1.2 || before.kind !== 'text') ? 'caption' : math ? 'math' : small ? 'small' : 'text';
      const gap = before ? before.y - line.y : 0, moved = !before || !math && (gap < -size * 3 || gap > step * 6);
      const indented = line.x - left(line) > size * .7 && line.x - left(line) < size * 3.2;
      const wide = gap > step * 1.28;
      let fresh = !block || moved;
      if (!fresh) {
        if (block.kind === 'heading') fresh = kind !== 'heading' || Math.abs(line.size - before.size) > .5 || HEADING.test(line.text) || wide && gap > step * 1.7;
        else if (block.kind === 'caption') fresh = wide || kind === 'heading' || Math.abs(line.size - before.size) > .6 && !math;
        else if (kind === 'heading' || kind === 'caption') fresh = true;
        else if (kind === 'math') fresh = false; // Equations belong to the words around them.
        else if (block.kind !== kind && block.kind !== 'math') fresh = true;
        else if (before.kind === 'math') fresh = indented && !/^\p{Ll}/u.test(line.text);
        else fresh = wide || indented && before.x - left(before) < size * .7;
      }
      if (fresh) blocks.push(block = { kind, page: line.page, lines: [], moved });
      if (block.kind === 'math' && kind !== 'math') block.kind = kind;
      block.lines.push(line);
      before = Object.assign(line, { kind });
    }
  }

  // Sections, and paragraphs that go on over a column, a page or a figure.
  const units = [];
  let section = '', appendix = false, skipping = false, last = null;
  for (const block of blocks) {
    const text = joinLines(block.lines.map(l => l.text));
    if (block.kind === 'heading') {
      if (REFERENCES.test(text)) { skipping = true; continue; }
      const next = /^[A-Z](?:\.\d+)*\.?\s/.test(text) || /^(?:appendi|supplement)/i.test(text);
      if (skipping && !next) continue; // Inside the reference list.
      if (skipping) { skipping = false; appendix = true; }
      section = units.length || NAMED.test(text) || HEADING.test(text) ? text : ''; // The title is not a section.
      last = null;
      continue;
    }
    if (skipping) continue;
    const words = wordsIn(text), equation = block.lines.some(l => l.kind === 'math' && l.text.length > 5);
    if (block.kind === 'caption') { if (words > 3) units.push({ section, appendix, text, blocks: [block], caption: true, visual: true, words }); continue; }
    if (block.kind === 'small' || (block.kind === 'math' && (!last || block.moved))) continue; // Footnotes, and labels inside figures.
    if (block.kind === 'math') { last.blocks.push(block); last.text += `\n${text}`; last.visual ||= equation; continue; }
    if (words < 5 && !(last && /^\p{Ll}/u.test(text))) continue;
    if (last && (/^\p{Ll}/u.test(text) || !/[.!?:;”")\]]\s*$/.test(last.text) && !/^[•–]/.test(text))) {
      last.text = joinLines([last.text, text]); last.blocks.push(block); last.words += words; last.visual ||= equation;
    } else units.push(last = { section, appendix, text, blocks: [block], visual: equation, words });
  }

  // Names and addresses above the abstract are not something to study.
  const abstract = units.findIndex(u => /^abstract/i.test(u.section));
  if (abstract > 0 && units[abstract].blocks[0].page === 0) units.splice(0, abstract);

  // Short paragraphs of one section are read together. A figure stands alone.
  const passages = [];
  let open = null;
  for (const unit of units.flatMap(shorten)) {
    if (open && !unit.caption && !open.caption && open.section === unit.section && (open.words < LEAST || unit.words < LEAST / 3) && open.words + unit.words <= MOST) {
      open.text += `\n\n${unit.text}`; open.blocks.push(...unit.blocks); open.words += unit.words; open.visual ||= unit.visual;
    } else passages.push(unit.caption ? { ...unit } : open = { ...unit });
  }
  return passages.map(({ section, appendix, text, blocks: own, visual, caption = false }) => {
    const parts = own.map(b => ({ page: b.page, from: Math.min(...b.lines.map(l => l.from)), to: Math.max(...b.lines.map(l => l.to)) }));
    return { id: `${parts[0].page}:${parts[0].from}`, page: parts[0].page, section, appendix, caption, text, parts, visual };
  });
}
/** A very long paragraph is read in parts, each ending with a sentence. */
function shorten(unit) {
  if (unit.caption || unit.words <= MOST * 1.3) return [unit];
  const lines = unit.blocks.flatMap(b => b.lines), made = [];
  let part = [], words = 0, left = unit.words;
  lines.forEach((line, i) => {
    const count = wordsIn(line.text);
    part.push(line); words += count; left -= count;
    if (i < lines.length - 1 && !(words >= MOST * .65 && left >= LEAST && /[.!?]$/.test(line.text) && line.kind !== 'math' && lines[i + 1].kind !== 'math')) return;
    const blocks = [];
    for (const l of part) if (blocks.at(-1)?.page === l.page && l.from > blocks.at(-1).lines.at(-1).to) blocks.at(-1).lines.push(l); else blocks.push({ page: l.page, lines: [l] });
    made.push({ ...unit, blocks, words, text: joinLines(part.map(l => l.text)), visual: part.some(l => l.kind === 'math' && l.text.length > 5) });
    part = []; words = 0;
  });
  return made;
}
/** Lines as running text; a word divided at the end of a line is put together again. */
function joinLines(lines) {
  return lines.reduce((text, line) => !text ? line : /\p{L}-$/u.test(text) && /^\p{Ll}/u.test(line) ? text.slice(0, -1) + line : `${text} ${line}`, '');
}
/** The passage that holds a piece of text, or the nearest one before it. */
export function passageAt(passages, page, item) {
  const inside = passages.findIndex(p => p.parts.some(part => part.page === page && item >= part.from && item <= part.to));
  if (inside >= 0) return inside;
  let best = 0;
  passages.forEach((p, i) => { const [first] = p.parts; if (p.page < page || (p.page === page && (!first || first.from <= item))) best = i; });
  return best;
}
/** PDF.js text items as findPassages() wants them. */
export const measure = items => items.filter(item => typeof item.str === 'string').map(({ str, transform: t, width, fontName }) =>
  ({ str, x: t[4], y: t[5], size: Math.hypot(t[2], t[3]), w: width, font: fontName, turned: Math.abs(t[1]) > Math.abs(t[0]) * .05 }));
