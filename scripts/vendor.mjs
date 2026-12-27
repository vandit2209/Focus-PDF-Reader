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
// Formatted answers; loaded only when one is shown, and diagrams only when one is drawn.
for (const [source, target] of [
  ["marked/lib/marked.esm.js", "marked.esm.js"],
  ["dompurify/dist/purify.es.mjs", "purify.es.mjs"],
  ["@highlightjs/cdn-assets/es/highlight.min.js", "highlight.min.js"],
  ["mermaid/dist/mermaid.min.js", "mermaid.min.js"],
  ["katex/dist/katex.mjs", "katex/katex.mjs"],
  ["katex/dist/katex.min.css", "katex/katex.min.css"],
  ["marked/LICENSE", "MARKED-LICENSE"],
  ["dompurify/LICENSE", "DOMPURIFY-LICENSE"],
  ["@highlightjs/cdn-assets/LICENSE", "HIGHLIGHTJS-LICENSE"],
  ["mermaid/LICENSE", "MERMAID-LICENSE"],
  ["katex/LICENSE", "KATEX-LICENSE"],
])
  await cp(`node_modules/${source}`, `dist/vendor/${target}`);
await cp("node_modules/katex/dist/fonts", "dist/vendor/katex/fonts", { recursive: true, filter: path => !/\.(ttf|woff)$/.test(path) });
await cp("node_modules/pdf-lib/LICENSE.md", "dist/vendor/PDF-LIB-LICENSE.md");
