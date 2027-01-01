/** Text search over PDF.js text items. Positions map back to (item, character)
 * so a match can be drawn exactly, wherever the PDF happened to split its text. */
const fold = text => text.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase()
  .replace(/[‘’‚′]/g, "'").replace(/[“”„″]/g, '"').replace(/[‐‑‒–—−]/g, '-');

export function buildIndex(items) {
  let text = '';
  const item = [], char = [];
  function push(value, i, c) {
    for (const unit of value) {
      const space = /\s/u.test(unit);
      if (space && (!text || text.endsWith(' '))) continue;
      // A folded unit may be longer than its source (ligatures); all of it maps to one character.
      text += space ? ' ' : unit;
      for (let k = 0; k < (space ? 1 : unit.length); k++) { item.push(i); char.push(c); }
    }
  }
  items.forEach((entry, i) => {
    for (let c = 0; c < entry.str.length;) {
      const unit = String.fromCodePoint(entry.str.codePointAt(c));
      if (unit !== '­') push(fold(unit) || (/\s/u.test(unit) ? ' ' : ''), i, c);
      c += unit.length;
    }
    if (!entry.hasEOL) return;
    // "transduc-⏎tion" reads as one word.
    if (/\p{L}-$/u.test(text) && /^\s*\p{Ll}/u.test(items.slice(i + 1).find(n => n.str.trim())?.str || '')) {
      text = text.slice(0, -1); item.pop(); char.pop();
    } else push(' ', i, entry.str.length);
  });
  return { text, item, char };
}
export function normalizeQuery(query) {
  return fold(query).replace(/\s+/gu, ' ').trim();
}
/** Matches as [start, end) offsets into index.text. */
export function findAll(index, query, limit = Infinity) {
  const needle = normalizeQuery(query), found = [];
  if (!needle) return found;
  for (let at = index.text.indexOf(needle); at >= 0 && found.length < limit; at = index.text.indexOf(needle, at + needle.length))
    found.push([at, at + needle.length]);
  return found;
}
/** The pieces of text items a match covers: [{ item, start, end }]. */
export function matchParts(index, [start, end]) {
  const parts = [];
  for (let i = start; i < end; i++) {
    const last = parts.at(-1);
    if (last && last.item === index.item[i]) last.end = Math.max(last.end, index.char[i] + 1);
    else parts.push({ item: index.item[i], start: index.char[i], end: index.char[i] + 1 });
  }
  return parts;
}
/** Where a quote stands in `items`, as matchParts() gives it; empty when it is not there. Spaces do not count,
 * because a PDF seldom stores them around signs. A tutor quotes only how a sentence begins, so with
 * `sentence` a quote of several words that opens a sentence covers all of it; a mere phrase stays as it is. */
export function findQuote(items, quote, sentence = false) {
  const index = buildIndex(items);
  const at = index.text.split('').flatMap((c, i) => c === ' ' ? [] : [i]), needle = normalizeQuery(quote).replaceAll(' ', '');
  const hit = needle ? at.map(i => index.text[i]).join('').indexOf(needle) : -1;
  if (hit < 0) return [];
  const start = at[hit];
  let end = at[hit + needle.length - 1] + 1;
  if (sentence && typeof Intl.Segmenter === 'function' && normalizeQuery(quote).split(' ').length >= 5) {
    // Capitals tell where sentences begin, so they are taken from the original text.
    const text = index.item.map((item, i) => index.text[i] === ' ' ? ' ' : items[item].str[index.char[i]]).join('');
    const sentences = [...new Intl.Segmenter('en', { granularity: 'sentence' }).segment(text)];
    if (sentences.some(s => s.index + s.segment.search(/\S/) === start)) {
      const last = sentences.find(s => s.index + s.segment.length >= end);
      end = last.index + last.segment.trimEnd().length;
    }
  }
  return matchParts(index, [start, end]);
}
/** Readable context around a match, taken from the original text. */
export function snippet(items, index, [start, end], around = 42) {
  const original = (a, b) => {
    let out = '', previous = null;
    for (let i = Math.max(0, a); i < Math.min(index.text.length, b); i++) {
      const key = `${index.item[i]}:${index.char[i]}`;
      if (key === previous) continue;
      previous = key;
      out += index.text[i] === ' ' ? ' ' : items[index.item[i]].str[index.char[i]] ?? '';
    }
    return out;
  };
  let from = Math.max(0, start - around), to = Math.min(index.text.length, end + around);
  if (from) from = Math.max(from, index.text.indexOf(' ', from) + 1 <= start ? index.text.indexOf(' ', from) + 1 : from);
  return { before: (from ? '…' : '') + original(from, start), match: original(start, end),
    after: original(end, to) + (to < index.text.length ? '…' : '') };
}
