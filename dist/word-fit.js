/** Places words by the widths of the PDF's own glyphs. The text layer is laid out in a
 * stand-in font: only whole runs have the right width there, so words inside drift. */
/** Adds the glyph widths (thousandths of an em) that a page draws with, per font. */
export function collectWidths({ fnArray, argsArray }, OPS, fonts = new Map()) {
  let font = null;
  const saved = [];
  for (const [i, fn] of fnArray.entries()) {
    const args = argsArray[i];
    if (fn === OPS.save) saved.push(font);
    else if (fn === OPS.restore) font = saved.pop() ?? font;
    else if (fn === OPS.setFont) font = args[0];
    else if (fn === OPS.setGState) font = args[0].find(([key]) => key === 'Font')?.[1][0] ?? font;
    else if (fn === OPS.showText && font) {
      if (!fonts.has(font)) fonts.set(font, new Map());
      const widths = fonts.get(font);
      for (const glyph of args[0]) {
        const text = glyph?.unicode?.normalize('NFKC');
        if (text && glyph.width > 0 && !widths.has(text)) widths.set(text, glyph.width);
      }
    }
  }
  return fonts;
}
/** Where each character of a run starts, as shares of its width, with the end last.
 * `em` is the width of the run in ems. Null when the widths do not explain the run. */
export function charStops(text, widths, em) {
  if (!widths || !(em > 0)) return null;
  const sizes = Array(text.length).fill(0);
  let spaces = 0, ink = 0;
  for (let i = 0; i < text.length;) {
    if (/\s/.test(text[i])) { sizes[i++] = null; spaces++; continue; }
    // A ligature is one glyph for two or three letters.
    let length = Math.min(3, text.length - i), width;
    while (length && (width = widths.get(text.slice(i, i + length).normalize('NFKC'))) === undefined) length--;
    if (!length) return null;
    for (let k = 0; k < length; k++) sizes[i + k] = width / 1000 / length;
    ink += width / 1000;
    i += length;
  }
  // Justified text stretches its spaces; a run without any can only be letterspaced.
  const space = spaces ? (em - ink) / spaces : 0, scale = spaces ? 1 : em / ink;
  if (spaces ? space < .08 || space > 1.5 : scale < .8 || scale > 1.25) return null;
  const stops = [0];
  for (const size of sizes) stops.push(stops.at(-1) + (size === null ? space : size * scale) / em);
  return stops;
}
