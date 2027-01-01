# Opening and saving

Your marks are saved into the PDF itself. Move the file, send it or open it on another computer, and they are all there.

## Open a PDF

- Drop it on the window, or choose **Open PDF**.
- **Recents** lists your last 10 PDFs. Margin opens each where you stopped.
- In the app you can also open a PDF with Margin from Finder or the file manager.

![The Recents window with two PDFs and a search field](../docs/screenshots/recents.png)

## Save

There is nothing to do. A moment after each change, Margin writes it into the file. An **orange dot** on the save button means that some marks are not in the file yet. **⌘S** or **Ctrl+S** saves at once.

| Where you read | What happens to the file |
| --- | --- |
| The app and the local version | Changed in place |
| The website in Chrome or Edge on a computer | Changed in place, after you allow it once |
| The website in other browsers, and on phones | The browser keeps the marks. **Save** downloads a marked copy |

## How it works

```mermaid
flowchart TD
  A["You make a mark"] --> B["Kept in a short-lived copy<br/>until the disk confirms it"]
  B --> C{"Can the file<br/>be changed?"}
  C -- "Signed or has a password" --> D["Mark is kept in Margin's folder"]
  C -- Yes --> E{"Did another app<br/>change the file?"}
  E -- Yes --> F["Open that version,<br/>put unsaved marks back on top"]
  F --> G
  E -- No --> G["First change ever?<br/>Keep a backup of the original"]
  G --> H["Write a new file and check it"]
  H --> I["Swap it with the old one in one step"]
```

- **What is written:** standard highlights and underlines with comments, which other PDF apps can show. The content of the pages is not touched.
- **Still editable:** each mark also carries a private record. When Margin opens the PDF again, it lifts its own marks out and shows them as editable. Saving again replaces them, so they never double.
- **Changed elsewhere:** if you edit a comment or delete a mark in another app, Margin follows that.
- **Never half a file:** the new file is written beside the old one and takes its place only when it is complete. If something fails, the old file is still whole.

### What is where

| Place | What it holds |
| --- | --- |
| The PDF | Highlights, underlines, notes, questions, answers and pictures |
| Margin's folder | Recents, reading places, shortcuts, marks for files that cannot be changed, and `backups` with the newest 40 originals |
| The browser | Small choices such as zoom, and changes that wait to be saved |

Margin's folder:

| | App | Local version |
| --- | --- | --- |
| Mac | `~/Library/Application Support/Margin Desktop` | `~/Library/Application Support/Margin` |
| Windows | `%APPDATA%\Margin Desktop` | `.margin` in your user folder |
| Linux | `~/.config/Margin Desktop` | `~/.margin` |

### Get an original back

Before Margin changes a PDF for the first time, it copies the untouched file to `backups` in its folder. Open that folder and copy the file to where you want it.

## Signed and password-protected PDFs

Changing a signed PDF would break its signature, and Margin does not rewrite files with a password. You can still mark both, and the marks stay in Margin. For a signed PDF, save a copy with its marks. For one with a password, [export your notes](review-and-export.md).

## In the code

[library.mjs](../scripts/library.mjs) reads and writes files with its safety rules, [pdf-marks.js](../dist/pdf-marks.js) puts marks into a PDF and takes them out, and [recent-files.js](../dist/recent-files.js) is the Recents window.

[All guides](README.md)
