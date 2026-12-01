import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { writeFile } from "node:fs/promises";
const pdf = await PDFDocument.create();
const serif = await pdf.embedFont(StandardFonts.TimesRoman),
  bold = await pdf.embedFont(StandardFonts.TimesRomanBold),
  sans = await pdf.embedFont(StandardFonts.Helvetica);
for (let n = 0; n < 3; n++) {
  const page = pdf.addPage([595, 842]);
  const color = rgb(0.16, 0.25, 0.21);
  page.drawText("M A R G I N   /   A READING COMPANION", {
    x: 58,
    y: 786,
    size: 9,
    font: sans,
    color: rgb(0.45, 0.55, 0.48),
  });
  page.drawText(
    ["A little more focus.", "Room for a thought.", "Make it your own."][n],
    { x: 58, y: 727, size: 30, font: serif, color },
  );
  const paragraphs = [
    "Reading is a conversation with an idea. Give it a little space, and the\nimportant things begin to stand out. There is no need to hurry.\nTake one word at a time, or follow a complete sentence.",
    "Click a word to begin. A soft blue pointer holds your place as you\nmove with the arrow keys. Press Control + S to switch between\nword and sentence focus. The page follows along as you read.",
    "To keep a thought, press Control + H at its beginning. Move to\nthe last word and press Control + H again. Your highlight grows\nwith you. Try yellow, green, blue, or red in the toolbar.",
    "Prefer a pen? Control + U starts and finishes a blue underline.\nEscape cancels a preview. Command + Z, or Control + Z, undoes\nthe last mark. Your original document stays just as it was.",
    "A note on mathematics",
    "Equations are rendered directly from the PDF, preserving their\noriginal appearance. Selectable symbols can be focused and marked\njust like words. Subscripts and superscripts keep their positions.",
  ];
  let y = 674;
  for (let i = 0; i < paragraphs.length; i++) {
    page.drawText(paragraphs[i], {
      x: 58,
      y,
      size: i === 4 ? 18 : 14,
      font: i === 4 ? bold : serif,
      lineHeight: 23,
      color,
    });
    y -= paragraphs[i].split("\n").length * 23 + 21;
  }
  page.drawText("E = mc", { x: 77, y: 170, size: 22, font: serif, color });
  page.drawText("2", { x: 143, y: 181, size: 12, font: serif, color });
  page.drawText("x", { x: 275, y: 170, size: 22, font: serif, color });
  page.drawText("1", { x: 286, y: 163, size: 11, font: serif, color });
  page.drawText(" + x", { x: 296, y: 170, size: 22, font: serif, color });
  page.drawText("2", { x: 333, y: 163, size: 11, font: serif, color });
  page.drawText(" = 10", { x: 344, y: 170, size: 22, font: serif, color });
  page.drawLine({
    start: { x: 58, y: 110 },
    end: { x: 537, y: 110 },
    color: rgb(0.83, 0.87, 0.83),
    thickness: 0.5,
  });
  page.drawText("Read at your own pace. Keep what matters.", {
    x: 58,
    y: 83,
    size: 10,
    font: sans,
    color: rgb(0.5, 0.57, 0.52),
  });
  page.drawText(`${n + 1}`, { x: 526, y: 83, size: 10, font: sans, color });
}
await writeFile("dist/sample.pdf", await pdf.save());
