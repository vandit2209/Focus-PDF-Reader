import { defineConfig } from "@playwright/test";
import { existsSync } from "node:fs";
const chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
export default defineConfig({
  testDir: "./tests",
  testMatch: "**/*.spec.mjs",
  workers: 1,
  timeout: 60000,
  webServer: {
    // Browser-only fallback, on its own port; files.spec.mjs starts servers with file access.
    command: "PORT=4273 MARGIN_FILES=off node scripts/serve.mjs",
    url: "http://127.0.0.1:4273",
    reuseExistingServer: false,
  },
  use: {
    headless: true,
    viewport: { width: 1440, height: 1000 },
    launchOptions: existsSync(chrome) ? { executablePath: chrome } : {},
  },
});
