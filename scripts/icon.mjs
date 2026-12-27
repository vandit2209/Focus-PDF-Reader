/** Draws the browser-tab and app icons from the logo: node scripts/icon.mjs (needs Chrome). */
import { chromium } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
const small = [];
const browser = await chromium.launch({ channel: "chrome" }), page = await browser.newPage();
// The home-screen icon is a full square, because phones round the corners themselves.
for (const [name, size, radius] of [["icon.png", 96, 22], ["icon-touch.png", 180, 0], ["", 16, 22], ["", 32, 22], ["", 48, 22]]) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<body style="margin:0"><svg width="${size}" height="${size}" viewBox="0 0 96 96" style="display:block">
    <rect width="96" height="96" rx="${radius}" fill="#214d41"/>
    <text x="41" y="69" text-anchor="middle" font-family="Georgia, serif" font-weight="700" font-size="78" textLength="68" lengthAdjust="spacingAndGlyphs" fill="#fff">m</text>
    <circle cx="83" cy="47" r="7" fill="#c7e3b1"/></svg>`);
  const image = await page.screenshot({ ...(name ? { path: `dist/${name}` } : {}), omitBackground: true });
  if (!name) small.push({ size, image });
}
// App icons. On a Mac the shape sits inside a margin, as Apple's own do; elsewhere it fills the square.
await mkdir("desktop/icons", { recursive: true });
for (const [name, inset, radius] of [["icon-mac", 100, 185], ["icon", 0, 225]]) {
  const size = 1024 - 2 * inset;
  await page.setViewportSize({ width: 1024, height: 1024 });
  await page.setContent(`<body style="margin:0"><svg width="1024" height="1024" viewBox="0 0 1024 1024" style="display:block">
    <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2b5f51"/><stop offset="1" stop-color="#1b4338"/></linearGradient></defs>
    <rect x="${inset}" y="${inset}" width="${size}" height="${size}" rx="${radius}" fill="url(#g)"/>
    <g transform="translate(${inset} ${inset}) scale(${size / 96})">
    <text x="42" y="65" text-anchor="middle" font-family="Georgia, serif" font-weight="700" font-size="66" textLength="58" lengthAdjust="spacingAndGlyphs" fill="#fff">m</text>
    <circle cx="78" cy="46" r="6" fill="#c7e3b1"/></g></svg>`);
  await page.screenshot({ path: `desktop/icons/${name}.png`, omitBackground: true });
}
await browser.close();
// favicon.ico, which browsers ask for on their own: a short directory, then the PNGs.
const head = Buffer.alloc(6 + 16 * small.length);
head.writeUInt16LE(1, 2);
head.writeUInt16LE(small.length, 4);
let offset = head.length;
for (const [i, { size, image }] of small.entries()) {
  const at = 6 + 16 * i;
  head[at] = head[at + 1] = size;
  head.writeUInt16LE(1, at + 4);
  head.writeUInt16LE(32, at + 6);
  head.writeUInt32LE(image.length, at + 8);
  head.writeUInt32LE(offset, at + 12);
  offset += image.length;
}
await writeFile("dist/favicon.ico", Buffer.concat([head, ...small.map(s => s.image)]));
