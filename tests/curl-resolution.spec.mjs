import { test, expect } from '@playwright/test';

test.use({ deviceScaleFactor: 3 });

async function prepare(page, { software = false, limited = false, blank = false } = {}) {
  await page.goto('http://127.0.0.1:4273');
  return page.evaluate(async ({ software, limited, blank }) => {
    const original = HTMLCanvasElement.prototype.getContext;
    const uploads = [];
    HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
      if (software && kind === 'webgl') return null;
      const context = original.call(this, kind, ...args);
      if (kind === 'webgl' && context && !context.resolutionTest) {
        context.resolutionTest = true;
        const upload = context.texImage2D.bind(context);
        context.texImage2D = (...args) => {
          const image = args.at(-1);
          uploads.push({ width: image.width, height: image.height,
            pixel: [...image.getContext('2d').getImageData(100, 100, 1, 1).data] });
          return upload(...args);
        };
        if (limited) {
          const parameter = context.getParameter.bind(context);
          context.getParameter = token => token === context.MAX_TEXTURE_SIZE || token === context.MAX_RENDERBUFFER_SIZE ? 2048 :
            token === context.MAX_VIEWPORT_DIMS ? new Int32Array([2048, 2048]) : parameter(token);
        }
      }
      return context;
    };
    const { createBookTurn } = await import('/book-turn.js');
    const container = document.createElement('div');
    Object.assign(container.style, { width: '1760px', position: 'relative' });
    container.style.setProperty('--spine-x', '880px');
    document.body.append(container);
    const source = document.createElement('canvas');
    source.width = 2640; source.height = 3600;
    const ctx = source.getContext('2d');
    ctx.fillStyle = '#123456'; ctx.fillRect(0, 0, source.width, source.height);
    const leaf = { width: 550, height: 750, scale: 1.6, canvas: source };
    const turn = createBookTurn(container, () => false);
    turn.prepare(blank ? null : leaf, blank ? null : leaf, false, { width: 880, height: 1200 });
    turn.seek(.25);
    const sheet = container.querySelector('.turn-sheet');
    const canvas = sheet.querySelector('canvas:not(.turn-shadow)');
    const gl = canvas.getContext('webgl');
    const result = { data: { ...sheet.dataset }, uploads, canvasWidth: canvas.width, canvasHeight: canvas.height,
      glError: gl?.getError() ?? 0, maxTexture: gl?.getParameter(gl.MAX_TEXTURE_SIZE), maxSurface: gl?.getParameter(gl.MAX_RENDERBUFFER_SIZE) };
    turn.clear();
    return result;
  }, { software, limited, blank });
}

test('zoomed high-DPI curl retains source pixels and full display drawing buffer', async ({ page }) => {
  const result = await prepare(page);
  expect(result.data.renderer).toBe('webgl');
  expect(result.uploads).toHaveLength(2);
  expect(result.uploads[0].width).toBe(2640);
  expect(result.uploads[0].height).toBe(3600);
  expect(result.uploads[0].pixel).toEqual([18, 52, 86, 255]);
  expect(result.canvasWidth).toBeGreaterThan(4096);
  expect(result.canvasHeight).toBeGreaterThanOrEqual(3600);
  expect(result.data.resolutionLimited).toBe('false');
  expect(result.glError).toBe(0);
});

test('curl respects texture, renderbuffer and viewport capabilities', async ({ page }) => {
  const result = await prepare(page, { limited: true });
  expect(result.data.resolutionLimited).toBe('true');
  expect(Math.max(result.uploads[0].width, result.uploads[0].height)).toBeLessThanOrEqual(result.maxTexture);
  expect(Math.max(result.canvasWidth, result.canvasHeight)).toBeLessThanOrEqual(result.maxSurface);
  expect(result.glError).toBe(0);
});

test('software curl also retains the original high-DPI raster', async ({ page }) => {
  const result = await prepare(page, { software: true });
  expect(result.data.renderer).toBe('canvas');
  expect(Number(result.data.textureWidth)).toBe(2640);
  expect(Number(result.data.textureHeight)).toBe(3600);
  expect(result.canvasWidth).toBeGreaterThan(4096);
  expect(result.data.resolutionLimited).toBe('false');
});

test('blank leaves can curl without a source PDF canvas', async ({ page }) => {
  const result = await prepare(page, { blank: true });
  expect(result.data.sourceWidth).toBe('0');
  expect(result.data.sourceHeight).toBe('0');
  expect(result.uploads).toHaveLength(2);
  expect(result.glError).toBe(0);
});
