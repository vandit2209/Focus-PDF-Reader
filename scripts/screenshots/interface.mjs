/** What the screenshots show, as one fingerprint. tests/guides.test.mjs compares it with the one kept
 * beside the pictures, so a changed interface cannot be released with pictures of the old one. */
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
const from = path => new URL(`../../${path}`, import.meta.url);
const DRAWN = ["index.html", "styles.css", "book-layout.css", "ask-panel.js", "assistant.js", "study-panel.js", "settings.js", "shortcuts.js", "recent-files.js", "rich-text.js", "marker-layout.js", "claude.js", "whats-new.md"];

export const RECORD = from("docs/screenshots/interface.json");
export async function fingerprint() {
  const hash = createHash("sha256"), own = (await readdir(from("scripts/screenshots"))).sort();
  for (const path of [...DRAWN.map(name => `dist/${name}`), ...own.map(name => `scripts/screenshots/${name}`)]) {
    const text = (await readFile(from(path), "utf8")).replace(/\r\n/g, "\n");
    hash.update(path).update(text.replace(/(class="app-version"[^>]*>)[^<]*/g, "$1")); // The pictures leave the version out.
  }
  return hash.digest("hex");
}
