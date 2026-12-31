import { defineConfig } from "@playwright/test";
import { existsSync } from "node:fs";
const chrome = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome"].find(path => existsSync(path));
const linux = process.platform === "linux";
const onMac = /(app|update)\.spec|@mac/;
// GitHub's Linux machines have no graphics card. Chrome would imitate one for everything, which
// takes most of the processor; here it does so only for the page curl, which needs it.
const drawing = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--disable-gpu-compositing", "--disable-accelerated-2d-canvas"];
export default defineConfig({
  testDir: "./tests",
  testMatch: "**/*.spec.mjs",
  // The app itself, and how smoothly pages turn, are tested on a Mac; see .github/workflows/app.yml.
  grepInvert: linux ? onMac : undefined,
  // Each test has its own page, folder and server, so several run side by side.
  fullyParallel: true,
  workers: 3,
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
    launchOptions: { ...chrome ? { executablePath: chrome } : {}, args: linux ? drawing : [] },
  },
});
