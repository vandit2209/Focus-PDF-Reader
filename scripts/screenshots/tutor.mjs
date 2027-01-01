#!/usr/bin/env node
/** Stands in for Claude Code while the screenshots are made: fixed answers, no account, no network. */
const args = process.argv.slice(2), out = value => process.stdout.write(JSON.stringify(value) + "\n");
if (args[0] === "--version") { console.log("2.1.300 (Claude Code)"); process.exit(); }
if (args[0] === "auth") { console.log(JSON.stringify({ loggedIn: true, subscriptionType: "pro" })); process.exit(); }
let input = "";
for await (const chunk of process.stdin) {
  input += chunk;
  if (!input.startsWith('{"type":"control_request"')) continue;
  const efforts = { supportsEffort: true, supportedEffortLevels: ["low", "medium", "high"] };
  out({ type: "control_response", response: { response: { models: [
    { value: "opus", resolvedModel: "claude-opus-5-6", displayName: "Opus", description: "Opus 5.6 · Complex tasks", ...efforts },
    { value: "sonnet", resolvedModel: "claude-sonnet-5-6", displayName: "Sonnet", description: "Sonnet 5.6 · Everyday tasks", ...efforts },
    { value: "haiku", resolvedModel: "claude-haiku-5-5", displayName: "Haiku", description: "Haiku 5.5 · Fastest", ...efforts }] } } });
  process.exit();
}
const system = args[args.indexOf("--system-prompt") + 1], asked = JSON.parse(input).message.content.at(-1).text, here = /## THE PASSAGE BEING STUDIED[^\n]*\n([^]*?)\n\n## /.exec(asked)?.[1] ?? "";
const block = value => `\n\n\`\`\`study\n${JSON.stringify(value)}\n\`\`\``;
function reply() {
  if (system.startsWith("You prepare")) {
    const at = words => Number(/\[(\d+)\]/.exec(asked.slice(0, asked.indexOf(words)).split("\n\n").at(-1))?.[1]);
    const plain = at("A plain average can also"), forget = at("Suppose instead"), rate = at("A high rate follows");
    return JSON.stringify({ gist: "An average that gives each new reading a fixed share can follow a changing quantity. One number, the rate, trades speed against steadiness.",
      concepts: [
        { name: "Running average", means: "An average kept up to date one reading at a time.", at: plain, used: [0, plain, forget] },
        { name: "Surprise", means: "The difference between a new reading and the estimate.", at: plain, used: [plain, forget] },
        { name: "Learning rate", means: "The fixed share of the surprise that moves the estimate.", at: forget, used: [0, forget, rate, rate + 1] },
        { name: "Geometric decay", means: "Shrinking by the same factor at every step.", at: forget, used: [forget] }],
      symbols: [{ sign: "m_t", means: "the estimate after reading t", at: forget }, { sign: "a", means: "the rate", at: forget }],
      look: { 0: "What goes wrong with a plain average here?", [plain]: "Why is a shrinking step sometimes right and sometimes wrong?", [forget]: "What happens to a reading as it gets older?", [rate]: "Which mistake does each kind of rate make?" } });
  }
  if (system.startsWith("You keep private")) {
    const predicted = asked.includes("The tutor had asked");
    return JSON.stringify({ ideas: /rate|Equation|moves the estimate/.test(asked) ? ["Learning rate", "Surprise"] : ["Running average"],
      signs: [{ idea: "Running average", shows: "knows" }, ...asked.includes("fade") ? [{ idea: "Geometric decay", shows: "unsure" }] : []], verdict: predicted ? "right" : null, tests: "Learning rate" });
  }
  if (system.startsWith("You keep an overview")) return JSON.stringify({ topics: [{ name: "Estimation", ideas: ["Running average", "Surprise", "Learning rate"] }, { name: "Mathematics", ideas: ["Geometric decay"] }] });
  if (system.startsWith("You help someone who is about")) {
    const found = {};
    for (const [, n, text] of asked.matchAll(/\[(\d+)\] ([^]*?)(?=\n\n\[|$)/g)) found[n] = [
      ["This is exactly right when the quantity never changes,", "Why is a shrinking step ever right?"],
      ["Because the weights fade geometrically, roughly the last 1/a", "Where does 1/a come from?"],
      ["If it may change again at any time, the", "Why must the rate never reach zero?"]].filter(([quote]) => text.includes(quote)).map(([quote, why]) => ({ quote, why }));
    return JSON.stringify(found);
  }
  if (system.startsWith("You are the tutor of")) return `You were following one idea: an estimate that keeps a **single number** and corrects it with every reading. A plain average takes ever smaller steps, so it stops listening.\n\nNext comes the repair: a step that never shrinks.${block({ predict: { question: "Why does a plain average react slowly after many readings?", answer: "Its step is 1/n, which keeps shrinking as readings pile up." } })}`;
  if (system.startsWith("You keep")) return "The reader follows running averages well; the bus stop example helped.";
  if (!asked.includes("## THE PASSAGE BEING STUDIED")) return `Only about the last **1/a** readings still matter.\n\nTake $a = 0.1$. A reading that is $k$ steps old has the weight $a(1-a)^k$:\n\n| Age $k$ | Weight |\n|---|---|\n| 0 | 0.100 |\n| 10 | 0.035 |\n| 30 | 0.004 |\n\n\`\`\`mermaid\nflowchart LR\n  A[New reading] --> B[Full share a]\n  B --> C[Fades every step]\n  C --> D[Hardly counts]\n\`\`\``;
  if (asked.includes("You asked me:")) return `**Right.** With $a = 1$ the old estimate drops out, so the sign only repeats the last bus. That is the flat-tyre problem from the introduction.${block({ topics: [], predict: null })}`;
  if (here.includes("Suppose instead")) return `**The step stays the same size forever, so the estimate keeps listening.**\n\nEach reading closes a fixed share $a$ of the gap. Say the estimate is 10 and the new reading is 20 (my numbers):\n\n| Rate $a$ | New estimate |\n|---|---|\n| 0 | 10, learns nothing |\n| 0.1 | 11 |\n| 0.5 | 15 |\n| 1 | 20, forgets everything |\n\nOlder readings are not deleted. Their share just keeps shrinking.${block({ topics: [{ label: "Why old readings fade", quote: "Old readings are never dropped, but they soon stop mattering." }, { label: "Where 1/a comes from", quote: "roughly the last 1/a readings" }], predict: { question: "What would the bus stop sign show if the rate were exactly 1?", answer: "Only the delay of the last bus." } })}`;
  if (here.includes("A plain average can also")) return `**A plain average listens less and less.**\n\nIts step is $1/n$. After 10 readings a surprise moves it by a tenth; after 1,000 readings, by a thousandth. That is ideal for a fixed quantity, and a flaw for a changing one.${block({ topics: [{ label: "Why 1/n is the right step", quote: "After n readings that part is 1/n" }], predict: { question: "After 100 readings of 10, a reading of 20 arrives. Roughly how far does the average move?", answer: "About 0.1, one hundredth of the gap." } })}`;
  return `**A plain average gives old news as much say as fresh news.**\n\nSo the more it has seen, the less it moves. The paper's answer is to let old readings fade.${block({ topics: [{ label: "What fading means here", quote: "older ones fade" }], predict: { question: "When would a plain average still be the better choice?", answer: "When the quantity never changes." } })}`;
}
out({ type: "system", subtype: "init", tools: [] });
out({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: reply() } } });
out({ type: "result", subtype: "success", is_error: false, usage: { input_tokens: 1840, output_tokens: 260 } });
