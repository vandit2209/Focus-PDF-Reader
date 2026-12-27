/** Removes Margin and everything it stored. PDFs are never part of the list: only the app
 *  itself and folders the system or Margin created under Margin's own names. */
import { spawn } from "node:child_process";
import { access, constants, readdir, readFile, realpath, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, normalize, sep } from "node:path";

const matching = async (folder, test) => (await readdir(folder).catch(() => [])).filter(test).map(name => join(folder, name));

/** What macOS keeps for an app, by its identifier. */
async function macLeftovers({ id, name, home, temporary }) {
  const library = join(home, "Library"), own = file => file === id || file.startsWith(`${id}.`);
  const reports = [];
  // Crash reports are named after the app, so check that they are about this one.
  for (const path of await matching(join(library, "Logs/DiagnosticReports"), file => file.startsWith(name) && file.endsWith(".ips")))
    if ((await readFile(path, "utf8").catch(() => "")).includes(`"${id}`)) reports.push(path);
  return [
    ...await matching(join(library, "Preferences"), own), ...await matching(join(library, "Preferences/ByHost"), own),
    ...await matching(join(library, "Caches"), own), ...await matching(join(library, "HTTPStorages"), own),
    // Named outright, because macOS may not let an app look around in these folders. The last
    // ones are the system's list of PDFs opened with Margin; the PDFs themselves are elsewhere.
    ...[`Preferences/${id}.plist`, `Caches/${id}`, `HTTPStorages/${id}`, `WebKit/${id}`, ...["sfl2", "sfl3", "sfl4", "sfl5"].map(kind => `Application Support/com.apple.sharedfilelist/com.apple.LSSharedFileList.ApplicationRecentDocuments/${id}.${kind}`)].map(path => join(library, path)),
    ...await matching(join(library, "WebKit"), own), join(library, "Saved Application State", `${id}.savedState`),
    ...await matching(join(library, "Application Support/CrashReporter"), file => file.startsWith(`${name}_`) && file.endsWith(".plist")),
    ...reports,
    // Each user also has private cache and temporary folders: …/C and …/T.
    ...await matching(join(dirname(temporary), "C"), own), ...await matching(temporary, file => own(file) || file.startsWith(`.${id}.`)),
  ];
}
/** The .app this program runs from, when it can be deleted from there. */
export async function macApp(program, id) {
  const path = /^(\/.+\.app)\/Contents\/MacOS\/[^/]+$/.exec(program)?.[1];
  if (!path) return { app: null };
  const info = await readFile(join(path, "Contents/Info.plist"), "utf8").catch(() => "");
  if (!info.includes(`<string>${id}</string>`)) return { app: null };
  // Run from the disk image, or from the hidden copy macOS makes of a fresh download.
  if (path.startsWith("/Volumes/") || path.includes("/AppTranslocation/")) return { app: null, elsewhere: true };
  const allowed = await Promise.all([path, dirname(path)].map(p => access(p, constants.W_OK))).then(() => true, () => false);
  return allowed ? { app: path } : { app: null, locked: path };
}

/** Everything to delete, and how the program itself goes.
 *  @returns {{ paths: string[], app: string|null, how: string, note: string }} */
export async function planRemoval({ id, name, packageName, program, dataDir, packaged, platform = process.platform, home = homedir(), temporary = tmpdir(), env = process.env }) {
  const plan = { paths: [dataDir], app: null, how: "none", note: "", id };
  if (platform === "darwin") {
    plan.paths.push(...await macLeftovers({ id, name, home, temporary: await realpath(temporary).catch(() => temporary) }));
    if (packaged) {
      const { app, elsewhere, locked } = await macApp(program, id);
      if (app) Object.assign(plan, { app, how: "delete" });
      else if (elsewhere) plan.note = "Margin is running from its disk image or download, so there is no installed app to remove. Eject the image or delete the download afterwards.";
      else if (locked) plan.note = `Your account may not delete ${locked}. Everything else will be removed; ask an administrator to move the app to the Trash.`;
    }
  } else if (platform === "win32") {
    if (packaged) Object.assign(plan, { app: join(dirname(program), `Uninstall ${name}.exe`), how: "uninstaller" });
    if (env.LOCALAPPDATA) plan.paths.push(join(env.LOCALAPPDATA, `${packageName}-updater`));
  } else {
    plan.paths.push(join(env.XDG_CACHE_HOME || join(home, ".cache"), `${packageName}-updater`));
    // Another AppImage that started Margin leaves its own APPIMAGE behind, so check it is ours.
    const mounted = env.APPDIR && isAbsolute(env.APPDIR) && program.startsWith(normalize(env.APPDIR + sep));
    if (packaged && mounted && isAbsolute(env.APPIMAGE || "")) Object.assign(plan, { app: env.APPIMAGE, how: "delete" });
    else if (packaged) Object.assign(plan, { app: packageName, how: "package" });
  }
  plan.paths = [...new Set(plan.paths.map(normalize))].filter(path => isOwn(path, { id, name, packageName, dataDir }));
  return plan;
}
/** A last check on every path: absolute, deep enough, and named after Margin. */
export function isOwn(path, { id, name, packageName, dataDir }) {
  if (typeof path !== "string" || !isAbsolute(path) || path.split(/[\\/]/).filter(Boolean).length < 3 || path.includes("\0")) return false;
  if (path === normalize(dataDir)) return basename(path).startsWith(name);
  const file = basename(path);
  return file.startsWith(id) || file.startsWith(`.${id}.`) || file === `${packageName}-updater` || file.startsWith(`${name}_`) && file.endsWith(".plist") || file.startsWith(name) && file.endsWith(".ips")
    || path.startsWith(normalize(dataDir) + sep);
}

/** Runs after Margin has quit: waits for it, then deletes. Paths are arguments, never code. */
const FINISH = `
pid="$1"; id="$2"; how="$3"; app="$4"; key="$5"; shift 5
n=0; while kill -0 "$pid" 2>/dev/null && [ "$n" -lt 300 ]; do sleep 0.2; n=$((n+1)); done
kill -0 "$pid" 2>/dev/null && exit 1
sleep 1
[ "$(uname)" = Darwin ] && defaults delete "$id" >/dev/null 2>&1
# The key that protected the ChatGPT sign-in; Electron names it after the app.
[ "$(uname)" = Darwin ] && [ -n "$key" ] && security delete-generic-password -s "$key Safe Storage" -a "$key Key" >/dev/null 2>&1
case "$how" in
  delete) [ "$(uname)" = Darwin ] && /System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -u "$app" >/dev/null 2>&1; rm -rf -- "$app" ;;
  package) pkexec sh -c 'dpkg --purge "$1" || rpm -e "$1"' sh "$app" ;;
esac
for round in 1 2; do for path in "$@"; do rm -rf -- "$path"; done; sleep 1; done
`;
/** Starts the clean-up; Margin must quit right after.
 *  @param key the app name under which macOS keeps a Keychain key, if this copy uses one */
export function startRemoval(plan, { pid = process.pid, key = "" } = {}) {
  const options = { detached: true, stdio: "ignore", cwd: process.platform === "win32" ? tmpdir() : "/", windowsHide: true };
  // The Windows uninstaller also removes Margin's folders (desktop/installer.nsh).
  if (plan.how === "uninstaller") return spawn(plan.app, ["/S"], options).unref();
  if (process.platform === "win32") return void Promise.all(plan.paths.map(path => rm(path, { recursive: true, force: true }).catch(() => {})));
  // The clean environment keeps this helper independent of the app it deletes.
  return spawn("/bin/sh", ["-c", FINISH, "margin-uninstall", String(pid), plan.id, plan.how, plan.app || "", key, ...plan.paths],
    { ...options, env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", HOME: homedir(), DISPLAY: process.env.DISPLAY || "", WAYLAND_DISPLAY: process.env.WAYLAND_DISPLAY || "", XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR || "", XAUTHORITY: process.env.XAUTHORITY || "", DBUS_SESSION_BUS_ADDRESS: process.env.DBUS_SESSION_BUS_ADDRESS || "" } }).unref();
}
