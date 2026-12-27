import { test, expect } from '@playwright/test';
import http from 'node:http';
const url = 'http://127.0.0.1:4273';
async function show(page, answer) {
  await page.goto(url);
  await page.locator('#fileInput').setInputFiles('dist/sample.pdf');
  await expect(page.locator('.current-page[data-loaded=true]')).toBeVisible();
  await page.keyboard.press('q');
  await page.keyboard.press('q');
  await page.locator('#askQuestion').fill('Explain?');
  await page.locator('#askAnswer').fill(answer);
  await page.locator('#answerEdit').click();
  await expect(page.locator('#answerView .rich')).toBeVisible();
}
const ANSWER = `## Conservative estimates

The method learns a **lower bound** on the value, so $\\hat{V}(s) \\le V(s)$. It costs $5 and $10.

$$\\min_\\theta \\; \\alpha\\,\\mathbb{E}[Q_\\theta(s,a)] + \\tfrac{1}{2}\\,\\mathbb{E}\\big[(Q_\\theta - y)^2\\big]$$

| Method | Bias | Safe offline? |
| --- | --- | --- |
| Q-learning | Too high | No |
| Conservative | Slightly low | **Yes** |

\`\`\`mermaid
flowchart LR
  A[Static data] --> B[Learn Q] --> C{Unseen action?}
  C -->|yes| D[Push down]
  C -->|no| E[Keep]
\`\`\`

\`\`\`svg
<svg viewBox="0 0 400 170"><title>Bound</title><rect width="400" height="170" fill="#fff"/><path d="M20 130C120 10 260 20 380 60" fill="none" stroke="#7a54c7" stroke-width="3"/><path d="M20 145C120 60 260 70 380 100" fill="none" stroke="#2c7a51" stroke-width="3" stroke-dasharray="6 5"/><text x="270" y="28" font-size="14">True value</text><text x="260" y="130" font-size="14">Lower bound</text></svg>
\`\`\`

\`\`\`python
def loss(q, y):
    return ((q - y) ** 2).mean()  # squared error
\`\`\`

\`\`\`html
<label>Penalty <input id="a" type="range" value="20"></label> <output id="o">20</output>
<script>a.oninput = () => o.textContent = a.value</script>
\`\`\``;
test('an answer shows maths, tables, diagrams, drawings, code and demos, and edits as text', async ({ page }) => {
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => { if (window === top) localStorage.setItem('margin:ask-width', '520'); });
  await show(page, ANSWER);
  const view = page.locator('#answerView');
  expect(await page.locator('#askPanel').evaluate(p => p.offsetWidth)).toBe(520); // The remembered width.
  await expect(view.locator('h2')).toHaveText('Conservative estimates');
  await expect(view.locator('.katex')).toHaveCount(2);
  await expect(view.locator('.katex-error')).toHaveCount(0);
  await expect(view).toContainText('It costs $5 and $10.');
  await expect(view.locator('td')).toHaveCount(6);
  await expect(view.locator('.rich-figure svg')).toContainText('Unseen action?');
  expect(await view.locator('.rich-figure img').evaluate(async i => { await i.decode(); return i.naturalWidth; })).toBe(400);
  await expect(view.locator('.hljs-keyword').first()).toHaveText('def');
  await expect(page.locator('iframe')).toHaveCount(0);
  expect(await page.evaluate(() => document.fonts.ready.then(() => [...document.fonts].some(f => /KaTeX/.test(f.family) && f.status === 'loaded')))).toBe(true);
  await page.locator('#askPanel').evaluate(p => { p.scrollTop = 0; });
  await page.screenshot({ path: 'tests/rich-top.png' });
  await view.getByRole('button', { name: 'Run interactive demo' }).click();
  const demo = page.frameLocator('#answerView iframe');
  await demo.locator('#a').fill('70');
  await expect(demo.locator('#o')).toHaveText('70');
  await page.locator('#askPanel').evaluate(p => { p.scrollTop = 720; });
  await page.screenshot({ path: 'tests/rich-bottom.png' });
  await page.locator('#answerEdit').click();
  await expect(page.locator('#askAnswer')).toBeFocused();
  await expect(page.locator('#askAnswer')).toHaveValue(ANSWER);
  await page.locator('#askClose').click();
  await page.locator('.note-flag').first().click();
  await expect(view.locator('h2')).toBeVisible();
  expect(errors).toEqual([]);
});
test('a hostile answer cannot run code, load images or reach the network', async ({ page }) => {
  const hits = [];
  const spy = http.createServer((req, res) => { hits.push(req.url); res.writeHead(200, { 'Access-Control-Allow-Origin': '*' }).end('x'); });
  await new Promise(r => spy.listen(0, '127.0.0.1', r));
  const evil = `http://127.0.0.1:${spy.address().port}`;
  try {
    await show(page, `<img src="${evil}/raw" onerror="window.pwned=1"><script>window.pwned=1</script>

![chart](${evil}/markdown) [bad](javascript:window.pwned=1) $\\href{javascript:window.pwned=1}{x}$ $\\includegraphics{${evil}/tex}$

\`\`\`svg
<svg viewBox="0 0 10 10" onload="window.pwned=1"><script>parent.pwned=1</script><image href="${evil}/svg" width="10" height="10"/></svg>
\`\`\`

\`\`\`mermaid
%%{init: {"securityLevel": "loose"}}%%
flowchart LR
  A["<img src='${evil}/mermaid' onerror='window.pwned=1'>"] --> B
  click B "javascript:window.pwned=1"
\`\`\`

\`\`\`mermaid
not a diagram at all {{{
\`\`\`

\`\`\`html
<p id="r">start</p><img src="${evil}/demo-img"><script>
let out = []; try { parent.document.title; out.push('parent') } catch {} try { localStorage.x = 1; out.push('storage') } catch {}
fetch('${evil}/demo-fetch').then(() => out.push('fetch'), () => {}).finally(() => { r.textContent = 'reached:' + out.join(); setTimeout(() => { location.href = '${evil}/demo-navigate' }, 300); });
try { top.location = '${evil}/demo-top' } catch {} window.open('${evil}/demo-popup');
</script>
\`\`\``);
    const view = page.locator('#answerView');
    await expect(view).toContainText('<img src=');
    await expect(view.locator('a', { hasText: 'chart' })).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(view.locator('a[href^="javascript" i]')).toHaveCount(0);
    await expect(view.locator('.rich-code', { hasText: 'not a diagram' })).toBeVisible();
    await view.getByRole('button', { name: 'Run interactive demo' }).click();
    await expect(page.frameLocator('#answerView iframe').locator('#r')).toHaveText('reached:');
    await page.waitForTimeout(1500);
    expect(hits).toEqual([]);
    expect(await page.evaluate(() => window.pwned)).toBeUndefined();
    expect(page.url()).toContain(url);
  } finally { spy.close(); spy.closeAllConnections(); }
});
