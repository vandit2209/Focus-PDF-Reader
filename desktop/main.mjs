/** Margin as an app for Mac, Windows and Linux. It shows the same page as the website and
 *  the local version, and does natively what a browser cannot. Safety rules:
 *  - Pages run in Chromium's sandbox, without Node, and reach the app only through
 *    preload.cjs. PDFs and answers are handled there, never in this process.
 *  - Nothing listens on the network, except during a ChatGPT sign-in (scripts/chatgpt.mjs).
 *    Claude, once switched on, connects through a private socket file (scripts/claude.mjs).
 *  - Pages cannot leave margin://app/ or contact any site; links open in the browser. */
import { app, BrowserWindow, dialog, ipcMain, Menu, protocol, safeStorage, screen, session, shell, systemPreferences } from "electron";
import { readFile, rename, writeFile, mkdir } from "node:fs/promises";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createChatGPT } from "../scripts/chatgpt.mjs";
import { createClaude } from "../scripts/claude.mjs";
import { createClaudeCode } from "../scripts/claude-code.mjs";
import { APP_KEY, desktopProtection, keychainProtection } from "../scripts/credentials.mjs";
import { createLibrary } from "../scripts/library.mjs";
import { createBridge, HOME, HOST, mayRequest, ORIGIN } from "./bridge.mjs";
import { createReplacer } from "./replace.mjs";
import { planRemoval, startRemoval } from "./uninstall.mjs";
import { cleanVersion, createUpdates, REPOSITORY } from "./updates.mjs";

const NAME = "Margin", ID = "io.github.vandit2209.margin", PACKAGE = "margin-pdf-reader";
const here = dirname(fileURLToPath(import.meta.url)), root = resolve(here, "../dist");
const isMac = process.platform === "darwin", isWindows = process.platform === "win32";
// Only a development copy can be pointed at another folder, for tests.
const trial = !app.isPackaged && process.env.MARGIN_DATA;
// Not "Margin": the local version (npm start) keeps its own things there.
const dataDir = trial ? resolve(trial) : join(app.getPath("appData"), "Margin Desktop");

app.setName(NAME);
app.setPath("userData", dataDir);
if (isWindows) app.setAppUserModelId(ID);
app.enableSandbox();
if (isMac) app.commandLine.appendSwitch("use-mock-keychain"); // Chromium needs no Keychain entry of its own, which would bring password prompts; see credentials.mjs.
// macOS would keep a list of recent PDFs that no app may delete later, not even its own.
if (isMac && app.isPackaged) systemPreferences.setUserDefault("NSRecentDocumentsLimit", "integer", 0);
protocol.registerSchemesAsPrivileged([{ scheme: "margin", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);
if (trial && isMac) app.setActivationPolicy("accessory"); // Tests stay out of the way.

// ---- Settings: window size, and whether to look for new versions
const settingsFile = join(dataDir, "settings.json");
let settings = {}, removing = false;
let keeping = Promise.resolve();
function keepSettings(changes) {
  Object.assign(settings, changes);
  return keeping = keeping.catch(() => {}).then(async () => {
    if (removing) return;
    await mkdir(dataDir, { recursive: true, mode: 0o700 });
    await writeFile(`${settingsFile}.tmp`, JSON.stringify(settings, null, 1), { mode: 0o600 });
    await rename(`${settingsFile}.tmp`, settingsFile);
  });
}

// ---- Files
/** Where files dropped on a page are. The library still checks that the contents match. */
const offered = [];
const picker = {
  async open() {
    const { filePaths } = await dialog.showOpenDialog(...over(), { title: "Open a PDF", properties: ["openFile"], filters: [{ name: "PDF documents", extensions: ["pdf"] }] });
    return filePaths[0] || null;
  },
  async saveAs(name) {
    const { filePath } = await dialog.showSaveDialog(...over(), { title: "Save this PDF with its marks", defaultPath: name, filters: [{ name: "PDF documents", extensions: ["pdf"] }], properties: ["showOverwriteConfirmation"] });
    return filePath || null;
  },
};
const protection = trial ? null : isMac ? keychainProtection(APP_KEY) : desktopProtection(safeStorage);
const chatgpt = createChatGPT({ dataDir, protection });
const claude = createClaude({ dataDir });
const library = createLibrary({
  dataDir, root, chatgpt, claude, claudeCode: createClaudeCode({ dataDir }), picker, hosts: [HOST], origins: [ORIGIN],
  find: async name => offered.filter(path => basename(path) === name),
  private: [dataDir, ...app.isPackaged ? [isMac ? resolve(process.execPath, "../../..") : dirname(process.execPath)] : []],
});

// ---- Windows
/** One per window: { win, ready, open, waiting, leaving, gone } */
const pages = new Map();
const focused = () => BrowserWindow.getFocusedWindow() ?? [...pages.values()].at(-1)?.win ?? null;
const over = () => { const win = focused(); return win ? [win] : []; };
const isWebLink = url => { try { return ["https:", "http:", "mailto:"].includes(new URL(url).protocol); } catch { return false; } };

function place() {
  const saved = settings.window, size = { width: 1360, height: 900 };
  if (!saved || ![saved.x, saved.y, saved.width, saved.height].every(Number.isInteger)) return size;
  const { workArea } = screen.getDisplayMatching(saved);
  // A window from a screen that is gone comes back to one that is here.
  const seen = Math.min(saved.x + saved.width, workArea.x + workArea.width) - Math.max(saved.x, workArea.x) > 120
    && saved.y >= workArea.y - 8 && saved.y < workArea.y + workArea.height - 60;
  if (!seen) return size;
  const step = pages.size * 26; // Further windows do not hide the first.
  return { x: saved.x + step, y: saved.y + step, width: Math.min(saved.width, workArea.width), height: Math.min(saved.height, workArea.height) };
}
function createWindow(id = null) {
  const win = new BrowserWindow({
    ...place(), minWidth: 420, minHeight: 420, show: false, title: NAME, backgroundColor: "#f5f7f2",
    ...isMac ? {} : { icon: join(here, "icons/icon.png"), autoHideMenuBar: true },
    webPreferences: { preload: join(here, "preload.cjs"), sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false,
      spellcheck: isMac, devTools: !app.isPackaged, disableDialogs: true, navigateOnDragDrop: false },
  });
  const contents = win.webContents, key = contents.id; // Unavailable once the window is gone.
  const page = { win, ready: false, open: null, waiting: id ? [id] : [], leaving: null, gone: false };
  pages.set(key, page);
  if (settings.window?.maximized) win.maximize();
  win.once("ready-to-show", () => trial ? win.showInactive() : win.show());
  win.on("close", event => {
    if (settings.window || !trial) void keepSettings({ window: { ...win.getNormalBounds(), maximized: win.isMaximized() } }).catch(() => {});
    if (page.gone || !page.ready) return;
    event.preventDefault(); // Marks first; the window closes itself after that.
    void leave(page).then(() => { page.gone = true; if (!win.isDestroyed()) win.close(); });
  });
  win.on("closed", () => { pages.delete(key); if (quitting && !pages.size) app.quit(); });
  contents.on("render-process-gone", (_event, { reason }) => {
    page.ready = false;
    page.leaving?.done();
    if (reason === "clean-exit" || win.isDestroyed()) return;
    const again = page.open ? [page.open] : [];
    void dialog.showMessageBox(win, { type: "warning", message: "This window stopped working.", detail: "Your marks were saved as you made them. Margin can open the PDF again.", buttons: ["Open again", "Close window"], defaultId: 0, cancelId: 1 })
      .then(({ response }) => { if (win.isDestroyed()) return; if (response) win.destroy(); else { page.waiting = again; page.open = null; void contents.loadURL(HOME); } });
  });
  contents.on("context-menu", (_event, { isEditable, editFlags, selectionText, misspelledWord, dictionarySuggestions }) => {
    const items = [
      ...misspelledWord ? [...dictionarySuggestions.slice(0, 5).map(word => ({ label: word, click: () => contents.replaceMisspelling(word) })), { type: "separator" }] : [],
      ...isEditable ? [{ role: "cut", enabled: editFlags.canCut }] : [],
      ...isEditable || selectionText.trim() ? [{ role: "copy", enabled: editFlags.canCopy }] : [],
      ...isEditable ? [{ role: "paste", enabled: editFlags.canPaste }, { role: "selectAll" }] : [],
    ];
    if (items.length) Menu.buildFromTemplate(items).popup({ window: win });
  });
  void contents.loadURL(HOME);
  return page;
}
/** Every page, also ones this file did not make: stay on margin://app/, open links outside. */
app.on("web-contents-created", (_event, contents) => {
  const stay = event => { if (event.url !== HOME && !(event.url.startsWith(`${HOME}demo.html`) && !event.isMainFrame)) event.preventDefault(); };
  contents.on("will-frame-navigate", stay);
  contents.on("will-redirect", stay);
  contents.on("will-attach-webview", event => event.preventDefault());
  contents.setWebRTCIPHandlingPolicy("disable_non_proxied_udp"); // Demos have no network, by any route.
  contents.setWindowOpenHandler(({ url }) => {
    if (url === HOME) createWindow(); // The logo, opened in a new window.
    else if (isWebLink(url)) void shell.openExternal(url).catch(() => {});
    return { action: "deny" };
  });
});
/** Lets the page write its marks down. A page that hangs does not hold the window forever. */
function leave(page) {
  if (page.leaving) return page.leaving.promise;
  const { promise, resolve: done } = Promise.withResolvers();
  const giveUp = after => setTimeout(done, after);
  page.leaving = { promise, done, timer: giveUp(5000), kept: () => { clearTimeout(page.leaving.timer); page.leaving.timer = giveUp(120e3); } };
  if (page.ready && !page.win.webContents.isDestroyed()) page.win.webContents.send("margin:leave"); else done();
  return promise.then(async () => { clearTimeout(page.leaving?.timer); page.leaving = null; await library.settled(); });
}

// ---- Opening PDFs from the Finder, Explorer or a command line
const show = page => { if (trial) return; if (page.win.isMinimized()) page.win.restore(); page.win.show(); page.win.focus(); };
async function openPath(path) {
  let file;
  try { file = await library.add(path); if (!file.etag) throw Error("The file was not found"); }
  catch (error) { void dialog.showMessageBox(...over(), { type: "warning", message: `${basename(path)} could not be opened.`, detail: `${error.message}.` }); return; }
  const all = [...pages.values()].filter(p => !p.gone && !p.leaving), first = focused();
  const page = all.find(p => p.open === file.id || p.waiting.includes(file.id))
    ?? all.sort((a, b) => (b.win === first) - (a.win === first)).find(p => p.open === null && !p.waiting.length);
  if (!page) { createWindow(file.id); return; }
  if (page.open !== file.id && !page.waiting.includes(file.id)) {
    if (page.ready) { page.open = file.id; page.win.webContents.send("margin:open", file.id); } else page.waiting.push(file.id);
  }
  show(page);
}
/** PDFs named on a command line. Linux may pass file:// addresses. */
function pathsIn(args, folder) {
  return args.filter(arg => !arg.startsWith("-") && /\.pdf$/i.test(arg)).map(arg => {
    try { return /^file:\/\//i.test(arg) ? fileURLToPath(arg) : isAbsolute(arg) ? arg : resolve(folder, arg); } catch { return ""; }
  }).filter(path => path && existsSync(path));
}
const early = []; // Asked for before the app was ready.
let started = false, quitting = false;
app.on("open-file", (event, path) => { event.preventDefault(); if (started) void openPath(path); else early.push(path); });

// ---- What pages may ask (preload.cjs)
function handle(channel, action) {
  ipcMain.handle(channel, (event, value) => {
    const page = pages.get(event.sender.id), frame = event.senderFrame;
    if (!page || !frame || frame !== event.sender.mainFrame || !frame.url.startsWith(HOME)) throw Error("Refused");
    return action(page, value);
  });
}
handle("margin:hello", page => {
  page.ready = true;
  page.open = null;
  const [id] = page.waiting.splice(0);
  if (id) { page.open = id; setImmediate(() => page.win.webContents.send("margin:open", id)); }
  return { version: app.getVersion(), platform: process.platform, updates: updates.state };
});
handle("margin:report", (page, open) => { page.open = typeof open === "string" ? open.slice(0, 64) : null; });
handle("margin:offer", (_page, path) => {
  if (typeof path !== "string" || !isAbsolute(path)) return;
  offered.unshift(path);
  offered.length = Math.min(offered.length, 20);
});
handle("margin:left", (page, stage) => { if (stage === "kept") page.leaving?.kept(); else page.leaving?.done(); });
handle("margin:update", (_page, action) => updateAction(action));
handle("margin:notes", () => updates.notes());
handle("margin:uninstall", () => uninstall());

// ---- New versions
let updates = null, replacer = null;
/** Why an update did not go as it should, kept in Margin's folder: the last 100 lines.
 *  Written at once, because Margin may be quitting. */
function note(text) {
  console.error(text);
  if (removing) return;
  const file = join(dataDir, "updates.log");
  try {
    const before = existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).slice(-99) : [];
    writeFileSync(file, [...before, `${new Date().toISOString()} ${app.getVersion()} ${String(text).slice(0, 500)}`, ""].join("\n"), { mode: 0o600 });
  } catch { /* Only a help for finding faults. */ }
}
async function prepareUpdates() {
  const tell = state => { for (const { win, ready } of pages.values()) if (ready && !win.isDestroyed()) win.webContents.send("margin:updates", state); };
  // The Debian package is installed by hand; see updates.mjs.
  const own = app.isPackaged && (isWindows || Boolean(process.env.APPIMAGE)), folder = join(dataDir, "updates");
  if (isMac && app.isPackaged) replacer = await createReplacer({ program: process.execPath, id: ID, folder }).catch(error => { note(`Looking at the installed app: ${error.message}`); return null; });
  updates = createUpdates({
    current: app.getVersion(), folder, tell, replacer, auto: settings.autoUpdate !== false, keepAuto: on => keepSettings({ autoUpdate: on }),
    ending: isMac ? "-mac.dmg" : isWindows ? "-windows.exe" : "-linux.deb",
    note,
    updater: own ? (await import("electron-updater")).default.autoUpdater : null,
  });
}
async function updateAction(action) {
  if (action === "check") return updates.check();
  if (action === "auto:on" || action === "auto:off") return updates.setAuto(action === "auto:on");
  if (action === "notes") return void shell.openExternal(`https://github.com/${REPOSITORY}/releases/latest`);
  if (action === "download") return updates.byHand ? updateAction("notes") : updates.download();
  if (action !== "install" || updates.state.phase !== "ready") return;
  const version = cleanVersion(updates.state.latest);
  const { response } = await dialog.showMessageBox(...over(), {
    type: "info", buttons: [updates.state.own ? "Restart Margin" : "Close Margin and install", "Later"], defaultId: 0, cancelId: 1, message: `Margin ${version} is ready.`,
    detail: updates.state.own ? "Your marks are saved first, and your PDFs open again. If you choose Later, the new version is there the next time you open Margin." : isMac ? "Your marks are saved first. Then drag the new Margin onto Applications and choose Replace. Your settings stay." : "Your marks are saved first. Then your system’s installer opens the new version. Your settings stay.",
  });
  if (response) return;
  const reopen = [...pages.values()].map(p => p.open).filter(Boolean);
  await Promise.all([...pages.values()].map(leave));
  if (replacer && updates.state.own) {
    try { replacer.swap(); }
    catch (error) {
      await updates.handOver(error.message);
      const here = updates.state.phase === "ready";
      const { response: later } = await dialog.showMessageBox(...over(), { type: "warning", message: "macOS did not let Margin replace itself.", buttons: here ? ["Close Margin and show it", "Later"] : ["OK"], defaultId: 0, cancelId: here ? 1 : 0,
        detail: here ? `Margin ${version} is already downloaded. Drag it onto the folder beside it and choose Replace.\n\nTo let Margin do this itself next time, allow it in System Settings → Privacy & Security → App Management.` : "Nothing has changed. You can download the new version in Settings → Updates." });
      if (!here || later) return;
    }
  }
  if (updates.state.own) await keepSettings({ reopen }).catch(() => {});
  if (!updates.state.own) {
    const problem = await shell.openPath(updates.file);
    if (problem) { void dialog.showMessageBox(...over(), { type: "warning", message: "The new version could not be opened.", detail: problem }); return; }
  }
  for (const page of pages.values()) page.gone = true;
  if (updates.state.own && !replacer) return (await import("electron-updater")).default.autoUpdater.quitAndInstall(true, true);
  if (updates.state.own) { replacer.finish({ reopen: true }); replacer = null; }
  app.quit();
}
/** A new version that is ready takes the old one's place when Margin quits, as on Windows. */
function replaceOnQuit() {
  if (!replacer || removing || updates.state.phase !== "ready" || !updates.state.own) return;
  try { replacer.swap(); } catch (error) { note(`Replacing while quitting: ${error.message}`); return; } // The old version stays; it will try again.
  replacer.finish({ reopen: false });
}

// ---- Removing Margin
async function uninstall() {
  if (removing) return;
  removing = true;
  try {
    await Promise.all([...pages.values()].filter(p => p.ready).map(leave));
    const only = await library.onlyHere(), plan = await planRemoval({ id: ID, name: NAME, packageName: PACKAGE, program: process.execPath, dataDir, packaged: app.isPackaged });
    const names = only.slice(0, 8).map(name => `  • ${name}`).join("\n") + (only.length > 8 ? `\n  • and ${only.length - 8} more` : "");
    const { response } = await dialog.showMessageBox(...over(), {
      type: "warning", buttons: ["Cancel", only.length ? "Uninstall anyway" : "Uninstall Margin"], defaultId: 0, cancelId: 0, noLink: true,
      message: "Uninstall Margin from this computer?",
      detail: [
        "Your PDFs are not touched. They stay where they are, with the marks saved in them.",
        "This deletes the app and everything it kept for itself: settings, shortcuts, reading places, the ChatGPT sign-in, and its safety copies of PDFs as they were before you marked them.",
        only.length ? `These PDFs have marks that Margin could not put into the file, so they exist only in Margin and would be lost. To keep them, cancel, open each PDF and choose Save or Export notes:\n${names}` : "",
        plan.note,
      ].filter(Boolean).join("\n\n"),
    });
    if (response !== 1) { removing = false; return; }
    await chatgpt.forget().catch(() => {});
    await claude.stop().catch(() => {});
    startRemoval(plan, { key: protection ? APP_KEY : "" }); // Tests must not touch the reader's own key.
    quitting = true;
    for (const { win } of pages.values()) win.destroy();
    app.exit(0); // At once: nothing may be written to the folders from here on.
  } catch (error) {
    removing = false;
    void dialog.showMessageBox(...over(), { type: "warning", message: "Margin could not be uninstalled.", detail: `${error.message}. Nothing was removed.` });
  }
}

// ---- Menus
function command(name) {
  const page = [...pages.values()].find(p => p.win === focused());
  if (page?.ready) page.win.webContents.send("margin:command", name);
}
async function openFromMenu() {
  const path = await picker.open();
  if (path) await openPath(path);
}
function buildMenu() {
  const about = { label: `About ${NAME}`, click: () => app.showAboutPanel() }, line = { type: "separator" };
  const updating = { label: "Check for Updates…", click: () => { if (!pages.size) createWindow(); command("about"); void updates.check(); } };
  const settingsItem = { label: "Settings…", accelerator: "CmdOrCtrl+,", click: () => command("settings") };
  const removal = { label: `Uninstall ${NAME}…`, click: () => void uninstall() };
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...isMac ? [{ label: NAME, submenu: [about, updating, line, settingsItem, line, { role: "services" }, line, { role: "hide" }, { role: "hideOthers" }, { role: "unhide" }, line, removal, line, { role: "quit" }] }] : [],
    { label: "File", submenu: [
      { label: "New Window", accelerator: "CmdOrCtrl+N", click: () => { createWindow(); } },
      { label: "Open…", accelerator: "CmdOrCtrl+O", click: () => void openFromMenu() }, line,
      { label: "Save Marks into the PDF", click: () => command("save") }, { label: "Export Notes…", click: () => command("exportNotes") }, line, ...isMac ? [] : [settingsItem, line],
      { role: "close", label: "Close Window" }, ...isMac ? [] : [{ role: "quit" }],
    ] },
    { label: "Edit", submenu: [
      { label: "Undo", accelerator: "CmdOrCtrl+Z", click: () => command("undo") },
      { label: "Redo", accelerator: isWindows ? "Ctrl+Y" : "Shift+CmdOrCtrl+Z", click: () => command("redo") }, line,
      { role: "cut" }, { role: "copy" }, { role: "paste" }, { role: "selectAll" }, line, { label: "Find in the PDF", click: () => command("search") },
    ] },
    { label: "View", submenu: [{ role: "resetZoom", label: "Usual Size of Controls" }, { role: "zoomIn", label: "Larger Controls" }, { role: "zoomOut", label: "Smaller Controls" }, line, { role: "togglefullscreen" }, ...app.isPackaged ? [] : [{ role: "toggleDevTools" }]] },
    { role: "windowMenu" },
    { role: "help", submenu: [{ label: "Shortcuts", click: () => command("help") }, { label: "Margin on GitHub", click: () => void shell.openExternal(`https://github.com/${REPOSITORY}`) }, ...isMac ? [] : [line, updating, removal, about]] },
  ]));
  app.setAboutPanelOptions({ applicationName: NAME, applicationVersion: app.getVersion(), version: "", copyright: "Copyright © 2026 vandit2209. Free software under the GNU AGPL v3, without warranty. PDFs stay on this computer.", website: `https://github.com/${REPOSITORY}`, iconPath: join(here, "icons/icon.png") });
}

/** Opened from Downloads or the disk image, a Mac app cannot be replaced or found again easily. */
async function offerToMove() {
  if (!isMac || !app.isPackaged || app.isInApplicationsFolder() || settings.askedToMove) return false;
  const { response } = await dialog.showMessageBox({ type: "question", buttons: ["Move to Applications", "Not now"], defaultId: 0, cancelId: 1, message: "Move Margin to your Applications folder?", detail: "It is easier to find there, and new versions can replace it." });
  await keepSettings({ askedToMove: true });
  if (response) return false;
  try { return app.moveToApplicationsFolder(); } // Restarts from there.
  catch { void dialog.showMessageBox({ type: "info", message: "Margin could not be moved.", detail: "Drag it onto your Applications folder yourself." }); return false; }
}

// ---- Start
if (!app.requestSingleInstanceLock()) app.exit(0);
app.on("second-instance", (_event, args, folder) => {
  const paths = pathsIn(args.slice(1), folder);
  if (!started) early.push(...paths); // Still starting; it will open them.
  else if (paths.length) for (const path of paths) void openPath(path);
  else { const page = [...pages.values()].find(p => p.win === focused()); if (page) show(page); else createWindow(); }
});
app.on("before-quit", () => { quitting = true; });
app.on("window-all-closed", () => { if (!isMac) app.quit(); });
app.on("activate", () => { if (started && !pages.size) createWindow(); });
app.on("will-quit", () => { chatgpt.cancel(); replaceOnQuit(); });

void app.whenReady().then(async () => {
  settings = await readFile(settingsFile, "utf8").then(JSON.parse).then(s => s && typeof s === "object" ? s : {}).catch(() => ({}));
  const own = session.defaultSession;
  const mayDo = permission => ["fullscreen", "clipboard-sanitized-write"].includes(permission);
  own.setPermissionRequestHandler((_contents, permission, done) => done(mayDo(permission)));
  own.setPermissionCheckHandler((_contents, permission) => mayDo(permission));
  own.setDevicePermissionHandler(() => false);
  own.webRequest.onBeforeRequest((details, done) => done({ cancel: !mayRequest(details) }));
  if (!isMac) own.setSpellCheckerEnabled(false); // Its word lists would be downloaded from Google.
  own.on("will-download", (event, item) => { if (!/^(blob:margin:\/\/app\/|data:)/.test(item.getURL())) event.preventDefault(); });
  protocol.handle("margin", createBridge({ root, library }));
  await prepareUpdates();
  buildMenu();
  if (await offerToMove()) return;
  started = true;
  void library.sweep().catch(() => {});
  void claude.start();
  void updates.tidy().catch(() => {});
  const paths = [...early.splice(0), ...pathsIn(process.argv.slice(app.isPackaged ? 1 : 2), process.cwd())];
  const again = Array.isArray(settings.reopen) ? settings.reopen.filter(id => typeof id === "string").slice(0, 12) : [];
  if (settings.reopen) void keepSettings({ reopen: undefined }).catch(() => {});
  for (const id of again) createWindow(id); // Open before Margin restarted into a new version.
  if (paths.length) for (const path of paths) await openPath(path); else if (!again.length) createWindow();
  if (app.isPackaged) {
    const look = () => { if (updates.state.auto) void updates.check({ quiet: true }); };
    setTimeout(look, 8000);
    setInterval(look, 12 * 3600e3).unref();
  }
});
