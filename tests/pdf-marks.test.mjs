import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, StandardFonts, PDFName } from 'pdf-lib';
import { embedMarks, extractMarks } from '../dist/pdf-marks.js';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
const open = bytes => getDocument({ data: bytes.slice(), verbosity: 0 }).promise;
async function fixture() {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= 2; i++) pdf.addPage([612, 792]).drawText(`Page ${i} text`, { x: 50, y: 700, font });
  // A foreign annotation that must survive every round trip.
  const page = pdf.getPage(0);
  page.node.addAnnot(pdf.context.register(pdf.context.obj({ Type: 'Annot', Subtype: 'Highlight', Rect: [10, 10, 50, 20], QuadPoints: [10, 20, 50, 20, 10, 10, 50, 10], C: [1, 0, 0] })));
  return pdf.save();
}
const quad = [[50, 712], [120, 712], [50, 698], [120, 698]];
const mark = { record: { id: 'a1', type: 'highlight', color: 'yellow', start: { page: 0, offset: 0 }, end: { page: 1, offset: 1 }, note: 'Why? — naïve ✓' }, color: '#f3d669',
  areas: [{ page: 0, quads: [quad] }, { page: 1, quads: [quad] }] };
const underline = { record: { id: 'b2', type: 'underline', color: 'blue', start: { page: 0, offset: 0 }, end: { page: 0, offset: 0 } }, color: '#2265c8', areas: [{ page: 0, quads: [quad] }] };
const saved = { saveId: 'abcdef0123456789', fingerprint: '00112233445566778899aabbccddeeff' };

test('marks become standard annotations that another reader understands', async () => {
  const { bytes, signed } = await embedMarks(await fixture(), [mark, underline], saved);
  assert.equal(signed, false);
  const pdf = await open(bytes);
  const annots = await (await pdf.getPage(1)).getAnnotations();
  assert.deepEqual(annots.map(a => a.subtype).sort(), ['Highlight', 'Highlight', 'Underline']);
  const ours = annots.find(a => a.contentsObj?.str);
  assert.equal(ours.contentsObj.str, 'Why? — naïve ✓');
  assert.equal(ours.titleObj.str, 'Margin');
  assert.equal(ours.hasAppearance, true);
  assert.equal(pdf.fingerprints[0], saved.fingerprint);
  assert.equal((await pdf.getMetadata()).info.Custom.get('MarginReader'), saved.saveId);
});
test('extraction restores editable marks, keeps foreign annotations and document identity', async () => {
  const { bytes } = await embedMarks(await fixture(), [mark, underline], saved);
  const clean = await extractMarks(bytes);
  assert.deepEqual(clean.marks.sort((a, b) => a.id < b.id ? -1 : 1).map(m => [m.id, m.note || '']), [['a1', 'Why? — naïve ✓'], ['b2', '']]);
  const pdf = await open(clean.bytes);
  const annots = await (await pdf.getPage(1)).getAnnotations();
  assert.equal(annots.length, 1);
  assert.equal((await (await pdf.getPage(2)).getAnnotations()).length, 0);
  assert.equal(pdf.fingerprints[0], saved.fingerprint);
  assert.equal((await pdf.getMetadata()).info.Custom?.get('MarginReader'), undefined);
});
test('saving repeatedly neither duplicates marks nor grows the file, and removing all leaves none', async () => {
  let { bytes } = await embedMarks(await fixture(), [mark, underline], saved);
  const size = bytes.length;
  for (let i = 0; i < 4; i++) bytes = (await embedMarks(bytes, [mark, underline], saved)).bytes;
  assert.equal((await (await (await open(bytes)).getPage(1)).getAnnotations()).length, 3);
  assert.ok(Math.abs(bytes.length - size) < 400, `${bytes.length} vs ${size}`);
  const none = await embedMarks(bytes, [], saved);
  assert.equal((await (await (await open(none.bytes)).getPage(1)).getAnnotations()).length, 1);
  assert.equal((await extractMarks(none.bytes)).marks.length, 0);
});
test('a mark deleted or re-commented in another viewer is respected', async () => {
  const { bytes } = await embedMarks(await fixture(), [mark, underline], saved);
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const annots = doc.getPage(0).node.Annots();
  for (let i = annots.size() - 1; i >= 0; i--) {
    const annot = doc.context.lookup(annots.get(i));
    if (annot.get(PDFName.of('Subtype')) === PDFName.of('Underline')) annots.remove(i);
    else if (annot.has(PDFName.of('MarginNote'))) annot.set(PDFName.of('Contents'), (await import('pdf-lib')).PDFString.of('edited elsewhere'));
  }
  const { marks } = await extractMarks(await doc.save());
  assert.deepEqual(marks.map(m => [m.id, m.note]), [['a1', 'edited elsewhere']]);
});
test('questions read as questions elsewhere and come back as questions', async () => {
  const question = { ...mark, record: { ...mark.record, question: true, answered: true, note: 'Why sinusoids?' } };
  const { bytes } = await embedMarks(await fixture(), [question], saved);
  const annots = await (await (await open(bytes)).getPage(1)).getAnnotations();
  assert.ok(annots.some(a => a.contentsObj?.str === 'Question (answered): Why sinusoids?'));
  const { marks: [back] } = await extractMarks(bytes);
  assert.deepEqual([back.note, back.question, back.answered], ['Why sinusoids?', true, true]);
});
test('answers and images travel inside the PDF, survive re-saving, and leave with their mark', async () => {
  const images = [{ id: 'img1', type: 'image/png', bytes: new Uint8Array([137, 80, 78, 71, 1, 2, 3]) }, { id: 'img2', type: 'image/jpeg', bytes: new Uint8Array(5000).fill(7) }];
  const question = { ...mark, images, record: { ...mark.record, question: true, note: 'Why?', answer: 'Because.\n\nSee below.',
    images: images.map(({ id, type }) => ({ id, type, name: id, width: 1, height: 1 })) } };
  let { bytes } = await embedMarks(await fixture(), [question], saved);
  const [annot] = (await (await (await open(bytes)).getPage(1)).getAnnotations()).filter(a => a.contentsObj?.str);
  assert.equal(annot.contentsObj.str.replace(/\r\n?/g, '\n'), 'Question: Why?\n\nAnswer: Because.\n\nSee below.\n\n[2 images kept for Margin]');
  const size = bytes.length;
  for (let i = 0; i < 3; i++) bytes = (await embedMarks(bytes, [question], saved)).bytes;
  assert.ok(Math.abs(bytes.length - size) < 400, `${bytes.length} vs ${size}`);
  const back = await extractMarks(bytes);
  assert.equal(back.marks[0].answer, 'Because.\n\nSee below.');
  assert.deepEqual(back.images.map(i => [i.id, i.type, [...i.bytes]]).sort(), images.map(i => [i.id, i.type, [...i.bytes]]).sort());
  assert.ok(back.bytes.length < size - 4000, 'the clean copy does not carry the images');
});
test('an answer edited in another viewer comes back', async () => {
  const question = { ...mark, record: { ...mark.record, question: true, answered: true, note: 'Why?', answer: 'Old' } };
  const { bytes } = await embedMarks(await fixture(), [question], saved);
  const { PDFHexString } = await import('pdf-lib');
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  for (const ref of doc.getPage(0).node.Annots().asArray()) {
    const annot = doc.context.lookup(ref);
    if (annot.has(PDFName.of('MarginNote'))) annot.set(PDFName.of('Contents'), PDFHexString.fromText('Question (answered): Why not?\r\rAnswer: New'));
  }
  const { marks: [back] } = await extractMarks(await doc.save());
  assert.deepEqual([back.note, back.answer], ['Why not?', 'New']);
});
test('encrypted documents are refused rather than damaged', async () => {
  const doc = await PDFDocument.load(await fixture());
  doc.context.trailerInfo.Encrypt = doc.context.register(doc.context.obj({ Filter: 'Standard', V: 1, R: 2 }));
  await assert.rejects(embedMarks(await doc.save(), [mark], saved), /encrypted/i);
});
