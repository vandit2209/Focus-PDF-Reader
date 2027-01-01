# Review and export

After reading, go through everything you marked in one list, or take it out of Margin as a file.

![The Review list in the sidebar, showing highlights, a note and a question, beside the page](../docs/screenshots/review.png)

## Use it

1. Choose **Review** in the sidebar. The number beside it counts your marks.
2. Filter the list: **All**, **Notes**, **Questions** or **Open**, which are the questions you have not ticked as answered.
3. Choose a mark to go to its sentence. Tick a question to mark it answered.
4. Choose **Export notes** to save everything as a file.

If the sidebar is hidden, the **☰** button brings it back. Drag its edge to make it wider.

## How it works

```mermaid
flowchart LR
  M["All marks of this PDF"] --> L["Review list"]
  L --> G["Choose one:<br/>go to the sentence"]
  M --> X{"Pictures<br/>in an answer?"}
  X -- No --> A["Markdown file (.md)"]
  X -- Yes --> B["One web page (.html)<br/>with the pictures inside"]
```

- **Markdown** is plain text with light formatting. Obsidian, Notion, GitHub and most note apps read it.
- **The web page** is a single file, so the pictures cannot get lost. Any browser opens it.
- Exporting changes nothing in the PDF. Your marks are saved there anyway, see [Opening and saving](opening-and-saving.md).
- **Save to the PDF automatically** is also on this tab. Untick it if you want to save by hand.

Export is also the way to take marks out of a PDF with a password, because Margin cannot write into it.

## In the code

The list and the export are in [app.js](../dist/app.js).

[All guides](README.md)
