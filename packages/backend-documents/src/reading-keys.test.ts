import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Every path that files a document under a person must keep the readings' keys in step
// (syncReadingKeys), or profiles and the extension miss them again (#585). This scan fails when a
// new `UPDATE drive_files ... SET person_id = $n` has no syncReadingKeys call right after it.
// Time pins are guesses and keep their keys: the pin update is recognised by its source guard.
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

function sources(dir: string): string[] {
  let out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out = out.concat(sources(p));
    else if (name.endsWith('.ts') && !name.endsWith('.test.ts') && !name.endsWith('.d.ts')) out.push(p);
  }
  return out;
}

test('every filing of a file under a person calls syncReadingKeys', () => {
  const dirs = readdirSync(join(ROOT, 'packages'))
    .filter((d) => d.startsWith('backend-'))
    .map((d) => join(ROOT, 'packages', d, 'src'))
    .concat(join(ROOT, 'apps', 'backend', 'src'));
  const missing: string[] = [];
  let filings = 0;
  for (const dir of dirs) {
    let files: string[] = [];
    try { files = sources(dir); } catch { continue; }
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      let at = text.indexOf('UPDATE drive_files');
      while (at >= 0) {
        const end = text.indexOf('`', at);
        const stmt = text.slice(at, end < 0 ? undefined : end);
        if (/\bSET\b[\s\S]*\bperson_id\s*=\s*\$\d/.test(stmt) && !/person_source IN \('nearby', 'only_person'\)/.test(stmt)) {
          filings++;
          const after = text.slice(end, end + 1500);
          if (!after.includes('syncReadingKeys(')) {
            missing.push(`${file.slice(ROOT.length)}:${text.slice(0, at).split('\n').length}`);
          }
        }
        at = text.indexOf('UPDATE drive_files', at + 1);
      }
    }
  }
  assert.ok(filings >= 5, `found the filing paths (${filings})`);
  assert.deepEqual(missing, [], 'these set drive_files.person_id without syncReadingKeys');
});
