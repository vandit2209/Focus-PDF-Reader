import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { writeFile } from "node:fs/promises";
const pdf = await PDFDocument.create();
const page = pdf.addPage([600, 500]);
const font = await pdf.embedFont(StandardFonts.TimesRoman);
const text = (s, x, y, size = 18) => page.drawText(s, { x, y, size, font });
text("Consider these two equations", 60, 420);
text("x =", 100, 340);
text("a + b", 145, 353, 14);
text("c", 155, 329, 14);
text("2", 180, 362, 10);
page.drawLine({
  start: { x: 143, y: 348 },
  end: { x: 182, y: 348 },
  thickness: 1,
  color: rgb(0, 0, 0),
});
text("y =", 100, 270);
text("d + e", 145, 283, 14);
text("f", 155, 259, 14);
text("3", 180, 292, 10);
page.drawLine({
  start: { x: 143, y: 278 },
  end: { x: 182, y: 278 },
  thickness: 1,
  color: rgb(0, 0, 0),
});
text("and keep both lines separate.", 60, 190);
await writeFile("tests/multiline-math.pdf", await pdf.save());
