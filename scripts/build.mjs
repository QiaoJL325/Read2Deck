import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');
const pdfAssetsDir = path.join(distDir, 'pdf-assets');

fs.mkdirSync(distDir, { recursive: true });
fs.mkdirSync(pdfAssetsDir, { recursive: true });

// 1. Build MCP Server (Node ESM, uses built-in node:sqlite + external npm deps)
await esbuild.build({
  entryPoints: [path.join(rootDir, 'src', 'mcp-server.ts')],
  outfile: path.join(distDir, 'mcp-server.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  packages: 'external',
  sourcemap: false,
});

// 2. Build MCP App frontend JS (single self-contained HTML for strict CSP)
const uiBuild = await esbuild.build({
  entryPoints: [path.join(rootDir, 'src', 'ui', 'app.ts')],
  bundle: true,
  write: false,
  platform: 'browser',
  format: 'iife',
  target: 'chrome114',
  define: {
    'import.meta.url': '""',
  },
  minify: true,
});

const jsBundle = uiBuild.outputFiles[0].text;
const cssText = fs.readFileSync(path.join(rootDir, 'src', 'ui', 'styles.css'), 'utf-8');
const htmlTemplate = fs.readFileSync(path.join(rootDir, 'src', 'ui', 'index.html'), 'utf-8');

const safeJs = jsBundle.replace(/<\/script/gi, '<\\/script');
const singleFileHtml = htmlTemplate
  .replace('/*__INLINE_CSS__*/', () => cssText)
  .replace('/*__INLINE_JS__*/', () => safeJs);

const appHtmlPath = path.join(distDir, 'app.html');
fs.writeFileSync(appHtmlPath, singleFileHtml, 'utf-8');

// 3. Copy pdfjs-dist cmaps and standard_fonts so server serves them via reader_get_pdf_asset
const pdfDistDir = path.join(rootDir, 'node_modules', 'pdfjs-dist');
fs.cpSync(path.join(pdfDistDir, 'cmaps'), path.join(pdfAssetsDir, 'cmaps'), {
  recursive: true,
});
fs.cpSync(
  path.join(pdfDistDir, 'standard_fonts'),
  path.join(pdfAssetsDir, 'standard_fonts'),
  { recursive: true },
);

const htmlSizeMb = (Buffer.byteLength(singleFileHtml, 'utf-8') / (1024 * 1024)).toFixed(2);
console.log(`Built zotero-pdf-translator successfully:`);
console.log(`  - dist/mcp-server.mjs`);
console.log(`  - dist/app.html (${htmlSizeMb} MiB)`);
console.log(`  - dist/pdf-assets/{cmaps,standard_fonts}`);
