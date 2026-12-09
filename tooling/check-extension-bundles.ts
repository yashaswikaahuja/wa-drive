/**
 * Fails when a committed extension bundle does not match its package sources.
 *
 * The extension loads generated *-bundle.js files, not packages/cc-* sources. A source change
 * merged without rebuilding never ships (the Vuetify / jQuery UI select work of #352-#357 sat
 * unbundled for a month). This rebuilds every bundle and compares it with the committed file.
 *
 * Usage: node --experimental-strip-types tooling/check-extension-bundles.ts
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const BUNDLES: Array<[script: string, out: string]> = [
  ['build-shared-bundle.ts', 'apps/extension/shared-bundle.js'],
  ['build-extractor-bundle.ts', 'apps/extension/autofill/extractor-bundle.js'],
  ['build-mapper-bundle.ts', 'apps/extension/autofill/mapper-bundle.js'],
  ['build-plugins-bundle.ts', 'apps/extension/autofill/plugins-bundle.js'],
  ['build-drivers-bundle.ts', 'apps/extension/drivers-bundle.js'],
  ['build-executor-bundle.ts', 'apps/extension/autofill/executor-bundle.js'],
  ['build-orchestrator-bundle.ts', 'apps/extension/application/orchestrator-bundle.js'],
  ['build-wss-bundle.ts', 'apps/extension/sw/wss-bundle.js'],
  ['build-bg-bundle.ts', 'apps/extension/sw/bg-bundle.js'],
];

// Line endings differ between Windows checkouts and CI; compare content only.
const norm = (s: string) => s.replace(/\r\n/g, '\n');
const committed = (path: string) => norm(execFileSync('git', ['show', `HEAD:${path}`], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }));

const stale: string[] = [];
for (const [script, out] of BUNDLES) {
  execFileSync(process.execPath, ['--experimental-strip-types', join('apps/extension/scripts', script)], { cwd: root, stdio: 'ignore' });
  const built = norm(readFileSync(join(root, out), 'utf8'));
  if (built !== committed(out)) stale.push(`${out} (rebuild with apps/extension/scripts/${script})`);
}

if (stale.length) {
  console.error('Extension bundles are out of date with their sources:');
  for (const s of stale) console.error('  - ' + s);
  console.error('Rebuild them and commit the result in the same pull request.');
  process.exit(1);
}
console.log(`All ${BUNDLES.length} extension bundles match their sources.`);
