# What I know

[Study mode](study-mode.md) estimates how well you know each idea. Explanations become shorter where you are sure and slower where you are not.

<img src="../docs/screenshots/study-what-i-know.png" alt="The What I know tab, with a level and a slider for each idea of the paper" width="360">

## Use it

- **What I know** lists the ideas of this paper, each from 0 to 100%. A **?** means that Margin does not know yet.
- **Move a slider** if a level is wrong. Later answers go on from there.
- **Worth another look** appears in a passage that needs an idea you are below 50% in.
- **Adapt to what I know** under **Settings** switches all of this off. Your levels are then neither followed nor sent.

## What moves a level

```mermaid
flowchart LR
  A["You answer, ask<br/>or say you are lost"] --> B["The tutor explains"]
  B --> C["A small request judges:<br/>which ideas, what your words showed"]
  C --> D["Margin works out<br/>the new level"]
  D --> E["Next explanation:<br/>longer or shorter"]
```

An idea starts at 35%.

| What happened | Effect | From 35% | From 80% |
| --- | --- | --- | --- |
| Right prediction | Closes 40% of the gap to 100 | 61% | 88% |
| Right on the second try | Closes 20% of the gap | 48% | 84% |
| Your own words show that you know it | Closes 20% of the gap | 48% | 84% |
| You sound unsure | Loses a quarter | 26% | 60% |
| Wrong prediction | Loses 30% | about 25% | 56% |
| Wrong again on the second try | Loses half | about 18% | 40% |
| **I'm stuck**, or you say that you are lost | Falls to 20% or lower | 14% | 20% |
| Going deeper into a topic | Loses 5%, since it may just be curiosity | about 33% | 76% |
| **Next passage** | Nothing. Moving on proves nothing | 35% | 80% |

- One right answer does not make you an expert, and answers alone never raise a level above 98%.
- Levels are worked out anew from your conversation each time. If you remove or redo a question, they correct themselves.

## What a level changes

Margin combines the levels of the ideas a passage needs, and lets the weakest count extra. That sets the length it asks for:

```mermaid
flowchart LR
  A["5%<br/>about 230 words"] --> B["35%<br/>about 180 words"] --> C["65%<br/>about 120 words"] --> D["95%<br/>about 70 words"]
```

A low level also means smaller steps and examples first. These are aims, so real answers vary.

## All your topics, from every paper

**All my topics** shows everything you are learning: topics, the ideas in them, and the papers they came from.

![The overview of topics, with ideas and levels from all papers](../docs/screenshots/study-topics.png)

What you learn in one paper counts in the next. This works when both papers use the same name for an idea. The tutor is asked to reuse names, but may miss one. **×** takes an idea off the list.

## Welcome back

If your last question in a paper was more than three hours ago, a card shows where you are. **Catch me up** asks for a short recap, with one question to test your memory.

<img src="../docs/screenshots/study-welcome-back.png" alt="The Welcome back card with a recap and a question to test your memory" width="360">

Nothing is sent unless you press it. **Reading help** under **Settings** switches the card off.

## Where it is kept

Your topics are in `topics.json` in [Margin's folder](opening-and-saving.md#what-is-where). With each step, the names and levels of your ideas go to the service you chose, because the tutor needs them to fit its explanation.

## In the code

[study-progress.js](../dist/study-progress.js) has all the arithmetic above.

[All guides](README.md)
