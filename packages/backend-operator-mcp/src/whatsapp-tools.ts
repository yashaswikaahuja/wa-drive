/**
 * WhatsApp tools: the cafe's customer chats as the Hub keeps them (the files each phone sent; the
 * Hub stores no message text), and messages to customers from the cafe's linked number.
 *
 * Sending needs the writes switch and this session's customer_messages approval (separate from
 * file_changes: a message reaches the customer and cannot be taken back), has its own limits
 * (5 a minute, 30 an hour per session), and goes only to phones that are already this cafe's
 * customers. A stored file goes only to the phone it belongs to, so one customer's documents can
 * never be sent to another number. Audit rows keep ids, the last 4 digits and lengths, never text.
 */
import { ToolError, ok, argFileId, argUuid, argLimit, argDate, messagesAllowed, type ToolContext, type ToolResult } from './kit.js';
import { CATEGORIES } from './grants.js';
import { maskPhone } from './mask.js';

export const MAX_MESSAGE = 2000;
const last4 = (p: string) => p.slice(-4);

/** A phone's spellings as stored: digits, and with or without India's 91. */
function phoneForms(raw: string): string[] {
  const d = raw.replace(/\D/g, '');
  if (d.length === 10) return [d, '91' + d];
  if (d.length === 12 && d.startsWith('91')) return [d, d.slice(2)];
  return d.length >= 11 && d.length <= 13 ? [d] : [];
}

/** The stored phone that is this workspace's customer (files or people), else null. */
async function customerPhone(ctx: ToolContext, raw: string): Promise<string | null> {
  const forms = phoneForms(raw);
  if (!forms.length) return null;
  const { rows } = await ctx.q(
    `SELECT p FROM (
       SELECT customer_id AS p FROM drive_files WHERE workspace_id = $1 AND customer_id = ANY($2::text[])
       UNION SELECT primary_contact_phone FROM profiles WHERE workspace_id = $1 AND deleted_at IS NULL AND primary_contact_phone = ANY($2::text[])
     ) x LIMIT 1`,
    [ctx.op.workspaceId, forms],
  );
  return rows[0]?.p ?? null;
}

async function listChats(ctx: ToolContext, a: any): Promise<ToolResult> {
  const limit = argLimit(a, 25, 100);
  const since = argDate(a, 'since');
  const params: any[] = [ctx.op.workspaceId];
  let sinceSql = '';
  if (since) { params.push(since); sinceSql = `AND f.uploaded_at >= $${params.length}`; }
  params.push(limit);
  const { rows } = await ctx.q(
    `SELECT f.customer_id AS phone, count(*)::int AS files, max(f.uploaded_at) AS last_file_at,
            count(*) FILTER (WHERE f.person_id IS NULL)::int AS unsorted,
            (SELECT count(*)::int FROM profiles p WHERE p.workspace_id = f.workspace_id AND p.deleted_at IS NULL
               AND p.primary_contact_phone = f.customer_id) AS people,
            (SELECT array_agg(p.id ORDER BY p.created_at) FROM profiles p WHERE p.workspace_id = f.workspace_id
               AND p.deleted_at IS NULL AND p.primary_contact_phone = f.customer_id) AS person_ids
       FROM drive_files f
      WHERE f.workspace_id = $1 AND coalesce(f.source, 'whatsapp') = 'whatsapp' AND coalesce(f.customer_id, '') <> '' ${sinceSql}
      GROUP BY f.workspace_id, f.customer_id
      ORDER BY max(f.uploaded_at) DESC
      LIMIT $${params.length}`,
    params,
  );
  const clear = ctx.reveal.has('contact_details');
  return ok({
    chats: rows.map((r: any) => ({
      phone: clear ? { untrusted: String(r.phone) } : maskPhone(String(r.phone)),
      files: r.files,
      unsorted: r.unsorted,
      lastFileAt: r.last_file_at instanceof Date ? r.last_file_at.toISOString() : r.last_file_at,
      people: r.people,
      personIds: (r.person_ids || []).slice(0, 20),
    })),
    masked: !CATEGORIES.every((c) => c === 'document_images' || ctx.reveal.has(c)),
    note: 'The Hub keeps the files each phone sent, not the message text.',
  });
}

/** The target phone: a person's phone (personId) or a customer phone given directly. */
async function target(ctx: ToolContext, a: any): Promise<{ phone: string; personId: string | null }> {
  const personId = argUuid(a, 'personId', false);
  const raw = a?.phone == null ? null : String(a.phone);
  if (!!personId === !!raw) throw new ToolError('invalid_arguments'); // exactly one of them
  if (personId) {
    const { rows } = await ctx.q(
      'SELECT primary_contact_phone AS phone FROM profiles WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL',
      [personId, ctx.op.workspaceId],
    );
    const phone = rows[0]?.phone ? String(rows[0].phone) : '';
    if (!phone) throw new ToolError('person_not_found');
    return { phone, personId };
  }
  const phone = await customerPhone(ctx, raw!);
  if (!phone) throw new ToolError('not_a_customer');
  return { phone, personId: null };
}

async function sendWhatsapp(ctx: ToolContext, a: any): Promise<ToolResult> {
  const message = typeof a?.message === 'string' ? a.message : '';
  if (!message.trim() || message.length > MAX_MESSAGE) throw new ToolError('invalid_arguments');
  if (ctx.auditDetails) ctx.auditDetails.length = message.length;
  messagesAllowed(ctx);
  const to = await target(ctx, a);
  if (ctx.auditDetails) Object.assign(ctx.auditDetails, { personId: to.personId, phoneLast4: last4(to.phone) });
  const fn = ctx.services?.sendText;
  if (!fn) throw new ToolError('not_available');
  const out = await fn(ctx.op.workspaceId, to.phone, message);
  if (!out.ok) throw new ToolError(out.code);
  return ok({ sent: true, to: maskPhone(to.phone) });
}

async function sendFile(ctx: ToolContext, a: any): Promise<ToolResult> {
  const fileId = argFileId(a);
  const caption = a?.caption == null ? null : String(a.caption);
  if (caption !== null && caption.length > MAX_MESSAGE) throw new ToolError('invalid_arguments');
  if (ctx.auditDetails) Object.assign(ctx.auditDetails, { fileId, captionLength: caption?.length ?? 0 });
  messagesAllowed(ctx);
  // The file's own customer phone: the only number it may go to.
  const { rows } = await ctx.q('SELECT customer_id FROM drive_files WHERE workspace_id = $1 AND id = $2', [ctx.op.workspaceId, fileId]);
  if (!rows.length) throw new ToolError('not_found');
  const phone = String(rows[0].customer_id || '');
  if (!phone) throw new ToolError('no_phone');
  if (ctx.auditDetails) ctx.auditDetails.phoneLast4 = last4(phone);
  const load = ctx.services?.fileForSend;
  const send = ctx.services?.sendFile;
  if (!load || !send) throw new ToolError('not_available');
  const file = await load(ctx.op.workspaceId, fileId);
  if (!file) throw new ToolError('not_found');
  const out = await send(ctx.op.workspaceId, phone, { ...file, caption });
  if (!out.ok) throw new ToolError(out.code);
  return ok({ sent: true, fileId, to: maskPhone(phone) });
}

const GATE = "Needs this session's approved customer_messages grant (hub_request_review) and the writes switch. At most 5 messages a minute and 30 an hour.";

export const WHATSAPP_TOOLS = [
  {
    name: 'hub_list_chats',
    description: 'Customer WhatsApp chats as the Hub keeps them, newest first: each phone that sent files, with file counts, unsorted files, when the last file came, and the people (personIds) on that phone. The Hub stores the files, not the message text. Phones are masked unless this session holds contact_details.',
    inputSchema: {
      type: 'object',
      properties: { since: { type: 'string', description: 'ISO date or time' }, limit: { type: 'integer', minimum: 1, maximum: 100 } },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    run: (ctx: ToolContext, a: any) => listChats(ctx, a),
  },
  {
    name: 'hub_send_whatsapp',
    description: `Send a WhatsApp text from the cafe's number to a customer: personId (their phone from the Hub) or phone (must already be this cafe's customer). Use it to ask for a missing document, a detail or a payment, or to say the work is done. Write plainly and briefly; never include OTPs, passwords, or another customer's details. The message cannot be taken back. ${GATE} Errors: writes_disabled, messages_grant_required, person_not_found, not_a_customer, not_connected, send_failed.`,
    inputSchema: {
      type: 'object',
      properties: {
        personId: { type: 'string' },
        phone: { type: 'string', description: 'Instead of personId' },
        message: { type: 'string', maxLength: MAX_MESSAGE },
      },
      required: ['message'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    run: (ctx: ToolContext, a: any) => sendWhatsapp(ctx, a),
  },
  {
    name: 'hub_send_file',
    description: `Send one stored file (a filled form, a receipt, a document) on WhatsApp to the customer phone it belongs to, with an optional caption. It can go only to that file's own phone. Images go as photos, other files as documents, at most 16 MB. ${GATE} Errors: writes_disabled, messages_grant_required, not_found, no_phone, too_large, not_connected, send_failed.`,
    inputSchema: {
      type: 'object',
      properties: { fileId: { type: 'string' }, caption: { type: 'string', maxLength: MAX_MESSAGE } },
      required: ['fileId'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    run: (ctx: ToolContext, a: any) => sendFile(ctx, a),
  },
] as const;
