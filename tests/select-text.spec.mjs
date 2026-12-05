import { test, expect } from "@playwright/test";
import path from "node:path";
const url = "http://127.0.0.1:4273";
const sample = path.resolve("dist/sample.pdf");

async function open(page) {
  await page.goto(url);
  await page.locator("#fileInput").setInputFiles(sample);
  await expect(page.locator("#fileInfo")).toContainText("saved locally", { timeout: 20000 });
  await expect(page.locator(".visible-page .textLayer span").first()).toBeVisible();
}
// Drag across the first long line of text on the visible page.
async function dragAcrossLine(page, modifiers = []) {
  const spans = page.locator(".visible-page .textLayer span");
  let box = null;
  for (let i = 0; i < await spans.count() && !box; i++) {
    const b = await spans.nth(i).boundingBox();
    if (b && b.width > 150) box = b;
  }
  const y = box.y + box.height / 2;
  for (const key of modifiers) await page.keyboard.down(key);
  await page.mouse.move(box.x + 2, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, y, { steps: 6 });
  await page.mouse.move(box.x + box.width - 2, y, { steps: 6 });
  await page.mouse.up();
  for (const key of modifiers) await page.keyboard.up(key);
}
const selected = page => page.evaluate(() => getSelection().toString().trim());

test("text can be selected and copied in select mode or with Alt held", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await open(page);
  const pageNumber = await page.locator("#pageNumber").inputValue();

  // Default: a drag on text is a page gesture, never a selection.
  await dragAcrossLine(page);
  expect(await selected(page)).toBe("");

  // Select mode: the same drag selects text and the page stays put.
  await page.keyboard.press("t");
  await expect(page.locator("#selectTextButton")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#pages")).toHaveClass(/selecting-text/);
  await dragAcrossLine(page);
  const text = await selected(page);
  expect(text.length).toBeGreaterThan(5);
  await expect(page.locator("#pageNumber")).toHaveValue(pageNumber);
  await page.keyboard.press("ControlOrMeta+c");
  await expect(page.locator("#toast")).toContainText("Copied");
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied.replace(/\s+/g, " ").trim()).toBe(text.replace(/\s+/g, " ").trim());

  // Leaving select mode drops the selection.
  await page.locator("#selectTextButton").click();
  await expect(page.locator("#selectTextButton")).toHaveAttribute("aria-pressed", "false");
  expect(await selected(page)).toBe("");

  // Alt held: one drag selects without the mode, and the text stays copyable after release.
  await dragAcrossLine(page, ["Alt"]);
  expect((await selected(page)).length).toBeGreaterThan(5);
  await expect(page.locator("#pages")).toHaveClass(/selecting-text/);

  // A plain click clears it and places the reading pointer as before.
  const span = await page.locator(".visible-page .textLayer span").first().boundingBox();
  await page.mouse.click(span.x + 3, span.y + span.height / 2);
  expect(await selected(page)).toBe("");
  await expect(page.locator("#pages")).not.toHaveClass(/selecting-text/);
  expect(errors).toEqual([]);
});
