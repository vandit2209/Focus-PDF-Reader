# Pages and layout

Show one page or two, zoom, and turn pages like paper. You can hold a page halfway to look back at something.

## One side or both sides

Choose the layout in the bar below the page.

- **One side** shows one page at a time.
- **Both sides** shows two facing pages, as in a book: 1 and 2, then 3 and 4.

![Two pages side by side](../docs/screenshots/both-sides.png)

## Turn pages

| To | Do this |
| --- | --- |
| Go to the next or previous page | **Page Down** or **Page Up**, or **Shift** with **→** or **←** |
| Turn it like paper | Hold the page and drag sideways. Let go to finish |
| Peek and come back | Drag, hold still as long as you like, then drag back |
| Jump | Type a page number, or choose a page in the sidebar |

![A page held halfway through a turn, with the next page visible behind it](../docs/screenshots/page-turn.png)

**Drag**, in the bar below, sets how far a page turns for the same movement of your hand.

## Size

- **Auto fit** shows the whole page if it is large enough to read, and otherwise a readable width. **Whole page** and **Full width** do just that.
- **+** and **−** zoom. **Fit** goes back.
- **F** is full screen, and **Escape** leaves it.

## On a phone

The sidebar becomes a drawer, and rarely used buttons move into **⋯**. Auto fit cuts off empty margins so that the text fills the screen. Swipe sideways to turn pages.

<img src="../docs/screenshots/phone.png" alt="Margin on a phone, with the text filling the width of the screen" width="300">

## How it works

Long PDFs would fill the memory if every page stayed ready. Margin keeps only the pages around you:

```mermaid
flowchart LR
  subgraph kept["At most 5 pages kept ready"]
    direction LR
    P1["28"] --- P2["29"] --- P3["30<br/>you are here"] --- P4["31"] --- P5["32"]
  end
  X["Pages 1 to 27<br/>let go"] -.- kept
  kept -.- Y["Pages 33 and on<br/>drawn when you come near"]
```

- **Jumps are direct.** Going to page 400 draws the pages around 400, not those in between.
- **No empty pages.** When you zoom, the new drawing is prepared out of sight and swapped in when it is complete.
- **The turning sheet is a curved surface**, drawn by the graphics card. Your page and its marks are laid on it dot for dot, so the flat part stays as sharp as before. Without a usable graphics card, a simpler drawing takes over.
- **If your system asks for less motion**, pages change without the animation.

## In the code

[book-turn.js](../dist/book-turn.js) and [paper-curl.js](../dist/paper-curl.js) turn the page, [page-window.js](../dist/page-window.js) decides which pages are kept, and [book-layout.css](../dist/book-layout.css) sets the two layouts.

[All guides](README.md)
