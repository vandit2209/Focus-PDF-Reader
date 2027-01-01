# Search and copy

## Search

Press **⌘F** on a Mac or **Ctrl+F** elsewhere and type. Margin lists every match with the words around it.

![Search results for "surprise" in the sidebar, and both matches coloured on the page](../docs/screenshots/search.png)

- **Enter** goes to the next match, **Shift+Enter** to the previous one. You can also click a result.
- Capitals and accents do not matter: `naive` finds *Naïve*.
- Words divided over two lines are found whole: `transduction` finds *transduc-* and *tion*.

## Copy text

A normal drag turns the page, so text has its own mode:

1. Press **T**, or the **I** button in the toolbar.
2. Drag over the text, or double-click a word.
3. Copy with **⌘C** or **Ctrl+C**.
4. Press **T** again to leave the mode.

To select just once, hold **Option** or **Alt** while you drag.

## How search works

```mermaid
flowchart LR
  A["Text of every page<br/>as the PDF stores it"] --> B["Simplified copy:<br/>small letters, no accents,<br/>divided words joined"]
  Q["What you type"] --> C["Simplified<br/>the same way"]
  B --> D["Compare"]
  C --> D
  D --> E["Each letter knows<br/>where it came from"]
  E --> F["Exact place<br/>coloured on the page"]
```

A PDF often stores a line in several pieces, sometimes cut in the middle of a word. Margin joins them into one simplified text, and remembers for every letter which piece it came from. That is how a match is coloured exactly, even across pieces and lines.

[Study mode](study-mode.md) uses the same method to find a sentence that the tutor quotes.

## Good to know

- A **scanned PDF** has no text, so there is nothing to find or copy. Run it through a text recognition (OCR) program first.
- Some PDFs store wrong letters behind correct-looking pages. Search and copy then give those wrong letters.

## In the code

[search.js](../dist/search.js) simplifies, compares and maps back.

[All guides](README.md)
