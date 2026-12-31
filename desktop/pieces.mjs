/** Small updates for the Mac app. Most of Margin is Chromium, which rarely changes, so a
 *  release also carries the app cut into pieces of 64 KB: `…-mac.pieces` holds each different
 *  piece once, compressed, and `…-mac.index` says which pieces make up which file. Margin
 *  downloads only those it does not already have and builds the new app from both.
 *  Making them: node desktop/pieces.mjs <Margin.app> <version> <…/Margin-1.2.3-mac> */
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { deflateRaw, gunzipSync, gzipSync, inflateRaw } from "node:zlib";

// Electron's own fs shows app.asar as a folder; here it is a file like any other.
const plainFs = createRequire(import.meta.url)(process.versions.electron ? "original-fs" : "node:fs");
export const files = plainFs.promises;
const PIECE = 65536, GAP = 65536, RUN = 8e6, LINES = 4;
/** Beyond this the whole disk image is the better download. */
const MOST = 60e6, MOST_APP = 2e9;
const hashOf = bytes => createHash("sha256").update(bytes).digest("hex");
const pack = promisify(deflateRaw), unpack = promisify(inflateRaw);

/** Every file, link and folder of an app, in a fixed order. */
async function walk(app, place = "Contents") {
  const found = [];
  for (const entry of (await files.readdir(join(app, place), { withFileTypes: true })).sort((a, b) => a.name < b.name ? -1 : 1)) {
    const path = `${place}/${entry.name}`;
    if (entry.isSymbolicLink()) found.push({ path, to: await files.readlink(join(app, path)) });
    else if (entry.isDirectory()) found.push({ path, folder: true }, ...await walk(app, path));
    else if (entry.isFile()) found.push({ path });
  }
  return found;
}
async function* piecesOf(path) {
  const handle = await files.open(path, "r");
  try {
    for (let at = 0; ; at += PIECE) {
      const buffer = Buffer.allocUnsafe(PIECE), { bytesRead } = await handle.read(buffer, 0, PIECE, at);
      if (!bytesRead) return;
      yield { at, bytes: buffer.subarray(0, bytesRead) };
    }
  } finally { await handle.close(); }
}

/** Writes the two files of a release. */
export async function makePieces(app, version, target) {
  const pieces = [], known = new Map(), entries = [], out = await files.open(`${target}.pieces`, "w");
  const waiting = [];
  let offset = 0, written = 0;
  async function flush(count) {
    const packed = await Promise.all(waiting.splice(0, count));
    await out.write(Buffer.concat(packed));
    for (const { length } of packed) { pieces[written++].splice(1, 2, offset, length); offset += length; }
  }
  try {
    for (const entry of await walk(app)) {
      if (entry.to === undefined && !entry.folder) {
        const { size, mode } = await files.stat(join(app, entry.path));
        Object.assign(entry, { size, run: Boolean(mode & 0o100), pieces: [] });
        for await (const { bytes } of piecesOf(join(app, entry.path))) {
          const hash = hashOf(bytes);
          if (!known.has(hash)) {
            known.set(hash, pieces.push([hash, 0, 0]) - 1);
            // Several are compressed at once; they are written in their order.
            waiting.push(pack(bytes, { level: 6 }));
            if (waiting.length >= 64) await flush(32);
          }
          entry.pieces.push(known.get(hash));
        }
      }
      entries.push(entry);
    }
    if (waiting.length) await flush(waiting.length);
  } finally { await out.close(); }
  await files.writeFile(`${target}.index`, gzipSync(JSON.stringify({ format: 1, version, pieces, entries }), { level: 9 }));
  return { size: offset, pieces: pieces.length };
}

/** Reads an index and refuses anything that could write outside the new app. */
export function readIndex(bytes, version) {
  const index = JSON.parse(gunzipSync(bytes, { maxOutputLength: 50e6 })), whole = n => Number.isSafeInteger(n) && n >= 0;
  const inside = path => typeof path === "string" && path.startsWith("Contents/") && !/[\0\\]/.test(path) && posix.normalize(path) === path && !path.endsWith("/");
  let total = 0;
  const fine = index.format === 1 && index.version === version && Array.isArray(index.pieces) && Array.isArray(index.entries)
    && index.pieces.every(([hash, offset, length]) => /^[0-9a-f]{64}$/.test(hash) && whole(offset) && whole(length) && length > 0 && length < 2 * PIECE)
    && index.entries.every(e => inside(e.path) && (e.folder === true
      || (e.to !== undefined ? typeof e.to === "string" && !e.to.startsWith("/") && inside(posix.join(posix.dirname(e.path), e.to))
        : whole(e.size) && (total += e.size) < MOST_APP && Array.isArray(e.pieces) && e.pieces.length === Math.ceil(e.size / PIECE) && e.pieces.every(p => whole(p) && p < index.pieces.length))));
  if (!fine) throw Error("Not a list of pieces");
  return index;
}

/** Builds the new app at `next` from the installed one and what `load(start, end)` returns
 *  of the pieces file (end not included). Every piece is checked, wherever it is from. */
export async function buildFrom({ app, next, index, load, most = MOST, onSize = () => {}, onProgress = () => {} }) {
  const wanted = new Map(index.pieces.map(([hash], i) => [hash, i])), own = new Map(), loaded = new Map();
  for (const { path, to, folder } of await walk(app)) {
    if (to !== undefined || folder) continue;
    for await (const { at, bytes } of piecesOf(join(app, path))) {
      const piece = wanted.get(hashOf(bytes));
      if (piece !== undefined && !own.has(piece)) own.set(piece, { path, at, length: bytes.length });
    }
  }
  const missing = index.pieces.map(([hash, offset, length], piece) => ({ hash, offset, length, piece })).filter(p => !own.has(p.piece)).sort((a, b) => a.offset - b.offset);
  // Neighbours come in one request, with small gaps.
  const runs = [];
  for (const piece of missing) {
    const run = runs.at(-1), end = piece.offset + piece.length;
    if (run && piece.offset - run.end <= GAP && end - run.start <= RUN) { run.end = end; run.pieces.push(piece); }
    else runs.push({ start: piece.offset, end, pieces: [piece] });
  }
  const size = runs.reduce((sum, run) => sum + run.end - run.start, 0);
  if (size > most) throw Error("Too much has changed for a small update");
  onSize(size);
  let done = 0;
  const queue = runs.slice();
  await Promise.all(Array.from({ length: LINES }, async () => {
    for (let run; (run = queue.shift());) {
      try {
        const bytes = await load(run.start, run.end);
        if (bytes.length !== run.end - run.start) throw Error("Incomplete download");
        for (const { hash, offset, length, piece } of run.pieces) {
          const plain = await unpack(bytes.subarray(offset - run.start, offset - run.start + length), { maxOutputLength: PIECE });
          if (hashOf(plain) !== hash) throw Error("A piece does not match");
          loaded.set(piece, plain);
        }
        onProgress((done += bytes.length) / size);
      } catch (error) { queue.length = 0; throw error; }
    }
  }));
  const sources = new Map();
  try {
    await files.mkdir(join(next, "Contents"), { recursive: true });
    for (const { path, folder } of index.entries) if (folder) await files.mkdir(join(next, path));
    for (const { path, to, folder, size, run, pieces } of index.entries) {
      if (to !== undefined || folder) continue;
      const out = await files.open(join(next, path), "wx", run ? 0o755 : 0o644);
      try {
        let written = 0;
        for (const piece of pieces) {
          let bytes = loaded.get(piece);
          if (!bytes) {
            const from = own.get(piece);
            if (!sources.has(from.path)) sources.set(from.path, await files.open(join(app, from.path), "r"));
            bytes = Buffer.allocUnsafe(from.length);
            await sources.get(from.path).read(bytes, 0, from.length, from.at);
            if (hashOf(bytes) !== index.pieces[piece][0]) throw Error("The installed app changed meanwhile");
          }
          await out.write(bytes);
          written += bytes.length;
        }
        if (written !== size) throw Error("A file has the wrong size");
      } finally { await out.close(); }
    }
    // Links come last, so nothing is ever written through one.
    for (const { path, to } of index.entries) if (to !== undefined) await files.symlink(to, join(next, path));
  } finally { for (const source of sources.values()) await source.close(); }
  return { size };
}

if (process.argv[1] && !process.versions.electron && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [app, version, target] = process.argv.slice(2), test = `${target}.test`;
  const made = await makePieces(app, version, target);
  // Build the app from the pieces alone and compare, before anyone depends on them.
  const all = await files.open(`${target}.pieces`, "r");
  await files.mkdir(join(test, "none/Contents"), { recursive: true });
  await buildFrom({ app: join(test, "none"), next: join(test, "next"), index: readIndex(await files.readFile(`${target}.index`), version), most: Infinity,
    load: async (start, end) => { const bytes = Buffer.alloc(end - start); await all.read(bytes, 0, bytes.length, start); return bytes; } });
  await all.close();
  const { execFileSync } = await import("node:child_process");
  execFileSync("/usr/bin/diff", ["-r", "--no-dereference", app, join(test, "next")], { stdio: "inherit" });
  execFileSync("/usr/bin/codesign", ["--verify", "--deep", "--strict", join(test, "next")], { stdio: "inherit" });
  await files.rm(test, { recursive: true });
  console.log(`${made.pieces} pieces, ${(made.size / 1e6).toFixed(1)} MB; the app built from them is identical`);
}
