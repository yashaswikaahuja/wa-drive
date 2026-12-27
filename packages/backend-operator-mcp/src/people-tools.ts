/**
 * People tools: what an operator does with customers in the Hub (Add person, edit values on the
 * person page, rename, merge two people). All are write tools behind the same gate as
 * hub_move_files (writes switch + this session's file_changes approval), share its limit, and
 * are audited with ids, field names and counts only, never names, phones or values.
 *
 * Deleting a person with files, or a whole phone, is not offered (ADR-0015 item 9): move the
 * files, then hub_delete_person.
 */
import { ToolError, ok, argUuid, writesAllowed, type ToolContext, type ToolResult } from './kit.js';
import type { Outcome } from './services.js';

/** The value rules (field keys, lengths, relationships) are backend-customers'; the tools only
 * shape the call and pass its refusal codes on. These copies are for the schemas and texts. */
export const MAX_PERSON_FIELDS = 40;
const RELATIONSHIPS = ['self', 'father', 'mother', 'spouse', 'husband', 'wife', 'son', 'daughter', 'brother', 'sister', 'grandfather', 'grandmother', 'other'];

function argText(a: any, key: string, max: number): string {
  const v = a?.[key];
  if (typeof v !== 'string' || !v.trim() || v.length > max) throw new ToolError('invalid_arguments');
  return v;
}

/** A refusal from the Hub function becomes the tool's error; personId is passed on when given. */
function refused(out: { ok: false; code: string; personId?: string }): never {
  throw new ToolError(out.code, out.personId ? { personId: out.personId } : undefined);
}
async function unwrap<T>(p: Promise<Outcome<T>>): Promise<T> {
  const out = await p;
  if (!out.ok) refused(out as any);
  return out as any;
}

async function createPerson(ctx: ToolContext, a: any): Promise<ToolResult> {
  const phone = argText(a, 'phone', 20);
  const name = argText(a, 'name', 120);
  const relationship = a?.relationship == null ? null : String(a.relationship);
  if (ctx.auditDetails) ctx.auditDetails.relationship = relationship === null ? 'self' : RELATIONSHIPS.includes(relationship) ? relationship : 'invalid';
  writesAllowed(ctx);
  const fn = ctx.services?.createPerson;
  if (!fn) throw new ToolError('not_available');
  const out = await fn(ctx.op.workspaceId, phone, name, relationship, ctx.op.userId);
  if (!out.ok) {
    if (ctx.auditDetails && out.personId) ctx.auditDetails.existingPersonId = out.personId;
    refused(out);
  }
  if (ctx.auditDetails) ctx.auditDetails.personId = out.id;
  return ok({ personId: out.id, created: true });
}

async function updatePerson(ctx: ToolContext, a: any): Promise<ToolResult> {
  const personId = argUuid(a, 'personId', true)!;
  const raw = a?.fields;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ToolError('invalid_arguments');
  const keys = Object.keys(raw).slice(0, MAX_PERSON_FIELDS + 1);
  // Field names, not values: values are customer data. A key is recorded only in its safe shape.
  const safeKeys = keys.map((k) => (/^[a-z][a-z0-9_]{1,63}$/.test(k) ? k : 'invalid'));
  if (ctx.auditDetails) Object.assign(ctx.auditDetails, { personId, fields: safeKeys, removed: keys.filter((k) => raw[k] === null) });
  writesAllowed(ctx);
  const fn = ctx.services?.setPersonFields;
  if (!fn) throw new ToolError('not_available');
  // backend-customers checks the keys and values (invalid_fields).
  const out = await unwrap(fn(ctx.op.workspaceId, personId, raw, ctx.op.userId));
  if (ctx.auditDetails) ctx.auditDetails.previous = out.previous;
  return ok({ personId, saved: out.saved, hadValue: out.previous });
}

async function renamePerson(ctx: ToolContext, a: any): Promise<ToolResult> {
  const personId = argUuid(a, 'personId', true)!;
  const name = argText(a, 'name', 120);
  if (ctx.auditDetails) ctx.auditDetails.personId = personId;
  writesAllowed(ctx);
  const fn = ctx.services?.renamePerson;
  if (!fn) throw new ToolError('not_available');
  const out = await fn(ctx.op.workspaceId, personId, name, ctx.op.userId);
  if (!out.ok) {
    if (ctx.auditDetails && out.personId) ctx.auditDetails.existingPersonId = out.personId;
    refused(out);
  }
  return ok({ personId, renamed: true });
}

async function mergePeople(ctx: ToolContext, a: any): Promise<ToolResult> {
  const fromId = argUuid(a, 'personId', true)!;
  const intoId = argUuid(a, 'intoPersonId', true)!;
  if (ctx.auditDetails) Object.assign(ctx.auditDetails, { personId: fromId, intoPersonId: intoId });
  writesAllowed(ctx);
  const fn = ctx.services?.mergePeople;
  if (!fn) throw new ToolError('not_available');
  const out = await unwrap(fn(ctx.op.workspaceId, fromId, intoId, ctx.op.userId));
  // What an undo needs: each moved file and its previous filing source, whether readings were
  // re-keyed, and the saved fields added to the kept person (names only). The merged person keeps
  // merged_into = intoPersonId on its row.
  if (ctx.auditDetails) Object.assign(ctx.auditDetails, { movedFiles: out.movedFiles, previous: out.previous, rekeyed: out.rekeyed, addedFields: out.addedFields });
  return ok({ personId: intoId, mergedPersonId: fromId, movedFiles: out.movedFiles });
}

const GATE = "Needs this session's approved file_changes grant (hub_request_review) and the writes switch.";

export const PEOPLE_TOOLS = [
  {
    name: 'hub_create_person',
    description: `Add a person (customer or family member) on a phone that is already this cafe's customer (a file or a person has it), as "Add person" in the Hub. The phone can be written with or without 91; the person is stored under the spelling the cafe already has. A new number is not_a_customer. A person with the same name on that phone already exists: name_taken with their personId (use that person). relationship: ${RELATIONSHIPS.join(', ')} (default self). ${GATE} Errors: writes_disabled, changes_grant_required, invalid_phone, not_a_customer, invalid_name, invalid_relationship, name_taken.`,
    inputSchema: {
      type: 'object',
      properties: {
        phone: { type: 'string', description: 'A customer phone the cafe already has (digits; 91 prefix allowed)' },
        name: { type: 'string' },
        relationship: { type: 'string', enum: RELATIONSHIPS },
      },
      required: ['phone', 'name'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    run: (ctx: ToolContext, a: any) => createPerson(ctx, a),
  },
  {
    name: 'hub_update_person',
    description: `Save values on a person's profile as the operator does on the person page: each value is stored as the operator's and wins over values read from documents (used to fill forms). fields maps a snake_case key (name, father_name, mother_name, dob, gender, address, pincode, mobile, email, ...) to a value, or to null to remove a saved value. Up to ${MAX_PERSON_FIELDS} fields. Only save what the customer or a document confirms; check conflicts first (hub_get_person). A value it replaces is kept on the person's row (replaced) so the change can be undone. ${GATE} Errors: writes_disabled, changes_grant_required, invalid_fields, person_not_found.`,
    inputSchema: {
      type: 'object',
      properties: {
        personId: { type: 'string' },
        fields: { type: 'object', additionalProperties: { type: ['string', 'null'] } },
      },
      required: ['personId', 'fields'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    run: (ctx: ToolContext, a: any) => updatePerson(ctx, a),
  },
  {
    name: 'hub_rename_person',
    description: `Rename a person (their folder name) as the File Manager does; their documents stay with them. Another person on the phone with that name: name_taken with their personId (merge instead, hub_merge_people). ${GATE} Errors: writes_disabled, changes_grant_required, invalid_name, person_not_found, name_taken.`,
    inputSchema: {
      type: 'object',
      properties: { personId: { type: 'string' }, name: { type: 'string' } },
      required: ['personId', 'name'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    run: (ctx: ToolContext, a: any) => renamePerson(ctx, a),
  },
  {
    name: 'hub_merge_people',
    description: `Merge two people of the same phone who are one customer (e.g. the same person filed under two spellings), as "Merge into" in the File Manager: every file and reading of personId moves to intoPersonId, intoPersonId's saved values win and values only personId had are added, then personId is removed (kept as merged into intoPersonId; the audit lists the moved files and their previous filing, so a merge can be undone). Make sure they are the same person first (hub_get_person, hub_view_file). ${GATE} Errors: writes_disabled, changes_grant_required, same_person, person_not_found, different_phones.`,
    inputSchema: {
      type: 'object',
      properties: {
        personId: { type: 'string', description: 'The person merged away' },
        intoPersonId: { type: 'string', description: 'The person kept' },
      },
      required: ['personId', 'intoPersonId'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
    run: (ctx: ToolContext, a: any) => mergePeople(ctx, a),
  },
] as const;
