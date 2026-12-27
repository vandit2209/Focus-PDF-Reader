import { test, expect } from "@playwright/test";
import path from "node:path";
const url = "http://127.0.0.1:4273";
const sample = path.resolve("dist/sample.pdf");

test("Shift + left / right turns pages; plain arrows still move the focus", async ({ page }) => {
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.goto(url);
  await page.locator("#fileInput").setInputFiles(sample);
  await expect(page.locator("#fileInfo")).toContainText("saved locally", { timeout: 20000 });
  const number = page.locator("#pageNumber");
  await expect(number).toHaveValue("1");

  // A plain arrow moves the focus within the page.
  await page.keyboard.press("ArrowRight");
  await expect(number).toHaveValue("1");

  // One side: one page at a time, and not before the first page.
  await page.keyboard.press("Shift+ArrowRight");
  await expect(number).toHaveValue("2");
  await page.keyboard.press("Shift+ArrowLeft");
  await expect(number).toHaveValue("1");
  await page.keyboard.press("Shift+ArrowLeft");
  await expect(number).toHaveValue("1");

  // Both sides: a whole spread at a time.
  await page.locator("#bookLayout").selectOption("spread");
  await page.locator("#viewport").focus();
  const before = Number(await number.inputValue());
  await page.keyboard.press("Shift+ArrowRight");
  await expect(number).not.toHaveValue(String(before));
  const after = Number(await number.inputValue());
  expect(after - before).toBe(2);
  expect(errors).toEqual([]);
});
