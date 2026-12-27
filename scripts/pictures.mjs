/** Downloads pictures that a ChatGPT web search found, so the page never contacts
 * other sites itself. The addresses come from the web and are not trusted: only
 * https, only public addresses, only real raster images of a sensible size. */
import https from "node:https";
import { lookup } from "node:dns";
import { BlockList, isIP } from "node:net";

const MOST = 8e6, WAIT = 8000, REDIRECTS = 3;
const reserved = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3]]) reserved.addSubnet(net, bits, "ipv4");
const publicV6 = new BlockList();
publicV6.addSubnet("2000::", 3, "ipv6");
for (const [net, bits] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16]]) reserved.addSubnet(net, bits, "ipv6");

/** False for this computer, the local network and other special ranges. */
export function isPublic(address) {
  const version = isIP(address);
  if (version === 4) return !reserved.check(address, "ipv4");
  return version === 6 && publicV6.check(address, "ipv6") && !reserved.check(address, "ipv6");
}
// Checked as part of connecting, so a name cannot change its address in between.
function publicLookup(host, options, done) {
  lookup(host, { ...options, all: true }, (error, found) => {
    if (error) return done(error);
    const good = found.filter(entry => isPublic(entry.address));
    if (!good.length) return done(Error("Not a public address"));
    options.all ? done(null, good) : done(null, good[0].address, good[0].family);
  });
}
/** The type according to the bytes; a site's own label is not relied on. */
export function pictureType(bytes) {
  const text = (from, to) => bytes.toString("latin1", from, to);
  if (text(0, 8) === "\x89PNG\r\n\x1a\n") return "image/png";
  if (text(0, 3) === "\xff\xd8\xff") return "image/jpeg";
  if (/^GIF8[79]a$/.test(text(0, 6))) return "image/gif";
  if (text(0, 4) === "RIFF" && text(8, 12) === "WEBP") return "image/webp";
  if (/^ftypavi[fs]$/.test(text(4, 12))) return "image/avif";
  return null;
}
function request(url, signal) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { signal, lookup: publicLookup, headers: { Accept: "image/avif,image/webp,image/png,image/jpeg,image/gif", "User-Agent": "Mozilla/5.0 (compatible; Margin PDF reader)" } }, res => {
      const { statusCode: status, headers } = res;
      if (status >= 300 && status < 400 && headers.location) { res.destroy(); return resolve({ next: headers.location }); }
      if (status !== 200 || Number(headers["content-length"]) > MOST) { res.destroy(); return reject(Error(`No picture (HTTP ${status})`)); }
      const chunks = [];
      let size = 0;
      res.on("data", chunk => { size += chunk.length; if (size > MOST) res.destroy(Error("Too large")); else chunks.push(chunk); });
      res.on("end", () => resolve({ bytes: Buffer.concat(chunks) }));
      res.on("error", reject);
    });
    req.on("error", reject);
  });
}
/** Resolves to { type, bytes }, or throws. */
export async function loadPicture(address, signal) {
  const limit = AbortSignal.any([AbortSignal.timeout(WAIT), ...(signal ? [signal] : [])]);
  let url = new URL(address);
  for (let hop = 0; hop <= REDIRECTS; hop++) {
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443") || (isIP(host) && !isPublic(host))) throw Error("Address not allowed");
    const { next, bytes } = await request(url, limit);
    if (next) { url = new URL(next, url); continue; }
    const type = pictureType(bytes);
    if (!type) throw Error("Not a picture");
    return { type, bytes };
  }
  throw Error("Too many redirects");
}
