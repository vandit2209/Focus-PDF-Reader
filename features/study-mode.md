# Study mode

A tutor for hard papers. It takes the paper one short passage at a time. You try first, then it explains, and you decide what to go deeper into.

![Study mode beside a page: the passage is tinted, and the panel shows an explanation with a small table](../docs/screenshots/study.png)

Study mode is in beta. It needs the app or the local version, and your own ChatGPT or Claude account. [Ask AI](ask-ai.md#set-it-up-once) explains how to connect one.

## Use it

Press **✦** in the toolbar, choose a model and press **Start studying**.

<img src="../docs/screenshots/study-start.png" alt="The Study panel before starting, with the choice of model and the Start studying button" width="360">

Then repeat these steps:

```mermaid
flowchart LR
  A["1. Read the passage<br/>yourself"] --> B["2. I've read it<br/>or I'm stuck"]
  B --> C["3. The tutor<br/>explains"]
  C --> D{"4. You choose"}
  D -->|"Predict"| C
  D -->|"Go deeper"| C
  D -->|"Ask anything"| C
  D -->|"Next passage"| A
```

**1. Read it yourself.** The passage is tinted on the page, with one thing to look for. You can write what you think it says. That tells the tutor where to begin.

![Before the explanation: a question to hold in mind, a tricky sentence, and room for your own words](../docs/screenshots/study-read.png)

**2. Choose I've read it or I'm stuck.** With **I'm stuck** the tutor goes slowly and starts from something small and solid.

**3. Read the explanation.** It gives the point and the intuition. For an equation it puts in small numbers.

**4. Choose what is next:**

| Choice | What you get |
| --- | --- |
| **Predict** | A question you can answer in your head if you understood |
| **Go deeper into** | Topics that follow from this explanation |
| **Tricky sentences here** | Sentences where the argument turns. Point at one to see it marked on the page |
| **Explain this sentence** | The sentence your [reading pointer](reading-focus.md) is on |
| **Ask** | Anything about the passage |
| **Next passage** | Moves on |

If an explanation does not help, **Explain again** has it redone, with a wish if you like: *simpler*, *another example*. **Previous version** brings the old one back. **Remove** takes out a question with its answer.

## Skip, and come back

You do not have to follow the order. **← Previous passage** and **Next passage →** work at any time, and you can ask without choosing **I've read it** first. **Study where I am** goes to the passage you are looking at.

A passage you skipped is not counted as finished, so the bar at the top shows what is left.

### What the tutor knows when you come back

Say you discussed passages 1, 2, 3, 8 and 9, and now return to 4. What should the tutor have in mind? If it went by time, your talk about 9 would come last, just before your question about 4. The tutor would then start from things you have not read yet.

Margin sorts your conversation by its place in the paper instead:

```mermaid
flowchart TD
  subgraph bg["Background, shortened"]
    P8["Talk about 8"]
    P9["Talk about 9"]
  end
  subgraph th["The thread, word for word"]
    direction LR
    P1["Talk about 1"] --> P2["Talk about 2"] --> P3["Talk about 3"]
  end
  Q["Your question<br/>about passage 4"]
  bg -.->|"may be mentioned,<br/>does not count as understood"| Q
  P3 ==>|"leads straight to"| Q
```

Think of a teacher with a folder on the desk. What leads up to today's page lies open. What you looked at further on is in the folder: the teacher can refer to it, but does not teach as if you knew it.

- **The thread** is the five nearest exchanges up to this passage, in the order of the paper.
- **The background** is up to five exchanges from further on, shortened to a few lines. If the very last thing you discussed was further on, that one stays whole, because it may be why you came back.
- If you read from start to end, there is no background, and the thread is simply your last five exchanges.

## How it works

```mermaid
flowchart TD
  PDF["The PDF"] --> CUT["Margin divides it into passages<br/>of about 60 to 190 words"]
  CUT --> MAP["Once: the tutor reads the paper<br/>and notes claims, symbols and ideas"]
  MAP --> STEP["Each step: one request"]
  CUT --> STEP
  TALK["Your conversation"] --> STEP
  KNOW["What you know"] --> STEP
  STEP --> ANS["Explanation, topics<br/>and a prediction"]
  ANS --> TALK
  ANS -.->|"small request<br/>in the background"| KNOW
```

- **Passages** are worked out on your computer, from where the text stands: columns, headings, equations and captions. References are left out, and the appendix comes last.
- **The map** is made once for each paper. It says what the paper claims, what its symbols mean and which passage needs which idea.
- **Each step sends only what matters**, not the whole paper: the passage, the text just before it, up to three earlier passages it builds on, its ideas and symbols, the conversation as above, and questions you marked nearby. Pages with equations or figures go along as pictures.
- **Older conversation** becomes short notes. Margin has one written for every eight older exchanges. The full conversation stays on your computer.
- **Tricky sentences** are looked up in the background, up to eight passages ahead. There are at most two in a passage, and often none.

### Long PDFs

Reading 600 pages before you can start would take long. Above 40 pages, Margin therefore begins near you:

```mermaid
flowchart LR
  A["You open Study mode<br/>on page 200"] --> B["Pages 196 to 212<br/>are read first"]
  B --> C["You see your passage<br/>and can start reading"]
  C --> D["The other pages are read<br/>in the background"]
  D --> E["Now you can ask"]
```

You can ask only after that, because the tutor needs an overview of the paper first. For a very long document the overview covers the first part only.

## Settings

<img src="../docs/screenshots/study-settings.png" alt="Study settings: two ways of teaching and two switches" width="360">

| Setting | What it does |
| --- | --- |
| **Claude Learn** | Builds up in small steps. If you predict wrong, you get a hint first and the answer after your second try |
| **Original** | Explains straight away. A wrong prediction gets the answer |
| **Adapt to what I know** | Shorter where you are sure, slower where you are not. See [What I know](what-i-know.md) |
| **Reading help** | Dotted lines under tricky sentences, and a recap when you come back |

Both ways of teaching work with ChatGPT and with Claude. Under each answer you can switch to the other way, and Margin keeps both answers. You can also change the model at any step, without losing your place.

## What is sent, and what stays

- Nothing is sent until you press **Start studying**. Then the text of the paper goes once to OpenAI or Anthropic, whichever you chose, and each step sends what is listed above. The PDF file itself is never sent.
- The conversation stays in `study` in [Margin's folder](opening-and-saving.md#what-is-where), one file for each PDF. It is not written into the PDF.
- **Adapt to what I know** and **Reading help** make small extra requests. Switch them off to use less of your plan.

## Good to know

- An unusual page layout may be divided oddly. **Study where I am** goes to any place.
- Scanned papers are studied page by page, from pictures.
- The tutor can be wrong. Check what matters against the paper.

## In the code

| Part | File |
| --- | --- |
| Dividing the paper | [passages.js](../dist/passages.js) |
| What each step sends, and the thread and background | [study.js](../dist/study.js) |
| How the tutor is told to teach | [study.mjs](../scripts/study.mjs) |
| Levels, notes and tricky sentences | [study-progress.js](../dist/study-progress.js) |
| The panel | [study-panel.js](../dist/study-panel.js) |

[All guides](README.md)
