# Connect Claude

Chat in the Claude app about the PDF that is open in Margin. Claude knows which sentence you are on, so you do not have to copy anything.

![The Connect Claude section of Settings, switched on, with the steps to set it up](../docs/screenshots/connect-claude.png)

This needs the app or the local version.

## Ask AI or Connect Claude?

| | [Ask AI](ask-ai.md) | Connect Claude |
| --- | --- | --- |
| You write | In Margin, beside the sentence | In the Claude app or Claude Code |
| Good for | One question, one answer | A longer conversation about the paper |
| Claude reads | The pages you chose | The pages it needs, when it needs them |
| Services | ChatGPT and Claude | Claude |

## Set it up once

1. In Margin, open **Settings → Connect Claude** and switch on **Let Claude read along in Margin**.
2. **For the Claude app:** choose **Save Margin.mcpb**, double-click the saved file and choose **Install**.
3. **For Claude Code instead:** copy the command shown there, run it in a terminal and start Claude Code anew.

Then ask, for example:

- *Explain the sentence I am on in Margin.*
- *Answer my open questions in Margin and write the answers there.*
- *Quiz me on what I highlighted.*

## How it works

```mermaid
flowchart LR
  subgraph pc["Your computer"]
    M["Margin<br/>open PDF, your place, your marks"]
    S["Private connection<br/>with a random key"]
    X["Margin extension"]
    C["Claude app or<br/>Claude Code"]
    M <--> S <--> X <--> C
  end
  C <-->|"only what the chat needs"| A["Anthropic"]
```

Claude does not get the whole PDF. It asks Margin for single things while it thinks:

| Claude can | For example |
| --- | --- |
| See your reading place | "The sentence I am on" |
| Read some pages, or look at one as a picture | A proof, a figure |
| Search the PDF | Where a term was defined |
| List your marks | Your highlights and open questions |
| Write an answer to a question | Added below what is there |
| Add a note | On a sentence it found |

- **It cannot** open other files, or delete or change what you wrote. **Undo** in Margin takes back what Claude added.
- **The connection is private.** Nothing listens on the network. Margin opens a local connection with a random key that only programs under your user account can read. Switching it off removes both.
- **What Claude reads goes to Anthropic**, as in any chat with Claude.
- **With several windows open**, Claude means the one you used last.

## If it does not work

- **"Waiting for Claude"** means the switch is on, but Claude has not asked for anything yet. Ask it about the PDF in Margin.
- Check that Margin is running with a PDF open.
- The app and the local version each have their own switch.

To disconnect, switch it off in Margin. To remove the extension too, do so in the Claude app, or run `claude mcp remove margin -s user` for Claude Code.

## In the code

[claude.mjs](../scripts/claude.mjs) is Margin's side, [claude.js](../dist/claude.js) is the part in the page, and [extension](../extension) is what Claude installs.

[All guides](README.md)
