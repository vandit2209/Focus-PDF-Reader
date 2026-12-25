# Margin — local PDF reader

A plain HTML, CSS, and JavaScript PDF reader. No framework, account, upload service, or runtime internet connection is needed; asking ChatGPT is optional and the only feature that goes online. PDF.js, fonts, character maps, and rendering assets are included locally in `dist/vendor`.

## Run

You need [Node.js](https://nodejs.org) 22 or newer. There is nothing else to install: every library Margin uses is included.

```sh
git clone https://github.com/vandit2209/Focus-PDF-Reader.git
cd Focus-PDF-Reader
npm start
```

Then open **http://127.0.0.1:4173** in a recent browser. To stop Margin, press Control + C in the terminal.

- **Without Git:** choose **Code → Download ZIP** on the GitHub page, unzip it, open a terminal in that folder and run `npm start`.
- **On macOS** you can double-click **Start Reader.command** instead; macOS may ask you to approve it the first time.
- **On Windows and Linux** (not tested yet) the system file dialog and the matching of dropped files are unavailable, so files are opened and saved through the browser.
- **“Margin is already running”** means another terminal has it open. Use that one, or stop it first.

The included server listens only on your own computer. Use it rather than double-clicking `index.html`: browsers restrict JavaScript modules and PDF workers on `file://` URLs. `npm ci` is needed only to run the tests or update the bundled libraries.

## Read and mark

Drop a PDF anywhere on the window, choose **Open PDF**, or try the built-in sample.

| Action | Shortcut / gesture |
| --- | --- |
| Place the reading pointer | Click a word |
| Previous / next word or sentence | Left / right arrow |
| Previous / next visual line in word mode | Up / down arrow |
| Previous / next sentence in sentence mode | Up / down arrow |
| Next / previous sentence by touch, in sentence mode | Swipe up / down with one finger |
| Previous / next page (or spread) | Shift + left / right arrow, or Page Up / Page Down |
| Toggle word and sentence focus | **Control + S**, including on Mac |
| Start / finish highlighting | **Control + H** |
| Start / finish a blue underline | **Control + U** |
| Cancel the unfinished mark | Escape |
| Note / question on the focused sentence | **N** / **Q** |
| Search the document | Control or Command + F |
| Select text with the mouse (toggle) | **T**, or the **Select** button |
| Select text once, without the mode | Hold Option / Alt and drag |
| Copy the selected text | Command or Control + C, or right-click → Copy |
| Save marks into the PDF | Command + S, or Control + Shift + S |
| Undo / redo any change to marks | Control or Command + Z / Shift + Z |

Outside **Select** mode a drag on a page turns it, so text is not selected by accident. In Select mode (remembered) a drag selects text as in any PDF reader, double-click selects a word, and a plain click still places the reading pointer; page edges and the space beside the page still turn pages. Copied text has ligatures and font-specific characters normalized. After starting a mark, use the arrow keys, hover over text, or click another word to move its endpoint. Press the same shortcut again to finish. The toolbar buttons work too. Highlights fill the spaces between selected words on each line. Sentence focus and highlights also cover the height of math scripts and fractions, with separate bands for multiline equations. Existing saved highlights adopt this continuous appearance when reopened. Selecting the same word at both ends marks that word. Reverse ranges and cross-page ranges work. Sentence mode expands both endpoints to complete sentences. Switching the marking tool starts a new preview from the current focus.

Choose red, blue, green, or yellow before or during a preview. The pale blue reading pointer is independent of saved highlights. Focus scrolls into view automatically. A sentence that fits is shown in full; a sentence longer than the viewport is positioned at its beginning and can be scrolled manually. Use the sidebar previews or page-number field to jump, +/− to zoom, and the zoom percentage to return to fit. The fit menu offers **Auto fit** (the whole page or spread when it is comfortably large, otherwise a readable width), **Whole page**, and **Full width**; the choice is remembered. Choose **One side** for content on the right-hand sheet with a blank reverse, or **Both sides** for facing pages (1–2, then 3–4). The layout choice is remembered across documents. In Both sides, previous/next buttons, Page Up / Page Down and Shift + left / right arrow move a full spread; word navigation and page-number jumps can focus either facing page without a turn. An odd final page has a blank right-hand sheet. One side uses a narrow 16px gutter instead of a blank facing page. While reading, all controls sit in one slim bar above and one below the page. Use the toolbar sidebar button to hide or restore page previews; the fit width adjusts automatically, while a manual zoom is preserved. The sidebar choice is remembered. Click and hold anywhere on a page to lift a small curl, then drag horizontally and hold still to pause at any point. Release to finish, or drag back to cancel. In One side, drag right to return to the previous page or left to advance, starting anywhere on the page or in the empty space beside it; a still hold lifts the nearest side. The **Drag** sensitivity slider ranges from 0.5× to 2× and is remembered across sessions. Higher values turn farther with the same mouse movement. A quick click on text still places the reading pointer. Tap an outer paper edge to turn, or drag it toward the opposite edge to curl the sheet forward or backward, and hold to refer back mid-turn. Drag back before releasing to cancel. The “Turn corner” button provides an additional forward drag handle and works with keyboard activation. The turn uses a curved paper mesh with a moving diagonal bend, shaded front/reverse surfaces, and a soft cast shadow. Dragging vertically changes the curl angle. The PDF bitmap and visible marks are copied texel for texel onto the sheet, aligned to device pixels, so the flat part of a held page is identical to the resting page. Standard-density displays use a doubled raster where affordable. Only the visible region is drawn, which keeps full density at any zoom; the reverse displays the next left page in Both sides mode. Reduced-motion preferences skip the animation. If GPU rendering is unavailable, a lower-resolution software mesh keeps page turning functional.

## Storage and PDF fidelity

Margin's local server (`npm start`) gives the page access to real files, so nothing important lives in browser storage:

- **The PDF itself** holds highlights, underlines, notes, questions, answers and images. They are written back into the same file a moment after each change (untick *Save to the PDF automatically* in Review to save by hand). They stay editable: undo, recolor and remove work after closing, in any browser, and the file follows.
- **Margin's folder** (`~/Library/Application Support/Margin` on macOS, `~/.margin` elsewhere) holds Recents, reading positions, marks for files that cannot be rewritten (signed or password-protected), and one backup of each original from before Margin first changed it, in `backups/` (the newest 40).
- **The browser** keeps interface preferences, and a short-lived copy of changes until the disk confirms them.

**Open PDF** shows the system file dialog. A dropped PDF is traced to its original with Spotlight, and used only when exactly one file has the same name and content; otherwise **Save** asks where to put it. macOS may ask once whether Terminal (or whatever started the server) may use the Documents, Desktop or Downloads folder. If another app changes the file, Margin reopens that version and puts unsaved marks back on top. If the server stops, changes wait in the browser and are saved when it returns.

**Safety.** The server listens only on this computer, answers only its own page (checked by host, origin and a per-run token), and never accepts a path from the page: only files picked in the system dialog or matched by content can be read or written. Files are replaced atomically and keep their permissions and Finder tags.

**Recents** lists the last 10 documents with their locations. Without the local library Margin works as a plain website, described next.

## Ask ChatGPT (optional)

With the local server running, the question panel offers **Continue with ChatGPT**. It uses OpenAI's [Sign in with ChatGPT](https://developers.openai.com/siwc/token-sharing-open-source) for open-source, locally run apps (a preview), so answers count toward your own ChatGPT plan and no API key is needed. **Ask ChatGPT** adds its answer below anything already written; **Stop** keeps what has arrived.

Answers, yours or ChatGPT's, are shown formatted: headings, tables, LaTeX maths, highlighted code, Mermaid diagrams, SVG drawings and small interactive demos. **Edit** shows the text behind them, which is what the PDF stores, so other apps show that text. Answers are treated as untrusted: HTML is shown as text, web images become links, and a demo runs only when you press **Run**, in a sandboxed frame without network access.

- Each request sends OpenAI the question, the marked sentence, the document name and the text of the pages around it. **This page only** sends just the marked page, which uses less of your plan. Nothing is sent until you ask; images and the PDF file never are.
- Sign-in tokens are kept in `chatgpt.json` in Margin's folder, readable only by your user account, and are never given to the page. **Sign out** revokes and deletes them.
- The panel counts the questions and tokens Margin used today, in this browser only. **Manage usage** opens [ChatGPT settings](https://chatgpt.com/settings/usage) in a small window for your plan's actual limits, which OpenAI does not share with apps.

It is not available on the published website, which has no local server.

## As a website

Live at **https://vandit2209.github.io/Focus-PDF-Reader/**. Every push to `main` publishes `dist` there through [.github/workflows/pages.yml](.github/workflows/pages.yml) after the unit tests pass; it can also be run by hand from the Actions tab. (One-time setup: repository **Settings → Pages → Source: GitHub Actions**.)

`dist` is a complete static site and works from a subfolder, such as GitHub Pages. PDFs are never uploaded. What a website may do with files depends on the browser:

- **Chrome and Edge on a computer:** the first mark asks once for permission, then changes are saved back into the chosen or dropped file, exactly as with the local server. Marks, images and PDF copies are then not kept in the browser; Recents holds only a pointer to the file and asks again when it is reopened, unless the browser is told to always allow it.
- **Brave, Safari, Firefox and phones** give websites no way to change a chosen file. Marks are kept in that browser (Safari may clear them after seven days without a visit), and **Save** downloads a “(marked)” PDF that stays editable when reopened anywhere.

All sites on one `name.github.io` address share browser storage, so every project published there can read it. A separate custom domain avoids that. If the local library is also in use, the two have separate reading positions and Recents; marks travel in the PDFs.

An orange dot on **Save** means some marks are not in the open PDF file yet. Reading positions and pending marks are keyed to the PDF fingerprint.

**Save** writes marks into the PDF as standard Highlight and Underline annotations with comments, so Preview, Acrobat and browsers show them. The result is read back and checked before anything is written. A file that changed outside Margin, or is digitally signed, is never overwritten, and password-protected PDFs are not rewritten. Page content is not modified.

Each saved annotation carries a private Margin record. On reopening, in any browser, Margin lifts its own annotations out of the in-memory copy and shows them as editable marks, so they can still be undone, recolored or removed; saving again replaces rather than duplicates them. Annotations made by other apps are left alone. Comments edited or marks deleted in another viewer are respected. When a file was saved elsewhere, its marks win, plus any marks in this browser that were never saved to a file.

Click a mark to recolor it, add a note, turn it into a question, or remove it. **Note** (N) and Q attach to the whole sentence, even in word mode. The sidebar’s **Review** tab lists every mark, filtered by notes, questions or open questions; choosing one returns to its sentence, and questions can be ticked as answered. **Export notes** writes Markdown, or one self-contained web page when answers contain images.

A question or note is underlined and bracketed over exactly its sentence, with a numbered badge (Q1, N1) beside that sentence’s own column: right, else left, else a small tab on its first word. Hovering the badge emphasizes the sentence. Questions open in a resizable panel beside the page with a question, a written answer and up to 40 images added by paste, drop or file. Images zoom about the cursor (scroll, pinch, +/−), move by dragging, and open full screen. They are kept as PNG or JPEG (at most 4000 pixels a side) inside the PDF: other apps see the question and answer as a comment, and Margin restores the images. Images make the PDF larger by their own size. **Search** reads the text of every page, ignoring case and accents and joining words hyphenated across lines; Enter and Shift + Enter step through matches.

On a phone-sized window the occasional controls move into **⋯**, the sidebar becomes a drawer, Auto fit crops blank side margins so the text fills the screen, and horizontal swipes turn pages. In sentence mode, swipe up for the next sentence and down for the previous one; the page follows along. In word mode a vertical swipe scrolls as usual.

PDF.js renders the original page, including embedded fonts, equations, fractions, superscripts, and subscripts. Focus/mark geometry comes from its text layer using browser character ranges, so the app does not retype or reflow equations. The first page becomes readable before neighboring pages finish preparing. At most five full pages (canvas and selectable text) are retained around the reading position. A separate window of small sidebar previews, just enough to fill the sidebar, follows sidebar scrolling. Drag the sidebar’s edge to make it wider (up to half the window) and its previews grow with it, keeping the page’s shape; the width is remembered, arrow keys resize it when the edge is focused, and a double-click restores the default. Previews leave out blank page margins, at most halving the page in each direction, and are redrawn at display density after each resize so their text stays legible. Pages are redrawn off screen and swapped in when complete, so zooming and resizing never show an empty page; hidden neighbors use a smaller memory budget, and a failed render is retried at lower resolution. Opening a document never waits for Recents storage. Distant jumps load their destination window directly; pages outside these windows are released. The local PDF file itself is still read into memory for PDF.js.

PDF text quality still matters. Scans and outlined glyphs without a text layer are viewable, but cannot support word annotations without OCR. Incorrect font mappings and unusual reading order can affect word/sentence segmentation; formulas may be exposed as several symbol fragments, and sentence boundaries are linguistic estimates rather than a mathematical parser. Universal seamless selection for every PDF cannot be guaranteed. Text is indexed only for the current five-page window. Page-specific annotation positions survive cache eviction and reopening. Older annotations stored by the previous version are preserved: they migrate progressively as their preceding pages are visited, without forcing a whole-document scan. Password-protected PDFs prompt for a password.

## Edit

- `dist/index.html`: interface and shortcut guide.
- `dist/styles.css`: appearance and responsive layout.
- `dist/book-layout.css`: page geometry and turn edges.
- `dist/app.js`: PDF loading, rendering, geometry, input, annotation storage.
- `dist/pdf-marks.js`: marks to and from PDF annotations (pdf-lib, loaded only when needed).
- `dist/marker-layout.js`: badge placement beside a sentence.
- `dist/ask-panel.js`, `dist/image-viewer.js`, `dist/pan-zoom.js`, `dist/image-store.js`: question panel, image viewing and storage.
- `dist/rich-text.js`: formatted answers and their safety rules.
- `dist/search.js`: text normalization, matching, and mapping back to PDF text.
- `dist/page-window.js`: bounded cache neighborhoods and document-position ordering.
- `dist/book-turn.js`: curved paper mesh, PDF/annotation textures, soft shadows, software fallback, and drag/settle lifecycle.
- `dist/paper-curl.js`: length-preserving paper bend and projection math.
- `dist/reading.js`: sentence grouping, range expansion, and keyboard navigation.
- `dist/highlight-geometry.js`: continuous line bands, baseline grouping, and math-script/fraction coverage.
- `scripts/serve.mjs`, `scripts/server.mjs`: dependency-free local HTTP server.
- `scripts/library.mjs`: file access, backups and on-disk records, with its safety rules.
- `scripts/chatgpt.mjs`, `dist/assistant.js`: ChatGPT sign-in and requests, and their part of the question panel.
- `dist/local-files.js`, `dist/marks-client.js`, `dist/marks-worker.js`: the page's side of saving.
- `scripts/sample.mjs`: regenerates the built-in sample using pdf-lib.

Highlight colors are collected in the `palette` constant in `app.js`; the matching swatches are in HTML/CSS. This is the extension point for a future color picker. Adding arbitrary colors will also require adapting stored-color validation.

PDF rendering follows [PDF.js's official examples](https://mozilla.github.io/pdf.js/examples/). PDF.js is Apache-2.0 licensed; its license and font licenses are included under `dist/vendor`. pdf-lib is MIT licensed; its license is there too.

## Development and checks

```sh
npm ci
npm test
npx playwright test
npm audit
```

The Playwright configuration uses installed Google Chrome on macOS when available, otherwise Playwright Chromium (`npx playwright install chromium`). Tests cover same-word and reverse ranges, sentences, page boundaries, arrow navigation, previews, color changes, underlining, undo/redo, persistence, malformed documents, pages without text, drag/drop, zoom, small viewports, a real LaTeX equation, bounded rendering on a generated 100-page PDF, distant jumps, preview virtualization, eviction/reopening persistence, held/cancelled forward and backward page turns, facing-page layout and navigation, odd final spreads, layout persistence, mobile spread fitting, reduced motion, and replacement during a turn.

The optional LaTeX fixture is [Attention Is All You Need](https://arxiv.org/abs/1706.03762). Download it to `tests/math-paper.pdf` to enable that integration test. The paper is a test fixture, not part of the app or sample content.

To refresh bundled PDF.js after updating its pinned version:

```sh
npm run vendor
```

Keep the core library, worker, fonts, character maps, and WASM assets from the same version. Re-run browser tests after changing them.

## License

Margin is released under the [MIT License](LICENSE).

Bundled third-party software in `dist/vendor` keeps its own licenses, included there: PDF.js (Apache-2.0) with its character maps, fonts and WASM modules, pdf-lib, marked, KaTeX and Mermaid (MIT), highlight.js (BSD-3-Clause), and DOMPurify (Apache-2.0 or MPL-2.0). Keep those files when redistributing `dist`.
