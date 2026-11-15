/**
 * Copy Mozilla pdf.js into apps/extension/vendor/pdfjs for side-panel PDF thumbs.
 * Source: pdfjs-dist (frontend or hoisted). Rebuild: build-extension-entries / build-all.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const extRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = path.resolve(extRoot, '..', '..');
const destDir = path.join(extRoot, 'vendor', 'pdfjs');
const names = ['pdf.min.mjs', 'pdf.worker.min.mjs'];
const candidates = [
  path.join(repoRoot, 'apps', 'frontend', 'node_modules', 'pdfjs-dist', 'build'),
  path.join(repoRoot, 'node_modules', 'pdfjs-dist', 'build'),
  path.join(extRoot, 'node_modules', 'pdfjs-dist', 'build'),
];
const srcDir = candidates.find((dir) => fs.existsSync(path.join(dir, 'pdf.min.mjs')));
const destReady = names.every((name) => fs.existsSync(path.join(destDir, name)));
if (!srcDir) {
  if (destReady) {
    console.log('pdfjs vendor already present');
    process.exit(0);
  }
  throw new Error('pdfjs-dist not found (install apps/frontend deps)');
}
fs.mkdirSync(destDir, { recursive: true });
for (const name of names) {
  fs.copyFileSync(path.join(srcDir, name), path.join(destDir, name));
}
console.log('Wrote vendor/pdfjs from', srcDir);
