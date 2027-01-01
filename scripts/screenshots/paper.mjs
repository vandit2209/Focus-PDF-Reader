/** The short paper shown in the screenshots. It was written for them, so there is no one to ask. */
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

const PAGES = [[
  ["title", "Averages That Forget"],
  ["by", "A short paper written for Margin's guides"],
  ["head", "Abstract"],
  ["text", "Many devices must track a quantity that changes while it is being measured. A plain average treats every reading alike, so it reacts more and more slowly as readings pile up. We look at an average that forgets: each new reading counts for a fixed share, and older ones fade. One number, the rate, decides how quickly. We show what the rate trades away and give a simple rule for choosing it."],
  ["head", "1 Introduction"],
  ["text", "Think of a sign at a bus stop that predicts the next arrival. If it averaged every delay since the route opened, this morning's roadworks would hardly move its estimate. If it trusted only the last bus, one flat tyre would ruin the prediction for everyone. A useful estimate sits between these two: steady when nothing has changed, and quick when something has."],
  ["text", "This paper studies the simplest estimate of that kind. It keeps a single number in memory and updates it with every reading, so it runs on the smallest devices. The same rule appears under many names, from exponential smoothing in forecasting to value updates in machines that learn."],
], [
  ["head", "2 Plain averages"],
  ["text", "A plain average can also be updated one reading at a time. Each new reading moves the estimate by a part of the surprise, which is the difference between the reading and the estimate. After n readings that part is 1/n, so the step shrinks as n grows. This is exactly right when the quantity never changes, because every reading then carries the same news. When the quantity does change, the shrinking step becomes a flaw: the estimate is weighed down by its own past."],
  ["head", "3 Averages that forget"],
  ["text", "Suppose instead that the step never shrinks. Each new reading x moves the estimate m by a fixed share a of the surprise:"],
  ["math"],
  ["text", "where a lies between 0 and 1. A reading that is k steps old then counts for a share that has shrunk by the factor 1 - a at every step. Old readings are never dropped, but they soon stop mattering. Because the weights fade geometrically, roughly the last 1/a readings carry most of the estimate.", "on"],
], [
  ["head", "4 Choosing the rate"],
  ["text", "A high rate follows a change quickly, but it follows noise just as quickly. A low rate smooths the noise, but it lags behind a real change. No rate avoids both, so the choice depends on which mistake costs more. For the sign at the bus stop, a late warning is worse than a jumpy one, and a rate near 0.3 is a fair start."],
  ["text", "The rate need not stay fixed. One can begin with a high rate, so that the first readings count, and lower it as the estimate settles. This helps only while the quantity itself is steady. If it may change again at any time, the rate must never be allowed to reach zero."],
  ["head", "5 Discussion"],
  ["text", "An average that forgets is easy to build and easy to explain, and its one number has a plain meaning: how much of the past to keep. That is also its limit. It cannot tell a real change from a burst of noise. Methods that watch for changes directly can do better, at the price of more memory and more choices."],
]];

export async function makePaper() {
  const pdf = await PDFDocument.create(), font = await pdf.embedFont(StandardFonts.TimesRoman), bold = await pdf.embedFont(StandardFonts.TimesRomanBold), italic = await pdf.embedFont(StandardFonts.TimesRomanItalic);
  pdf.setTitle("Averages That Forget");
  const ink = rgb(.1, .12, .12), left = 78, width = 595 - 2 * left;
  for (const [n, blocks] of PAGES.entries()) {
    const page = pdf.addPage([595, 842]);
    let y = 770;
    for (const [kind, text, on] of blocks) {
      if (kind === "title") { page.drawText(text, { x: (595 - bold.widthOfTextAtSize(text, 24)) / 2, y: y -= 16, size: 24, font: bold, color: ink }); y -= 26; }
      if (kind === "by") { page.drawText(text, { x: (595 - italic.widthOfTextAtSize(text, 12)) / 2, y, size: 12, font: italic, color: ink }); y -= 20; }
      if (kind === "head") { page.drawText(text, { x: left, y: y -= 24, size: 15, font: bold, color: ink }); y -= 26; }
      if (kind === "math") {
        // m_t = m_(t-1) + a (x_t - m_(t-1))
        let x = 170;
        y -= 12;
        for (const [sign, low] of [["m", "t"], ["  =  m", "t - 1"], ["  +  a ( x", "t"], ["  -  m", "t - 1"], [" )"]]) {
          page.drawText(sign, { x, y, size: 15, font: italic, color: ink }); x += italic.widthOfTextAtSize(sign, 15);
          if (low) { page.drawText(low, { x, y: y - 4, size: 9, font: italic, color: ink }); x += italic.widthOfTextAtSize(low, 9); }
        }
        page.drawText("(1)", { x: 595 - left - 16, y, size: 12.5, font, color: ink });
        y -= 30;
      }
      if (kind !== "text") continue;
      let line = "", first = !on;
      const put = () => { page.drawText(line, { x: left + (first ? 14 : 0), y, size: 12.5, font, color: ink }); first = false; y -= 18.5; line = ""; };
      for (const word of text.split(" ")) {
        if (font.widthOfTextAtSize(`${line} ${word}`, 12.5) > width - (first ? 14 : 0)) put();
        line += (line && " ") + word;
      }
      put();
    }
    page.drawText(String(n + 1), { x: 295, y: 40, size: 10, font, color: ink });
  }
  return Buffer.from(await pdf.save());
}
