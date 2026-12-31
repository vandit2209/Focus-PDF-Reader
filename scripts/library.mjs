/** Local file access for Margin, for the local version and the app. Safety rules:
 *  - The page never names a path. It holds opaque ids for PDFs the user chose in a
 *    native dialog, or dropped and that match one file on disk byte for byte.
 *  - Every request must come from Margin's own page (Host, Origin, token).
 *  - Files are replaced atomically, only if unchanged since they were read, and the
 *    first replacement keeps a backup of the untouched original. */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createReadStream, createWriteStream, constants } from "node:fs";
import { mkdir, readFile, writeFile, rename, stat, lstat, realpath, copyFile, open, rm, readdir } from "node:fs/promises";
import { execFile } from "node:child_process";
import { basename, dirname, extname, join, resolve, sep } from "node:path";
import { homedir } from "node:os";
import { pipeline } from "node:stream/promises";

const MAX_PDF = 1024 ** 3, MAX_IMAGE = 20e6, MAX_JSON = 24e6, MAX_ENTRIES = 300, MAX_BACKUPS = 40;
const ID = /^[0-9a-f]{24}$/;
class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const run = (command, args, timeout) => new Promise((done, fail) =>
  execFile(command, args, { timeout, maxBuffer: 8e6 }, (error, stdout, stderr) => error ? fail(Object.assign(error, { stderr })) : done(stdout)));

export function defaultDataDir() {
  return process.platform === "darwin" ? join(homedir(), "Library/Application Support/Margin") : join(homedir(), ".margin");
}

/** Native dialogs. `name` is passed as an argument, never spliced into the script. */
const OPEN_SCRIPT = 'on run\ntell me to activate\nreturn POSIX path of (choose file with prompt "Open a PDF in Margin" of type {"com.adobe.pdf"})\nend run';
const SAVE_SCRIPT = 'on run argv\ntell me to activate\nreturn POSIX path of (choose file name with prompt "Save this PDF with its marks" default name (item 1 of argv))\nend run';
export const scripts = { OPEN_SCRIPT, SAVE_SCRIPT };
export function macPicker() {
  if (process.platform !== "darwin") return null;
  const ask = async (...args) => {
    try { return (await run("osascript", args)).replace(/\n$/, ""); }
    catch (error) { if (/-128/.test(error.stderr || "")) return null; throw new HttpError(500, "The file dialog could not be shown"); }
  };
  return { open: () => ask("-e", OPEN_SCRIPT), saveAs: name => ask("-e", SAVE_SCRIPT, "--", name) };
}
/** Where Spotlight thinks files with this exact name are. */
async function spotlight(name) {
  if (process.platform !== "darwin") return [];
  const quoted = name.replace(/[\\"*]/g, "\\$&");
  return (await run("mdfind", [`kMDItemFSName == "${quoted}"`], 6000).catch(() => "")).split("\n").filter(Boolean);
}

/** `hosts` and `origins` name the only page that may ask; the app has its own. PDFs in
 *  `private` folders are refused: the app deletes those folders when it is removed. */
export function createLibrary({ dataDir = defaultDataDir(), port, hosts = [`127.0.0.1:${port}`, `localhost:${port}`],
  origins = hosts.map(host => `http://${host}`), root, picker = macPicker(), find = spotlight, chatgpt = null, claude = null, claudeCode = null, private: reserved = [] } = {}) {
  const token = randomBytes(24).toString("hex");
  const at = (...parts) => join(dataDir, ...parts);
  let entries = null, dialog = null, queue = Promise.resolve();
  // One writer at a time: index updates and file replacements never interleave.
  const serially = work => (queue = queue.then(work, work));

  async function writeAtomic(path, data) {
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    const temporary = `${path}.${randomBytes(6).toString("hex")}.tmp`;
    try { await writeFile(temporary, data, { mode: 0o600 }); await rename(temporary, path); }
    catch (error) { await rm(temporary, { force: true }); throw error; }
  }
  async function index() {
    if (entries) return entries;
    try { entries = JSON.parse(await readFile(at("library.json"), "utf8")).filter(e => ID.test(e.id) && typeof e.path === "string"); }
    catch (error) {
      if (error.code !== "ENOENT") await rename(at("library.json"), at("library.damaged.json")).catch(() => {});
      entries = [];
    }
    return entries;
  }
  async function keepIndex() {
    entries.sort((a, b) => b.openedAt - a.openedAt);
    entries.length = Math.min(entries.length, MAX_ENTRIES);
    await writeAtomic(at("library.json"), JSON.stringify(entries, null, 1));
  }
  async function etag(path) {
    const s = await stat(path, { bigint: true });
    if (!s.isFile()) throw new HttpError(400, "Not a file");
    return `"${s.mtimeNs}-${s.size}"`;
  }
  async function register(path, opened = true) {
    if (extname(path).toLowerCase() !== ".pdf") throw new HttpError(400, "Only PDF files can be opened");
    // Follow links once, now, so a later swap of the link cannot redirect a save.
    path = await realpath(path).catch(async () => join(await realpath(dirname(path)), basename(path)));
    for (const folder of reserved)
      if (path.startsWith(await realpath(folder).catch(() => resolve(folder)) + sep)) throw new HttpError(400, "That folder belongs to Margin itself. Keep your PDF somewhere else");
    return serially(async () => {
      const list = await index();
      let entry = list.find(e => e.path === path);
      if (!entry) list.push(entry = { id: randomBytes(12).toString("hex"), path, openedAt: 0 });
      if (opened) entry.openedAt = Math.max(Date.now(), ...list.map(e => e.openedAt + 1));
      await keepIndex();
      return entry;
    });
  }
  async function entryFor(id) {
    const entry = ID.test(id) && (await index()).find(e => e.id === id);
    if (!entry) throw new HttpError(404, "Unknown file");
    return entry;
  }
  const shown = path => path.startsWith(homedir() + sep) ? `~${path.slice(homedir().length)}` : path;
  async function describe(entry) {
    const tag = await etag(entry.path).catch(() => null);
    return { id: entry.id, name: basename(entry.path), location: shown(entry.path), openedAt: entry.openedAt, etag: tag };
  }
  async function pick(action) {
    if (!picker) throw new HttpError(501, "No file dialog on this system");
    if (dialog) throw new HttpError(409, "A file dialog is already open");
    dialog = action(picker);
    try { return await dialog; } finally { dialog = null; }
  }
  async function backup(entry) {
    const path = at("backups", `${entry.id}.pdf`);
    if (entry.backedUp && await stat(path).catch(() => null)) return;
    await mkdir(at("backups"), { recursive: true, mode: 0o700 });
    await copyFile(entry.path, path, constants.COPYFILE_FICLONE); // Costs no space on APFS.
    await writeAtomic(at("backups", `${entry.id}.txt`), `${entry.path}\n`);
    entry.backedUp = Date.now();
    const old = (await index()).filter(e => e.backedUp).sort((a, b) => b.backedUp - a.backedUp).slice(MAX_BACKUPS);
    for (const e of old) {
      for (const kind of ["pdf", "txt"]) await rm(at("backups", `${e.id}.${kind}`), { force: true });
      delete e.backedUp;
    }
    await keepIndex();
  }
  async function replaceFile(entry, req) {
    const wanted = req.headers["if-match"];
    if (!wanted) throw new HttpError(428, "If-Match is required");
    const temporary = join(dirname(entry.path), `.${basename(entry.path)}.${randomBytes(5).toString("hex")}.margin`);
    try {
      const existing = await lstat(entry.path).catch(() => null);
      if (existing && !existing.isFile()) throw new HttpError(409, "The file was replaced by something else");
      // Start from a copy so permissions, Finder tags and other attributes carry over.
      // Cloning keeps them on APFS; elsewhere `cp -p` does.
      if (existing) {
        if (process.platform === "darwin") await run("/bin/cp", ["-cp", entry.path, temporary]).catch(() => run("/bin/cp", ["-p", entry.path, temporary]));
        else await copyFile(entry.path, temporary, constants.COPYFILE_EXCL);
      }
      let size = 0, head = Buffer.alloc(0), tail = Buffer.alloc(0);
      await pipeline(req, async function* (source) {
        for await (const chunk of source) {
          size += chunk.length;
          if (size > MAX_PDF) throw new HttpError(413, "This PDF is too large to save");
          if (head.length < 5) head = Buffer.concat([head, chunk]).subarray(0, 5);
          tail = Buffer.concat([tail, chunk]).subarray(-2048);
          yield chunk;
        }
      }, createWriteStream(temporary, { flags: "w" }));
      if (head.toString("latin1") !== "%PDF-" || !tail.includes("%%EOF")) throw new HttpError(400, "The upload was not a complete PDF");
      const handle = await open(temporary, "r+");
      try { await handle.sync(); } finally { await handle.close(); }
      return await serially(async () => {
        const now = await etag(entry.path).catch(() => null);
        // "*" is only for a name just chosen in the Save dialog, which asked about replacing.
        if (wanted === "*" ? !entry.fresh : now !== wanted) throw new HttpError(412, "The file changed on disk");
        if (now && wanted !== "*") await backup(entry);
        await rename(temporary, entry.path);
        delete entry.fresh;
        entry.openedAt = Math.max(entry.openedAt, Date.now());
        await keepIndex();
        return describe(entry);
      });
    } finally { await rm(temporary, { force: true }); }
  }
  async function locate({ name, size, sha256 }) {
    if (typeof name !== "string" || !/^[^/\0]{1,255}\.pdf$/i.test(name) || !Number.isInteger(size) || !/^[0-9a-f]{64}$/.test(sha256 || ""))
      throw new HttpError(400, "Bad request");
    const matches = new Set();
    const own = await Promise.all([root, dataDir].map(path => realpath(path).catch(() => resolve(path))));
    for (const candidate of (await find(name)).slice(0, 60)) {
      try {
        const path = await realpath(candidate);
        if (extname(path).toLowerCase() !== ".pdf" || path.includes("/.Trash/") || own.some(folder => path.startsWith(folder + sep))) continue;
        const s = await stat(path);
        if (!s.isFile() || s.size !== size) continue;
        const hash = createHash("sha256");
        await pipeline(createReadStream(path), hash);
        if (hash.digest("hex") === sha256) matches.add(path);
      } catch { /* Unreadable or gone: not a match. */ }
    }
    // Identical copies are ambiguous, and guessing could mark up the wrong one.
    if (matches.size !== 1) return { found: false, copies: matches.size };
    const entry = await register([...matches][0]);
    return { found: true, ...await describe(entry) };
  }
  async function body(req, limit) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      if ((size += chunk.length) > limit) throw new HttpError(413, "Too large");
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }
  async function jsonBody(req) {
    try { return JSON.parse((await body(req, MAX_JSON)).toString("utf8") || "{}"); }
    catch (error) { if (error instanceof HttpError) throw error; throw new HttpError(400, "Bad JSON"); }
  }
  function guard(req, needsToken) {
    if (!hosts.includes(req.headers.host)) throw new HttpError(403, "Forbidden"); // Stops DNS rebinding.
    const { origin } = req.headers, site = req.headers["sec-fetch-site"];
    if (origin !== undefined ? !origins.includes(origin) : !["GET", "HEAD"].includes(req.method) && site === undefined)
      throw new HttpError(403, "Forbidden");
    if (site !== undefined && site !== "same-origin") throw new HttpError(403, "Forbidden");
    if (!needsToken) return;
    const given = Buffer.from(String(req.headers["x-margin-token"] || "")), expected = Buffer.from(token);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new HttpError(401, "Session expired");
  }
  const imageType = bytes => bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ? "image/png"
    : bytes[0] === 0xff && bytes[1] === 0xd8 ? "image/jpeg" : null;

  async function route(req, res, parts) {
    const [kind, id] = parts, { method } = req;
    const json = (value, status = 200) => {
      res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
      res.end(JSON.stringify(value));
    };
    guard(req, kind !== "session");
    if (parts.length > 2) throw new HttpError(404, "Not found");
    if (kind === "session" && method === "GET") return json({ token, picker: Boolean(picker), folder: shown(dataDir), chatgpt: Boolean(chatgpt), claude: Boolean(claude), claudeCode: Boolean(claudeCode) });
    if (kind === "chatgpt" && chatgpt) return chatgpt.route(req, res, id, { json, body: () => jsonBody(req) });
    if (kind === "claude-code" && claudeCode) return claudeCode.route(req, res, id, { json, body: () => jsonBody(req) });
    if (kind === "claude" && claude) return claude.route(req, res, id, { json, body: () => jsonBody(req) });
    if (kind === "open" && method === "POST") {
      const path = await pick(p => p.open());
      return json(path ? await describe(await register(path)) : { cancelled: true });
    }
    if (kind === "save-as" && method === "POST") {
      const { name } = await jsonBody(req);
      const path = await pick(p => p.saveAs(String(name || "Document.pdf").replace(/[/:\0\n]|[\\*?"<>|]/g, "-").slice(0, 200)));
      if (!path) return json({ cancelled: true });
      const entry = await register(/\.pdf$/i.test(path) ? path : `${path}.pdf`);
      // The dialog asked before replacing, but not about a name we added ".pdf" to.
      if (!/\.pdf$/i.test(path) && await stat(entry.path).catch(() => null)) throw new HttpError(409, "A PDF with that name already exists");
      entry.fresh = true;
      return json(await describe(entry));
    }
    if (kind === "locate" && method === "POST") return json(await locate(await jsonBody(req)));
    if (kind === "files" && !id && method === "GET") return json(await Promise.all((await index()).filter(e => e.openedAt).slice(0, 10).map(describe)));
    if (kind === "files" && id && method === "GET") {
      const entry = await entryFor(id), tag = await etag(entry.path).catch(() => { throw new HttpError(410, "The file was moved or deleted"); });
      const { size } = await stat(entry.path);
      await register(entry.path);
      res.writeHead(200, { "Content-Type": "application/pdf", "Content-Length": size, ETag: tag, "Cache-Control": "no-store",
        "X-Name": encodeURIComponent(basename(entry.path)), "X-Location": encodeURIComponent(shown(entry.path)) });
      return pipeline(createReadStream(entry.path), res);
    }
    if (kind === "files" && id && method === "PUT") return json(await replaceFile(await entryFor(id), req));
    // What the reader learns, over all PDFs. Updates are merged here, so that two open papers keep each other's.
    if (kind === "topics" && !id && ["GET", "POST"].includes(method)) {
      const update = method === "POST" ? await jsonBody(req) : null;
      return serially(async () => {
        const saved = await readFile(at("topics.json"), "utf8").then(JSON.parse).catch(error => { if (error.code === "ENOENT") return null; throw new HttpError(500, "The overview of topics could not be read"); });
        const all = { v: 1, ...Object.fromEntries(["papers", "sets", "groups"].map(part => [part, { ...saved?.[part], ...update?.[part] }])) };
        if (update) await writeAtomic(at("topics.json"), JSON.stringify(all));
        json(all);
      });
    }
    // Reading places and marks, and the conversations of Study mode, one file per PDF.
    if ((kind === "state" || kind === "study") && /^[0-9a-f]{8,128}$/.test(id || "")) {
      if (method === "GET") {
        const text = await readFile(at(kind, `${id}.json`), "utf8").catch(() => "null");
        try { return json(JSON.parse(text)); } catch { return json(null); }
      }
      if (method === "PUT") {
        const value = await jsonBody(req);
        return serially(async () => {
          // A late request from another tab must not undo a newer one.
          const current = await readFile(at(kind, `${id}.json`), "utf8").then(JSON.parse).catch(() => null);
          if (!((current?.rev ?? -1) > (value.rev ?? 0))) await writeAtomic(at(kind, `${id}.json`), JSON.stringify(value));
          json({ ok: true });
        });
      }
    }
    // The reader's own shortcuts: { shortcuts, at }. Browsers may forget them; this folder does not.
    if (kind === "shortcuts" && !id) {
      const read = () => readFile(at("shortcuts.json"), "utf8").then(JSON.parse).catch(() => null);
      if (method === "GET") return json(await read());
      if (method === "PUT") {
        const { shortcuts, at: time } = await jsonBody(req);
        if (!shortcuts || typeof shortcuts !== "object" || Array.isArray(shortcuts) || !Number.isFinite(time) || JSON.stringify(shortcuts).length > 50000) throw new HttpError(400, "Not a set of shortcuts");
        return serially(async () => {
          // A late request from another tab must not undo a newer one.
          if (!((await read())?.at > time)) await writeAtomic(at("shortcuts.json"), JSON.stringify({ shortcuts, at: time }, null, 1));
          json({ ok: true });
        });
      }
    }
    if (kind === "images" && ID.test(id || "")) {
      if (method === "GET") {
        const bytes = await readFile(at("images", id)).catch(() => { throw new HttpError(404, "No such image"); });
        res.writeHead(200, { "Content-Type": imageType(bytes) || "application/octet-stream", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
        return res.end(bytes);
      }
      if (method === "PUT") {
        const bytes = await body(req, MAX_IMAGE);
        if (!imageType(bytes)) throw new HttpError(400, "Only PNG and JPEG images are kept");
        await writeAtomic(at("images", id), bytes);
        return json({ ok: true });
      }
    }
    throw new HttpError(404, "Not found");
  }
  /** Delete images no saved record mentions, once they are two weeks old. */
  async function sweep() {
    const used = new Set();
    for (const name of await readdir(at("state")).catch(() => []))
      for (const match of (await readFile(at("state", name), "utf8").catch(() => "")).matchAll(/[0-9a-f]{24}/g)) used.add(match[0]);
    for (const name of await readdir(at("images")).catch(() => []))
      if (!used.has(name) && Date.now() - (await stat(at("images", name))).mtimeMs > 14 * 864e5) await rm(at("images", name), { force: true });
  }
  /** Names of PDFs with marks that are in Margin's folder but not in the PDF itself. */
  async function onlyHere() {
    const names = new Set();
    for (const name of await readdir(at("state")).catch(() => [])) {
      const record = await readFile(at("state", name), "utf8").then(JSON.parse).catch(() => null);
      if (record?.dirty === true && Array.isArray(record.marks) && record.marks.length) names.add(typeof record.name === "string" && record.name ? record.name.slice(0, 200) : "A PDF without a name");
    }
    return [...names].sort((a, b) => a.localeCompare(b));
  }
  return {
    token, dataDir, sweep, onlyHere,
    /** For a file the reader opened from outside the page, such as with a double click. */
    add: async path => describe(await register(path)),
    /** Resolves once every change so far is on disk. */
    settled: () => serially(() => {}),
    async handle(req, res, pathname) {
      try { await route(req, res, pathname.split("/").filter(Boolean).slice(1)); }
      catch (error) {
        if (res.headersSent) return res.destroy();
        const status = error.status || (["EACCES", "EPERM", "EROFS", "EBUSY"].includes(error.code) ? 423 : 500);
        res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify({ error: error.status ? error.message : status === 423 ? process.platform === "darwin" ? "macOS did not allow access to this file" : "This file cannot be changed now. It may be open in another program" : "Something went wrong on disk" }));
        if (!error.status) console.error("Margin library:", error.message);
      }
    },
  };
}
