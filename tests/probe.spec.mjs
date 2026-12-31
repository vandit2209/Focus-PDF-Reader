import { test } from '@playwright/test';
const fps = page => page.evaluate(() => new Promise(done => { let n = 0; const t = performance.now(); const f = () => { n++; performance.now() - t > 3000 ? done([Math.round(n / 3), document.visibilityState]) : requestAnimationFrame(f); }; requestAnimationFrame(f); }));
test('probe', async ({ page, context }) => {
  await page.goto('http://127.0.0.1:4273');
  await page.locator('#fileInput').setInputFiles('dist/sample.pdf');
  await page.locator('.current-page[data-loaded=true]').waitFor();
  console.log('alone', await fps(page));
  const wait = context.waitForEvent('page');
  await page.evaluate(() => { window.open('http://127.0.0.1:4273/', 'x', 'popup,width=500,height=700'); });
  const popup = await wait;
  console.log('popup open', await fps(page));
  let t = Date.now(); for (let i = 0; i < 5; i++) await page.locator('#zoomIn').click(); console.log('5 clicks', Date.now() - t);
  await popup.close();
  console.log('popup closed', await fps(page));
  t = Date.now(); for (let i = 0; i < 5; i++) await page.locator('#zoomOut').click(); console.log('5 clicks', Date.now() - t);
});
