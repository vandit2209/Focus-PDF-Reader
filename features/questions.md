# Questions

When something is unclear, attach a question to that sentence and read on. The question waits there, with room for an answer and pictures.

![The question panel: the sentence, the question, an empty answer, and the Ask AI controls below](../docs/screenshots/question.png)

## Use it

1. Put the [reading pointer](reading-focus.md) in the sentence and press **Q** twice. To ask about a longer part, press **Q** at its start and again at its end.
2. Type your question in the panel beside the page.
3. Write the answer yourself, now or later, or [let ChatGPT or Claude answer](ask-ai.md).
4. Tick **Answered** when you are satisfied.

- **Pictures:** paste them, drop them on the panel or choose **+ Image**. A question holds up to 40. Click one to enlarge it, zoom and move around.
- **‹** and **›** go to the previous and next question.
- **Review → Open** in the sidebar lists what you still have to answer. See [Review and export](review-and-export.md).
- A **note** becomes a question with **Make it a question** in its menu.

## Formatted answers

An answer is plain text that Margin shows formatted. **Edit** shows the text behind it.

| You write | You see |
| --- | --- |
| `**bold**`, `# Heading`, lists, tables | Markdown formatting |
| `$a(1-a)^k$` | Maths |
| A code block with a language | Coloured code |
| A `mermaid` code block | A diagram |
| An `svg` code block | A drawing |

## How it works

```mermaid
flowchart TD
  Q["Question on a sentence"] --> R["One record:<br/>sentence, question, answer, pictures"]
  R --> P["Panel in Margin<br/>shows it formatted"]
  R --> F["The PDF file"]
  F --> O["Other PDF apps show<br/>question and answer as a comment"]
  F --> M["Margin opens it again,<br/>pictures included"]
```

- **Everything is saved in the PDF**, including the pictures. The file grows by about their size. Pictures are kept as PNG or JPEG, with at most 4000 pixels on a side.
- **Answers are not trusted**, because they may come from an AI or from someone else's PDF. HTML is cleaned, web pictures become links, and nothing in an answer can reach your files.
- **Interactive demos** in an answer start only when you press **Run**. They run in a closed frame without a network connection.

## In the code

[ask-panel.js](../dist/ask-panel.js) is the panel, [rich-text.js](../dist/rich-text.js) formats answers safely, and [image-store.js](../dist/image-store.js) and [image-viewer.js](../dist/image-viewer.js) handle pictures.

[All guides](README.md)
