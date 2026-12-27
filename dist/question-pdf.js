import { drawPage } from './page-image.js';
import { PDFDocument, StandardFonts } from './vendor/pdf-lib.esm.min.js';

async function jpeg(doc, canvas) {
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', .92));
  return doc.embedJpg(await blob.arrayBuffer());
}

// Keep ordinary text selectable. Draw lines with unsupported symbols using
// the browser's fonts so formulas and multilingual questions stay legible.
async function addPrompt(doc, font, text, active) {
  const canvas = document.createElement('canvas');
  canvas.width = 1560;
  canvas.height = 60;
  const ctx = canvas.getContext('2d');
  ctx.font = '36px sans-serif';
  const supported = new Set(font.getCharacterSet());
  let page, y = 0;
  for (const paragraph of text.split(/\r?\n/)) {
    const characters = Array.from(paragraph.replace(/\t/g, '    '));
    if (!characters.length) y -= 10;
    for (let start = 0; start < characters.length;) {
      if (!active()) return;
      if (y < 44) {
        page = doc.addPage([612, 792]);
        y = 744;
      }
      let limit = Math.min(start + 120, characters.length);
      const plain = characters.slice(start, limit).every(c => supported.has(c.codePointAt(0)));
      const width = line => plain ? font.widthOfTextAtSize(line, 12) : ctx.measureText(line).width / 3;
      let end = start + 1;
      while (end < limit) {
        const mid = Math.ceil((end + limit) / 2);
        if (width(characters.slice(start, mid).join('')) <= 520) end = mid;
        else limit = mid - 1;
      }
      if (end < characters.length) {
        const space = characters.slice(start, end).lastIndexOf(' ');
        if (space > 0) end = start + space + 1;
      }
      const line = characters.slice(start, end).join('');
      if (plain) page.drawText(line, { x: 46, y, font, size: 12 });
      else {
        ctx.fillStyle = 'white';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = 'black';
        ctx.fillText(line, 0, 43);
        page.drawImage(await jpeg(doc, canvas), { x: 46, y: y - 5, width: 520, height: 20 });
      }
      y -= 20;
      start = end;
    }
  }
}

/** Rebuild just the chosen pages from their visible content. This keeps
 * annotations, embedded files and links to other pages out of the attachment. */
export async function questionPdf(source, numbers, prompt, active) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  await addPrompt(doc, font, prompt, active);
  const canvas = document.createElement('canvas');
  try {
    for (const number of numbers) {
      if (!active()) return;
      await drawPage(source, number, 2000, canvas);
      if (!active()) return;
      const width = canvas.width / 2.5, height = canvas.height / 2.5;
      const page = doc.addPage([Math.max(150, width), height + 26]);
      page.drawText('Page ' + number, { x: 10, y: height + 8, size: 11, font });
      page.drawImage(await jpeg(doc, canvas), { x: 0, y: 0, width, height });
    }
    if (active()) return new Blob([await doc.save()], { type: 'application/pdf' });
  } finally {
    canvas.width = canvas.height = 0;
  }
}
