/** Packs extension/ into the file the Claude app installs: node scripts/extension.mjs */
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { crc32 } from "node:zlib";
const at = path => new URL(`../${path}`, import.meta.url);
/** A plain zip, uncompressed and undated, so the same files always give the same bytes. */
export async function packExtension() {
  const parts = [], list = [];
  let offset = 0;
  for (const [name, source] of [["manifest.json", "extension/manifest.json"], ["server/index.mjs", "extension/server/index.mjs"], ["icon.png", "dist/icon-touch.png"], ["LICENSE", "LICENSE"]]) {
    const bytes = await readFile(at(source)), title = Buffer.from(name), head = Buffer.alloc(26);
    [[20, 0], [0, 2], [0, 4], [0, 6], [0x21, 8]].forEach(([value, place]) => head.writeUInt16LE(value, place));
    head.writeUInt32LE(crc32(bytes), 10);
    head.writeUInt32LE(bytes.length, 14);
    head.writeUInt32LE(bytes.length, 18);
    head.writeUInt16LE(title.length, 22);
    const entry = Buffer.alloc(14);
    entry.writeUInt32LE(offset, 10);
    parts.push(Buffer.from("PK\x03\x04"), head, title, bytes);
    list.push(Buffer.from("PK\x01\x02\x14\x00"), head, entry, title);
    offset += 30 + title.length + bytes.length;
  }
  const directory = Buffer.concat(list), end = Buffer.alloc(22);
  end.write("PK\x05\x06", 0, "latin1");
  end.writeUInt16LE(list.length / 4, 8);
  end.writeUInt16LE(list.length / 4, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directory, end]);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await writeFile(at("dist/margin.mcpb"), await packExtension());
