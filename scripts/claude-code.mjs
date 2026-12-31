/** "Ask Claude" and Study mode with Claude: answers with the Claude Code that the reader has installed and
 *  signed in to themselves. Safety rules:
 *  - Margin never sees the sign-in; it only starts the program, as published.
 *  - It is started without tools, extensions, saved instructions or a saved session, so it can
 *    only answer: it cannot open files or run anything, whatever a PDF tells it.
 *  - The question and pages go in through its input, never on the command line. */
import { spawn } from "node:child_process";
import { access, constants, mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { INSTRUCTIONS, NO_PICTURES, readQuestion, readStudy } from "./chatgpt.mjs";

/** For a Claude Code too old to list its models. */
const MODELS = [["sonnet", "Claude Sonnet"], ["opus", "Claude Opus"], ["haiku", "Claude Haiku"]].map(([id, name]) => ({ id, name, efforts: ["low", "medium", "high"], usual: null }));
const LOCKED = ["-p", "--safe-mode", "--tools", "", "--disallowedTools", "mcp__*", "--strict-mcp-config", "--setting-sources", "", "--disable-slash-commands", "--no-session-persistence",
  "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--include-partial-messages"];
const EFFORTS = ["low", "medium", "high", "xhigh", "max"];
/** Claude Code lists only one version of each kind, but answers with others when asked for them by
 *  name. Newer ones than these appear by themselves once it lists them. `needs` is its own version. */
const FAMILIES = ["sonnet", "opus", "haiku"];
const VERSIONS = [["sonnet", "5-6"], ["sonnet", "5-5"], ["sonnet", "5"], ["opus", "5-6"], ["opus", "5-5", "2.1.280"], ["opus", "5"], ["haiku", "5-5"], ["haiku", "4-5"]]
  .map(([family, version, needs]) => ({ id: `claude-${family}-${version}`, family, needs, name: `Claude ${family[0].toUpperCase()}${family.slice(1)} ${version.replace("-", ".")}`, usual: null, efforts: version === "4-5" ? [] : EFFORTS }));
const numbers = version => (String(version).match(/\d+/g) ?? []).map(Number);
const compare = (a, b) => { for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) - (b[i] ?? 0); return 0; };
const familyOf = id => FAMILIES.find(f => id.includes(f)) ?? "";
/** What it lists together with the other versions it can run, the newest of each kind first. */
export function withVersions(listed, program, excluded = new Set()) {
  listed = listed.filter(m => !excluded.has(m.id));
  const more = VERSIONS.filter(v => listed.some(m => familyOf(m.id) === v.family) && !listed.some(m => m.id === v.id) && (!v.needs || compare(numbers(program).slice(0, 3), numbers(v.needs)) >= 0));
  const rank = m => (FAMILIES.indexOf(familyOf(m.id)) + FAMILIES.length + 1) % (FAMILIES.length + 1);
  return [...listed, ...more.filter(m => !excluded.has(m.id)).map(({ id, name, usual, efforts }) => ({ id, name, usual, efforts }))].sort((a, b) => rank(a) - rank(b) || compare(numbers(b.name), numbers(a.name)));
}
const LONGEST = 10 * 60e3;
const fail = (status, message) => Object.assign(Error(message), { status });

/** Where Claude Code installs itself. An app started from the Finder has almost no PATH. */
const places = () => {
  const home = homedir(), windows = process.platform === "win32";
  const folders = [join(home, ".local/bin"), join(home, ".claude/local"), ...windows ? [] : ["/opt/homebrew/bin", "/usr/local/bin"], ...(process.env.PATH || "").split(delimiter).filter(Boolean)];
  return folders.map(folder => join(folder, windows ? "claude.exe" : "claude"));
};
async function findProgram() {
  for (const path of places()) if (await access(path, constants.X_OK).then(() => true, () => false)) return path;
  return null;
}
/** Not the variables of a Claude Code that Margin itself was started from, nor a key that
 *  would be billed apart from the plan the reader signed in with. */
function surroundings(program) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(CLAUDECODE$|CLAUDE_CODE_|ANTHROPIC_API_KEY$|ANTHROPIC_AUTH_TOKEN$)/.test(name)));
  return { ...env, PATH: [dirname(program), "/opt/homebrew/bin", "/usr/local/bin", env.PATH].filter(Boolean).join(delimiter) };
}
function explain(message) {
  const line = String(message || "").split("\n")[0].slice(0, 300);
  if (/log ?in|authenticat|api key|oauth|401/i.test(line)) return "Claude Code is not signed in. Open Claude Code, sign in, and try again.";
  if (/unknown option/i.test(line)) return "Your Claude Code is too old for this. Update it with “claude update”.";
  return line ? `Claude could not answer: ${line}` : "Claude could not answer. Try again.";
}

export function createClaudeCode({ dataDir, find = findProgram }) {
  let known = null; // The models last listed.
  const start = async (program, args) => {
    await mkdir(dataDir, { recursive: true, mode: 0o700 });
    return spawn(program, args, { cwd: dataDir, env: surroundings(program), stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  };
  /** What a short command of it prints. */
  async function output(program, args) {
    const child = await start(program, args), timer = setTimeout(() => child.kill(), 15e3);
    child.stdin.on("error", () => {});
    child.stdin.end();
    child.stderr.resume();
    let text = "";
    child.stdout.on("data", chunk => { text += chunk; });
    await new Promise(done => { child.on("close", done); child.on("error", done); });
    clearTimeout(timer);
    return text;
  }
  /** The models of this Claude Code with their versions. Asks no question, so it uses nothing of the plan. */
  async function listModels(program) {
    const version = output(program, ["--version"]).catch(() => "");
    const child = await start(program, LOCKED), timer = setTimeout(() => child.kill(), 10e3);
    child.stderr.resume();
    child.stdin.on("error", () => {});
    child.stdin.write(JSON.stringify({ type: "control_request", request_id: "models", request: { subtype: "initialize" } }) + "\n");
    const listed = await new Promise(done => {
      createInterface({ input: child.stdout }).on("line", line => {
        try { const event = JSON.parse(line); if (event.type === "control_response") done(event.response?.response?.models); } catch { /* Not for us. */ }
      });
      child.on("close", () => done(null));
      child.on("error", () => done(null));
    });
    clearTimeout(timer);
    child.kill();
    // "default" repeats one of the others; those that need usage credits would cost money beyond the plan.
    if (!Array.isArray(listed)) return known = MODELS;
    const excluded = new Set();
    for (const m of listed) {
      if (!/usage credits/i.test(m?.description)) continue;
      excluded.add(m.value);
      excluded.add(String(m.resolvedModel ?? m.value).replace(/-\d{8}$/, ""));
    }
    const models = listed.filter(m => /^[a-z][\w.[\]-]{0,80}$/.test(m?.value) && m.value !== "default" && !excluded.has(m.value)).map(m => {
      const name = /^[A-Z][a-z]+ \d[\d.]*(?= |$)/.exec(m.description)?.[0] ?? String(m.displayName || m.value).slice(0, 60);
      const id = String(m.resolvedModel ?? "").replace(/-\d{8}$/, "");
      return { id: /^claude-[a-z0-9-]{1,60}$/.test(id) ? id : m.value, name: `Claude ${name}`, usual: null, efforts: m.supportsEffort && Array.isArray(m.supportedEffortLevels) ? m.supportedEffortLevels.filter(e => EFFORTS.includes(e)) : [] };
    });
    return known = withVersions(models, await version, excluded);
  }
  async function status() {
    const program = await find();
    if (!program) return { installed: false, signedIn: false };
    const listing = listModels(program).catch(() => MODELS);
    const text = await output(program, ["auth", "status"]);
    let account = {};
    try { account = JSON.parse(text); } catch { /* Too old to say; treated as signed out. */ }
    return { installed: true, signedIn: account.loggedIn === true, plan: typeof account.subscriptionType === "string" ? account.subscriptionType.slice(0, 20) : "", models: await listing };
  }
  /** Sends one request and passes the answer on as it arrives. `drawn` are page images. */
  async function answer(res, given, { instructions, drawn, about }) {
    const program = await find();
    if (!program) throw fail(409, "Claude Code is not installed on this computer.");
    const model = (known ?? await listModels(program)).find(m => m.id === given.model);
    if (!model) throw fail(400, "Choose a Claude model first.");
    const child = await start(program, [...LOCKED, "--system-prompt", instructions + NO_PICTURES, "--model", model.id, ...model.efforts.includes(given.effort) ? ["--effort", given.effort] : []]);
    const timer = setTimeout(() => child.kill(), LONGEST);
    res.on("close", () => child.kill()); // Stopped, or the window was closed.
    res.writeHead(200, { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
    let ended = false, problem = "";
    const send = value => { if (!res.destroyed && !ended) res.write(JSON.stringify(value) + "\n"); };
    child.stderr.on("data", chunk => { problem = (problem + chunk).slice(0, 2000); });
    child.stdin.on("error", () => {}); // It stopped early; the reason follows.
    child.stdin.end(JSON.stringify({ type: "user", parent_tool_use_id: null, message: { role: "user", content: [
      ...drawn.flatMap(s => [{ type: "text", text: `Image of ${s.name}:` }, { type: "image", source: { type: "base64", media_type: "image/jpeg", data: s.image.slice(s.image.indexOf(",") + 1) } }]),
      { type: "text", text: about }] } }) + "\n");
    createInterface({ input: child.stdout }).on("line", line => {
      let event;
      try { event = JSON.parse(line); } catch { return; }
      if (event.type === "stream_event" && event.event?.delta?.type === "text_delta") send({ text: event.event.delta.text });
      if (event.type !== "result") return;
      if (event.is_error) send({ error: explain(event.result) });
      else {
        const { input_tokens: fresh = 0, cache_creation_input_tokens: made = 0, cache_read_input_tokens: read = 0, output_tokens: answer = 0 } = event.usage ?? {}, sent = fresh + made + read;
        send({ done: true, tokens: { sent, answer, total: sent + answer } });
      }
      ended = true;
    });
    await new Promise(done => { child.on("close", done); child.on("error", error => { problem ||= error.message; done(); }); });
    clearTimeout(timer);
    send({ error: explain(problem) }); // Only when nothing ended it before.
    res.end();
  }
  return {
    status,
    async route(req, res, action, { json, body }) {
      if (req.method === "GET" && action === "status") return json(await status());
      if (req.method === "POST" && action === "ask") { const given = await body(); return answer(res, given, { instructions: INSTRUCTIONS, ...readQuestion(given) }); }
      if (req.method === "POST" && action === "study") { const given = await body(); return answer(res, given, readStudy(given)); }
      throw fail(404, "Not found");
    },
  };
}
