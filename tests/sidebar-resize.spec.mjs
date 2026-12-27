import { test, expect } from "@playwright/test";
import path from "node:path";
const url = "http://127.0.0.1:4273";
const sample = path.resolve("dist/sample.pdf");

async function open(page) {
  await page.locator("#fileInput").setInputFiles(sample);
  await expect(page.locator(".page-link[data-rendered=true]").first()).toBeVisible({ timeout: 20000 });
}
const sizes = page => page.evaluate(() => {
  const box = document.querySelector(".thumbnail"), canvas = box.querySelector("canvas");
  return { sidebar: Math.round(document.getElementById("documentSidebar").getBoundingClientRect().width),
    box: box.clientWidth, height: box.clientHeight, canvas: canvas.width, pages: Math.round(document.getElementById("pages").getBoundingClientRect().width) };
});

test("dragging the sidebar edge resizes previews, redraws them sharp and is remembered", async ({ page }) => {
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.goto(url);
  await open(page);
  const before = await sizes(page);
  expect(before.height / before.box).toBeGreaterThan(1.2); // Previews keep the page's shape.

  const edge = await page.locator("#sidebarResizer").boundingBox();
  await page.mouse.move(edge.x + edge.width / 2, 400);
  await page.mouse.down();
  await page.mouse.move(edge.x + 200, 400, { steps: 10 });
  await page.mouse.up();
  await expect.poll(async () => (await sizes(page)).canvas).toBeGreaterThan(before.canvas * 2); // Redrawn, not stretched.
  const wide = await sizes(page);
  expect(wide.sidebar).toBeGreaterThan(before.sidebar + 150);
  expect(wide.box).toBeGreaterThan(before.box + 150);
  expect(wide.pages).toBeLessThan(before.pages); // The page refits beside it.
  // Rows never overlap their labels.
  const rows = await page.locator(".page-link").evaluateAll(links => links.map(l => [l.offsetTop, l.offsetHeight]));
  for (let i = 1; i < rows.length; i++) expect(rows[i][0]).toBeGreaterThanOrEqual(rows[i - 1][0] + rows[i - 1][1]);

  await page.reload();
  await open(page);
  expect((await sizes(page)).sidebar).toBe(wide.sidebar);

  // Arrow keys on the edge resize it without moving the reading focus; double-click resets.
  await page.locator("#sidebarResizer").focus();
  await page.keyboard.press("ArrowLeft");
  await expect.poll(async () => (await sizes(page)).sidebar).toBe(wide.sidebar - 16);
  await page.locator("#sidebarResizer").dblclick();
  await expect.poll(async () => (await sizes(page)).sidebar).toBe(before.sidebar);
  expect(errors).toEqual([]);
});
