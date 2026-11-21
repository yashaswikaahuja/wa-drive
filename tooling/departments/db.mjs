// Database ownership analysis shared by check.mjs and export.mjs.
// One PostgreSQL serves every department. Each table has exactly one owning
// department (the one whose code or migrations create it). Other departments may
// only touch it if departments.json declares that access.
import fs from 'node:fs';
import path from 'node:path';
import { repoRoot } from './lib.mjs';

// ---------------------------------------------------------------- SQL parsing
/** Splits SQL into statements. Handles comments, quotes and $tag$ blocks. */
export function splitStatements(sql) {
  const out = [];
  let cur = '';
  let i = 0;
  while (i < sql.length) {
    const c = sql[i];
    const n = sql[i + 1];
    if (c === '-' && n === '-') { while (i < sql.length && sql[i] !== '\n') i++; continue; }
    if (c === '/' && n === '*') { const e = sql.indexOf('*/', i + 2); i = e === -1 ? sql.length : e + 2; continue; }
    if (c === "'") {
      let j = i + 1;
      while (j < sql.length) { if (sql[j] === "'" && sql[j + 1] === "'") j += 2; else if (sql[j] === "'") break; else j++; }
      cur += sql.slice(i, j + 1); i = j + 1; continue;
    }
    if (c === '$') {
      const m = /^\$[A-Za-z_]*\$/.exec(sql.slice(i));
      if (m) {
        const e = sql.indexOf(m[0], i + m[0].length);
        const end = e === -1 ? sql.length : e + m[0].length;
        cur += sql.slice(i, end); i = end; continue;
      }
    }
    if (c === ';') { if (cur.trim()) out.push(cur.trim()); cur = ''; i++; continue; }
    cur += c; i++;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

const NAME = '(?:public\\.)?"?([A-Za-z_][A-Za-z_0-9]*)"?';
const TARGETS = [
  new RegExp(`^CREATE\\s+TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?${NAME}`, 'i'),
  new RegExp(`^ALTER\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?(?:ONLY\\s+)?${NAME}`, 'i'),
  new RegExp(`^CREATE\\s+(?:UNIQUE\\s+)?INDEX\\s+(?:CONCURRENTLY\\s+)?(?:IF\\s+NOT\\s+EXISTS\\s+)?\\S+\\s+ON\\s+(?:ONLY\\s+)?${NAME}`, 'i'),
  new RegExp(`^COMMENT\\s+ON\\s+(?:TABLE|COLUMN)\\s+${NAME}`, 'i'),
];

export function statementTable(stmt) {
  for (const rx of TARGETS) { const m = rx.exec(stmt); if (m) return m[1]; }
  return null;
}

export function createdTables(sql) {
  const found = [];
  const rx = new RegExp(`CREATE\\s+TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?${NAME}`, 'gi');
  for (const m of sql.matchAll(rx)) if (m[1].toUpperCase() !== 'IF') found.push(m[1]);
  return found;
}

const FK_INLINE = /\s+REFERENCES\s+(?:public\.)?"?\w+"?\s*(?:\([^)]*\))?(?:\s+ON\s+(?:DELETE|UPDATE)\s+(?:CASCADE|SET\s+NULL|SET\s+DEFAULT|RESTRICT|NO\s+ACTION))*(?:\s+(?:DEFERRABLE|NOT\s+DEFERRABLE)(?:\s+INITIALLY\s+(?:DEFERRED|IMMEDIATE))?)?/gi;

/** Foreign keys point at tables the reader may not have, so snapshots drop them. */
export function stripForeignKeys(stmt) {
  if (/^ALTER\s+TABLE/i.test(stmt) && /FOREIGN\s+KEY/i.test(stmt)) return null;
  return stmt.replace(FK_INLINE, '');
}

// ---------------------------------------------------------------- analysis
export function migrationFiles(files) {
  return files.filter((f) => /^apps\/[^/]+\/migrations\/[^/]+\.sql$/.test(f));
}

/** Department that owns a migration file (manifest override, else the app it sits in). */
export function migrationOwner(file, manifest) {
  const override = manifest.database?.migrationOwners?.[file];
  if (override) return override;
  for (const [name, d] of Object.entries(manifest.departments)) {
    if (d.units.some((u) => file.startsWith(u + '/'))) return name;
  }
  return null;
}

function deptOfFile(f, manifest) {
  for (const [n, d] of Object.entries(manifest.departments)) if (d.units.some((u) => f.startsWith(u + '/'))) return n;
  return null;
}

/** Order the owner's migrations are applied in. Mirrors the owner's apply script for the backend. */
export function orderedMigrations(files, manifest, dept) {
  const mine = migrationFiles(files).filter((f) => migrationOwner(f, manifest) === dept);
  const script = path.join(repoRoot, 'scripts/apply-local-migrations.sh');
  let preferred = [];
  if (dept === 'backend' && fs.existsSync(script)) {
    const m = /FILES=\(([\s\S]*?)\)/.exec(fs.readFileSync(script, 'utf8'));
    if (m) preferred = m[1].split(/\s+/).filter((s) => s.endsWith('.sql'));
  }
  const rank = (f) => { const i = preferred.indexOf(path.posix.basename(f)); return i === -1 ? 1e6 : i; };
  return mine.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

/** table -> owning department, from migrations first, then inline CREATE TABLE in source. */
export function tableOwners(files, manifest) {
  const owners = new Map();
  for (const f of migrationFiles(files)) {
    const owner = migrationOwner(f, manifest);
    for (const t of createdTables(fs.readFileSync(path.join(repoRoot, f), 'utf8'))) {
      if (!owners.has(t)) owners.set(t, owner);
    }
  }
  const inline = new Map();
  for (const f of files) {
    if (!/\.(ts|js|mjs)$/.test(f) || /node_modules|(^|\/)dist\/|-bundle|\.test\.|\/tests?\//.test(f)) continue;
    const d = deptOfFile(f, manifest);
    if (!d) continue;
    let text;
    try { text = fs.readFileSync(path.join(repoRoot, f), 'utf8'); } catch { continue; }
    for (const t of createdTables(text)) {
      if (!inline.has(t)) inline.set(t, new Set());
      inline.get(t).add(d);
    }
  }
  for (const [t, depts] of inline) if (!owners.has(t)) owners.set(t, [...depts][0]);
  return { owners, inline };
}

/** dept -> table -> {read, write} for source that is not a test. */
export function tableUsage(files, manifest, tables) {
  const usage = new Map();
  const names = [...tables];
  for (const f of files) {
    if (!/\.(ts|tsx|js|mjs)$/.test(f) || /node_modules|(^|\/)dist\/|-bundle|\.test\.|\/tests?\//.test(f)) continue;
    const d = deptOfFile(f, manifest);
    if (!d) continue;
    let text;
    try { text = fs.readFileSync(path.join(repoRoot, f), 'utf8'); } catch { continue; }
    text = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');
    if (!/(SELECT|INSERT|UPDATE|DELETE|query)/i.test(text)) continue;
    for (const name of names) {
      const write = new RegExp(`\\b(?:INSERT\\s+INTO|UPDATE|DELETE\\s+FROM|TRUNCATE(?:\\s+TABLE)?|CREATE\\s+TABLE(?:\\s+IF\\s+NOT\\s+EXISTS)?|ALTER\\s+TABLE)\\s+(?:ONLY\\s+)?(?:public\\.)?"?${name}\\b`, 'i').test(text);
      const read = new RegExp(`\\b(?:FROM|JOIN)\\s+(?:public\\.)?"?${name}\\b`, 'i').test(text);
      if (!read && !write) continue;
      const byTable = usage.get(d) ?? new Map();
      const e = byTable.get(name) ?? { read: false, write: false, files: new Set() };
      e.read ||= read; e.write ||= write; e.files.add(f);
      byTable.set(name, e);
      usage.set(d, byTable);
    }
  }
  return usage;
}

/** Violations: a department using a table it neither owns nor declared. */
export function checkDatabase(files, manifest) {
  const errors = [];
  const { owners } = tableOwners(files, manifest);
  const usage = tableUsage(files, manifest, owners.keys());
  const access = manifest.database?.access ?? {};
  for (const [dept, byTable] of usage) {
    for (const [table, use] of byTable) {
      if (owners.get(table) === dept) continue;
      const declared = access[dept]?.[table]; // "read" | "write"
      const sample = [...use.files][0];
      if (!declared) errors.push(`db: ${dept} uses table ${table} (owner: ${owners.get(table)}) without a declared access, e.g. ${sample}`);
      else if (use.write && declared !== 'write') errors.push(`db: ${dept} writes ${table} but only has ${declared} access, e.g. ${sample}`);
    }
  }
  for (const f of crossOwnerForeignKeys(files, manifest)) errors.push(`db: cross-database foreign key in ${f}`);
  // Every department that owns tables needs its own, unique database name.
  const names = manifest.database?.names ?? {};
  const seen = new Map();
  for (const owner of new Set(owners.values())) {
    if (!names[owner]) errors.push(`db: ${owner} owns tables but has no database name in database.names`);
  }
  for (const [dept, name] of Object.entries(names)) {
    if (!manifest.departments[dept]) errors.push(`db: database.names has unknown department ${dept}`);
    if (!/^[a-z][a-z0-9_]*$/.test(name)) errors.push(`db: database name ${name} must be lowercase letters, digits and underscores`);
    if (seen.has(name)) errors.push(`db: ${dept} and ${seen.get(name)} share database ${name}`);
    seen.set(name, dept);
  }
  // Declared access must refer to real tables the department does not own.
  for (const [dept, tables] of Object.entries(access)) {
    for (const table of Object.keys(tables)) {
      if (!owners.has(table)) errors.push(`db: ${dept} declares access to unknown table ${table}`);
      else if (owners.get(table) === dept) errors.push(`db: ${dept} declares access to ${table}, which it already owns`);
    }
  }
  return errors;
}

/** DDL for tables a department may read or write but does not own, grouped by owner. */
export function sharedSchema(files, manifest, dept) {
  const { owners } = tableOwners(files, manifest);
  const access = manifest.database?.access?.[dept] ?? {};
  const byOwner = new Map();
  for (const table of Object.keys(access)) {
    const owner = owners.get(table);
    if (!byOwner.has(owner)) byOwner.set(owner, new Set());
    byOwner.get(owner).add(table);
  }
  const result = [];
  for (const [owner, tables] of byOwner) {
    const stmts = [];
    const skipped = [];
    for (const file of orderedMigrations(files, manifest, owner)) {
      for (const stmt of splitStatements(fs.readFileSync(path.join(repoRoot, file), 'utf8'))) {
        const t = statementTable(stmt);
        if (t && tables.has(t)) {
          const clean = stripForeignKeys(stmt);
          if (clean) stmts.push(clean.trim() + ';');
        } else if (!t && /^DO\b/i.test(stmt) && [...tables].some((x) => new RegExp(`\\b${x}\\b`).test(stmt))) {
          skipped.push(`${file}: DO block mentioning ${[...tables].filter((x) => new RegExp(`\\b${x}\\b`).test(stmt)).join(', ')}`);
        }
      }
    }
    // Migrations may ALTER a table before the file that creates it (prod order). A fresh database needs CREATE first.
    const isCreate = (s) => /^CREATE\s+TABLE/i.test(s);
    stmts.splice(0, stmts.length, ...stmts.filter(isCreate), ...stmts.filter((s) => !isCreate(s)));

    // Tables created inline in the owner's source (no migration): copy the CREATE statement.
    const missing = [...tables].filter((t) => !stmts.some((s) => new RegExp(`CREATE\\s+TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?(?:public\\.)?"?${t}\\b`, 'i').test(s)));
    result.push({ owner, tables: [...tables], statements: stmts, skipped, missing });
  }
  return result;
}

/**
 * A table in another department's database cannot be a foreign key target. Remove inline
 * REFERENCES clauses that point at tables the owning department does not own.
 */
export function stripCrossOwnerForeignKeys(sql, owner, owners) {
  const removed = [];
  const rx = /\s+REFERENCES\s+(?:public\.)?"?(\w+)"?\s*(?:\([^)]*\))?(?:\s+ON\s+(?:DELETE|UPDATE)\s+(?:CASCADE|SET\s+NULL|SET\s+DEFAULT|RESTRICT|NO\s+ACTION))*/gi;
  const out = sql.replace(rx, (m, table) => {
    if (owners.get(table) && owners.get(table) !== owner) { removed.push(table); return ''; }
    return m;
  });
  const note = removed.length ? `-- Foreign key to ${[...new Set(removed)].join(', ')} removed: that table lives in another department's database.\n` : '';
  return { sql: note + out, removed };
}

/** Cross-owner foreign keys in migrations a department keeps as-is (not stripped on export). */
export function crossOwnerForeignKeys(files, manifest) {
  const { owners } = tableOwners(files, manifest);
  const found = [];
  const moved = new Set(Object.keys(manifest.database?.migrationOwners ?? {}));
  for (const file of migrationFiles(files)) {
    if (moved.has(file)) continue; // stripped when exported
    const owner = migrationOwner(file, manifest);
    for (const stmt of splitStatements(fs.readFileSync(path.join(repoRoot, file), 'utf8'))) {
      const t = statementTable(stmt);
      if (!t || owners.get(t) !== owner) continue;
      for (const r of stmt.matchAll(/REFERENCES\s+(?:public\.)?"?(\w+)"?/gi)) {
        if (owners.get(r[1]) && owners.get(r[1]) !== owner) found.push(`${file}: ${t} references ${r[1]} (owner: ${owners.get(r[1])})`);
      }
    }
  }
  return found;
}
