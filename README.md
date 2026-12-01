# Margin — local PDF reader

A plain HTML, CSS, and JavaScript PDF reader. No framework, account, upload service, or runtime internet connection is needed. PDF.js, fonts, character maps, and rendering assets are included locally in `dist/vendor`.

## Run

From this folder:

```sh
npm start
```

Open **http://127.0.0.1:4173** in a recent browser. Node.js 22 or newer is recommended. On macOS, you can also double-click **Start Reader.command**. The included server listens only on your own computer.

Use the local server rather than double-clicking `index.html`: browsers restrict JavaScript modules and PDF workers on `file://` URLs. You do not need to install dependencies just to run the included app.

## Read and mark

Drop a PDF anywhere on the window, choose **Open PDF**, or try the built-in sample.

| Action | Shortcut / gesture |
| --- | --- |
| Place the reading pointer | Click a word |
| Previous / next word or sentence | Left / right arrow |
| Previous / next visual line in word mode | Up / down arrow |
| Previous / next sentence in sentence mode | Up / down arrow |
| Toggle word and sentence focus | **Control + S**, including on Mac |
| Start / finish highlighting | **Control + H** |
| Start / finish a blue underline | **Control + U** |
| Cancel the unfinished mark | Escape |
| Undo / redo an annotation | Control or Command + Z / Shift + Z |

After starting a mark, use the arrow keys, hover over text, or click another word to move its endpoint. Press the same shortcut again to finish. The toolbar buttons work too. Selecting the same word at both ends marks that word. Reverse ranges and cross-page ranges work. Sentence mode expands both endpoints to complete sentences. Switching the marking tool starts a new preview from the current focus.

Choose red, blue, green, or yellow before or during a preview. The pale blue reading pointer is independent of saved highlights. Focus scrolls into view automatically. A sentence that fits is shown in full; a sentence longer than the viewport is positioned at its beginning and can be scrolled manually. Use the page list to jump, +/− to zoom, and the zoom percentage to fit the page width again.

## Storage and PDF fidelity

Annotations and the reading position are saved in this browser's local storage, keyed to the PDF fingerprint. Reopen the same PDF in the same browser and at the same local address to restore them. Clearing browser data removes saved marks. Storage errors show a notice. The PDF itself remains unchanged: this version does **not** embed or export annotations into a PDF.

PDF.js renders the original page, including embedded fonts, equations, fractions, superscripts, and subscripts. Focus/mark geometry comes from its text layer using browser character ranges, so the app does not retype or reflow equations. Canvas pages render as they approach the viewport, with increased resolution at zoom.

PDF text quality still matters. Scans and outlined glyphs without a text layer are viewable, but cannot support word annotations without OCR. Incorrect font mappings and unusual reading order can affect word/sentence segmentation; formulas may be exposed as several symbol fragments, and sentence boundaries are linguistic estimates rather than a mathematical parser. Universal seamless selection for every PDF cannot be guaranteed. Large documents are text-indexed before navigation becomes active, with progress displayed. Password-protected PDFs prompt for a password.

## Edit

- `dist/index.html`: interface and shortcut guide.
- `dist/styles.css`: appearance and responsive layout.
- `dist/app.js`: PDF loading, rendering, geometry, input, annotation storage.
- `dist/reading.js`: sentence grouping, range expansion, and keyboard navigation.
- `scripts/serve.mjs`: dependency-free local HTTP server.
- `scripts/sample.mjs`: regenerates the built-in sample using pdf-lib.

Highlight colors are collected in the `palette` constant in `app.js`; the matching swatches are in HTML/CSS. This is the extension point for a future color picker. Adding arbitrary colors will also require adapting stored-color validation.

PDF rendering follows [PDF.js's official examples](https://mozilla.github.io/pdf.js/examples/). PDF.js is Apache-2.0 licensed; its license and font licenses are included under `dist/vendor`.

## Development and checks

```sh
npm ci
npm test
npx playwright test
npm audit
```

The Playwright configuration uses installed Google Chrome on macOS when available, otherwise Playwright Chromium (`npx playwright install chromium`). Tests cover same-word and reverse ranges, sentences, page boundaries, arrow navigation, previews, color changes, underlining, undo/redo, persistence, malformed documents, pages without text, drag/drop, zoom, small viewports, and a real LaTeX equation.

The optional LaTeX fixture is [Attention Is All You Need](https://arxiv.org/abs/1706.03762). Download it to `tests/math-paper.pdf` to enable that integration test. The paper is a test fixture, not part of the app or sample content.

To refresh bundled PDF.js after updating its pinned version:

```sh
npm run vendor
```

Keep the core library, worker, fonts, character maps, and WASM assets from the same version. Re-run browser tests after changing them.
