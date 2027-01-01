/** Makes every picture in docs/screenshots: npm run screenshots [name …]
 * Run it whenever the interface changes; `npm test` fails until it has been. It uses its own
 * paper, a stand-in tutor and a folder of its own, so nothing of yours is shown or changed. */
import { chromium } from "@playwright/test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createChatGPT } from "../chatgpt.mjs";
import { createClaude } from "../claude.mjs";
import { createClaudeCode } from "../claude-code.mjs";
import { createLibrary } from "../library.mjs";
import { createServer } from "../server.mjs";
import { fakeOpenAI } from "../../tests/fake-openai.mjs";
import { fingerprint, RECORD } from "./interface.mjs";
import { makePaper } from "./paper.mjs";

const path = name => fileURLToPath(new URL(`../../${name}`, import.meta.url)), OUT = path("docs/screenshots"), root = path("dist");
const wanted = new Set(process.argv.slice(2)), made = [];
const chrome = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome"].find(existsSync);
const browser = await chromium.launch(chrome ? { executablePath: chrome } : {});
const paper = { name: "Averages That Forget.pdf", mimeType: "application/pdf", buffer: await makePaper() };

/** One Margin with its own folder and window, closed again at the end. */
async function margin(run, view = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), "margin-pictures-")), fake = fakeOpenAI(), claude = createClaude({ dataDir });
  fake.email = "reader@example.com";
  let library;
  const server = createServer({ root, library: { handle: (...all) => library.handle(...all) } });
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  const { port } = server.address();
  library = createLibrary({ dataDir, port, root, find: async () => [], picker: null, claude, claudeCode: createClaudeCode({ dataDir, find: async () => path("scripts/screenshots/tutor.mjs") }), chatgpt: createChatGPT({ dataDir, fetch: fake.fetch }) });
  const context = await browser.newContext({ viewport: { width: 1400, height: 940 }, deviceScaleFactor: 1.5, reducedMotion: "reduce", ...view });
  await context.route("https://auth.openai.com/**", route => route.fulfill({ status: 302, headers: { location: fake.approve(route.request().url()) } }));
  const page = await context.newPage(), $ = selector => page.locator(selector), pause = ms => page.waitForTimeout(ms);
  page.setDefaultTimeout(15000);
  await page.addInitScript(() => document.addEventListener("DOMContentLoaded", () => document.head.append(Object.assign(document.createElement("style"), { textContent: ".app-version{visibility:hidden}#toast{display:none!important}" }))));
  const tools = { page, $, pause, dataDir,
    home: () => page.goto(`http://127.0.0.1:${port}`),
    async open() {
      await tools.home();
      await $("#fileInput").setInputFiles(paper);
      await $(".current-page[data-loaded=true]").waitFor();
      await pause(500);
    },
    /** Where a word of the page stands; `within` is a piece of text that holds it, also over two lines. */
    at: (within, word = within) => page.evaluate(([within, word]) => {
      const pieces = [];
      let text = "";
      for (const span of document.querySelectorAll(".current-page .textLayer span")) {
        const node = span.firstChild;
        if (node?.nodeType !== 3) continue;
        if (text && !text.endsWith(" ")) text += " ";
        pieces.push({ node, from: text.length });
        text += node.data;
      }
      const found = text.indexOf(within);
      if (found < 0) throw Error(`Not on the page: ${within}`);
      const start = found + within.lastIndexOf(word), { node, from } = pieces.findLast(piece => piece.from <= start), range = document.createRange();
      range.setStart(node, start - from); range.setEnd(node, Math.min(node.data.length, start - from + word.length));
      const box = range.getBoundingClientRect();
      return { x: box.x + Math.min(6, box.width / 2), y: box.y + box.height / 2 };
    }, [within, word]),
    async click(...where) { const { x, y } = await tools.at(...where); await page.mouse.click(x, y); await pause(80); },
    async mark(key, from, to) { await tools.click(...from); await page.keyboard.press(key); await tools.click(...to); await page.keyboard.press(key); await pause(80); },
    /** Puts the mouse where it points at nothing. */
    away: () => page.mouse.move(700, 4),
    async shot(name, target = page) {
      made.push(name);
      if (wanted.size && !wanted.has(name)) return;
      await pause(350);
      await target.screenshot({ path: join(OUT, `${name}.png`), animations: "disabled" });
    },
  };
  try { await run(tools); }
  catch (error) { await page.screenshot({ path: join(tmpdir(), `margin-screenshot-problem-${port}.png`) }).catch(() => {}); throw error; }
  finally { await context.close(); await claude.stop(); server.closeAllConnections(); await new Promise(done => server.close(done)); await rm(dataDir, { recursive: true, force: true }); }
}
const jobs = [
  // ---- Reading and marking
  () => margin(async ({ page, $, pause, home, open, click, mark, away, shot }) => {
    await home();
    await away();
    await shot("home");
    await $("#demoButton").click(); // So that Recents has more than one.
    await $(".current-page[data-loaded=true]").waitFor();
    await pause(500);
    await open();
    await $("[data-color=yellow]").click();
    await mark("h", ["A plain average treats", "A"], ["every reading alike", "alike"]);
    await $("[data-color=green]").click();
    await mark("h", ["We look at an average", "We"], ["forgets"]);
    await mark("u", ["One number", "One"], ["the rate", "rate"]);
    await click("steady when", "steady");
    await away();
    await shot("reading");
    await $("#sentenceMode").click();
    await click("steady when", "steady");
    await away();
    await shot("sentence-focus");
    // Every kind of mark, and the small menu of one of them.
    await $("#fitMode").selectOption("page");
    await pause(700);
    await $("[data-color=blue]").click();
    await mark("h", ["A useful estimate", "useful"], ["A useful estimate", "useful"]);
    await click("The same rule", "same");
    await page.keyboard.press("n"); await page.keyboard.press("n");
    await $("#markNote").fill("Also how a fading memory is modelled. Look this up.");
    await pause(300);
    await shot("marks");
    await $("#closeMarkMenu").click();
    await $("#wordMode").click();
    await click("This paper studies", "studies");
    await page.keyboard.press("q"); await page.keyboard.press("q");
    await $("#askQuestion").fill("Why is this the simplest estimate?");
    await $("#askClose").click();
    await $("#marksTab").click();
    await away();
    await shot("review");
    await $("#searchTab").click();
    await $("#searchInput").fill("surprise");
    await $("#searchResults li").first().waitFor();
    await $("#searchInput").press("Enter");
    await away();
    await shot("search");
    await $("#searchInput").fill("");
    await $("#pagesTab").click();
    // Both sides, and a page held halfway.
    await $("#bookLayout").selectOption("spread");
    await pause(700);
    await away();
    await shot("both-sides");
    await $("#bookLayout").selectOption("single");
    await pause(700);
    const sheet = await $(".current-page").boundingBox();
    await page.mouse.move(sheet.x + sheet.width * .86, sheet.y + 560);
    await page.mouse.down();
    await page.mouse.move(sheet.x + sheet.width * .36, sheet.y + 500, { steps: 12 });
    await pause(500);
    await shot("page-turn");
    await page.mouse.move(sheet.x + sheet.width * .86, sheet.y + 560, { steps: 6 });
    await page.mouse.up();
    await pause(600);
    await $("#recentsButton").click();
    await $("#recentList li").first().waitFor();
    await shot("recents", $("#recentsDialog"));
    await $("#closeRecents").click();
    await $("#settingsButton").click();
    await $("#settingsKeysTab").click();
    await shot("shortcuts", $("#settingsDialog"));
  }, { reducedMotion: "no-preference" }),

  // ---- Questions, answers and accounts
  () => margin(async ({ page, $, pause, open, click, away, shot }) => {
    await open();
    await $("#pageNumber").fill("2"); await $("#pageNumber").press("Enter");
    await pause(700);
    await click("the weights fade", "weights");
    await page.keyboard.press("q"); await page.keyboard.press("q");
    await $("#askQuestion").fill("Why only the last 1/a readings?");
    await $("#aiAsk").waitFor();
    await shot("question", $("#askPanel"));
    await $("#aiModel").selectOption({ label: "Claude Sonnet 5.6" });
    await $("#aiAsk").click();
    await $("#answerView table").waitFor();
    await $("#answerView .rich-diagram svg, #answerView svg[id], #answerView img").first().waitFor().catch(() => {});
    await pause(1200);
    await away();
    await shot("ask-ai");
    await $("#settingsButton").click();
    await $("#settingsAccountsTab").click();
    const tab = page.context().waitForEvent("page");
    await $("#aiAccounts button").first().click();
    await (await tab).getByText("You are signed in").waitFor();
    await (await tab).close();
    await $("#aiWelcome button").click();
    await $("#aiEmail").waitFor();
    await shot("accounts", $("#settingsDialog"));
    await $("#settingsClaudeTab").click();
    await $("#claudeOn").check();
    await pause(500);
    await shot("connect-claude", $("#settingsDialog"));
    await $("#settingsUpdatesTab").click();
    await $("#newsText h2").first().waitFor();
    await shot("whats-new", $("#settingsDialog"));
  }),

  // ---- Study mode
  () => margin(async ({ page, $, pause, open, away, shot, dataDir }) => {
    await open();
    await $("#studyButton").click();
    await $("#studyStart").waitFor();
    await $("#studyModel").selectOption({ label: "Claude Sonnet 5.6" });
    await shot("study-start", $("#studyPanel"));
    await $("#studyStart").click();
    const answered = async n => { await $(".study-turn").nth(n - 1).waitFor(); await pause(700); };
    const passage = async words => { while (!(await $("#studyExcerpt").textContent()).includes(words)) { await $("#studyNext").click(); await pause(250); } await pause(500); };
    await page.waitForFunction(() => document.querySelector("#studyLook").textContent.includes("plain average here"));
    await passage("A plain average can");
    await $("#studySpotList button").first().waitFor();
    await $("#studySpotList button").first().hover();
    await pause(300);
    await shot("study-read");
    await away();
    await $("#studyThought").fill("The step gets smaller, so late readings hardly count.");
    await $("#studyIRead").click();
    await answered(1);
    await $("#studyGuess").fill("About 0.1, because the step is 1/100.");
    await $("#studyCheck").click();
    await answered(2);
    await passage("Suppose instead");
    await $("#studyThought").fill("So old readings fade but never vanish?");
    await $("#studyIRead").click();
    await answered(1);
    await page.waitForFunction(() => document.querySelector("#studyLevelsShort").textContent);
    await pause(900);
    await away();
    await shot("study");
    await $("#studyTabKnow").click();
    await shot("study-what-i-know", $("#studyPanel"));
    await $("#studyTopicsButton").click();
    await pause(1500);
    await shot("study-topics", $("#topicsDialog"));
    await $("#closeTopics").click();
    await $("#studyTabSettings").click();
    await shot("study-settings", $("#studyPanel"));
    // Two days later.
    await pause(800);
    const [name] = await readdir(join(dataDir, "study")), file = join(dataDir, "study", name), saved = JSON.parse(await readFile(file, "utf8"));
    for (const turn of saved.turns) turn.time -= 48 * 3600e3;
    await page.goto("about:blank");
    await writeFile(file, JSON.stringify(saved));
    await open();
    await $("#studyButton").click();
    await $("#studyCatchUp").click();
    await $("#studyRecapText strong").waitFor();
    await away();
    await pause(400);
    await $("#studyBody").evaluate(body => { body.scrollTop = 0; });
    await shot("study-welcome-back", $("#studyPanel"));
  }),

  // ---- A phone
  () => margin(async ({ page, $, pause, open, shot }) => {
    await open();
    await pause(600);
    await shot("phone");
  }, { viewport: { width: 390, height: 780 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true }),
];
await mkdir(OUT, { recursive: true });
const failed = (await Promise.allSettled(jobs.map(job => job()))).filter(result => result.status === "rejected");
await browser.close();
if (failed.length) { for (const { reason } of failed) console.error(reason); process.exit(1); }
for (const name of wanted) if (!made.includes(name)) throw Error(`There is no screenshot called ${name}. There are: ${made.join(", ")}`);
// Some of the pictures alone do not vouch for all of them.
if (!wanted.size) await writeFile(RECORD, `${JSON.stringify({ interface: await fingerprint(), pictures: made.sort() }, null, 1)}\n`);
console.log(`${wanted.size || made.length} pictures in docs/screenshots`);
