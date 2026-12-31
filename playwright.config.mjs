import { defineConfig } from "@playwright/test";
import { existsSync } from "node:fs";
const chrome = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome"].find(path => existsSync(path));
export default defineConfig({
  testDir: "./tests",
  testMatch: "**/*.spec.mjs",
  // The app needs a screen, so its own tests run on a Mac; see .github/workflows/app.yml.
  testIgnore: process.platform === "linux" && !process.env.DISPLAY ? ["**/app.spec.mjs", "**/update.spec.mjs"] : [],
  // Each test has its own page, folder and server, so several run side by side.
  fullyParallel: true,
  workers: process.env.CI ? 3 : 4,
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
    launchOptions: chrome ? { executablePath: chrome } : {},
  },
});
