/**
 * Phase 0 (CYB-85) — legacy client-fill gate unit tests.
 */
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { readFileSync, existsSync } from 'fs';
import vm from 'vm';

const __dirname = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const esbuild = require('esbuild');
// IIFE CJS source lives as .ts after migration; strip types then eval with a CJS shim.
const gatePathTs = join(__dirname, '../../../packages/cc-shared/src/legacy-fill-gate.ts');
const gatePathJs = join(__dirname, '../../../packages/cc-shared/src/legacy-fill-gate.js');
let gate;
if (existsSync(gatePathTs)) {
  const raw = readFileSync(gatePathTs, 'utf8');
  const code = esbuild.transformSync(raw, { loader: 'ts', target: 'es2018', format: 'cjs' }).code;
  const module = { exports: {} };
  vm.runInNewContext(code, { module, exports: module.exports, globalThis });
  gate = module.exports;
} else {
  gate = require(gatePathJs);
}

let passed = 0;
let failed = 0;

function assert(cond, msg) {
  if (cond) {
    passed++;
    console.log('  ✓', msg);
  } else {
    failed++;
    console.error('  ✗', msg);
  }
}

console.log('Legacy fill gate (Phase 0)\n');

assert(gate.STORAGE_KEY === 'allowLegacyClientFill', 'STORAGE_KEY constant');
assert(gate.isLegacyClientFillAllowed(null) === false, 'null storage → denied');
assert(gate.isLegacyClientFillAllowed(undefined) === false, 'undefined storage → denied');
assert(gate.isLegacyClientFillAllowed({}) === false, 'empty storage → denied');
assert(gate.isLegacyClientFillAllowed({ allowLegacyClientFill: false }) === false, 'false → denied');
assert(gate.isLegacyClientFillAllowed({ allowLegacyClientFill: 'true' }) === false, 'string true → denied');
assert(gate.isLegacyClientFillAllowed({ allowLegacyClientFill: 1 }) === false, 'number 1 → denied');
assert(gate.isLegacyClientFillAllowed({ allowLegacyClientFill: true }) === false, 'true → permanently denied (Phase 4.1)');

const denied = gate.legacyClientFillDenied('DISPATCH_JOB');
assert(denied.ok === false, 'denied.ok is false');
assert(denied.code === 'legacy_client_fill_disabled', 'denied code');
assert(typeof denied.error === 'string' && denied.error.includes('DISPATCH_JOB'), 'denied mentions path');
assert(denied.error.includes('side-panel'), 'denied mentions product path');

// Source wiring (Phase 0 must keep gates on production entry points)
const root = join(__dirname, '../../..');
// SW entry is thin; gate lives in the bundled service worker (and @cc/shared).
const bg = readFileSync(join(root, 'apps/extension/sw/bg-bundle.js'), 'utf8');
const popup = readFileSync(join(root, 'apps/extension/popup.js'), 'utf8');
const svcPath = existsSync(join(root, 'apps/extension-service/dist/index.js'))
  ? join(root, 'apps/extension-service/dist/index.js')
  : join(root, 'apps/extension-service/index.ts');
const svc = readFileSync(svcPath, 'utf8');
assert(bg.includes('isLegacyClientFillAllowed'), 'bg-bundle defines gate helper');
assert(bg.includes('legacy_client_fill_disabled') || bg.includes('legacyClientFillDenied'), 'bg-bundle uses deny path');
assert(
  existsSync(join(root, 'packages/cc-shared/src/legacy-fill-gate.ts'))
    || existsSync(join(root, 'packages/cc-shared/src/legacy-fill-gate.js')),
  'shared package has legacy-fill-gate',
);
// The side panel (popup/ bundled into popup.js) has no legacy Agent entry at all: the only fill
// path is the orchestrator's product fill in AUTO mode.
assert(!popup.includes('agent-btn') && !popup.includes('agent-execute'), 'popup has no legacy agent controls');
assert(popup.includes('runProductFill') && /executionPreference:\s*["']AUTO["']/.test(popup), 'popup fills only via runProductFill AUTO');
assert(popup.includes('/extension/health'), 'popup checks service health for deploy lock');
assert(svc.includes('/api/extension/health'), 'extension-service exposes /api/extension/health');
assert(existsSync(join(root, 'deploy/docs/EXTENSION-DEPLOY-LOCK.md')), 'deploy lock doc exists');
assert(existsSync(join(root, 'extension-dev/docs/PHASE0_SMOKE.md')), 'Phase 0 smoke doc exists');

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
