import { spawn } from "node:child_process";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createLibrary, defaultDataDir } from "./library.mjs";
import { createChatGPT } from "./chatgpt.mjs";
import { createClaude } from "./claude.mjs";
import { createClaudeCode } from "./claude-code.mjs";
import { keychainProtection, LOCAL_KEY } from "./credentials.mjs";
import { createServer } from "./server.mjs";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../dist");
const port = Number(process.env.PORT || 4173), url = "http://127.0.0.1:" + port;
// MARGIN_FILES=off serves the reader alone; MARGIN_DATA moves its folder.
const dataDir = process.env.MARGIN_DATA ? resolve(process.env.MARGIN_DATA) : defaultDataDir();
const claude = createClaude({ dataDir });
const library = process.env.MARGIN_FILES === "off" ? null
  : createLibrary({ port, root, dataDir, claude, claudeCode: createClaudeCode({ dataDir }), chatgpt: createChatGPT({ dataDir, protection: keychainProtection(LOCAL_KEY) }) });
const openBrowser = () => {
  if (process.argv.includes("--open") && process.platform === "darwin") spawn("open", [url]);
};
const server = createServer({ root, library });
server.on("error", error => {
  if (error.code !== "EADDRINUSE") throw error;
  console.error(`Margin is already running at ${url}. Stop the other one first to use a newer version.`);
  openBrowser();
  process.exitCode = 1;
});
server.listen(port, "127.0.0.1", () => {
  console.log("Margin is ready at " + url);
  if (library) {
    console.log("Reading places and backups are kept in " + library.dataDir);
    void library.sweep().catch(() => {});
    void claude.start();
  }
  openBrowser();
});
