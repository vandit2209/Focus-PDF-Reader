/** New versions, from the project's GitHub releases.
 *  - Windows and the Linux AppImage replace themselves (electron-updater).
 *  - On a Mac Margin downloads the new version, checks it against the fingerprint published
 *    with it, and takes its place (replace.mjs).
 *  - The Debian package, and a Mac app that may not be replaced, are downloaded and checked
 *    the same way, and the reader installs them.
 *  GitHub's API answers only 60 questions an hour for everyone behind one internet address,
 *  so the release's ordinary pages are read, and the API only if they do not suffice. */
import { createHash, randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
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
 *  @param replacer from replace.mjs, or null */
export function createUpdates({ current, folder, auto, keepAuto, tell, ending = null, updater = null, replacer = null, fetch = globalThis.fetch }) {
  const state = { current, latest: null, phase: "idle", progress: 0, auto, own: Boolean(updater || replacer), message: "" };
  let installer = null, file = null, working = null;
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
    installer = null;
    if (!updater) {
      if (!assets) assets = await filesOf(tag).catch(async () => {
        const release = await askApi().catch(() => null); // Without either, the release's page is shown.
        return release?.tag === tag ? release.assets : null;
      });
      installer = pickInstaller(assets, ending);
    }
    set({ phase: "available", latest: version });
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
      if (state.phase === "available" && state.own && state.auto && !byHand()) await fetchUpdate(quiet);
    });
  };
  async function fetchUpdate(quiet) {
    set({ phase: "downloading", progress: 0, message: "" });
    try {
      if (updater) {
        const found = await updater.checkForUpdates();
        if (cleanVersion(found?.updateInfo?.version) !== state.latest) throw Error("The release is not ready");
        await updater.downloadUpdate();
      } else {
        file = null;
        const path = await fetchInstaller();
        if (state.own) try { await replacer.prepare(path, state.latest); }
        catch (error) {
          if (error.unsafe) { await rm(path, { force: true }); throw error; }
          state.own = false; // It could not be unpacked here; the reader can still install it.
        }
        file = path;
      }
      set({ phase: "ready" });
    } catch (error) {
      if (quiet) set({ phase: "available" });
      else failed(error.unsafe ? "The download did not match the version on GitHub, so it was deleted." : "The download did not finish. Try again later.");
    }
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
    state, check,
    get file() { return file; },
    download: () => state.phase === "available" || state.phase === "error" && state.latest ? alone(() => fetchUpdate(false)) : Promise.resolve(),
    get byHand() { return byHand(); },
    /** The app could not be replaced after all; the reader installs the downloaded file. */
    handOver: () => set({ own: false }),
    async setAuto(on) { set({ auto: on }); await keepAuto(on); },
    /** Installers of versions already installed are not kept. */
    tidy: () => rm(folder, { recursive: true, force: true }),
  };
}
