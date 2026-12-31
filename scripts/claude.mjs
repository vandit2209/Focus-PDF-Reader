/** Lets the Claude app on this computer read along in Margin (extension/). Off until the
 *  reader switches it on. Safety rules:
 *  - Nothing listens on the network: Claude's side connects to a socket file (a named pipe
 *    on Windows) that, like the random key it must show, only this user's programs can reach.
 *  - Only the tools below exist. None deletes anything or names a file; the page that shows
 *    the PDF carries them out, and what Claude writes can be undone there.
 *  - The page asks for work (a request that waits); it is never called from outside. */
import { randomBytes, timingSafeEqual } from "node:crypto";
import { access, chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

export const TOOLS = ["reading_place", "read_pages", "see_page", "search", "list_marks", "answer_question", "add_note"];
const TOOL = new URL("../extension/server/index.mjs", import.meta.url);
const MAX_REQUEST = 1e6;
const refuse = message => Object.assign(Error(message), { told: true });

/** What a reader pastes into a terminal to connect Claude Code. $HOME is known to the usual
 *  shells and to PowerShell, so nothing has to be filled in and no user name is shown. */
export function commandFor(path, { platform = process.platform, home = homedir() } = {}) {
  const windows = platform === "win32", inside = path.startsWith(home + (windows ? "\\" : "/"));
  const plain = text => windows ? text.replace(/[`$]/g, "`$&") : text.replace(/[\\"$`]/g, "\\$&");
  return `claude mcp add --scope user margin -- node "${inside ? `$HOME${plain(path.slice(home.length))}` : plain(path)}"`;
}
export function createClaude({ dataDir, wait = 25e3, patience = 60e3 }) {
  const file = join(dataDir, "claude.json"), calls = new Map();
  let server = null, socket = null, key = null, on = false, seen = 0, page = null, working = Promise.resolve();
  const one = work => (working = working.then(work, work));

  async function keep(value) {
    await mkdir(dataDir, { recursive: true, mode: 0o700 });
    await writeFile(`${file}.tmp`, JSON.stringify(value), { mode: 0o600 });
    await rename(`${file}.tmp`, file);
  }
  /** Claude Code starts the extension's program from Margin's folder: the app itself is one
   *  packed file, and a copy of the project may move. */
  const program = join(dataDir, "claude-code-link.mjs");
  async function place() {
    await mkdir(dataDir, { recursive: true, mode: 0o700 });
    await writeFile(`${program}.tmp`, await readFile(TOOL), { mode: 0o600 });
    await rename(`${program}.tmp`, program);
  }
  async function listen() {
    if (server) return;
    key = randomBytes(32).toString("hex");
    const name = `margin-${randomBytes(8).toString("hex")}`;
    // A socket's path may hold only about 100 bytes.
    const beside = join(dataDir, "claude.sock");
    socket = process.platform === "win32" ? `\\\\.\\pipe\\${name}` : Buffer.byteLength(beside) < 100 ? beside : join(tmpdir(), `${name}.sock`);
    if (process.platform !== "win32") await rm(socket, { force: true });
    const next = createServer(serve);
    await new Promise((done, fail) => next.once("error", fail).listen(socket, done));
    next.on("error", () => {});
    server = next;
    if (process.platform !== "win32") await chmod(socket, 0o600);
    await keep({ on: true, socket, key });
  }
  async function close() {
    server?.close();
    if (server && process.platform !== "win32") await rm(socket, { force: true });
    server = null;
    for (const call of calls.values()) call.fail(refuse("The connection to Claude was switched off in Margin."));
    page?.answer({ off: true });
    page = null;
  }
  /** One request per connection: a line of JSON each way. */
  function serve(connection) {
    let text = "";
    connection.setEncoding("utf8");
    connection.setTimeout(patience + 5e3, () => connection.destroy());
    connection.on("error", () => {});
    connection.on("data", async function read(chunk) {
      text += chunk;
      if (text.length > MAX_REQUEST) return connection.destroy();
      const end = text.indexOf("\n");
      if (end < 0) return;
      connection.off("data", read);
      let reply;
      try {
        const request = JSON.parse(text.slice(0, end));
        const given = Buffer.from(String(request.key)), expected = Buffer.from(key);
        if (given.length !== expected.length || !timingSafeEqual(given, expected)) return connection.destroy();
        seen = Date.now();
        reply = request.tool === "hello" ? { at: page?.at ?? 0 } : { result: await call(request.tool, request.args) };
      } catch (error) { reply = { error: error.told ? error.message : "Margin could not do that." }; }
      if (!connection.destroyed) connection.end(JSON.stringify(reply) + "\n");
    });
  }
  /** Hands a call to the page in front, and waits for what it finds. */
  function call(tool, args) {
    if (!TOOLS.includes(tool)) throw refuse("Margin has no such tool.");
    if (!page) throw refuse("No PDF is open in Margin. Ask the reader to open one.");
    const id = randomBytes(12).toString("hex");
    return new Promise((done, fail) => {
      const timer = setTimeout(() => finish(fail)(refuse("Margin did not answer in time.")), patience);
      const finish = act => value => { clearTimeout(timer); calls.delete(id); act(value); };
      calls.set(id, { done: finish(done), fail: finish(fail) });
      page.queue.push({ id, tool, args: args && typeof args === "object" ? args : {} });
      page.deliver();
    });
  }
  /** Holds a page's request until there is work. Only the page used last is kept waiting:
   *  browsers allow few open requests, and Claude means the paper in front. */
  function next(res, { id, at }) {
    // The headers go at once: only then does closing the page end the request in the app.
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
    res.flushHeaders?.();
    const json = value => res.end(JSON.stringify(value));
    if (!on) return json({ off: true });
    if (page && page.id !== id && page.at > at) return json({ later: true });
    const queue = page?.id === id ? page.queue : [];
    if (page?.id !== id) for (const { id: old } of page?.queue ?? []) calls.get(old)?.fail(refuse("The reader moved to another PDF."));
    page?.answer(page.id === id ? {} : { later: true });
    clearTimeout(page?.gone);
    let open = true;
    const mine = page = { id, at, queue, gone: null,
      answer(value) { if (!open) return; open = false; clearTimeout(timer); json(value); },
      deliver() { if (open && queue.length) this.answer({ calls: queue.splice(0) }); } };
    // After an answer it asks again at once; a page that does not has been closed.
    const leave = () => { mine.gone = setTimeout(() => { if (page === mine) page = null; }, 3000); mine.gone.unref?.(); };
    const timer = setTimeout(() => mine.answer({}), wait);
    res.on("close", () => {
      const left = open;
      open = false;
      clearTimeout(timer);
      if (page === mine) { if (left) page = null; else leave(); }
    });
    mine.deliver();
  }
  return {
    /** Listens again if the reader had switched it on. */
    start: () => one(async () => {
      if (await access(program).then(() => true, () => false)) await place().catch(() => {}); // As new as this Margin.
      on = (await readFile(file, "utf8").then(JSON.parse).catch(() => null))?.on === true;
      if (on) await listen().catch(error => { console.error(`Claude connection: ${error.message}`); });
    }),
    stop: () => one(close),
    async route(req, res, action, { json, body }) {
      if (action === "status" && req.method === "GET") return json({ on, seen });
      if (req.method !== "POST") return json({ error: "Not found" }, 404);
      const value = await body();
      if (action === "command") { await one(place); return json({ command: commandFor(program) }); }
      if (action === "switch") {
        await one(async () => {
          if (value.on === true) { await listen(); on = true; }
          else { on = false; await close(); await keep({ on: false }); }
        });
        return json({ on, seen });
      }
      if (action === "next" && typeof value.id === "string" && Number.isFinite(value.at)) return next(res, { id: value.id.slice(0, 64), at: value.at });
      if (action === "answer") {
        const waiting = calls.get(value.id);
        if (typeof value.error === "string") waiting?.fail(refuse(value.error.slice(0, 500))); else waiting?.done(value.result ?? {});
        return json({ ok: Boolean(waiting) });
      }
      return json({ error: "Not found" }, 404);
    },
  };
}
