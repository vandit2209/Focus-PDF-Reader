/** Gives the app's own pages their files and the file library without opening a port.
 *  Pages load from margin://app/, an address only this app's windows can use; requests to
 *  it arrive here and are handed to the same code that serves the local version. */
import { PassThrough, Readable } from "node:stream";
import { readStatic } from "../scripts/server.mjs";

export const HOST = "app", ORIGIN = `margin://${HOST}`, HOME = `${ORIGIN}/`;
const HEADERS = { "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" };

/** Whether a request may go ahead (Electron's webRequest details). The app's pages may load
 *  its own files and what they made themselves, nothing else; and only Margin's page, not a
 *  frame inside it, may use the file library. The app knows who asks; pages cannot fake it. */
export function mayRequest({ url, frame }) {
  if (!url.startsWith(HOME)) return /^(data:|blob:margin:\/\/app\/|blob:null\/|devtools:)/.test(url);
  let path;
  try { path = decodeURIComponent(new URL(url).pathname); } catch { return false; }
  return !/^\/+api(\/|$)/i.test(path) || Boolean(frame) && !frame.parent && frame.origin === ORIGIN;
}

/** Runs a Node-style (req, res) handler for a web Request; resolves with its Response. */
export function answer(request, handle) {
  const url = new URL(request.url);
  const req = request.body ? Readable.fromWeb(request.body) : Readable.from([]);
  Object.assign(req, { method: request.method, url: url.pathname + url.search, headers: { ...Object.fromEntries(request.headers), host: url.host, origin: ORIGIN } }); // Checked by mayRequest.
  return new Promise((done, fail) => {
    const res = new PassThrough();
    res.headersSent = false;
    res.writeHead = (status, headers = {}) => {
      res.headersSent = true;
      // Closing the page, or its stop button, cancels this stream, which closes `res`.
      done(new Response(Readable.toWeb(res), { status, headers: { ...HEADERS, ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k, String(v)])) } }));
      return res;
    };
    res.on("error", () => {}); // The page went away; nobody is left to tell.
    res.on("close", () => { if (!res.headersSent) fail(Error("No answer")); });
    Promise.resolve(handle(req, res, url.pathname)).catch(error => { if (res.headersSent) res.destroy(); else fail(error); });
  });
}

/** @returns a handler for Electron's protocol.handle */
export function createBridge({ root, library }) {
  return async request => {
    try {
      const { host, pathname } = new URL(request.url);
      if (host !== HOST) return new Response("Not found", { status: 404 });
      if (pathname.startsWith("/api/")) return await answer(request, library.handle);
      if (request.method !== "GET" && request.method !== "HEAD") return new Response("Not allowed", { status: 405 });
      const { type, bytes } = await readStatic(root, pathname);
      return new Response(bytes, { headers: { ...HEADERS, "Content-Type": type, "Cache-Control": "no-cache" } });
    } catch { return new Response("Not found", { status: 404 }); }
  };
}
