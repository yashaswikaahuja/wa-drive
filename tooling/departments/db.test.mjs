import assert from 'node:assert/strict';
import { createdTables, splitStatements, statementTable, stripCrossOwnerForeignKeys, stripForeignKeys } from './db.mjs';

const sql = `
-- a comment; with a semicolon
CREATE TABLE IF NOT EXISTS a (id int, note text DEFAULT 'x;y');
/* block; comment */
DO $$ BEGIN
  ALTER TABLE a ADD COLUMN b int;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS idx_a ON public.a (id);
`;
const stmts = splitStatements(sql);
assert.equal(stmts.length, 3);
assert.equal(statementTable(stmts[0]), 'a');
assert.equal(statementTable(stmts[1]), null, 'DO blocks are not table statements');
assert.equal(statementTable(stmts[2]), 'a');
assert.deepEqual(createdTables('CREATE TABLE IF NOT EXISTS x (id int); CREATE TABLE y (id int);'), ['x', 'y']);

const fk = stripForeignKeys('CREATE TABLE p (id uuid, w uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, u uuid REFERENCES users(id))');
assert.ok(!/REFERENCES/i.test(fk));
assert.match(fk, /w uuid NOT NULL,/);
assert.equal(stripForeignKeys('ALTER TABLE p ADD CONSTRAINT f FOREIGN KEY (w) REFERENCES workspaces(id)'), null);
assert.match(stripForeignKeys('ALTER TABLE p ADD COLUMN c int'), /ADD COLUMN c int/);

const own = new Map([['workspaces', 'backend'], ['wa_x', 'whatsapp'], ['wa_y', 'whatsapp']]);
const x = stripCrossOwnerForeignKeys('CREATE TABLE wa_x (w uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, y uuid REFERENCES wa_y(id));', 'whatsapp', own);
assert.deepEqual(x.removed, ['workspaces']);
assert.doesNotMatch(x.sql, /REFERENCES workspaces/);
assert.match(x.sql, /REFERENCES wa_y\(id\)/);

console.log('departments db tests ok');
