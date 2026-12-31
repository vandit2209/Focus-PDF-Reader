import http from "node:http";
import { readFile, realpath, stat } from "node:fs/promises";
import { resolve, extname, sep } from "node:path";
const mime = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".pdf": "application/pdf",
  ".wasm": "application/wasm",
  ".json": "application/json",
  ".md": "text/markdown",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".svg": "image/svg+xml",
};
/** One of the page's own files, never anything outside `root`. Throws when there is none. */
export async function readStatic(root, pathname) {
  const path = resolve(root, "." + decodeURIComponent(pathname));
  if (path !== root && !path.startsWith(root + sep)) throw Object.assign(Error("Outside the page's folder"), { status: 403 });
  const file = (await stat(path)).isDirectory() ? resolve(path, "index.html") : path;
  // Check the resolved target too, including directory indexes reached through links.
  const [base, target] = await Promise.all([realpath(root), realpath(file)]);
  if (!target.startsWith(base + sep)) throw Object.assign(Error("Outside the page's folder"), { status: 403 });
  return { type: mime[extname(file)] || "application/octet-stream", bytes: await readFile(target) };
}
/** Static files from `root`, plus /api when a library is given. */
export function createServer({ root, library }) {
  return http.createServer(async (req, res) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Content-Security-Policy", "frame-ancestors 'self'");
    try {
      const { pathname } = new URL(req.url, "http://localhost");
      if (pathname === "/api" || pathname.startsWith("/api/")) {
        if (library) await library.handle(req, res, pathname);
        else res.writeHead(404).end("Not found");
        return;
      }
      const { type, bytes } = await readStatic(root, pathname);
      res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-cache" });
      res.end(bytes);
    } catch (error) {
      if (res.headersSent) res.destroy();
      else res.writeHead(error.status || 404).end("Not found");
    }
  });
}
