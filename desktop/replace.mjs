/** Lets the Mac app put a new version in its own place, without a paid Apple signature
 *  (which the usual updaters need). The downloaded disk image was already compared with the
 *  fingerprint GitHub publishes. `prepare` copies the app out of it and checks that copy,
 *  `assemble` checks one built from pieces (pieces.mjs);
 *  `swap` is two renames, so there is always a whole app; `finish` waits for this one to
 *  quit, deletes what is left over and opens the new one. */
import { execFile, spawn } from "node:child_process";
import { renameSync } from "node:fs";
import { mkdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";
import { files } from "./pieces.mjs";
import { macApp } from "./uninstall.mjs";

const run = (program, ...args) => promisify(execFile)(program, args, { timeout: 5 * 60e3 });
const unsafe = message => Object.assign(Error(message), { unsafe: true });

/** Runs after Margin has quit. Paths are arguments, never code. */
const FINISH = `
pid="$1"; app="$2"; folder="$3"; reopen="$4"
n=0; while kill -0 "$pid" 2>/dev/null && [ "$n" -lt 600 ]; do sleep 0.1; n=$((n+1)); done
kill -0 "$pid" 2>/dev/null && exit 1
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$app" >/dev/null 2>&1
if [ "$reopen" = yes ]; then n=0; until /usr/bin/open "$app" || [ "$n" -ge 10 ]; do sleep 0.5; n=$((n+1)); done; fi
rm -rf -- "$folder/previous" "$folder/next" "$folder"/*.dmg
`;

/** @returns null when this copy cannot be replaced: run from a disk image or a fresh download,
 *  owned by someone else, or on another disk than Margin's folder. */
export async function createReplacer({ program, id, folder }) {
  const { app } = await macApp(program, id);
  if (!app) return null;
  const disk = path => stat(path).then(s => s.dev, () => null);
  if (await disk(dirname(app)) !== await disk(dirname(folder))) return null;
  // Not named .app, or macOS might offer these copies for opening PDFs.
  const next = join(folder, "next"), previous = join(folder, "previous"), image = join(folder, "image");
  let prepared = false;
  async function clear() {
    prepared = false;
    await Promise.all([next, previous].map(path => files.rm(path, { recursive: true, force: true })));
  }
  async function verify(version) {
    const info = await readFile(join(next, "Contents/Info.plist"), "utf8").catch(() => "");
    const value = key => new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`).exec(info)?.[1];
    if (value("CFBundleIdentifier") !== id || value("CFBundleShortVersionString") !== version) throw unsafe("Not the expected app");
    await run("/usr/bin/codesign", "--verify", "--deep", "--strict", next).catch(() => { throw unsafe("The app is damaged"); });
    prepared = true;
  }
  return {
    /** Lets `build(app, next)` make the new app out of the installed one, then checks it. */
    async assemble(build, version) {
      await clear();
      try { await build(app, next); await verify(version); }
      catch (error) { await files.rm(next, { recursive: true, force: true }); throw error; }
    },
    /** Unpacks and checks the new app, ready to be swapped in. */
    async prepare(file, version) {
      await clear();
      await mkdir(image, { recursive: true, mode: 0o700 });
      for (let wait = 1000; ; wait *= 2) try { // A busy Mac may refuse at first.
        await run("/usr/bin/hdiutil", "attach", "-nobrowse", "-readonly", "-noautoopen", "-mountpoint", image, file);
        break;
      } catch (error) {
        if (wait > 4000 || !/temporarily unavailable|busy/i.test(error.stderr)) throw error;
        await new Promise(done => setTimeout(done, wait));
      }
      // Without the Finder's extras, which would not match the signature.
      try { await run("/usr/bin/ditto", "--noextattr", "--norsrc", join(image, basename(app)), next); }
      finally {
        await run("/usr/bin/hdiutil", "detach", "-force", image).catch(() => {});
      }
      await verify(version);
    },
    /** At once, so it can also happen while quitting. Throws with the old app still in place. */
    swap() {
      if (!prepared) throw Error("Nothing is prepared");
      renameSync(app, previous);
      try { renameSync(next, app); }
      catch (error) { renameSync(previous, app); throw error; }
      prepared = false;
    },
    /** Puts the checked new app where the reader can drag it from, beside a link to the folder
     *  the old one is in, as on a disk image. @returns that folder */
    async present(version) {
      if (!prepared) throw Error("Nothing is prepared");
      const place = join(folder, `Margin ${version}`);
      await files.rm(place, { recursive: true, force: true });
      await mkdir(place, { recursive: true, mode: 0o700 });
      await files.symlink(dirname(app), join(place, basename(dirname(app))));
      await files.rename(next, join(place, basename(app)));
      prepared = false;
      return place;
    },
    /** Margin must quit right after. */
    finish({ reopen, pid = process.pid }) {
      spawn("/bin/sh", ["-c", FINISH, "margin-update", String(pid), app, folder, reopen ? "yes" : "no"],
        { detached: true, stdio: "ignore", cwd: "/", env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", HOME: homedir() } }).unref();
    },
  };
}
