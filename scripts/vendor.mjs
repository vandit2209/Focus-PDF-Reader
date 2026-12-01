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
