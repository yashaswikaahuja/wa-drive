/**
 * Review grants (ADR-0015 item 7): one MCP session, purpose document_review, listed categories,
 * at most 8 hours, approved by the requester or a workspace admin in the Hub. While a grant is
 * active and the workspace allows grants, results carry clear values for the granted categories
 * and hub_view_file returns images.
 */
import type { Operator, Query } from './auth.js';

export const CATEGORIES = [
  'customer_identity', 'government_id', 'date_of_birth', 'address', 'contact_details',
  'education', 'financial', 'document_images',
] as const;
export type Category = typeof CATEGORIES[number];
export const MAX_GRANT_HOURS = 8;

/** Which category an extracted field belongs to (same buckets as read_profile). */
export function categoryOf(key: string): Category {
  const k = String(key).toLowerCase();
  if (/(aadhaar|aadhar|^pan|pan_|passport|voter|epic|licen[cs]e_number|ration_card_number|ayushman_id|abha|uan|document.?number|id.?number)/.test(k)) return 'government_id';
  if (/(dob|birth|age$)/.test(k)) return 'date_of_birth';
  if (/(address|street|village|post_office|police_station|block|district|state|city|pin.?code|sub_district|sub_division|ward)/.test(k)) return 'address';
  if (/(phone|mobile|email|contact|whatsapp)/.test(k)) return 'contact_details';
  if (/(income|salary|bank|account|ifsc|cif|financial|amount|micr)/.test(k)) return 'financial';
  if (/(school|college|education|qualification|degree|marks|university|board|roll|registration|percentage|division|passing|exam|stream|course|certificate)/.test(k)) return 'education';
  return 'customer_identity';
}

export function parseCategories(raw: unknown): Category[] | null {
  if (!Array.isArray(raw) || !raw.length || raw.length > CATEGORIES.length) return null;
  const out = new Set<Category>();
  for (const c of raw) {
    if (typeof c !== 'string' || !(CATEGORIES as readonly string[]).includes(c)) return null;
    out.add(c as Category);
  }
  return [...out];
}

/** Granted categories for this caller's MCP session, or an empty set. */
export async function activeGrant(q: Query, op: Operator): Promise<Set<Category>> {
  try {
    const { rows } = await q(
      `SELECT categories FROM operator_mcp_review_grants
        WHERE workspace_id = $1 AND mcp_session_id = $2 AND mcp_client_id = $3
          AND status = 'approved' AND expires_at > now()`,
      [op.workspaceId, op.mcpSessionId, op.mcpClientId],
    );
    const set = new Set<Category>();
    for (const r of rows) for (const c of (r.categories || []) as string[]) {
      if ((CATEGORIES as readonly string[]).includes(c)) set.add(c as Category);
    }
    return set;
  } catch (e: any) {
    if (e?.code === '42P01') return new Set();
    throw e;
  }
}

/** A pending request from this session; an older pending one is replaced. */
export async function requestGrant(q: Query, op: Operator, categories: Category[], hours: number) {
  await q(
    `UPDATE operator_mcp_review_grants SET status = 'denied', decided_at = now()
      WHERE workspace_id = $1 AND mcp_session_id = $2 AND status = 'pending'`,
    [op.workspaceId, op.mcpSessionId],
  );
  const { rows } = await q(
    `INSERT INTO operator_mcp_review_grants
       (workspace_id, requested_by, mcp_client_id, mcp_client_name, mcp_session_id, categories, hours)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [op.workspaceId, op.userId, op.mcpClientId, op.mcpClientName, op.mcpSessionId, categories, hours],
  );
  return String(rows[0].id);
}
