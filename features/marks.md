# Highlights, underlines and notes

Mark text without leaving the keyboard. Each mark takes the same key twice: once where it starts, once where it ends.

![A page with yellow, green and blue highlights, an underline, and the small menu of one highlight with a note in it](../docs/screenshots/marks.png)

## Use it

1. Put the [reading pointer](reading-focus.md) on the first word.
2. Press **H**. A preview begins.
3. Move to the last word with the arrow keys, the mouse or a click.
4. Press **H** again.

| Key | What it makes |
| --- | --- |
| **H** | A highlight in the chosen colour |
| **U** | An underline |
| **N** | A note. Press it twice in one place to note the whole sentence |
| **Q** | A question. See [Questions](questions.md) |
| **Escape** | Cancels the mark you have begun |
| **⌘Z** or **Ctrl+Z** | Undoes any change to marks. Add **Shift** to redo |

- **Colours** are in the top bar: yellow, green, blue and red. Choose one before you finish the mark.
- **In sentence mode** both ends grow to whole sentences. Press **H** twice to highlight the sentence you are on.
- **Click a mark** to change its colour, add a note, turn it into a question or remove it.

A mark can begin on one page and end on the next, and you can also mark backwards.

## How it works

```mermaid
stateDiagram-v2
  [*] --> Reading
  Reading --> Preview: H, U, N or Q
  Preview --> Preview: move the end point
  Preview --> Reading: Escape
  Preview --> Marked: the same key again
  Marked --> Reading: saved into the PDF
  Marked --> Changed: click the mark
  Changed --> Marked: colour, note or remove
```

- **A mark remembers words**, not a drawn shape. Margin works out the shape from where those words stand, so it stays right at every zoom.
- **Highlights are continuous.** The spaces between words are filled, and raised or lowered signs and fractions are covered.
- **Notes and questions get a badge**, such as N1 or Q1, beside their own column. Point at a badge to see which sentence it belongs to. If there is no room on the right or left, the badge becomes a small tab on the first word.

### Other PDF apps can see your marks

Margin writes each mark into the PDF as a standard highlight or underline, with its note as a comment. Preview, Acrobat and browsers show them. A small private record travels along, so that Margin can still edit its own marks later. [Opening and saving](opening-and-saving.md) explains this.

Marks made by other apps are left as they are.

## In the code

[app.js](../dist/app.js) makes the marks, [highlight-geometry.js](../dist/highlight-geometry.js) shapes them, [marker-layout.js](../dist/marker-layout.js) places the badges and [pdf-marks.js](../dist/pdf-marks.js) writes them into the PDF.

[All guides](README.md)
