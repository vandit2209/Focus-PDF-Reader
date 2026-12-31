/** New versions, from the project's GitHub releases.
 *  - Windows and the Linux AppImage replace themselves (electron-updater).
 *  - On a Mac Margin downloads the new version, checks it against the fingerprint published
 *    with it, and takes its place (replace.mjs). Only the pieces that changed are downloaded
 *    (pieces.mjs). The whole disk image is 35 times as much, so it is fetched only when the
 *    reader asks for it, knowing its size. When macOS does not let Margin replace itself, the
 *    new app made from the pieces is handed to the reader; nothing is downloaded again.
 *  - The Debian package, and a Mac app that may not be replaced, are downloaded and checked
 *    the same way, and the reader installs them.
 *  GitHub's API answers only 60 questions an hour for everyone behind one internet address,
 *  so the release's ordinary pages are read, and the API only if they do not suffice. */
import { createHash, randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import { buildFrom, files, readIndex } from "./pieces.mjs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

export const REPOSITORY = "vandit2209/Focus-PDF-Reader";
const RELEASES = `https://github.com/${REPOSITORY}/releases/`, API = `https://api.github.com/repos/${REPOSITORY}/releases/latest`, MAX_SIZE = 600e6;
const VERSION = /^v?(\d{1,4})\.(\d{1,4})(?:\.(\d{1,4}))?$/;

/** "v1.2" → "1.2.0"; null for anything else, such as a test release. */
export function cleanVersion(text) {
  const parts = VERSION.exec(String(text ?? ""));
  return parts && [parts[1], parts[2], parts[3] || 0].map(Number).join(".");
}
export function isNewer(version, current) {
  const [a, b] = [version, current].map(v => cleanVersion(v)?.split(".").map(Number));
  if (!a || !b) return false;
  const at = a.findIndex((n, i) => n !== b[i]);
  return at >= 0 && a[at] > b[at];
}
/** The installer for this computer among a release's files, only if it can be checked. */
export function pickInstaller(assets, ending) {
  const found = (Array.isArray(assets) ? assets : []).find(a => typeof a?.name === "string" && a.name.endsWith(ending));
  const digest = /^sha256:([0-9a-f]{64})$/.exec(found?.digest || "")?.[1];
  const home = `${RELEASES}download/`;
  if (!digest || !/^[\w.-]+$/.test(found.name) || !String(found.browser_download_url).startsWith(home) || !(found.size > 0 && found.size < MAX_SIZE)) return null;
  return { name: found.name, url: found.browser_download_url, size: found.size, sha256: digest };
}

/** @param ending of the installer to download by hand, or null when `updater` does it all
 *  @param updater electron-updater's autoUpdater, or null
 *  @param replacer from replace.mjs, or null
 *  @param note keeps a line on what went wrong, to find the cause later */
export function createUpdates({ current, folder, auto, keepAuto, tell, ending = null, updater = null, replacer = null, fetch = globalThis.fetch, note = () => {} }) {
  const state = { current, latest: null, phase: "idle", progress: 0, size: 0, whole: 0, auto, own: Boolean(updater || replacer), message: "" };
  let named = null, installer = null, small = null, file = null, working = null, wholeAgreed = false;
  const set = changes => { Object.assign(state, changes); tell({ ...state }); };
  /** True when the release has no installer Margin can check, so its page is shown instead. */
  const byHand = () => Boolean(state.latest && !updater && !installer);
  const failed = message => set({ phase: "error", message });
  if (updater) {
    updater.autoDownload = false;
    updater.autoInstallOnAppQuit = true;
    updater.allowDowngrade = false;
    updater.on("download-progress", ({ percent }) => set({ progress: Math.floor(percent) }));
    updater.on("error", () => {}); // Reported by the call that failed.
  }

  const ask = (address, options) => fetch(address, { headers: { "User-Agent": "Margin" }, signal: AbortSignal.timeout(20e3), ...options });
  const refused = response => Object.assign(Error(`GitHub answered ${response.status}`), { status: response.status });
  async function askApi() {
    const response = await ask(API);
    if (!response.ok) throw refused(response);
    const { tag_name: tag, assets } = await response.json();
    return { tag, assets };
  }
  /** The newest release's name: github.com forwards "latest" to it. */
  async function newestTag() {
    const response = await ask(`${RELEASES}latest`, { redirect: "manual" });
    if (response.status < 300 || response.status > 399) throw refused(response);
    const place = response.headers.get("location") || "";
    if (!place.startsWith(`${RELEASES}tag/`)) throw Error("Not a release");
    return place.slice(RELEASES.length + 4);
  }
  /** Its files, from the list the release workflow attaches (latest.json). */
  async function filesOf(tag) {
    const home = `${RELEASES}download/${tag}/`, response = await ask(`${home}latest.json`);
    if (!response.ok) throw refused(response);
    const { assets } = await response.json();
    return assets.map(a => ({ ...a, browser_download_url: home + a.name }));
  }
  async function look() {
    set({ phase: "checking", message: "" });
    let tag, assets = null;
    try { tag = await newestTag(); }
    catch { ({ tag, assets } = await askApi()); }
    const version = cleanVersion(tag);
    if (!version || !isNewer(version, current)) return set({ phase: "none", latest: null });
    installer = small = null;
    if (!updater) {
      if (!assets) assets = await filesOf(tag).catch(async () => {
        const release = await askApi().catch(() => null); // Without either, the release's page is shown.
        return release?.tag === tag ? release.assets : null;
      });
      installer = pickInstaller(assets, ending);
      if (replacer?.assemble) small = [".index", ".pieces"].map(kind => pickInstaller(assets, ending.replace(".dmg", kind)));
    }
    named = tag;
    wholeAgreed = false;
    // Set when only the whole download is left: its size is said before the reader chooses it.
    set({ phase: "available", latest: version, whole: installer && !small?.every(Boolean) ? installer.size : 0 });
  }
  /** What the new version says of itself: the notes it carries (dist/whats-new.md). */
  async function notes() {
    if (!state.latest || !named) return "";
    const response = await ask(`https://raw.githubusercontent.com/${REPOSITORY}/${named}/dist/whats-new.md`);
    if (!response.ok) throw refused(response);
    return (await response.text()).slice(0, 50e3);
  }
  /** One thing at a time; a second request waits for the first. */
  const alone = work => working ||= work().finally(() => { working = null; });
  const check = ({ quiet = false } = {}) => {
    if (["downloading", "ready"].includes(state.phase)) return Promise.resolve();
    return alone(async () => {
      try { await look(); }
      catch (error) {
        if (quiet) set({ phase: "idle" });
        else failed(error.status ? `GitHub is not answering Margin right now (${error.status}). Try again in an hour.` : "Could not reach GitHub. Check your connection and try again.");
        return;
      }
      if (state.phase === "available" && state.own && state.auto && !byHand() && !(replacer?.assemble && state.whole)) await fetchUpdate(quiet);
    });
  };
  /** Tried twice, since a connection may drop. @returns the reason it failed, or "" */
  async function tryPieces() {
    let reason = "";
    for (let i = 0; i < 2; i++) try { await fetchPieces(); return ""; }
    catch (error) { note(`Small update to ${state.latest}: ${reason = error.message}`); set({ progress: 0 }); }
    return reason || "unknown";
  }
  async function fetchUpdate(quiet) {
    if (state.whole) wholeAgreed = true; // The button that led here said how much it is.
    set({ phase: "downloading", progress: 0, size: 0, message: "" });
    try {
      if (updater) {
        const found = await updater.checkForUpdates();
        if (cleanVersion(found?.updateInfo?.version) !== state.latest) throw Error("The release is not ready");
        await updater.downloadUpdate();
      } else {
        file = null;
        if (state.own && small?.every(Boolean) && !wholeAgreed) {
          if (!await tryPieces()) return set({ phase: "ready" });
          return set({ phase: "available", progress: 0, size: 0, whole: installer?.size ?? 0 });
        }
        set({ progress: 0, size: installer?.size ?? 0 });
        const path = await fetchInstaller();
        if (state.own) try { await replacer.prepare(path, state.latest); }
        catch (error) {
          if (error.unsafe) { await rm(path, { force: true }); throw error; }
          note(`Unpacking ${state.latest}: ${error.message}`);
          state.own = false; // It could not be unpacked here; the reader can still install it.
        }
        file = path;
      }
      set({ phase: "ready" });
    } catch (error) {
      note(`Update to ${state.latest}: ${error.message}`);
      if (quiet) set({ phase: "available" });
      else failed(error.unsafe ? "The download did not match the version on GitHub, so it was deleted." : "The download did not finish. Try again later.");
    }
  }
  /** Throws when anything is odd; the whole download then takes over. */
  async function fetchPieces() {
    const [list, pieces] = small, options = { headers: { "User-Agent": "Margin" }, signal: AbortSignal.timeout(30 * 60e3) };
    if (list.size > 5e6) throw Error("Too long a list");
    const response = await fetch(list.url, options), bytes = Buffer.from(response.ok ? await response.arrayBuffer() : []);
    if (createHash("sha256").update(bytes).digest("hex") !== list.sha256) throw Error("Not the published list");
    const index = readIndex(bytes, state.latest);
    let shown = 0;
    await replacer.assemble((app, next) => buildFrom({ app, next, index,
      async load(start, end) {
        const part = await fetch(pieces.url, { ...options, headers: { ...options.headers, Range: `bytes=${start}-${end - 1}` } });
        if (part.status !== 206) { await part.body?.cancel(); throw Error(`GitHub answered ${part.status}`); }
        return Buffer.from(await part.arrayBuffer());
      },
      onSize: size => set({ size }),
      onProgress(part) { const progress = Math.floor(part * 100); if (progress !== shown) set({ progress: shown = progress }); },
    }), state.latest);
  }
  async function fetchInstaller() {
    if (!installer) throw Error("Nothing to download");
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const path = join(folder, installer.name), hash = createHash("sha256");
    const partial = join(folder, randomUUID() + ".part");
    let size = 0, shown = 0;
    try {
      const response = await fetch(installer.url, { signal: AbortSignal.timeout(30 * 60e3), headers: { "User-Agent": "Margin" } });
      if (!response.ok || !response.body) throw Error(`GitHub answered ${response.status}`);
      await pipeline(Readable.fromWeb(response.body), async function* (source) {
        for await (const chunk of source) {
          if ((size += chunk.length) > installer.size) throw Object.assign(Error("Too large"), { unsafe: true });
          hash.update(chunk);
          const progress = Math.floor(size / installer.size * 100);
          if (progress !== shown) set({ progress: shown = progress });
          yield chunk;
        }
      }, createWriteStream(partial, { flags: "wx", mode: 0o600 }));
      if (size !== installer.size || hash.digest("hex") !== installer.sha256) throw Object.assign(Error("Not the published file"), { unsafe: true });
      await rename(partial, path);
      return path;
    } catch (error) { await rm(partial, { force: true }); throw error; }
  }
  return {
    state, check, notes,
    get file() { return file; },
    download: () => state.phase === "available" || state.phase === "error" && state.latest ? alone(() => fetchUpdate(false)) : Promise.resolve(),
    get byHand() { return byHand(); },
    /** The app could not be replaced after all: the reader puts the new one in its place. It is
     *  here already, as a disk image or made from pieces, so nothing is downloaded again. */
    async handOver(reason = "") {
      note(`Replacing ${current} with ${state.latest}: ${reason}`);
      file ||= await replacer.present(state.latest).catch(error => { note(`Handing over ${state.latest}: ${error.message}`); return null; });
      set({ own: false, ...file ? {} : { phase: "available", whole: installer?.size ?? 0 } });
    },
    async setAuto(on) { set({ auto: on }); await keepAuto(on); },
    /** Installers of versions already installed are not kept. */
    tidy: () => files.rm(folder, { recursive: true, force: true }),
  };
}
