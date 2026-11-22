// Small streaming CSV reader for the government data files. Handles quoted fields with
// commas and doubled quotes; records must not contain line breaks (none of ours do).
import fs from 'node:fs';
import readline from 'node:readline';

export function parseLine(line) {
  const out = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

export const headerKey = (h) => h.replace(/^\uFEFF/, '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** Yields one object per row, keyed by headerKey(column title). */
export async function* readCsv(file) {
  const rl = readline.createInterface({ input: fs.createReadStream(file, 'utf8'), crlfDelay: Infinity });
  let header = null;
  for await (const line of rl) {
    if (!line.trim()) continue;
    const cells = parseLine(line);
    if (!header) { header = cells.map(headerKey); continue; }
    const row = {};
    header.forEach((h, i) => { row[h] = cells[i] ?? ''; });
    yield row;
  }
}

/** First non-empty value among several possible column names. */
export function pick(row, names) {
  for (const n of names) {
    const v = row[n];
    if (v !== undefined && v !== '' && v.toUpperCase() !== 'NA') return v;
  }
  return '';
}

export function parseArgs(argv) {
  const args = { file: null, state: null, dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--state') args.state = argv[++i];
    else if (a === '--dry-run') args.dryRun = true;
    else if (!args.file) args.file = a;
  }
  return args;
}
