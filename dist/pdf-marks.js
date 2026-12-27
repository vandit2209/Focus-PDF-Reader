/** Margin marks as standard PDF annotations.
 * Other viewers see ordinary Highlight / Underline annotations with comments. Each
 * also carries a private MarginMark record, so Margin can lift its own marks back
 * out and keep them editable. Foreign annotations are never touched. */
import { PDFDocument, PDFName, PDFString, PDFHexString, PDFDict, PDFArray, PDFNumber, PDFRawStream, decodePDFRawStream } from './vendor/pdf-lib.esm.min.js';

export const SAVE_KEY = 'MarginReader';
const MARK = PDFName.of('MarginMark');
// Other viewers have no question type, so question and answer are spelled out in the comment.
const QUESTION = /^Question(?: \(answered\))?: ?([\s\S]*?)(?:\n\nAnswer: ([\s\S]*?))?(?:\n\n\[\d+ images? kept for Margin\])?$/;
function contents(record) {
  if (!record.question) return record.note || '';
  const images = record.images?.length;
  return `Question${record.answered ? ' (answered)' : ''}: ${record.note || ''}`
    + (record.answer ? `\n\nAnswer: ${record.answer}` : '')
    + (images ? `\n\n[${images} ${images === 1 ? 'image' : 'images'} kept for Margin]` : '');
}
function readContents(record, text) {
  text = text.replace(/\r\n?/g, '\n');
  if (text === contents(record)) return; // Not edited elsewhere.
  const parts = record.question && text.match(QUESTION);
  record.note = parts ? parts[1] : text;
  if (parts) record.answer = parts[2];
}
const FILES = PDFName.of('MarginFiles');
const load = bytes => PDFDocument.load(bytes, { updateMetadata: false });
const textOf = value => value instanceof PDFString || value instanceof PDFHexString ? value.decodeText() : '';

function infoDict(doc) {
  const { context } = doc;
  let info = context.lookup(context.trailerInfo.Info);
  if (!(info instanceof PDFDict)) {
    info = context.obj({});
    context.trailerInfo.Info = context.register(info);
  }
  return info;
}
/** Remove Margin's annotations, returning the marks they described. */
function strip(doc) {
  const marks = new Map(), images = new Map(), streams = [];
  for (const page of doc.getPages()) {
    const annots = page.node.lookup(PDFName.Annots);
    if (!(annots instanceof PDFArray)) continue;
    for (let i = annots.size() - 1; i >= 0; i--) {
      const annot = doc.context.lookup(annots.get(i));
      if (!(annot instanceof PDFDict) || !annot.has(MARK)) continue;
      try {
        const mark = JSON.parse(textOf(annot.lookup(MARK)));
        // A comment edited in another viewer wins over our own copy of it.
        if (annot.has(PDFName.of('MarginNote'))) readContents(mark, textOf(annot.lookup(PDFName.of('Contents'))));
        else if (marks.has(mark.id)) Object.assign(mark, marks.get(mark.id));
        marks.set(mark.id, mark);
        const list = annot.lookup(FILES);
        for (let k = 0; list instanceof PDFArray && k < list.size(); k++) {
          const stream = doc.context.lookup(list.get(k));
          if (!(stream instanceof PDFRawStream)) continue;
          const type = stream.dict.lookup(PDFName.of('Subtype'));
          images.set(textOf(stream.dict.lookup(PDFName.of('MarginImage'))),
            { type: type instanceof PDFName ? type.decodeText() : '', bytes: decodePDFRawStream(stream).decode() });
          streams.push(list.get(k));
        }
      } catch { continue; } // Unreadable record: leave it visible rather than lose it.
      const popup = annot.get(PDFName.of('Popup')), ref = annots.get(i);
      annots.remove(i);
      const appearance = annot.lookup(PDFName.of('AP'));
      const normal = appearance instanceof PDFDict ? appearance.get(PDFName.of('N')) : null;
      for (const r of [normal, popup, ref]) if (r && r !== annot && !(r instanceof PDFDict)) doc.context.delete(r);
      if (popup) for (let k = annots.size() - 1; k >= 0; k--) if (annots.get(k) === popup) annots.remove(k);
    }
    if (!annots.size()) page.node.delete(PDFName.Annots);
  }
  for (const ref of streams) doc.context.delete(ref);
  infoDict(doc).delete(PDFName.of(SAVE_KEY));
  return { marks: [...marks.values()], images: [...images].map(([id, image]) => ({ id, ...image })) };
}
export async function extractMarks(bytes) {
  const doc = await load(bytes);
  const { marks, images } = strip(doc);
  return { marks, images, bytes: await doc.save({ updateFieldAppearances: false }) };
}
/** True when rewriting the file would invalidate a digital signature. */
function isSigned(doc) {
  const form = doc.catalog.lookup(PDFName.of('AcroForm'));
  const flags = form instanceof PDFDict ? form.lookup(PDFName.of('SigFlags')) : null;
  return flags instanceof PDFNumber && (flags.asNumber() & 1) === 1;
}
const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
const n = value => Number(value.toFixed(3));

/** Write `marks` into `bytes`.
 * @param marks [{ record, color: '#rrggbb', areas: [{ page, quads: [[tl, tr, bl, br], …] }] }]
 *   with quad corners as PDF-space [x, y] points; optional images: [{ id, type, bytes }]. */
export async function embedMarks(bytes, marks, { saveId, fingerprint, date = new Date() }) {
  const doc = await load(bytes);
  const { context } = doc, pages = doc.getPages();
  strip(doc); // Saving twice must never duplicate annotations.
  for (const { record, color, areas, images = [] } of marks) {
    const underline = record.type === 'underline', tint = rgb(color);
    areas.forEach(({ page: index, quads }, areaIndex) => {
      const page = pages[index];
      const xs = quads.flat().map(p => p[0]), ys = quads.flat().map(p => p[1]);
      const pad = 1.5;
      const box = [Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) + pad, Math.max(...ys) + pad].map(n);
      const drawing = quads.map(([tl, tr, bl, br]) => underline
        ? `${n(bl[0])} ${n(bl[1])} m ${n(br[0])} ${n(br[1])} l S`
        : `${n(tl[0])} ${n(tl[1])} m ${n(tr[0])} ${n(tr[1])} l ${n(br[0])} ${n(br[1])} l ${n(bl[0])} ${n(bl[1])} l h f`).join('\n');
      const opacity = underline ? .85 : .43;
      const appearance = context.register(context.stream(
        `/G gs ${tint.map(n).join(' ')} ${underline ? 'RG 1.2 w' : 'rg'}\n${drawing}`, {
          Type: 'XObject', Subtype: 'Form', BBox: box,
          Resources: { ExtGState: { G: { Type: 'ExtGState', CA: opacity, ca: opacity, BM: 'Multiply' } } },
          Group: { S: 'Transparency', Type: 'Group' },
        }));
      const annot = context.obj({
        Type: 'Annot', Subtype: underline ? 'Underline' : 'Highlight', Rect: box,
        QuadPoints: quads.flatMap(quad => quad.flat().map(n)), C: tint.map(n), CA: opacity, F: 4,
        AP: { N: appearance },
      });
      annot.set(PDFName.of('T'), PDFHexString.fromText('Margin'));
      annot.set(PDFName.of('NM'), PDFString.of(`margin-${record.id}-${areaIndex}`));
      annot.set(PDFName.of('M'), PDFString.fromDate(date));
      annot.set(PDFName.of('P'), page.ref);
      annot.set(MARK, PDFHexString.fromText(JSON.stringify(record)));
      if (areaIndex === 0) {
        annot.set(PDFName.of('Contents'), PDFHexString.fromText(contents(record)));
        annot.set(PDFName.of('MarginNote'), PDFNumber.of(1));
        if (images.length) annot.set(FILES, context.obj(images.map(image => context.register(context.stream(image.bytes, {
          Type: 'EmbeddedFile', Subtype: image.type, MarginImage: PDFHexString.fromText(image.id) })))));
      }
      // Not page.node.addAnnot(): that also rewrites the page's content streams.
      const ref = context.register(annot);
      let list = page.node.lookup(PDFName.Annots);
      if (!(list instanceof PDFArray)) page.node.set(PDFName.Annots, list = context.obj([]));
      list.push(ref);
    });
  }
  if (marks.length) infoDict(doc).set(PDFName.of(SAVE_KEY), PDFHexString.fromText(saveId));
  // Keep the document identity that reading positions and local marks are filed under.
  const second = PDFHexString.of(saveId.replace(/[^0-9a-f]/gi, '').padEnd(32, '0').slice(0, 32));
  if (/^([0-9a-f]{2})+$/i.test(fingerprint)) context.trailerInfo.ID = context.obj([PDFHexString.of(fingerprint), second]);
  return { bytes: await doc.save({ updateFieldAppearances: false }), signed: isSigned(doc) };
}
