# Margin — local PDF reader

Follow a PDF one word or sentence at a time. Highlight passages, add notes and keep questions beside the text that prompted them. Reading works offline without an account. Optional AI features and update checks use the internet.

[Download Margin](https://github.com/vandit2209/Focus-PDF-Reader/releases/latest) · [Try the web reader](https://vandit2209.github.io/Focus-PDF-Reader/) · [Guides to every feature](features/README.md) · [What’s new](dist/whats-new.md)

## Features

![A paper in Margin with a blue word pointer, a yellow and a green highlight, an underline and page previews](docs/screenshots/reading.png)

Click a word and use the arrow keys to move. Press **S** to follow a whole sentence. Press **H** at the start and end of a highlight, or **U** for an underline.

**The [guides](features/README.md) explain each feature**, with pictures, diagrams and how it works inside:

- **Read:** [reading focus](features/reading-focus.md) · [pages and layout](features/pages-and-layout.md) · [search and copy](features/search-and-copy.md) · [shortcuts](features/shortcuts.md)
- **Mark and keep:** [highlights, underlines and notes](features/marks.md) · [questions](features/questions.md) · [review and export](features/review-and-export.md) · [opening and saving](features/opening-and-saving.md)
- **With AI, if you want it:** [Ask AI](features/ask-ai.md) · [Connect Claude](features/connect-claude.md) · [Study mode](features/study-mode.md) · [What I know](features/what-i-know.md)
- **The app:** [updates and uninstalling](features/updates.md)

| Feature | App | Local version (`npm start`) | Website |
| --- | --- | --- | --- |
| Word and sentence focus, moved with the arrow keys or by touch | Yes | Yes | Yes |
| Highlights in four colours, underlines, notes and questions | Yes | Yes | Yes |
| Marks saved into the same PDF | Yes | Yes | Chrome and Edge on a computer; other browsers download a marked copy |
| Answers with formatting, maths, code, diagrams and pictures | Yes | Yes | Yes |
| Search, page previews, one or two pages, page turning, full screen | Yes | Yes | Yes |
| Your own keyboard shortcuts | Yes | Yes | Yes, kept in that browser |
| Export notes as Markdown or a web page | Yes | Yes | Yes |
| **Ask Claude** inside Margin, through Claude Code | Yes | Yes | No |
| **Connect the Claude app**, which reads along and writes answers | Yes | Yes | No |
| **Ask Claude** by copying a prompt or attaching a PDF with page images | Yes | Yes | Yes |
| **Ask ChatGPT** inside Margin, with your own account | Yes | Yes | No |
| **Study** a paper passage by passage with ChatGPT or Claude as a tutor | Yes | Yes | No |
| Works without internet (except the AI features) | Yes | Yes | No, it needs internet to open |
| New versions | Updates itself, on a Mac usually with a small download; the Debian package is installed by hand | Download the project again or run `git pull` | Always the newest |

## Get the app

The easiest way to use Margin on a Mac, Windows or Linux. Download it from the [latest release](https://github.com/vandit2209/Focus-PDF-Reader/releases/latest); nothing else is needed.

| Computer | File | First start |
| --- | --- | --- |
| **Mac** (macOS 13 or newer) | `Margin-…-mac.dmg` | Open it, drag Margin onto Applications, then open Margin. macOS refuses once, because the app is not registered with Apple: go to **System Settings → Privacy & Security**, scroll down and choose **Open Anyway**. |
| **Windows** 10 or 11 | `Margin-…-windows.exe` | Windows may say it protected your PC: choose **More info → Run anyway**. Margin installs for you only and starts. |
| **Ubuntu, Debian** | `Margin-…-linux.deb` | Open it with the software installer, or run `sudo apt install ./Margin-…-linux.deb`. |
| **Other Linux** | `Margin-…-linux.AppImage` | Allow it to run as a program (`chmod +x`), then open it. |

These warnings appear only after a download from a browser. Only download Margin from this project's releases page.

- **Your marks travel in the PDF.** Highlights, underlines, notes, questions, answers and pictures are saved into the same file as you go. Open that file on the [website](https://vandit2209.github.io/Focus-PDF-Reader/), or send it to someone who has Margin, and they are all there. The website shows the file you give it, so choose it again after changing it in the app. Signed and password-protected PDFs cannot be changed; their marks stay in Margin until you save a copy (signed) or export your notes.
- **Ask ChatGPT** works as described [below](#ask-chatgpt-optional), with your own account.
- **Updates.** Margin asks GitHub for the newest version when it starts and twice a day; **Settings → Updates** has a button to check and a switch to stop this. Windows and the AppImage update themselves when you agree or quit. So does the Mac app (from version 1.2.1): it downloads the new version (from 1.2.7 on, usually only the parts that changed), checks it against the fingerprint published with it, takes its place when you choose **Restart to update** or quit, and opens your PDFs again. With the Debian package, or if your account may not change the Applications folder, Margin downloads and checks it and opens it for you to install.
- **Uninstall.** **Settings → Uninstall → Uninstall Margin…** (also in the Margin or Help menu) removes the app, its settings, reading places, shortcuts, ChatGPT sign-in and safety copies. Your PDFs stay where they are, with their marks. Before that it lists any PDF whose marks exist only in Margin. On a Mac the system may keep an empty record of the app's recent files that no app is allowed to delete.
- **Safety.** Pages, PDFs and answers run in Chromium's sandbox without access to your computer or the network, and the app opens no port, except briefly while you sign in to ChatGPT.

The app keeps its own things in a folder named `Margin Desktop`, separate from the local version below: `~/Library/Application Support` on a Mac, `%APPDATA%` on Windows, `~/.config` on Linux.

## Run without the app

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

The included server listens only on your own computer. Use it rather than double-clicking `index.html`: browsers restrict JavaScript modules and PDF workers on `file://` URLs. `npm ci` is needed only to run the tests, build the app or update the bundled libraries.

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
| Toggle word and sentence focus | **S** |
| Start / finish highlighting | **H** |
| Start / finish a blue underline | **U** |
| Start / finish a note | **N** (twice in one place notes the whole sentence) |
| Start / finish a question | **Q** (twice in one place asks about the whole sentence) |
| Cancel the unfinished mark | Escape |
| Full screen on / off | **F**, or the button at the bottom right (Escape also leaves) |
| Search the document | Command + F on Apple devices, Control + F elsewhere |
| Select text with the mouse (toggle) | **T**, or the **Select** button |
| Select text once, without the mode | Hold Option / Alt and drag |
| Copy the selected text | Command or Control + C, or right-click → Copy |
| Save marks into the PDF | Command + S on Apple devices, Control + S elsewhere; or Control + Shift + S |
| Undo / redo any change to marks | Control or Command + Z / Shift + Z |

Outside **Select** mode a drag on a page turns it, so text is not selected by accident. In Select mode (remembered) a drag selects text as in any PDF reader, double-click selects a word, and a plain click still places the reading pointer; page edges and the space beside the page still turn pages. Copied text has ligatures and font-specific characters normalized. After starting a mark, use the arrow keys, hover over text, or click another word to move its endpoint. Press the same shortcut again to finish. The toolbar buttons work too. Highlights fill the spaces between selected words on each line. Sentence focus and highlights also cover the height of math scripts and fractions, with separate bands for multiline equations. Existing saved highlights adopt this continuous appearance when reopened. Selecting the same word at both ends marks that word. Reverse ranges and cross-page ranges work. Sentence mode expands both endpoints to complete sentences. Switching the marking tool starts a new preview from the current focus.

Choose red, blue, green, or yellow before or during a preview. The pale blue reading pointer is independent of saved highlights. Focus scrolls into view automatically. A sentence that fits is shown in full; a sentence longer than the viewport is positioned at its beginning and can be scrolled manually. Use the sidebar previews or page-number field to jump, +/− to zoom, and the zoom percentage to return to fit. The fit menu offers **Auto fit** (the whole page or spread when it is comfortably large, otherwise a readable width), **Whole page**, and **Full width**; the choice is remembered. Choose **One side** for content on the right-hand sheet with a blank reverse, or **Both sides** for facing pages (1–2, then 3–4). The layout choice is remembered across documents. In Both sides, previous/next buttons, Page Up / Page Down and Shift + left / right arrow move a full spread; word navigation and page-number jumps can focus either facing page without a turn. An odd final page has a blank right-hand sheet. One side uses a narrow 16px gutter instead of a blank facing page. While reading, all controls sit in one slim bar above and one below the page. Use the toolbar sidebar button to hide or restore page previews; the fit width adjusts automatically, while a manual zoom is preserved. The sidebar choice is remembered. Click and hold anywhere on a page to lift a small curl, then drag horizontally and hold still to pause at any point. Release to finish, or drag back to cancel. In One side, drag right to return to the previous page or left to advance, starting anywhere on the page or in the empty space beside it; a still hold lifts the nearest side. The **Drag** sensitivity slider ranges from 0.5× to 2× and is remembered across sessions. Higher values turn farther with the same mouse movement. A quick click on text still places the reading pointer. Tap an outer paper edge to turn, or drag it toward the opposite edge to curl the sheet forward or backward, and hold to refer back mid-turn. Drag back before releasing to cancel. The “Turn corner” button provides an additional forward drag handle and works with keyboard activation. The turn uses a curved paper mesh with a moving diagonal bend, shaded front/reverse surfaces, and a soft cast shadow. Dragging vertically changes the curl angle. The PDF bitmap and visible marks are copied texel for texel onto the sheet, aligned to device pixels, so the flat part of a held page is identical to the resting page. Standard-density displays use a doubled raster where affordable. Only the visible region is drawn, which keeps full density at any zoom; the reverse displays the next left page in Both sides mode. Reduced-motion preferences skip the animation. If GPU rendering is unavailable, a lower-resolution software mesh keeps page turning functional.

### Your own shortcuts

**Settings → Shortcuts** (or the **?** key) lists every shortcut. Click one and press the new keys: a single key or a combination with Control, Option / Alt, Shift or Command. An action can have several, and more actions start without one, such as the highlight colours, zoom, sidebar, layout, next question and **Ask AI**. A combination that is already used is only taken over after you confirm. Tooltips and hints follow your choices. The local version keeps them in Margin's folder (`shortcuts.json`), so every browser on the computer shares them. The website can only keep them in the browser, which may forget them (Safari can, after 7 days of use without visiting the site). **Export keys** and **Import keys** move them to another browser or computer; Command and Control are swapped between Apple and other keyboards. Escape, Tab, copy and paste, and keys the browser keeps for itself (such as Command + W) cannot be assigned.

## Storage and PDF fidelity

Margin's local server (`npm start`) gives the page access to real files, so nothing important lives in browser storage:

- **The PDF itself** holds highlights, underlines, notes, questions, answers and images. They are written back into the same file a moment after each change (untick *Save to the PDF automatically* in Review to save by hand). They stay editable: undo, recolor and remove work after closing, in any browser, and the file follows.
- **Margin's folder** (`~/Library/Application Support/Margin` on macOS, `~/.margin` elsewhere) holds Recents, reading positions, marks for files that cannot be rewritten (signed or password-protected), and one backup of each original from before Margin first changed it, in `backups/` (the newest 40).
- **The browser** keeps interface preferences, and a short-lived copy of changes until the disk confirms them.

**Open PDF** shows the system file dialog. A dropped PDF is traced to its original with Spotlight, and used only when exactly one file has the same name and content; otherwise **Save** asks where to put it. macOS may ask once whether Terminal (or whatever started the server) may use the Documents, Desktop or Downloads folder. If another app changes the file, Margin reopens that version and puts unsaved marks back on top. If the server stops, changes wait in the browser and are saved when it returns.

**Safety.** The server listens only on this computer, answers only its own page (checked by host, origin and a per-run token), and never accepts a path from the page: only files picked in the system dialog or matched by content can be read or written. Files are replaced atomically and keep their permissions and Finder tags.

**Recents** lists the last 10 documents with their locations. Without the local library Margin works as a plain website, described next.

## Ask Claude inside Margin (optional)

![A question attached to a sentence, with Claude selected in Ask AI and the answer alongside the page](docs/screenshots/ask-ai.png)

With [Claude Code](https://claude.com/claude-code) installed and signed in, the model menu of the question panel lists Claude's models, with their versions, beside those of ChatGPT, and **Ask AI** sends your question to the one you pick. Some versions, such as Opus 5.5, appear only after you update Claude Code (`claude update`). Models that need paid usage credits are left out. **Settings → Accounts** shows whether Claude Code is signed in, and can switch Claude off in Margin. The answer appears there as it is written; **Stop** keeps what has arrived. Choose the model, the effort, the pages, and whether a picture of the marked page goes along.

- **How it works:** Margin starts the Claude Code on your computer for each question. It uses your own sign-in there, which Margin never sees, and counts towards your Claude plan.
- **What it may do:** only answer. It is started without tools, extensions, your saved instructions or a saved session, so nothing in a PDF can make it open files or run commands.
- **What is sent:** your question, the marked text, the document name, and the text of the pages you chose go to Anthropic. With **Page images** on, so does a picture of the marked page, and of chosen pages that have no text. The PDF file itself is not sent.

## Connect the Claude app (optional)

Chat in the Claude app on your computer about the PDF that is open in Margin, with your own Claude account. In Margin, choose **Settings** → **Connect Claude**, switch it on, save the extension and double-click it. Then ask Claude, for example, *explain the sentence I am on in Margin* or *answer my open questions in Margin*.

![Connect Claude showing the reading permission switch and extension installation steps](docs/screenshots/connect-claude.png)

- **What Claude can read:** the open PDF, the page and sentence you are on, and your marks, notes, questions and answers. It reads when a chat calls for it, and what it reads goes to Anthropic. It cannot open other files.
- **What Claude can write:** answers, added below what is there, and notes. **Undo** takes them back. It cannot delete or change anything of yours.
- **How it is connected:** nothing listens on the network. While the switch is on, Margin opens a socket file (a named pipe on Windows) and a random key that only programs under your user account can read. Switching it off removes them.
- **With several windows**, Claude means the one you used last. In the app and the local version the switch is separate.
- **With Claude Code** instead of the Claude app: copy the command shown under **Settings → Connect Claude**, run it once in a terminal (PowerShell on Windows), and start Claude Code anew. It needs [Node.js](https://nodejs.org). The window shows the right path for your system, so there is nothing to fill in; on a Mac with the app it is `claude mcp add --scope user margin -- node "$HOME/Library/Application Support/Margin Desktop/claude-code-link.mjs"`. The command starts a small program that Margin puts into its own folder and keeps up to date; `claude mcp remove margin -s user` disconnects it.
- Removing Margin does not remove the extension from Claude; do that in Claude's settings.

It is not available on the published website, which has no local server.

## Ask Claude with your existing account

Write a question and expand **Ask Claude**. On a scan, choose **Ask about this page**. For a figure, mark its caption or a nearby sentence and describe the figure in your question.

**This page** is included unless you choose **Marked text**, **Nearby pages** or **Marked page ±5 pages**. The ±5 option starts up to five pages before the first marked page and ends up to five pages after it. Review the page range and prompt. **Save text + images PDF** creates one attachment with your edited prompt, extracted text and full-page images. Editing the prompt leaves the full images visible. Choose **Open Claude**, attach the PDF and ask Claude to answer the question on the first page.

For text alone, **Copy text and open Claude** puts the prompt on your clipboard and opens a new chat. Paste and send it there. Copy Claude’s reply back into Margin and choose **Append to answer** before closing the panel or switching questions.

This works on the website, local server and desktop. Margin keeps the prompt out of the link. Claude handles your login and subscription. If your browser blocks copying or opening a tab, copy the preview manually and use **Open Claude**.

## Ask ChatGPT (optional)

With the local server running, **Settings → Accounts** offers **Continue with ChatGPT**; **Sign in** in the question panel opens it. It uses OpenAI's [Sign in with ChatGPT](https://developers.openai.com/siwc/token-sharing-open-source) for open-source, locally run apps (a preview), so answers count toward your own ChatGPT plan and no API key is needed. **Ask ChatGPT** adds its answer below anything already written; **Stop** keeps what has arrived.

Answers, yours or ChatGPT's, are shown formatted: headings, tables, LaTeX maths, highlighted code, Mermaid diagrams, SVG drawings, pictures and small interactive demos. **Edit** shows the text behind them, which is what the PDF stores, so other apps show that text. Answers are treated as untrusted: HTML is shown as text, web images become links, and a demo runs only when you press **Run**, in a sandboxed frame without network access.

- Each request sends OpenAI the question, the marked sentence, the document name, and the text and pictures of the pages you choose: **This page**, **Nearby pages** or **Marked page ±5 pages**. Turn off **Page images** to send only text, which uses less of your plan but hides figures, equations and scans. A model that cannot see images answers from the text and says so. Nothing is sent until you ask, and the PDF file itself never is.
- **Effort** sets how long ChatGPT thinks before answering. Lower is faster and uses less of your plan; higher suits hard questions. The levels depend on the model, and **Usual effort** leaves the choice to it. If a model refuses a level, it answers with its usual one and Margin says so.
- **Find pictures** lets ChatGPT search the web for illustrations. Margin's local server downloads them (https and public sites only) and shows each in the answer with a link to its source; click one to enlarge it. They are kept with the question and saved into the PDF. The sites see this computer's address, as they would in a browser; turn the option off to avoid that. It depends on the model and account, so without it the answer simply has no found pictures. OpenAI does not let other apps generate images on a ChatGPT plan.
- Saved sign-ins (`chatgpt.json`) are encrypted, so the file is useless by itself, for example in a backup. On a Mac the random key is stored in Keychain through macOS's own tool, without password prompts; on Windows and Linux the app uses the system's secure storage. This does not stop a harmful program that already runs under your account and asks for that key. Margin verifies the encrypted record before replacing an older plaintext file. The reader page receives account labels and sign-in status. The backend verifies the ID token and discards it.
- If secure storage is unavailable, new sign-ins last until you quit the app or stop the server. This includes the local Node server on Windows and Linux. Locked records stay untouched. If Margin warns that an old file is still unencrypted, unlock secure storage and restart to finish migration.
- **Sign out** revokes the active session and keeps its account label. **Manage ChatGPT accounts** lets you forget one account or sign out all accounts in this copy of Margin. The desktop app and local server have separate stores. If revocation fails, Margin clears the local tokens and shows a warning. Disconnect Margin in ChatGPT settings to end remote access.
- Uninstalling the Mac app also removes its Keychain key. On Linux the system's password store may keep the key, which opens nothing once the file is gone. The local Mac server's key is named `io.github.vandit2209.margin.local` and can be deleted in Keychain Access.
- The panel counts the questions and tokens Margin used today, in this browser only. **Manage usage** opens [ChatGPT settings](https://chatgpt.com/settings/usage) in a small window for your plan's actual limits, which OpenAI does not share with apps.

It is not available on the published website, which has no local server.

## Study a paper (optional)

The guide to [Study mode](features/study-mode.md) explains it with pictures. Study mode is in **beta**: it works, but may still change, and its explanations and levels have had little real use yet.

**Study** in the toolbar opens a tutor beside the page. It divides the paper into short passages and takes them one at a time, with your own [ChatGPT](#ask-chatgpt-optional) or [Claude](#ask-claude-inside-margin-optional) plan. The menus for the model and its effort stay at the top of the panel; you can change them at any step, also from ChatGPT to Claude and back in the middle of a paper:

1. **You try first.** The passage is tinted on the page, with one thing to look for. Write what you think it says if you like, then choose **I’ve read it** or **I’m stuck**.
2. **The tutor explains** it briefly, with an intuition. For equations it puts in small numbers: a normal case, then edge cases.
3. **You choose.** Pick a suggested topic, ask your own question, let it explain the sentence you are on, answer a quick prediction, or go to the **Next passage**. With the Claude Learn skill, a prediction that misses gets a hint and a narrower question first, and the answer after your second try.

You can start anywhere: **Next passage** and **Previous passage** also work before anything is explained, and you can ask a question without choosing **I’ve read it**. A skipped passage is not counted as finished. When you come back to it, the tutor gets the exchanges that lead up to it in the order of the paper, not in the order you had them, and what you discussed further on only as background.

![Study mode with a highlighted passage, a sample explanation, a prediction and a follow-up topic](docs/screenshots/study.png)

- **How it teaches**, under **Settings**, offers two skills; both work with either service. **Claude Learn** finds what blocks you, builds up in small steps and gives hints before answers. **Original** explains straight away. A change counts from the next explanation. Under every answer, also older ones, both skills have a button: it shows that skill's version, or asks for one (**+**) and keeps the version you had.
- **What I know** shows how well you seem to know each idea, from 0 to 100%. Right predictions raise it by degrees, wrong ones lower it, and saying you are lost brings the detail back at once. Going to the next passage counts for nothing. The better you know what a passage rests on, the shorter its explanation. Move a slider to correct a level.
- **All my topics**, in the same place, is an overview of everything you are learning, over all your papers: topics, the ideas in them, and your confidence in each. What you learnt in one paper counts in the next. **×** takes an idea off the list.
- **Tricky sentences** get a dotted line on the page before you read them, at most two in a passage. **Catch me up** appears when you return after three hours or more.
- **Adapt to what I know** and **Reading help**, under **Settings**, switch these off, each by itself. With both off, only the plain explanations are left.
- **Explain again** under an explanation has it redone, with your wishes if you give any (*simpler*, *another example*). The new version takes the place of the old one, so later steps send only the version you see. **Previous version** goes back.
- **Remove** takes out a question with its answer, and later steps no longer send it. **Undo** stays in its place for 10 seconds, or until you go to another passage.
- **What is sent.** Nothing until you press **Start studying**. Then the text of the whole paper goes once to the service you chose (OpenAI for ChatGPT, Anthropic for Claude), for an overview of its ideas and symbols. Each step sends the passage, short parts it builds on, the five nearest exchanges up to it in the paper, your latest exchange, shortened ones from further on, short notes on older ones, your levels (also from other papers), and questions you marked nearby. The tutor writes the notes in the background, once for every eight older exchanges; if you remove one of these, notes that cover it are dropped and written anew. Also in the background, each answer is sent back once to see what it shows of your level, the next eight passages are sent ahead to find tricky sentences, and the names of new ideas to sort them into topics. The overview of a new paper is told the names of ideas from your other papers. Pages with equations or figures go as pictures too. The PDF file itself is not sent.
- **What is kept.** The whole conversation stays in Margin's folder (`study`), one file per PDF, and continues where you left off. Your topics are in `topics.json` beside it. It does not change the PDF or your marks, and is not saved into the PDF.
- **Limits.** Passages are worked out from where the text stands on the page, so an unusual layout may be divided oddly; **Study where I am** goes to any place. Scanned papers are studied page by page, from pictures. Very long documents get an overview of their first part only. A PDF of more than 40 pages opens with the pages around your place; you can ask once the others have been read in the background.

## Versions

The version is shown beside the logo and matches the [GitHub releases](https://github.com/vandit2209/Focus-PDF-Reader/releases). For a new one, change `version` in `package.json` (`npm version --no-git-tag-version 1.1.0`) and both labels in `dist/index.html`; a unit test, which also runs before each deploy, checks that they agree. Describe it at the top of `dist/whats-new.md`, which Margin shows under **Settings → Updates**. After it is merged, push a tag of the same name (`git tag v1.2 && git push origin v1.2`): GitHub then runs every test, builds the app for each system, installs, tries and removes it there, updates the last published Mac app to the new one to see that the download stays small, and only then puts the installers into a draft release. Add notes and publish the draft; from then on Margin offers it as an update.

### Pictures and guides

The screenshots are made by a script, with a paper written for it and a stand-in for the AI, so nothing private is in them. **After any change to the interface:**

1. Run `npm run screenshots` (about 20 seconds), or `npm run screenshots study marks` to try some of them.
2. Look at the pictures that changed in `docs/screenshots`.
3. Bring the matching guide in `features/` up to date. A new feature gets its own guide, listed in `features/README.md`.

`npm test` fails while the interface is newer than its pictures, when a guide is not listed, or when a link or picture is missing. The website is not published and no installers are made until it passes.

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
- `dist/settings.js`, `dist/whats-new.js`: the Settings window and its sections, and the notes on each version.
- `dist/shortcuts.js`: Every keyboard shortcut, its usual keys, and the screen for changing them.
- `dist/reading.js`: sentence grouping, range expansion, and keyboard navigation.
- `scripts/claude-code.mjs`: **Ask Claude** inside Margin: starts the reader's Claude Code and passes its answer on.
- `scripts/claude.mjs`, `dist/claude.js`, `extension/`: the connection to the Claude app: Margin's side, the page's side, and the extension. After changing `extension/`, run `node scripts/extension.mjs`, which packs `dist/margin.mcpb`.
- `dist/word-fit.js`: places words by the widths of the PDF's own glyphs.
- `dist/highlight-geometry.js`: continuous line bands, baseline grouping, and math-script/fraction coverage.
- `scripts/serve.mjs`, `scripts/server.mjs`: dependency-free local HTTP server.
- `scripts/library.mjs`: file access, backups and on-disk records, with its safety rules.
- `scripts/icon.mjs`: Draws the browser-tab icons (`dist/icon*.png`, `dist/favicon.ico`); `dist/icon-pinned.svg` is the one-colour version for Safari's pinned tabs.
- `scripts/pictures.mjs`: Safe download of pictures found for an answer.
- `scripts/chatgpt.mjs`, `dist/assistant.js`: ChatGPT sign-in and requests, and their part of the question panel.
- `dist/local-files.js`, `dist/marks-client.js`, `dist/marks-worker.js`: the page's side of saving.
- `desktop/main.mjs`: the app: windows, menus, dialogs, opening PDFs from the system, and its safety rules.
- `desktop/preload.cjs`, `dist/desktop.js`: the few things the page can ask of the app, and its settings panel.
- `desktop/bridge.mjs`: gives the app's page its files without a server, and refuses every other address.
- `desktop/updates.mjs`, `desktop/replace.mjs`, `desktop/pieces.mjs`, `desktop/uninstall.mjs`, `desktop/installer.nsh`: new versions and complete removal.
- `desktop/electron-builder.yml`, `.github/workflows/app.yml`: how the installers are made.
- `dist/demo.html`: the closed-off frame for interactive demos in answers.
- `features/`: the guides. `scripts/screenshots/`: makes their pictures (`make.mjs`), with the paper, the stand-in tutor and the check that they are current.
- `scripts/sample.mjs`: regenerates the built-in sample using pdf-lib.

Highlight colors are collected in the `palette` constant in `app.js`; the matching swatches are in HTML/CSS. This is the extension point for a future color picker. Adding arbitrary colors will also require adapting stored-color validation.

PDF rendering follows [PDF.js's official examples](https://mozilla.github.io/pdf.js/examples/). PDF.js is Apache-2.0 licensed; its license and font licenses are included under `dist/vendor`. pdf-lib is MIT licensed; its license is there too.

## Development and checks

```sh
npm ci
npm test
npm run screenshots   # after a change to the interface
npx playwright test
npm audit
```

To work on the app, `npm run app` starts it from this folder and `npm run app:build -- --mac` (or `--win`, `--linux`) makes an installer in `release/`. `node tests/packaged.mjs <program>` and `node tests/packaged-uninstall.mjs <program> <folder>` try and remove an installed one, as the GitHub workflow does.

The Playwright configuration uses installed Google Chrome on macOS when available, otherwise Playwright Chromium (`npx playwright install chromium`). Tests cover same-word and reverse ranges, sentences, page boundaries, arrow navigation, previews, color changes, underlining, undo/redo, persistence, malformed documents, pages without text, drag/drop, zoom, small viewports, a real LaTeX equation, bounded rendering on a generated 100-page PDF, distant jumps, preview virtualization, eviction/reopening persistence, held/cancelled forward and backward page turns, facing-page layout and navigation, odd final spreads, layout persistence, mobile spread fitting, reduced motion, and replacement during a turn.

The optional LaTeX fixture is [Attention Is All You Need](https://arxiv.org/abs/1706.03762). Download it to `tests/math-paper.pdf` to enable that integration test. The paper is a test fixture, not part of the app or sample content.

To refresh bundled PDF.js after updating its pinned version:

```sh
npm run vendor
```

Keep the core library, worker, fonts, character maps, and WASM assets from the same version. Re-run browser tests after changing them.

## License

Copyright (C) 2026 vandit2209

Margin is free software under the [GNU Affero General Public License, version 3](LICENSE) (AGPL-3.0-only). You may use, study, share and change it. If you give or sell Margin to others, changed or not, or let people use a changed version over a network, you must offer them its complete source code under the same license. It comes without any warranty.

Bundled third-party software in `dist/vendor` keeps its own licenses, included there: PDF.js (Apache-2.0) with its character maps, fonts and WASM modules, pdf-lib, marked, KaTeX and Mermaid (MIT), highlight.js (BSD-3-Clause), and DOMPurify (Apache-2.0 or MPL-2.0). Keep those files when redistributing `dist`.
