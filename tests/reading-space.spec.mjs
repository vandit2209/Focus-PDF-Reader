import { test, expect } from '@playwright/test';
async function open(page) {
  await page.goto('http://127.0.0.1:4273');
  await page.locator('#fileInput').setInputFiles('dist/sample.pdf');
  await expect(page.locator('#fileInfo')).toContainText('saved locally');
}
async function sensitivity(page, key) {
  await page.locator('#dragSensitivity').focus();
  await page.locator('#dragSensitivity').press(key);
}

test('one-sided page uses the width and sidebar collapse refits and survives reload', async ({ page }) => {
  await open(page);
  await page.locator('#fitMode').selectOption('width');
  const width = async () => (await page.locator('.visible-page').boundingBox()).width;
  const before = await width();
  const viewport = await page.locator('#viewport').boundingBox();
  expect(before / viewport.width).toBeGreaterThan(.9);
  expect((await page.locator('#pages').boundingBox()).width - before).toBeCloseTo(16, 0);
  await page.locator('#sidebarToggle').click();
  await expect(page.locator('#sidebarToggle')).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('#documentSidebar')).not.toBeVisible();
  expect(await width()).toBeGreaterThan(before + 100);
  await page.screenshot({ path: 'tests/reading-space-desktop.png' });
  // Explicit zoom is retained when restoring the sidebar.
  await page.locator('#zoomOut').click();
  const zoom = await page.locator('#zoomLabel').textContent();
  const zoomed = await width();
  await page.locator('#sidebarToggle').click();
  expect(await width()).toBeCloseTo(zoomed, 0);
  await expect(page.locator('#zoomLabel')).toHaveText(zoom);
  await page.locator('#sidebarToggle').click();
  await page.reload();
  await page.locator('#fileInput').setInputFiles('dist/sample.pdf');
  await expect(page.locator('#fileInfo')).toContainText('saved locally');
  await expect(page.locator('#sidebarToggle')).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('#documentSidebar')).not.toBeVisible();
});

test('single page left-half drag holds previous content and cancels or returns to the previous page', async ({ page }) => {
  await open(page);
  await page.locator('#nextPage').click();
  await expect(page.locator('.turn-sheet')).toHaveCount(0);
  await expect(page.locator('#position')).toHaveText('Page 2 of 3');
  const leaf = await page.locator('.visible-page').boundingBox();
  const x = leaf.x + leaf.width * .15, y = leaf.y + 140;
  for (const commit of [false, true]) {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await expect(page.locator('.turn-sheet')).toHaveCount(1);
    await page.mouse.move(x + leaf.width * .7, y, { steps: 8 });
    const sheet = page.locator('.turn-sheet');
    expect(Number(await sheet.getAttribute('data-progress'))).toBeCloseTo(.7, 1);
    await page.waitForTimeout(250);
    await expect(sheet).toHaveAttribute('data-progress', '0.7000');
    if (!commit) {
      await page.screenshot({ path: 'tests/reading-space-held-back.png' });
      await page.mouse.move(x, y, { steps: 8 });
    }
    await page.mouse.up();
    await expect(sheet).toHaveCount(0);
    await expect(page.locator('#position')).toHaveText(commit ? 'Page 1 of 3' : 'Page 2 of 3');
  }
});

test('sensitivity changes the distance required, persists, and is frozen during a grab', async ({ page }) => {
  await open(page);
  const values = [];
  for (const setting of ['Home', 'End']) {
    await sensitivity(page, setting);
    await expect(page.locator('#dragSensitivityValue')).toHaveText(setting === 'Home' ? '0.5×' : '2×');
    const leaf = await page.locator('.visible-page').boundingBox();
    const x = leaf.x + leaf.width * .8, y = leaf.y + 140;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await expect(page.locator('.turn-sheet')).toHaveCount(1);
    await expect(page.locator('#dragSensitivity')).toBeDisabled();
    await page.mouse.move(x - leaf.width * .2, y, { steps: 5 });
    values.push(Number(await page.locator('.turn-sheet').getAttribute('data-progress')));
    await page.mouse.move(x, y, { steps: 5 });
    await page.mouse.up();
    await expect(page.locator('.turn-sheet')).toHaveCount(0);
  }
  expect(values[1] / values[0]).toBeCloseTo(4, 1);
  await page.reload();
  await expect(page.locator('#dragSensitivity')).toHaveValue('200');
  await expect(page.locator('#dragSensitivityValue')).toHaveText('2×');
});

test('mobile can show and hide its sidebar without losing fit or overflowing controls', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await expect(page.locator('#documentSidebar')).not.toBeVisible();
  await page.locator('#sidebarToggle').click();
  await expect(page.locator('#documentSidebar')).toBeVisible();
  // The drawer covers the page instead of squeezing it.
  const viewport = await page.locator('#viewport').boundingBox();
  expect(viewport.width).toBe(390);
  await page.locator('#sidebarToggle').click();
  await page.screenshot({ path: 'tests/reading-space-mobile.png' });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test.describe('high-DPI reader', () => {
  test.use({ deviceScaleFactor: 2 });
  test('grabbing immediately after zoom keeps the PDF raster and held curl at full display resolution', async ({ page }) => {
    await open(page);
    await page.locator('#zoomIn').click();
    const leaf = await page.locator('.visible-page').boundingBox();
    const x = Math.min(leaf.x + leaf.width * .8, 1380), y = leaf.y + 140;
    await page.mouse.move(x, y);
    await page.mouse.down();
    const sheet = page.locator('.turn-sheet');
    await expect(sheet).toHaveCount(1);
    await page.mouse.move(x - leaf.width * .25, y, { steps: 5 });
    const pixels = await sheet.evaluate(element => ({ ...element.dataset }));
    expect(Number(pixels.sourceWidth)).toBeGreaterThanOrEqual(leaf.width * 2 - 2);
    expect(Number(pixels.textureWidth)).toBeGreaterThanOrEqual(Number(pixels.sourceWidth) - 2);
    expect(Number(pixels.textureHeight)).toBeGreaterThanOrEqual(Number(pixels.sourceHeight) - 2);
    expect(pixels.resolutionLimited).toBe('false');
    await page.screenshot({ path: 'tests/reading-space-held-retina.png' });
    await page.mouse.move(x, y, { steps: 5 });
    await page.mouse.up();
    await expect(sheet).toHaveCount(0);
  });
});


test('grabbing a scrolled page keeps the sheet under the pointer throughout the hold and cancellation', async ({ page }) => {
  await open(page);
  await page.locator('#viewport').evaluate(viewport => { viewport.scrollTop = 400; });
  const scroll = await page.locator('#viewport').evaluate(viewport => viewport.scrollTop);
  expect(scroll).toBeGreaterThan(0);
  const leaf = await page.locator('.visible-page').boundingBox();
  const viewport = await page.locator('#viewport').boundingBox();
  const x = leaf.x + leaf.width * .8, y = viewport.y + 180;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await expect(page.locator('.turn-sheet')).toHaveCount(1);
  expect(await page.locator('#viewport').evaluate(viewport => viewport.scrollTop)).toBe(scroll);
  await page.mouse.move(x - leaf.width * .3, y, { steps: 5 });
  expect(await page.locator('#viewport').evaluate(viewport => viewport.scrollTop)).toBe(scroll);
  await page.mouse.move(x, y, { steps: 5 });
  await page.mouse.up();
  await expect(page.locator('.turn-sheet')).toHaveCount(0);
  expect(await page.locator('#viewport').evaluate(viewport => viewport.scrollTop)).toBe(scroll);
});

// Regression coverage: opening and redrawing must never leave the reader without a page.
test('a stuck browser database cannot hold up the document or its facing page', async ({ page }) => {
  await page.addInitScript(() => {
    IDBFactory.prototype.open = () => ({});
    localStorage.setItem('margin:book-layout', 'spread');
  });
  await page.goto('http://127.0.0.1:4273');
  await page.locator('#fileInput').setInputFiles('dist/sample.pdf');
  await expect(page.locator('.visible-page[data-loaded=true]')).toHaveCount(2);
  await expect(page.locator('#fileInfo')).toHaveText('3 pages');
  await page.locator('#nextPage').click();
  await expect(page.locator('#position')).toHaveText('Page 3 of 3');
});

test('zoom, sidebar, fit and resize keep the page painted on every frame', async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    window.frames_ = 0; window.blankFrames = 0;
    const probe = document.createElement('canvas'); probe.width = probe.height = 60;
    const ctx = probe.getContext('2d', { willReadFrequently: true });
    (function watch() {
      const canvas = document.querySelector('.current-page canvas');
      ctx.clearRect(0, 0, 60, 60);
      if (canvas?.width) ctx.drawImage(canvas, 0, 0, 60, 60);
      const pixels = ctx.getImageData(0, 0, 60, 60).data;
      let ink = false;
      for (let i = 0; i < pixels.length; i += 4) if (pixels[i + 3] && pixels[i] < 235) { ink = true; break; }
      window.frames_++; if (!ink) window.blankFrames++;
      requestAnimationFrame(watch);
    })();
  });
  for (let i = 0; i < 6; i++) { await page.locator('#zoomIn').click(); await page.waitForTimeout(110); }
  await page.locator('#zoomLabel').click();
  for (const fit of ['page', 'width', 'auto']) { await page.locator('#fitMode').selectOption(fit); await page.waitForTimeout(110); }
  for (let i = 0; i < 2; i++) { await page.locator('#sidebarToggle').click(); await page.waitForTimeout(110); }
  for (const width of [1000, 1250, 1700]) { await page.setViewportSize({ width, height: 900 }); await page.waitForTimeout(110); }
  await page.waitForTimeout(500);
  const result = await page.evaluate(() => ({ frames: window.frames_, blank: window.blankFrames }));
  expect(result.frames).toBeGreaterThan(30);
  expect(result.blank).toBe(0);
});

test('a page whose full-size bitmap fails still renders at a lower resolution', async ({ page }) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
      return kind === '2d' && this.width > 1600 ? null : original.call(this, kind, ...args);
    };
  });
  await open(page);
  await expect(page.locator('.current-page[data-rendered=true]')).toHaveCount(1);
  expect(await page.locator('.current-page canvas').evaluate(c => c.width)).toBeGreaterThan(500);
});

test('fit modes fill the space as named, and are remembered', async ({ page }) => {
  await page.setViewportSize({ width: 2400, height: 1200 });
  await open(page);
  const box = selector => page.locator(selector).boundingBox();
  const viewport = await box('#viewport');
  // The bars leave at least 90% of the window height for reading.
  expect(viewport.height / 1200).toBeGreaterThan(.9);
  const auto = await box('#pages');
  expect(auto.width).toBeLessThanOrEqual(1216);
  expect(Math.abs(auto.x - viewport.x - (viewport.x + viewport.width - auto.x - auto.width))).toBeLessThan(20);
  await page.locator('#fitMode').selectOption('page');
  expect((await box('#pages')).height).toBeLessThanOrEqual(viewport.height - 20);
  expect((await box('#pages')).height).toBeGreaterThan(viewport.height - 40);
  await page.locator('#bookLayout').selectOption('spread');
  await page.locator('#fitMode').selectOption('auto');
  expect((await box('#pages')).height).toBeLessThanOrEqual(viewport.height);
  await page.locator('#fitMode').selectOption('width');
  expect((await box('#pages')).width / viewport.width).toBeGreaterThan(.97);
  await page.reload();
  await expect(page.locator('#fitMode')).toHaveValue('width');
});

test('one-sided drags follow their direction from either half and from the empty margins', async ({ page }) => {
  await page.setViewportSize({ width: 2200, height: 1100 });
  await open(page);
  const leaf = await page.locator('.visible-page').boundingBox();
  const right = leaf.x + leaf.width;
  for (const [from, move, start, end] of [
    [right + 200, -600, 1, 2], [leaf.x - 200, 600, 2, 1],
    [leaf.x + 250, -240 - leaf.width * .2, 1, 2], [right - 450, 420, 2, 1],
  ]) {
    await expect(page.locator('#position')).toHaveText(`Page ${start} of 3`);
    await page.mouse.move(from, 500);
    await page.mouse.down();
    await page.mouse.move(from + move, 510, { steps: 8 });
    await expect(page.locator('.turn-sheet')).toHaveCount(1);
    // Turning must not introduce scrollbars that would shift the page.
    expect(await page.locator('#viewport').evaluate(v => v.scrollWidth - v.clientWidth)).toBe(0);
    await page.mouse.up();
    await expect(page.locator('.turn-sheet')).toHaveCount(0);
    await expect(page.locator('#position')).toHaveText(`Page ${end} of 3`);
  }
});

for (const deviceScaleFactor of [1, 1.25, 2]) test.describe(`sharpness at ${deviceScaleFactor}x`, () => {
  test.use({ deviceScaleFactor });
  test('the flat part of a held page is pixel-identical to the resting page', async ({ page }) => {
    await open(page);
    await page.locator('#nextPage').click();
    await expect(page.locator('#position')).toHaveText('Page 2 of 3');
    await expect(page.locator('.turn-sheet')).toHaveCount(0);
    await page.waitForTimeout(900);
    const leaf = await page.locator('.visible-page').boundingBox();
    const clip = { x: Math.round(leaf.x + 80), y: 150, width: Math.round(leaf.width * .5), height: 600 };
    const x = leaf.x + leaf.width * .9;
    await page.mouse.move(x, 500);
    const rest = await page.screenshot({ clip });
    await page.mouse.down();
    await expect(page.locator('.turn-sheet')).toHaveCount(1);
    await page.mouse.move(x - leaf.width * .1, 500, { steps: 4 });
    const held = await page.screenshot({ clip });
    const result = await page.evaluate(async images => {
      const [a, b] = await Promise.all(images.map(async data => {
        const image = new Image(); image.src = `data:image/png;base64,${data}`; await image.decode();
        const c = document.createElement('canvas'); c.width = image.width; c.height = image.height;
        const ctx = c.getContext('2d'); ctx.drawImage(image, 0, 0);
        return ctx.getImageData(0, 0, c.width, c.height).data;
      }));
      let ink = 0, different = 0;
      for (let i = 0; i < a.length; i += 4) {
        if (a[i] < 128) ink++;
        if (Math.abs(a[i] - b[i]) > 30) different++;
      }
      return { ink, different };
    }, [rest.toString('base64'), held.toString('base64')]);
    expect(result.ink).toBeGreaterThan(300);
    expect(result.different).toBe(0);
    await page.mouse.move(x, 500);
    await page.mouse.up();
  });
});

test('full screen keeps every control and is left by button or key', async ({ page }) => {
  await page.setViewportSize({ width: 1250, height: 900 });
  await open(page);
  const bar = page.locator('.statusbar'), full = () => page.evaluate(() => Boolean(document.fullscreenElement));
  expect(await bar.evaluate(b => b.scrollWidth - b.clientWidth)).toBeLessThanOrEqual(0);
  const controls = ['#readerToolbar', '#documentSidebar', '.statusbar', '.visible-page', '#fullscreenButton'];
  await page.locator('#fullscreenButton').click();
  await expect.poll(full).toBe(true);
  await expect(page.locator('#fullscreenButton')).toHaveAttribute('aria-label', 'Exit full screen');
  for (const name of controls) await expect(page.locator(name)).toBeVisible();
  await page.screenshot({ path: 'tests/fullscreen.png' });
  await page.locator('#fullscreenButton').click();
  await expect.poll(full).toBe(false);
  await expect(page.locator('#fullscreenButton')).toHaveAttribute('aria-label', 'Full screen');
  await page.keyboard.press('f');
  await expect.poll(full).toBe(true);
  await page.keyboard.press('f');
  await expect.poll(full).toBe(false);
  // Search keeps its own shortcut, and typing an f is just typing.
  await page.keyboard.press('ControlOrMeta+f');
  await page.locator('#searchInput').press('f');
  await expect(page.locator('#searchInput')).toHaveValue('f');
  expect(await full()).toBe(false);
});

test('the top bar stays on one row from small to large windows', async ({ page }) => {
  await open(page);
  // Room for longer version numbers too: a wider digit alone once made a second row.
  await page.evaluate(() => { for (const label of document.querySelectorAll('.app-version')) label.textContent = 'v20.20.20'; });
  for (const width of [1000, 1050, 1060, 1200, 1300, 1380, 1381, 1440, 1480, 1481, 1520]) {
    await page.setViewportSize({ width, height: 850 });
    // The save button at its widest.
    await page.evaluate(() => { document.getElementById('saveLabel').textContent = 'Saving…'; document.getElementById('unsavedDot').hidden = false; });
    await expect.poll(() => page.locator('#readerToolbar').evaluate(t => t.offsetHeight), `${width}`).toBeLessThan(60);
  }
  // With the words gone, every button still shows a symbol.
  await page.setViewportSize({ width: 1250, height: 850 });
  for (const id of ['searchButton', 'selectTextButton', 'fullscreenButton'])
    expect(await page.locator(`#${id} svg`).evaluate(s => getComputedStyle(s).stroke), id).not.toBe('none');
  await page.locator('#readerToolbar').screenshot({ path: 'tests/toolbar-icons.png' });
});
