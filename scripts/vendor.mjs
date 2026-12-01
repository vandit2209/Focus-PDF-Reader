import { cp, mkdir } from "node:fs/promises";
await mkdir("dist/vendor", { recursive: true });
for (const [source, target] of [
  ["build/pdf.mjs", "pdf.mjs"],
  ["build/pdf.worker.mjs", "pdf.worker.mjs"],
  ["web/pdf_viewer.css", "pdf_viewer.css"],
  ["cmaps", "cmaps"],
  ["standard_fonts", "standard_fonts"],
  ["wasm", "wasm"],
  ["LICENSE", "PDFJS-LICENSE"],
])
  await cp(`node_modules/pdfjs-dist/${source}`, `dist/vendor/${target}`, {
    recursive: true,
  });
// Writes marks into PDFs; loaded only when saving or reopening a marked file.
await cp("node_modules/pdf-lib/dist/pdf-lib.esm.min.js", "dist/vendor/pdf-lib.esm.min.js");
await cp("node_modules/pdf-lib/LICENSE.md", "dist/vendor/PDF-LIB-LICENSE.md");
