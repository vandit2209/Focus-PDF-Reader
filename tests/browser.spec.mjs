import { readFile } from "node:fs/promises";
import { test, expect } from "@playwright/test";
import { PDFDocument, PDFName } from "pdf-lib";
import path from "node:path";
import { existsSync } from "node:fs";
const url = "http://127.0.0.1:4273";
const sample = path.resolve("dist/sample.pdf");
async function open(page) {
  await page.goto(url);
  await page.locator("#fileInput").setInputFiles(sample);
  await expect(page.locator("#fileInfo")).toContainText("saved locally", {
    timeout: 20000,
  });
}
test("reader navigation, highlight previews, colors, underline, undo and persistence", async ({
  page,
}) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await open(page);
  await expect(page.locator(".pdf-page")).toHaveCount(3);
  await expect(page.locator(".mark.focus").first()).toBeVisible();
  await page.keyboard.press("Control+h");
  await expect(page.locator(".mark.preview")).toHaveCount(1);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".mark.preview")).toHaveCount(1);
  await page.keyboard.press("Control+h");
  await expect(page.locator(".mark.saved")).toHaveCount(1);
  await expect(page.locator(".mark.preview")).toHaveCount(0);
  await page.locator("[data-color=red]").click();
  await page.keyboard.press("Control+h");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Control+h");
  await expect(page.locator("#annotationCount")).toHaveText("2 marks");
  await expect(page.locator(".mark.saved").last()).toHaveCSS(
    "background-color",
    "rgb(239, 148, 152)",
  );
  await page.keyboard.press("Control+u");
  await page.keyboard.press("Control+u");
  await expect(page.locator(".mark.saved.underline")).toHaveCount(1);
  await page.keyboard.press("Control+z");
  await expect(page.locator(".mark.saved.underline")).toHaveCount(0);
  await page.keyboard.press("Control+Shift+z");
  await expect(page.locator(".mark.saved.underline")).toHaveCount(1);
  await page.keyboard.press("Control+s");
  await expect(page.locator("#sentenceMode")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(await page.locator(".mark.focus").count()).toBeGreaterThan(1);
  await page.keyboard.press("Control+h");
  await page.keyboard.press("Escape");
  await expect(page.locator(".mark.preview")).toHaveCount(0);
  await open(page);
  await expect(page.locator("#annotationCount")).toHaveText("3 marks");
  await expect(page.locator("#sentenceMode")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(errors).toEqual([]);
});
test("click, hover preview, sentence ranges, cross-page autoscroll and zoom", async ({
  page,
}) => {
  await open(page);
  const word = page
    .locator(".textLayer span")
    .filter({ hasText: "Reading is a conversation" })
    .first();
  await word.click({ position: { x: 12, y: 8 } });
  await expect(page.locator("#status")).toContainText("Reading");
  await page.keyboard.press("Control+h");
  const later = page
    .locator(".textLayer span")
    .filter({ hasText: "important things" })
    .first();
  await later.hover({ position: { x: 30, y: 8 } });
  await expect(page.locator(".mark.preview")).toHaveCount(2);
  await page.keyboard.press("Control+h");
  await page.keyboard.press("Control+s");
  await page.keyboard.press("Control+h");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Control+h");
  await expect(page.locator("#annotationCount")).toHaveText("2 marks");
  await page.locator(".page-link").nth(1).click();
  await expect(page.locator("#position")).toHaveText("Page 2 of 3");
  await page.keyboard.press("Control+s");
  await page.keyboard.press("ArrowLeft");
  await expect(page.locator("#position")).toHaveText("Page 1 of 3");
  await page.keyboard.press("Control+h");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Control+h");
  await expect(page.locator("#position")).toHaveText("Page 2 of 3");
  await expect(page.locator(".current-page")).toHaveAttribute("data-page", "1");
  await expect(page.locator(".turn-sheet")).toHaveCount(0);
  await page.locator("#zoomIn").click();
  const focused = page.locator(".current-page .mark.focus").first();
  await expect(focused).toBeInViewport();
  await page.screenshot({ path: "tests/reader.png", fullPage: true });
});
test("invalid file, scanned page and drag/drop", async ({ page }) => {
  await page.goto(url);
  await page.locator("#fileInput").setInputFiles({
    name: "broken.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("broken pdf"),
  });
  await expect(page.locator("#fileInfo")).toHaveText("Could not open document");
  await page.locator("#fileInput").setInputFiles("tests/blank.pdf");
  await expect(page.locator(".page-message")).toContainText(
    "no selectable text",
  );
  await expect(page.locator("#highlightButton")).toBeDisabled();
  const transfer = await page.evaluateHandle(async () => {
    const data = await (await fetch("/sample.pdf")).blob();
    const dt = new DataTransfer();
    dt.items.add(new File([data], "dropped.pdf", { type: "application/pdf" }));
    return dt;
  });
  await page.dispatchEvent("body", "drop", { dataTransfer: transfer });
  await expect(page.locator("#fileName")).toHaveText("dropped.pdf");
  await expect(page.locator("#fileInfo")).toContainText("saved locally", {
    timeout: 20000,
  });
});
test("landing and mobile layout", async ({ page }) => {
  await page.goto(url);
  await page.screenshot({ path: "tests/welcome.png", fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    390,
  );
  await page.locator("#demoButton").click();
  await expect(page.locator("#fileInfo")).toContainText("saved locally", {
    timeout: 20000,
  });
  await expect(page.locator(".mark.focus").first()).toBeInViewport();
  await page.screenshot({ path: "tests/mobile.png", fullPage: true });
});
test("sentence scrolling keeps the entire focus visible when it fits", async ({
  page,
}) => {
  await page.setViewportSize({ width: 800, height: 500 });
  await open(page);
  await page.keyboard.press("Control+s");
  for (let i = 0; i < 23; i++) {
    await page.keyboard.press("ArrowRight");
    await expect(page.locator(".turn-sheet")).toHaveCount(0);
  }
  const geometry = await page.evaluate(() => {
    const viewport = document
      .querySelector("#viewport")
      .getBoundingClientRect();
    const rects = [...document.querySelectorAll(".current-page .mark.focus")].map((e) =>
      e.getBoundingClientRect(),
    );
    return {
      viewTop: viewport.top,
      viewBottom: viewport.bottom,
      top: Math.min(...rects.map((r) => r.top)),
      bottom: Math.max(...rects.map((r) => r.bottom)),
    };
  });
  expect(geometry.top).toBeGreaterThanOrEqual(geometry.viewTop);
  expect(geometry.bottom).toBeLessThanOrEqual(geometry.viewBottom);
});
test("LaTeX formula symbols align with focus and support full formula marking", async ({
  page,
}) => {
  test.skip(
    !existsSync("tests/math-paper.pdf"),
    "Download the optional LaTeX fixture described in README.md.",
  );
  await page.goto(url);
  await page.locator("#fileInput").setInputFiles("tests/math-paper.pdf");
  await expect(page.locator("#fileInfo")).toContainText("saved locally", {
    timeout: 60000,
  });
  await page.locator("#pageNumber").fill("4");
  await page.locator("#pageNumber").press("Enter");
  await expect(page.locator("#position")).toHaveText(/Page 4 of \d+/);
  await expect(page.locator(".turn-sheet")).toHaveCount(0);
  const equationPage = page.locator('.pdf-page[data-page="3"]');
  const start = equationPage
    .locator(".textLayer span")
    .filter({ hasText: /^Attention\($/ });
  await start.click();
  await page.keyboard.press("Control+h");
  await equationPage
    .locator(".textLayer span")
    .filter({ hasText: /^\(1\)$/ })
    .hover();
  await page.keyboard.press("Control+h");
  expect(await equationPage.locator(".mark.saved").count()).toBeLessThanOrEqual(
    2,
  );
  expect(await equationPage.locator(".mark.saved").count()).toBeGreaterThan(0);
  const root = equationPage
    .locator(".textLayer span")
    .filter({ hasText: /^√$/ })
    .first();
  await root.click();
  const a = await root.boundingBox(),
    b = await page.locator(".mark.focus").boundingBox();
  expect(Math.abs(a.x - b.x)).toBeLessThan(2);
  expect(Math.abs(a.y - b.y)).toBeLessThan(2);
  await page.keyboard.press("Control+u");
  await page.keyboard.press("Control+u");
  await expect(equationPage.locator(".mark.saved.underline")).toHaveCount(1);
  await expect(equationPage).toHaveAttribute("data-rendered", "true", {
    timeout: 20000,
  });
  await page.screenshot({ path: "tests/math.png", fullPage: true });
});
test("continuous highlights fill word gaps in previews, saved marks and zoom", async ({
  page,
}) => {
  await open(page);
  await page
    .locator(".textLayer span")
    .filter({ hasText: "Reading is a conversation" })
    .first()
    .click({ position: { x: 12, y: 8 } });
  await page.keyboard.press("Control+h");
  const initial = await page.locator(".mark.preview").boundingBox();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".mark.preview")).toHaveCount(1);
  const preview = await page.locator(".mark.preview").boundingBox();
  expect(preview.width).toBeGreaterThan(initial.width * 1.3);
  await page.keyboard.press("Control+h");
  await expect(page.locator(".mark.saved.highlight")).toHaveCount(1);
  const saved = await page.locator(".mark.saved.highlight").boundingBox();
  expect(Math.abs(saved.width - preview.width)).toBeLessThan(1);
  await page.locator("#zoomIn").click();
  expect(
    (await page.locator(".mark.saved.highlight").boundingBox()).width,
  ).toBeGreaterThan(saved.width);
});
test("sentence math highlights fill complete equations but separate their lines", async ({
  page,
}) => {
  await page.goto(url);
  await page.locator("#fileInput").setInputFiles("tests/multiline-math.pdf");
  await expect(page.locator("#fileInfo")).toContainText("saved locally");
  await page.keyboard.press("Control+s");
  await expect(page.locator(".mark.focus")).toHaveCount(4);
  await page.keyboard.press("Control+h");
  await expect(page.locator(".mark.preview")).toHaveCount(4);
  await page.keyboard.press("Control+h");
  await expect(page.locator(".mark.saved.highlight")).toHaveCount(4);
  const boxes = await page
    .locator(".mark.saved.highlight")
    .evaluateAll((nodes) =>
      nodes
        .map((e) => {
          const r = e.getBoundingClientRect();
          return {
            top: r.top,
            bottom: r.bottom,
            height: r.height,
            left: r.left,
            right: r.right,
          };
        })
        .sort((a, b) => a.top - b.top),
    );
  expect(boxes[1].bottom).toBeLessThan(boxes[2].top);
  for (const text of ["a + b", "c", "2", "d + e", "f", "3"]) {
    const r = await page
      .locator(".textLayer span")
      .filter({ hasText: new RegExp("^" + text.replace(/[+]/g, "\\+") + "$") })
      .boundingBox();
    expect(
      boxes.some(
        (b) =>
          b.left <= r.x + 2 &&
          b.right >= r.x + r.width - 2 &&
          b.top <= r.y + 2 &&
          b.bottom >= r.y + r.height - 2,
      ),
    ).toBeTruthy();
  }
  await page.screenshot({ path: "tests/continuous-math.png", fullPage: true });
});

test("an underline runs unbroken along each line, on screen and in the saved PDF", async ({ page }) => {
  await page.addInitScript(() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; });
  await page.goto("http://127.0.0.1:4273");
  await page.locator("#fileInput").setInputFiles("dist/sample.pdf");
  await expect(page.locator(".current-page[data-loaded=true]")).toBeVisible();
  await page.locator("#sentenceMode").click();
  await page.locator(".current-page .textLayer span").filter({ hasText: "Give it a little space" }).first().click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Control+u");
  // The preview is joined too.
  const rows = selector => page.locator(selector).evaluateAll(nodes => nodes.map(n => { const b = n.getBoundingClientRect(); return [Math.round(b.top), Math.round(b.width)]; }));
  const preview = await rows(".mark.preview.underline");
  await page.keyboard.press("Control+u");
  const lines = await rows(".mark.saved.underline");
  expect(lines).toEqual(preview);
  expect(lines.length).toBe(2); // This sentence wraps once.
  expect(Math.abs(lines[0][0] - lines[1][0])).toBeGreaterThan(8);
  const sentence = await rows(".mark.focus");
  expect(lines.map(l => l[1])).toEqual(sentence.map(l => l[1]));
  await page.screenshot({ path: "tests/underline.png" });
  const [saved] = await Promise.all([page.waitForEvent("download"), page.locator("#saveButton").click()]);
  const pdf = await PDFDocument.load(await readFile(await saved.path()));
  const marks = pdf.getPage(0).node.Annots().asArray().map(ref => pdf.context.lookup(ref)).filter(a => String(a.get(PDFName.of("Subtype"))) === "/Underline");
  expect(marks).toHaveLength(1);
  expect(marks[0].lookup(PDFName.of("QuadPoints")).size()).toBe(2 * 8); // Four corners for each of the two lines.
});
