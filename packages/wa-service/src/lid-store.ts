/**
 * Where to send a message to a customer phone. WhatsApp now shows many contacts to a linked device
 * only by a LID (a hidden id), and a message to `<phone>@s.whatsapp.net` for such a contact is
 * refused with "bad-request". Incoming files from a LID are filed under the phone the resolver
 * found, so the LID was lost: this store keeps the phone -> LID link (table workspace_wa_lids, and
 * in memory), and resolveSendJid sends to the LID when it is known.
 *
 * No imports from other src files: the route tests load these files as .ts.
 * Logs carry masked numbers only.
 */

export interface Queryable { query: (text: string, params?: unknown[]) => Promise<{ rows: any[] }> }

export interface LidStore {
  /** Remember that this phone is this LID (both digits; a LID that equals the phone is ignored). */
  remember: (workspaceId: string, phone: unknown, lid: unknown) => Promise<void>;
  /** The LID saved for this phone, or null. */
  lookup: (workspaceId: string, phone: unknown) => Promise<string | null>;
}

const digits = (v: unknown) => String(v ?? '').replace(/@.*$/, '').replace(/:\d+$/, '').replace(/\D/g, '');
const mask = (d: string) => (d.length >= 4 ? `***${d.slice(-4)}` : '***');
const PHONE = /^\d{10,13}$/;
const LID = /^\d{8,20}$/;

export function createLidStore(pg?: Queryable | null): LidStore {
  const cache = new Map<string, string>();
  let ensured: Promise<void> | null = null;
  const ensure = () => {
    if (!pg) return Promise.resolve();
    ensured ??= pg.query(`CREATE TABLE IF NOT EXISTS workspace_wa_lids (
        workspace_id UUID NOT NULL,
        phone TEXT NOT NULL,
        lid TEXT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (workspace_id, phone))`).then(() => undefined, (e: any) => {
      ensured = null;
      console.warn('[WA] workspace_wa_lids ensure failed:', e?.message);
    });
    return ensured;
  };
  return {
    async remember(workspaceId, phone, lid) {
      const p = digits(phone);
      const l = digits(lid);
      if (!workspaceId || !PHONE.test(p) || !LID.test(l) || p === l) return;
      const key = `${workspaceId}|${p}`;
      if (cache.get(key) === l) return;
      cache.set(key, l);
      if (!pg) return;
      try {
        await ensure();
        await pg.query(
          `INSERT INTO workspace_wa_lids (workspace_id, phone, lid, updated_at) VALUES ($1::uuid, $2, $3, now())
           ON CONFLICT (workspace_id, phone) DO UPDATE SET lid = EXCLUDED.lid, updated_at = now()
           WHERE workspace_wa_lids.lid IS DISTINCT FROM EXCLUDED.lid`,
          [workspaceId, p, l],
        );
      } catch (e: any) {
        console.warn(`[WA] remember LID for ${mask(p)} failed:`, e?.message);
      }
    },
    async lookup(workspaceId, phone) {
      const p = digits(phone);
      if (!workspaceId || !PHONE.test(p)) return null;
      const key = `${workspaceId}|${p}`;
      const hit = cache.get(key);
      if (hit) return hit;
      if (!pg) return null;
      try {
        await ensure();
        const { rows } = await pg.query('SELECT lid FROM workspace_wa_lids WHERE workspace_id = $1::uuid AND phone = $2', [workspaceId, p]);
        const l = rows[0]?.lid ? String(rows[0].lid) : null;
        if (l) cache.set(key, l);
        return l;
      } catch (e: any) {
        console.warn(`[WA] LID lookup for ${mask(p)} failed:`, e?.message);
        return null;
      }
    },
  };
}

export type SendVia = 'lid-saved' | 'lid-lookup' | 'phone';

/** The socket part used here (Baileys onWhatsApp: { jid, exists, lid } per number on WhatsApp). */
export interface LookupSocket { onWhatsApp?: (...jids: string[]) => Promise<Array<{ jid: string; exists: unknown; lid?: unknown }> | undefined> }

/**
 * The JID to send to: the saved LID, else the LID WhatsApp reports for the number (saved for next
 * time), else the phone JID. Throws not_on_whatsapp when WhatsApp answers that the number has no
 * account. A failed lookup falls back to the phone JID (the old behaviour).
 */
export async function resolveSendJid(
  socket: LookupSocket, store: LidStore, workspaceId: string, phone: unknown, timeoutMs = 8000,
): Promise<{ jid: string; via: SendVia }> {
  const p = digits(phone);
  const phoneJid = `${p}@s.whatsapp.net`;
  const saved = await store.lookup(workspaceId, p);
  if (saved) return { jid: `${saved}@lid`, via: 'lid-saved' };
  if (typeof socket?.onWhatsApp !== 'function') return { jid: phoneJid, via: 'phone' };
  let found: Array<{ jid: string; exists: unknown; lid?: unknown }> | undefined;
  try {
    found = await Promise.race([
      socket.onWhatsApp(phoneJid),
      new Promise<undefined>((_, reject) => setTimeout(() => reject(new Error('lookup timeout')), timeoutMs)),
    ]);
  } catch (e: any) {
    console.warn(`[WA:${workspaceId.slice(0, 8)}] number lookup for ${mask(p)} failed, sending to the phone: ${e?.message}`);
    return { jid: phoneJid, via: 'phone' };
  }
  if (Array.isArray(found) && found.length === 0) throw new Error('not_on_whatsapp');
  const hit = found?.[0];
  if (hit && hit.exists === false) throw new Error('not_on_whatsapp');
  const lid = digits(hit?.lid);
  if (LID.test(lid) && lid !== p) {
    await store.remember(workspaceId, p, lid);
    return { jid: `${lid}@lid`, via: 'lid-lookup' };
  }
  return { jid: hit?.jid && String(hit.jid).endsWith('@s.whatsapp.net') ? String(hit.jid) : phoneJid, via: 'phone' };
}
