/**
 * Forms tools (read-only): find a government form in the Hub's catalogue and see, for one
 * person, what is still missing before filling it: profile fields (the form's required_fields
 * against the person's derived profile, as GET /api/forms/readiness/:phone does for a phone)
 * and documents (the form's required_documents against the types of the person's files).
 * Field names and type keys only, never values.
 *
 * Same as the Hub: percent counts the form's required fields only (as /forms/readiness), 0 for a
 * form with none. Differs from the Hub: the search is ordered by the catalogue's fill_count (the
 * Hub orders by its per-site fill stats), and readiness is per person, not per phone.
 */
import { DOC_TYPES, LABEL_TO_DOC_TYPE, normalizeDocTypeKey } from '@cybercontrol/backend-documents';

const SEEDS = new Set<string>(DOC_TYPES as readonly string[]);
import { ToolError, ok, argUuid, argLimit, type ToolContext, type ToolResult } from './kit.js';

const FORM_COLS = 'id, name, short_name, portal, url, required_documents, required_fields, fee, photo_specs, signature_specs, photo_capture';

/** A required document label ("10th Marksheet") as a type key ("marksheet_10th"), else its own key. */
export function docKey(label: unknown): string | null {
  const s = String(label ?? '').trim();
  if (!s) return null;
  return LABEL_TO_DOC_TYPE[s.toLowerCase()] || normalizeDocTypeKey(s);
}

function formOut(f: any) {
  return {
    formId: f.id,
    name: f.name,
    shortName: f.short_name,
    portal: f.portal,
    url: f.url,
    requiredDocuments: f.required_documents || [],
    requiredFields: f.required_fields || [],
    fee: f.fee ?? null,
    photoSpecs: f.photo_specs ?? null,
    signatureSpecs: f.signature_specs ?? null,
    photoCapture: f.photo_capture ?? null,
  };
}

async function searchForms(ctx: ToolContext, a: any): Promise<ToolResult> {
  const limit = argLimit(a, 20, 50);
  const query = a?.query == null ? '' : String(a.query).trim().toLowerCase();
  if (query.length > 80) throw new ToolError('invalid_arguments');
  // The same match as GET /api/forms/search (name, short name, portal, keywords).
  const { rows } = query
    ? await ctx.q(
      `SELECT ${FORM_COLS} FROM forms
        WHERE status = 'active' AND (LOWER(name) LIKE $1 OR LOWER(short_name) LIKE $1 OR LOWER(portal) LIKE $1
          OR EXISTS (SELECT 1 FROM unnest(search_keywords) k WHERE k LIKE $1))
        ORDER BY fill_count DESC NULLS LAST, short_name LIMIT $2`,
      [`%${query.replace(/[%_\\]/g, (c) => '\\' + c)}%`, limit],
    )
    : await ctx.q(`SELECT ${FORM_COLS} FROM forms WHERE status = 'active' ORDER BY fill_count DESC NULLS LAST, short_name LIMIT $1`, [limit]);
  return ok({ forms: rows.map(formOut) });
}

async function formReadiness(ctx: ToolContext, a: any): Promise<ToolResult> {
  const personId = argUuid(a, 'personId', true)!;
  const formId = argUuid(a, 'formId', false);
  const limit = argLimit(a, 10, 50);
  const { rows: people } = await ctx.q(
    `SELECT id, primary_contact_phone AS phone, name, display_label, data FROM profiles
      WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL`,
    [personId, ctx.op.workspaceId],
  );
  if (!people.length) throw new ToolError('not_found');
  const fn = ctx.services?.profileFieldKeys;
  if (!fn) throw new ToolError('not_available');
  const p = people[0];
  const have = new Set(await fn(ctx.op.workspaceId, String(p.phone || ''), String(p.display_label || p.name || ''), p.data || {}, String(p.id)));
  // Document types of the person's files. A tag a person set (tagByOperator) that is a seed label
  // wins over the extracted type, as it does in the File Manager; else the extracted type, else
  // the tag's type.
  const { rows: files } = await ctx.q(
    `SELECT f.tag, c.suggested->'document_type'->>'value' AS type,
            coalesce(c.suggested->'document_type'->>'tagByOperator', '') = 'true' AS tag_by_operator
       FROM drive_files f LEFT JOIN extraction_cache c ON c.file_id = f.id AND c.workspace_id = f.workspace_id
      WHERE f.workspace_id = $1 AND f.person_id = $2`,
    [ctx.op.workspaceId, personId],
  );
  const docs = new Set<string>();
  for (const f of files) {
    // A tag counts only when it is a seed label (Aadhaar, 10th Marksheet): "Needs type" is not a type.
    const tagType = LABEL_TO_DOC_TYPE[String(f.tag ?? '').trim().toLowerCase()] || null;
    const extracted = f.type && f.type !== 'other' ? String(f.type) : null;
    const k = (f.tag_by_operator && tagType) || extracted || tagType;
    if (k && k !== 'other') docs.add(k);
  }
  const { rows: forms } = formId
    ? await ctx.q(`SELECT ${FORM_COLS} FROM forms WHERE id = $1 AND status = 'active'`, [formId])
    : await ctx.q(`SELECT ${FORM_COLS} FROM forms WHERE status = 'active' AND array_length(required_fields, 1) > 0`, []);
  if (formId && !forms.length) throw new ToolError('form_not_found');
  const out = forms.map((f: any) => {
    const fields: string[] = f.required_fields || [];
    const missingFields = fields.filter((k) => !have.has(k));
    const required: string[] = f.required_documents || [];
    const missingDocuments = required.filter((label) => { const k = docKey(label); return !k || !docs.has(k); });
    return {
      formId: f.id, shortName: f.short_name, portal: f.portal, url: f.url,
      // Fields only, as the Hub's /forms/readiness (0 when the form lists none).
      percent: fields.length ? Math.round(((fields.length - missingFields.length) / fields.length) * 100) : 0,
      documentsReady: missingDocuments.length === 0,
      missingFields, missingDocuments,
      photoSpecs: f.photo_specs ?? null, signatureSpecs: f.signature_specs ?? null, photoCapture: f.photo_capture ?? null,
    };
  }).sort((x: any, y: any) => y.percent - x.percent).slice(0, formId ? 1 : limit);
  // Seed keys are plain; a learned key is model text: in clear only with customer_identity, and
  // then as untrusted content.
  const all = [...docs].sort();
  const clear = ctx.reveal.has('customer_identity');
  const learned = all.filter((k) => !SEEDS.has(k));
  return ok({
    personId,
    documentTypes: all.filter((k) => SEEDS.has(k)),
    learnedDocumentTypes: clear ? learned.map((k) => ({ untrusted: k })) : null,
    learnedDocumentTypeCount: learned.length,
    forms: out,
  });
}

export const FORMS_TOOLS = [
  {
    name: 'hub_search_forms',
    description: 'Search the Hub\'s catalogue of government forms (name, short name, portal or keyword, e.g. "railway", "pan", "ssc"), most filled first (by the catalogue\'s fill count): portal URL, required documents, required profile fields, fee, photo and signature specs. Without query: the most used forms.',
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 50 } },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    run: (ctx: ToolContext, a: any) => searchForms(ctx, a),
  },
  {
    name: 'hub_form_readiness',
    description: 'For one person: what is still missing before filling a form (formId), or for the forms closest to ready. missingFields are profile field names the person has no value for (save them with hub_update_person once confirmed); missingDocuments are required documents none of their files is typed as (ask the customer, or type a file with hub_set_document_type); a tag a person set counts as the file\'s type. percent counts the required fields only, as the Hub (documentsReady says whether every document is there). Learned document types are listed only with the customer_identity grant. Field names and type keys only, no values.',
    inputSchema: {
      type: 'object',
      properties: {
        personId: { type: 'string' },
        formId: { type: 'string', description: 'From hub_search_forms; omit for the forms closest to ready' },
        limit: { type: 'integer', minimum: 1, maximum: 50 },
      },
      required: ['personId'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    run: (ctx: ToolContext, a: any) => formReadiness(ctx, a),
  },
] as const;
