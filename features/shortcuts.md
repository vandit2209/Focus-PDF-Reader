# Shortcuts

Press **?** to see every shortcut, and click a key to change it.

![The Shortcuts section of Settings, with a key beside each action](../docs/screenshots/shortcuts.png)

## The usual keys

| Key | What it does |
| --- | --- |
| **→** **←** **↓** **↑** | Move the [reading pointer](reading-focus.md) |
| **S** | Switch between word and sentence |
| **Page Down**, **Page Up**, or **Shift** with **→** **←** | Next or previous page |
| **H**, **U**, **N**, **Q** | [Highlight, underline, note](marks.md), [question](questions.md) |
| **⌘Z** or **Ctrl+Z**, with **Shift** to redo | Undo |
| **⌘F** or **Ctrl+F** | [Search](search-and-copy.md) |
| **⌘S** or **Ctrl+S** | Save marks into the PDF now |
| **T** | Select text to copy |
| **F** | Full screen |
| **?** | This list |

## Choose your own

1. Open **Settings → Shortcuts**.
2. Click a key and press the new one, alone or with Control, Option, Shift or Command.
3. Use **+** to give an action a second key, or **×** to take one away.

Many actions have no key until you give them one: the four colours, zoom, the sidebar, one or both sides, next question, **Ask AI** and [Study mode](study-mode.md).

If a key is already used, Margin says by what, and asks before taking it over. Escape, Tab, copy, paste and the browser's own keys cannot be assigned.

## How it works

```mermaid
flowchart LR
  A["You press keys"] --> B["Written in a fixed order,<br/>such as Shift + Meta + Z"]
  B --> C{"In your own<br/>choices?"}
  C -- Yes --> E["Do that action"]
  C -- No --> D{"One of the<br/>usual keys?"}
  D -- Yes --> E
  D -- No --> F["Left to the browser"]
```

- **Only your changes are stored.** If a later version brings new actions with their own keys, you get them without losing yours.
- **Hints follow your choice.** The small labels on buttons show your key, not the usual one.
- **Where they are kept:** the app and the local version keep them in [Margin's folder](opening-and-saving.md#what-is-where). The website keeps them in that browser.
- **Move them** with **Export keys** and **Import keys**. Command and Control are exchanged when you move between a Mac and another computer.

## In the code

[shortcuts.js](../dist/shortcuts.js) has the list, the usual keys and the window.

[All guides](README.md)
