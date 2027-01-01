# Reading focus

Margin keeps your place in the text. One word or one sentence is tinted pale blue, and the arrow keys move it. Your eyes always have somewhere to return to.

![A page with the word "steady" tinted blue, and some highlights above it](../docs/screenshots/reading.png)

## Use it

1. Click any word. It turns pale blue.
2. Press **→** and **←** to go word by word. **↓** and **↑** go to the line below or above.
3. Press **S**, or choose **Sentence** at the top, to follow whole sentences. All four arrow keys then go sentence by sentence.

![The same page in sentence mode, with a whole sentence of three lines tinted](../docs/screenshots/sentence-focus.png)

On a phone or tablet, tap a word. In sentence mode, swipe up for the next sentence and down for the previous one.

The blue tint is only a pointer. It is never saved into the PDF. To keep something, [mark it](marks.md).

## How it works

A PDF does not contain words or sentences. It contains pieces of text and the place where each is drawn. Margin works out the rest:

```mermaid
flowchart LR
  A["PDF page"] --> B["PDF.js draws the page<br/>and lists its pieces of text"]
  B --> C["Words<br/>with their exact place"]
  C --> D["Sentences<br/>found in the joined text"]
  D --> E["Blue tint<br/>laid over the page"]
  K["Arrow key"] --> N["Next word, line<br/>or sentence"]
  N --> E
```

- **The page is never retyped.** Margin shows the original page, with its fonts and equations, and lays the tint on top.
- **Words** are measured with the widths of the PDF's own letters, so the tint fits them closely.
- **Sentences** are found with the browser's language rules, over the joined text. A sentence can therefore run over lines, columns and pages.
- **Lines** are words at about the same height. A line ends where a column or table cell ends, so **↓** stays in the column.
- **Scrolling** follows the pointer. A sentence that fits the window is shown in full. A longer one is shown from its beginning.

### Equations

In sentence mode the tint also covers raised and lowered signs and fractions. An equation over several lines gets one band for each line.

## Good to know

- A **scanned page** is only a picture, so it has no words to follow. You can read it, but not mark its text.
- Where a sentence ends is an estimate. Abbreviations and formulas can split one too early.
- Margin remembers your place in each PDF and returns there when you open it again.

## In the code

[reading.js](../dist/reading.js) finds sentences and lines, [word-fit.js](../dist/word-fit.js) measures words, and [highlight-geometry.js](../dist/highlight-geometry.js) shapes the tint.

[All guides](README.md)
