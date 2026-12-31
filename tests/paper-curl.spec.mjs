import { test, expect } from '@playwright/test';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
test.use({ viewport: { width: 1440, height: 1200 } });
async function open(page) {
  await page.goto('http://127.0.0.1:4273');
  await page.locator('#fileInput').setInputFiles('dist/sample.pdf');
  await expect(page.locator('#fileInfo')).toContainText('saved locally');
  await expect(page.locator('.pdf-page[data-loaded=true]')).toHaveCount(3);
}
async function begin(page) {
  const bounds = await page.locator('#pages').boundingBox();
  const leaf = await page.locator('.visible-page.right-page').boundingBox();
  const x = bounds.x + bounds.width - 6, y = bounds.y + Math.min(bounds.height - 12, 890);
  await page.mouse.move(x, y); await page.mouse.down();
  await expect(page.locator('.turn-sheet')).toHaveCount(1);
  return { x, y, width: leaf.width };
}
test('paper has a curved surface, can be held at several phases and settles without a stale overlay', async ({ page }) => {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await open(page);
  const { x, y, width } = await begin(page);
  await expect(page.locator('.turn-sheet')).toHaveAttribute('data-renderer', 'webgl');
  for (const p of [.16, .35, .55, .78]) {
    await page.mouse.move(x - width * p, y - 35 * p, { steps: 5 });
    const sheet = page.locator('.turn-sheet');
    const progress = Number(await sheet.getAttribute('data-progress'));
    expect(progress).toBeCloseTo(p, 1);
    expect(Number(await sheet.getAttribute('data-curl-radius'))).toBeGreaterThan(20);
    await page.screenshot({ path: `tests/paper-curl-${Math.round(p * 100)}.png` });
    expect(Number(await sheet.getAttribute('data-progress'))).toBe(progress);
  }
  await page.mouse.up();
  await expect(page.locator('.turn-sheet')).toHaveCount(0);
  await expect(page.locator('#position')).toHaveText('Page 2 of 3');
  expect(errors).toEqual([]);
});
test('both-sided curl carries the next left page on its reverse', async ({ page }) => {
  await open(page);
  await page.locator('#bookLayout').selectOption('spread');
  await expect(page.locator('.visible-page')).toHaveCount(2);
  const { x, y, width } = await begin(page);
  await page.mouse.move(x - width * 1.35, y - 30, { steps: 8 });
  await expect(page.locator('.turn-back')).toHaveAttribute('data-page', '3');
  await page.screenshot({ path: 'tests/paper-spread-curl.png' });
  await page.mouse.up();
  await expect(page.locator('.turn-sheet')).toHaveCount(0);
  await expect(page.locator('#position')).toHaveText('Page 3 of 3');
  await expect(page.locator('.visible-page.left-page')).toHaveAttribute('data-page', '2');
});
test('software curl works when WebGL is unavailable and reduced motion skips the mesh', async ({ page }) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function(type, ...args) {
      return type === 'webgl' ? null : original.call(this, type, ...args);
    };
  });
  await open(page);
  const { x, y, width } = await begin(page);
  await page.mouse.move(x - width * .7, y - 15, { steps: 3 });
  await expect(page.locator('.turn-sheet')).toHaveAttribute('data-renderer', 'canvas');
  await page.screenshot({ path: 'tests/paper-software-curl.png' });
  await page.mouse.up();
  await expect(page.locator('#position')).toHaveText('Page 2 of 3');
  await expect(page.locator('.turn-sheet')).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.locator('#previousPage').click();
  await expect(page.locator('#position')).toHaveText('Page 1 of 3');
  await expect(page.locator('.turn-sheet')).toHaveCount(0);
});
test('lost GPU context releases the turn and permits subsequent navigation', async ({ page }) => {
  await open(page);
  await page.locator('#nextPage').click();
  await expect(page.locator('.turn-sheet')).toHaveCount(1);
  await page.locator('.turn-sheet canvas:not(.turn-shadow)').evaluate(canvas => canvas.getContext('webgl').getExtension('WEBGL_lose_context').loseContext());
  await expect(page.locator('.turn-sheet')).toHaveCount(0);
  await expect(page.locator('#position')).toHaveText('Page 2 of 3');
  await page.locator('#previousPage').click();
  await expect(page.locator('#position')).toHaveText('Page 1 of 3');
});
test('quick edge taps turn, zoomed turns settle continuously and GPU buffers can be reused', async ({ page }) => {
  await open(page);
  // Observe real animation frames to catch stalled or discontinuous settling.
  await page.evaluate(() => {
    window.turnFrames = [];
    new MutationObserver(records => {
      if (!records.some(record => [...record.addedNodes].some(node => node.nodeType === 1 && node.matches('.turn-sheet')))) return;
      const frames = [];
      window.turnFrames.push(frames);
      function collect(now) {
        const sheet = document.querySelector('.turn-sheet');
        if (!sheet) return;
        frames.push({ time: now, progress: Number(sheet.dataset.progress) });
        requestAnimationFrame(collect);
      }
      requestAnimationFrame(collect);
    }).observe(document.querySelector('#pages'), { childList: true });
  });
  await page.locator('.page-turn-edge[data-turn-direction="1"]').click({ position: { x: 10, y: 80 } });
  await expect(page.locator('#position')).toHaveText('Page 2 of 3');
  await expect(page.locator('.turn-sheet')).toHaveCount(0);
  for (let i = 0; i < 6; i++) await page.locator('#zoomIn').click();
  await page.locator('#previousPage').click();
  await expect(page.locator('#position')).toHaveText('Page 1 of 3');
  await expect(page.locator('.turn-sheet')).toHaveCount(0);
  await page.locator('#zoomLabel').click();
  await page.locator('#nextPage').click();
  await expect(page.locator('#position')).toHaveText('Page 2 of 3');
  const frames = await page.evaluate(() => window.turnFrames);
  expect(frames).toHaveLength(3);
  // GitHub's machines have no real graphics card and draw only a third as often.
  const imitated = await page.evaluate(() => { const gl = document.createElement('canvas').getContext('webgl'); return /SwiftShader|Paravirtual|llvmpipe/i.test(gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL)); });
  for (const sequence of frames) {
    expect(sequence.length).toBeGreaterThan(imitated ? 3 : 12);
    for (let i = 1; i < sequence.length; i++) expect(sequence[i].progress).toBeGreaterThanOrEqual(sequence[i - 1].progress);
  }
  const intervals = frames[0].slice(1).map((frame, i) => frame.time - frames[0][i].time).sort((a,b) => a-b);
  console.log(`Curl frame intervals: median ${intervals[Math.floor(intervals.length / 2)].toFixed(1)}ms; p95 ${intervals[Math.floor(intervals.length * .95)].toFixed(1)}ms (${frames[0].length} frames).`);
});
test('mixed-width reverse content meets the resting page without a horizontal jump', async ({ page }) => {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= 4; i++) {
    const p = pdf.addPage([i === 3 ? 300 : 612, 792]);
    p.drawText(`PAGE ${i}`, { x: 40, y: 700, font, size: 24 });
    if (i === 3) p.drawRectangle({ x: 40, y: 640, width: 90, height: 35, color: rgb(1, 0, 0) });
  }
  await page.goto('http://127.0.0.1:4273');
  await page.locator('#fileInput').setInputFiles({ name: 'mixed-width.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await pdf.save()) });
  await expect(page.locator('#fileInfo')).toContainText('saved locally');
  await page.locator('#bookLayout').selectOption('spread');
  await expect(page.locator('.visible-page[data-loaded=true]')).toHaveCount(2);
  async function redCenter() {
    const png = await page.locator('#pages').screenshot();
    return page.evaluate(async data => {
      const image = new Image(); image.src = `data:image/png;base64,${data}`; await image.decode();
      const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
      const ctx = canvas.getContext('2d'); ctx.drawImage(image, 0, 0);
      const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let sum = 0, count = 0;
      for (let i = 0; i < pixels.length; i += 4) if (pixels[i] > 180 && pixels[i + 1] < 80 && pixels[i + 2] < 80) {
        sum += i / 4 % canvas.width; count++;
      }
      return { x: sum / count, count };
    }, png.toString('base64'));
  }
  const { x, y, width } = await begin(page);
  await page.mouse.move(x - width * 2 * .999, y, { steps: 10 });
  const during = await redCenter();
  expect(during.count).toBeGreaterThan(100);
  await page.mouse.up();
  await expect(page.locator('#position')).toHaveText('Page 3 of 4');
  await expect(page.locator('.turn-sheet')).toHaveCount(0);
  const after = await redCenter();
  expect(Math.abs(after.x - during.x)).toBeLessThan(3);
  const bounds = await page.locator('#pages').boundingBox();
  await page.mouse.move(bounds.x + 5, bounds.y + bounds.height - 15);
  await page.mouse.down();
  await expect(page.locator('.turn-sheet')).toHaveCount(1);
  await page.mouse.move(bounds.x + 6, bounds.y + bounds.height - 15);
  const reverseStart = await redCenter();
  expect(Math.abs(reverseStart.x - after.x)).toBeLessThan(3);
  await page.mouse.move(bounds.x + 25, bounds.y + bounds.height - 15);
  await page.mouse.up();
  await expect(page.locator('.turn-sheet')).toHaveCount(0);
  await expect(page.locator('#position')).toHaveText('Page 3 of 4');
});


test('holding the page body lifts a curl, stays at the dragged position, cancels and can be repeated', async ({ page }) => {
  await open(page);
  let leaf = await page.locator('.visible-page.right-page').boundingBox();
  let x = leaf.x + leaf.width * .7, y = leaf.y + Math.min(leaf.height * .65, 400);
  await page.mouse.move(x, y);
  await page.mouse.down();
  const sheet = page.locator('.turn-sheet');
  await expect(sheet).toHaveCount(1);
  expect(Number(await sheet.getAttribute('data-progress'))).toBeGreaterThan(0);
  await page.mouse.move(x - leaf.width * .35, y - 25, { steps: 6 });
  const held = await sheet.getAttribute('data-progress');
  expect(Number(held)).toBeCloseTo(.35, 1);
  await page.waitForTimeout(550);
  await expect(sheet).toHaveAttribute('data-progress', held);
  await page.mouse.move(x, y, { steps: 6 });
  await page.mouse.up();
  await expect(sheet).toHaveCount(0);
  await expect(page.locator('#position')).toHaveText('Page 1 of 3');
  // A stationary hold releases back to the same page, even before the edge-tap timeout.
  await page.mouse.down();
  await expect(sheet).toHaveCount(1);
  await page.mouse.up();
  await expect(sheet).toHaveCount(0);
  await expect(page.locator('#position')).toHaveText('Page 1 of 3');
  await page.mouse.down();
  await expect(sheet).toHaveCount(1);
  await page.mouse.move(x - leaf.width * .8, y, { steps: 6 });
  await page.mouse.up();
  await expect(sheet).toHaveCount(0);
  await expect(page.locator('#position')).toHaveText('Page 2 of 3');
});

test('a quick word click remains a reading click and a left-page body drag turns backward', async ({ page }) => {
  await open(page);
  // Use the existing text layer's hit testing without depending on a particular word label.
  const text = page.locator('.visible-page .textLayer span').filter({ hasText: /\S/ }).first();
  await text.click();
  await page.waitForTimeout(250);
  await expect(page.locator('.turn-sheet')).toHaveCount(0);
  await expect(page.locator('#position')).toHaveText('Page 1 of 3');
  await page.locator('#bookLayout').selectOption('spread');
  await page.locator('#nextPage').click();
  await expect(page.locator('.turn-sheet')).toHaveCount(0);
  await expect(page.locator('#position')).toHaveText('Page 3 of 3');
  const leaf = await page.locator('.visible-page.left-page').boundingBox();
  const x = leaf.x + leaf.width * .4, y = leaf.y + leaf.height * .6;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await expect(page.locator('.turn-sheet')).toHaveCount(1);
  await page.mouse.move(x + leaf.width * .8, y, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator('.turn-sheet')).toHaveCount(0);
  await expect(page.locator('#position')).toHaveText('Page 1 of 3');
});
