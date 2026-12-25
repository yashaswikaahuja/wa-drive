import fs from 'fs';
import path from 'path';
import {
  makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  fetchLatestWaWebVersion,
} from 'baileys';
import { createVersionResolver } from './wa-version.js';

// One resolver for every session: a stale version makes WhatsApp reject all of them with 405.
const waVersion = createVersionResolver({
  override: process.env.WA_WEB_VERSION,
  sources: [
    { name: 'web.whatsapp.com', fetch: () => fetchLatestWaWebVersion({ timeout: 10_000 }) as any },
    { name: 'baileys repo', fetch: () => fetchLatestBaileysVersion({ timeout: 10_000 }) as any },
  ],
});
import { Boom } from '@hapi/boom';
import { pino } from 'pino';
import { usePostgresAuthState, clearPostgresAuthState } from '@cybercontrol/wa-auth';
import { downloadMedia, getExtFromMsg, getThumbFromMsg, isIgnoredChat, isImageOrPdfDocument } from './media.js';
import { HARD_DESYNC_RE, isHardDesync, shouldWipeAuthKeys } from './auth-wipe-policy.js';
import { maskJid, maskPhone } from './log-safe.js';
import { createOutbox } from './outbox.js';
import { startRetryDelayMs } from './start-retry.js';

/** When the customer sent the message, in ms. Baileys gives seconds as a number or a protobuf Long. */
function messageTimeMs(msg: any): number {
  const t = msg?.messageTimestamp;
  const sec = typeof t === 'number' ? t : Number(t?.toNumber?.() ?? t?.low ?? t ?? 0);
  return Number.isFinite(sec) && sec > 0 ? sec * 1000 : Date.now();
}

// Hard Signal corruption may delete the saved login. A single old message that
// cannot be decrypted must not close the socket.
const DESYNC_WINDOW_MS = 60_000;
const HARD_DESYNC_HIT_THRESHOLD = 3;
const CONNECT_GRACE_MS = 45_000;

function isSocketLive(session: any) {
  if (!session?.socket) return false;
  if (session.status === 'qr_pending') return true;
  const ws = session.socket.ws;
  const open = ws?.isOpen === true || ws?.readyState === 1;
  if (session.status === 'connected' && open) return true;
  const age = Date.now() - (session.startedAt || 0);
  return session.status === 'connecting' && age < CONNECT_GRACE_MS;
}

/** Disappearing chats wrap the real image inside ephemeralMessage. */
function unwrapMessage(message: any) {
  let current = message || {};
  for (let i = 0; i < 6; i++) {
    const inner =
      current.ephemeralMessage?.message ||
      current.viewOnceMessage?.message ||
      current.viewOnceMessageV2?.message ||
      current.viewOnceMessageV2Extension?.message ||
      current.documentWithCaptionMessage?.message ||
      current.editedMessage?.message ||
      current.associatedChildMessage?.message ||
      null;
    if (!inner) break;
    current = inner;
  }
  return current;
}

function createDesyncTracker(matchRe: RegExp, threshold: number, onThreshold: any) {
  const hits: any = [];
  return {
    note(text: any) {
      if (!matchRe.test(String(text || ''))) return false;
      const now = Date.now();
      while (hits.length && now - hits[0] > DESYNC_WINDOW_MS) hits.shift();
      hits.push(now);
      if (hits.length >= threshold) {
        hits.length = 0;
        onThreshold(String(text).slice(0, 240));
        return true;
      }
      return false;
    },
    reset() {
      hits.length = 0;
    },
  };
}

/** Baileys logger that stays quiet but watches decrypt/session errors. */
function createBaileysLogger(trackers: any) {
  const list = Array.isArray(trackers) ? trackers : [trackers];
  const intercept = (args: any) => {
    try {
      const text = (args || [])
        .map((a: any) => {
          if (!a) return '';
          if (typeof a === 'string') return a;
          if (a instanceof Error) return a.message;
          if (typeof a === 'object') {
            return [a.msg, a.err?.message, a.error?.message, a.message].filter(Boolean).join(' ');
          }
          return String(a);
        })
        .join(' ');
      for (const tracker of list) tracker.note(text);
    } catch {
      /* ignore */
    }
  };
  // Level 'error' so decrypt failures (Baileys logger.error) still invoke hooks;
  // we swallow output and only feed the desync tracker.
  return pino({
    level: 'info',
    hooks: {
      logMethod(inputArgs: unknown[], method: any, level: number) {
        intercept(inputArgs);
        if (level >= 30 && typeof method === 'function') method.apply(this, inputArgs);
      },
    },
  });
}

/**
 * QR codes and status reach the hub only through `notifyParent` (authenticated HTTP).
 * @param {{
 *   config: ReturnType<import('./config.js').loadConfig>,
 *   parent: ReturnType<import('./parent.js').createParentBridge>,
 * }} deps
 */
export function createSessionManager({
  config,
  parent,
}: any) {
  const sessions = new Map();
  // Set by closeAllSockets() on shutdown; startSession() then creates no new sockets.
  let shuttingDown = false;
  // Starts that failed before a socket existed (saved login not loadable: Postgres down, box
  // overloaded). They used to be logged once and never tried again, so the cafe stayed offline
  // until someone opened its WhatsApp page (23-25 Dec 2026). Retried with growing waits instead.
  const startRetries = new Map<string, { timer: ReturnType<typeof setTimeout>; failures: number }>();
  function cancelStartRetry(workspaceId: string) {
    const pending = startRetries.get(workspaceId);
    if (pending) clearTimeout(pending.timer);
    startRetries.delete(workspaceId);
  }
  function retryStartLater(workspaceId: string, label: string, e: any) {
    if (shuttingDown) return;
    const prev = startRetries.get(workspaceId);
    if (prev) clearTimeout(prev.timer);
    const failures = (prev?.failures || 0) + 1;
    const delay = startRetryDelayMs(failures);
    console.error(
      `[WA:${workspaceId.slice(0, 8)}] ${label}: ${e?.message || e} (retry ${failures} in ${Math.round(delay / 1000)}s)`,
    );
    const timer = setTimeout(() => {
      startSession(workspaceId)
        .then(() => startRetries.delete(workspaceId))
        .catch((err: any) => retryStartLater(workspaceId, label, err));
    }, delay);
    startRetries.set(workspaceId, { timer, failures });
  }
  /** startSession for callers that cannot wait (boot resume): a failure is retried, not lost. */
  function startSessionRetrying(workspaceId: string) {
    return startSession(workspaceId).catch((e: any) => retryStartLater(workspaceId, 'Start failed', e));
  }
  const { AUTH_DIR, pgPool } = config;
  const { uploadToParent, notifyParent, resolveLid, fetchContactName } = parent;
  // Files the hub did not take yet (hub down, 5xx, Drive not linked) wait here and are retried.
  const outbox = createOutbox({
    dir: config.UPLOAD_OUTBOX_DIR,
    maxBytes: config.UPLOAD_OUTBOX_MAX_MB * 1024 * 1024,
    maxAgeMs: config.UPLOAD_OUTBOX_MAX_DAYS * 24 * 60 * 60_000,
    upload: (job, buffer) =>
      uploadToParent(job.workspaceId, buffer, job.fileName, job.phone, job.senderName, job.profilePicUrl),
    // A queued file given up for good: the chat card showed "waiting", now it must say "failed".
    onDrop: (job) =>
      void notifyParent(job.workspaceId, 'file_status', {
        phone: job.phone,
        fileName: job.fileName,
        senderName: job.senderName,
        status: 'failed',
      }),
  });
  outbox.start();

  async function ensureContactsTable() {
    // @ts-expect-error TS(2339): Property '_done' does not exist on type '() => Pro... Remove this comment to see the full error message
    if (!pgPool || ensureContactsTable._done) return;
    try {
      await pgPool.query(`
        CREATE TABLE IF NOT EXISTS workspace_wa_contacts (
          workspace_id UUID NOT NULL,
          phone TEXT NOT NULL,
          name TEXT NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          PRIMARY KEY (workspace_id, phone)
        )`);
      // @ts-expect-error TS(2339): Property '_done' does not exist on type '() => Pro... Remove this comment to see the full error message
      ensureContactsTable._done = true;
    } catch (e) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      console.warn('[WA] workspace_wa_contacts ensure failed:', e.message);
    }
  }

  async function persistContactName(workspaceId: any, phone: any, name: any) {
    if (!pgPool || !workspaceId || !phone || !name) return;
    const pn = String(phone).replace(/[^0-9]/g, '');
    if (pn.length < 8) return;
    try {
      await ensureContactsTable();
      await pgPool.query(
        `INSERT INTO workspace_wa_contacts(workspace_id, phone, name, updated_at)
         VALUES($1::uuid,$2,$3,now())
         ON CONFLICT(workspace_id, phone) DO UPDATE
           SET name = EXCLUDED.name, updated_at = now()
           WHERE workspace_wa_contacts.name IS DISTINCT FROM EXCLUDED.name`,
        [workspaceId, pn, name],
      );
    } catch (e) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      console.warn('[WA] persist contact failed:', e.message);
    }
  }

  async function loadPersistedContacts(session: any, workspaceId: any) {
    if (!pgPool || !workspaceId) return;
    try {
      await ensureContactsTable();
      const r = await pgPool.query(
        `SELECT phone, name FROM workspace_wa_contacts WHERE workspace_id = $1::uuid`,
        [workspaceId],
      );
      for (const row of r.rows) {
        session.contacts.set(`pn:${row.phone}`, { name: row.name, notify: null, imgUrl: null });
      }
      if (r.rows.length) {
        console.log(`[WA:${workspaceId.slice(0, 8)}] Loaded ${r.rows.length} saved contact-list names from DB`);
      }
    } catch (e) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      console.warn('[WA] load contacts failed:', e.message);
    }
  }

  function indexContact(session: any, contact: any, workspaceId: any) {
    if (!contact?.id) return;
    const id = String(contact.id);
    const phone =
      (contact.phoneNumber && String(contact.phoneNumber).replace(/@.*/, '')) ||
      (id.endsWith('@s.whatsapp.net') ? id.replace('@s.whatsapp.net', '') : null);
    const lid = contact.lid
      ? String(contact.lid).replace(/@.*/, '')
      : id.endsWith('@lid')
        ? id.replace('@lid', '')
        : null;
    const prev =
      (phone && session.contacts.get(`pn:${phone}`)) ||
      (lid && session.contacts.get(`lid:${lid}`)) ||
      session.contacts.get(`id:${id}`) ||
      null;
    // Baileys: `name` = saved address-book name ONLY; `notify` = their WA push name.
    const savedName = (contact.name && String(contact.name).trim()) || null;
    const entry = {
      name: savedName || prev?.name || null,
      notify: contact.notify || contact.verifiedName || prev?.notify || null,
      imgUrl: typeof contact.imgUrl === 'string' ? contact.imgUrl : prev?.imgUrl || null,
    };
    if (phone) session.contacts.set(`pn:${phone}`, entry);
    if (lid) session.contacts.set(`lid:${lid}`, entry);
    session.contacts.set(`id:${id}`, entry);
    if (savedName && phone) persistContactName(workspaceId, phone, savedName);
  }

  async function lookupLocalContact(session: any, {
    phone,
    senderJid,
    workspaceId
  }: any) {
    if (!session?.contacts) return null;
    const mem =
      (phone && session.contacts.get(`pn:${phone}`)) ||
      (senderJid && session.contacts.get(`id:${senderJid}`)) ||
      (senderJid?.endsWith('@lid') && session.contacts.get(`lid:${senderJid.replace('@lid', '')}`)) ||
      null;
    if (mem?.name) return mem;
    if (pgPool && workspaceId && phone && /^\d{8,}$/.test(phone)) {
      try {
        await ensureContactsTable();
        const r = await pgPool.query(
          `SELECT name FROM workspace_wa_contacts WHERE workspace_id=$1::uuid AND phone=$2 LIMIT 1`,
          [workspaceId, phone],
        );
        if (r.rows[0]?.name) {
          const entry = { name: r.rows[0].name, notify: mem?.notify || null, imgUrl: mem?.imgUrl || null };
          session.contacts.set(`pn:${phone}`, entry);
          return entry;
        }
      } catch {
        /* ignore */
      }
    }
    return mem;
  }

  async function startSession(workspaceId: any) {
    if (shuttingDown) return;
    const existing = sessions.get(workspaceId);
    if (isSocketLive(existing)) {
      console.log(`[WA:${workspaceId.slice(0, 8)}] Session already active`);
      return;
    }
    if (existing?.socket) {
      console.warn(`[WA:${workspaceId.slice(0, 8)}] Replacing dead socket (status=${existing.status})`);
      existing.replacing = true;
      existing.stopping = true;
      try { existing.socket.end(undefined); } catch { /* already closed */ }
      existing.socket = null;
      if (existing.reconnectTimer) {
        clearTimeout(existing.reconnectTimer);
        existing.reconnectTimer = null;
      }
    }

    const sessionDir = path.join(AUTH_DIR, workspaceId);
    let state;
    let saveCreds;
    if (pgPool) {
      ({ state, saveCreds } = await usePostgresAuthState(pgPool, workspaceId));
    } else {
      fs.mkdirSync(sessionDir, { recursive: true });
      ({ state, saveCreds } = await useMultiFileAuthState(sessionDir));
    }
    const version = await waVersion.get();
    // Catch images that arrived while the socket was dead, without replaying
    // the whole archive (that decrypt storm is what dropped the connection).
    let historyAfterSec = Math.floor(Date.now() / 1000) - 3 * 24 * 60 * 60;
    if (pgPool) {
      try {
        const latest = await pgPool.query(
          `SELECT extract(epoch from max(uploaded_at))::bigint AS ts
           FROM drive_files WHERE workspace_id = $1 AND source = 'whatsapp'`,
          [workspaceId],
        );
        const ts = Number(latest.rows[0]?.ts || 0);
        if (ts > 0) historyAfterSec = ts - 120;
      } catch {
        /* table missing or no rows — keep the 3-day window */
      }
    }

    const prior = sessions.get(workspaceId);
    if (prior?.reconnectTimer) {
      clearTimeout(prior.reconnectTimer);
      prior.reconnectTimer = null;
    }

    const session = {
      socket: null,
      qr: null,
      status: 'connecting',
      phone: null,
      contacts: new Map(),
      workspaceId,
      // Soft reconnect counter. It never deletes the saved login.
      reconnectAttempts: prior?.reconnectAttempts || 0,
      reconnectTimer: null,
      lastDisconnectReason: prior?.lastDisconnectReason || null,
      lastDisconnectAt: prior?.lastDisconnectAt || null,
      lastUploadAt: prior?.lastUploadAt || null,
      lastDesyncAt: prior?.lastDesyncAt || null,
      failedMediaDownloads: 0,
      startedAt: Date.now(),
      stopping: false,
      replacing: false,
      forcingReauth: false,
      desyncReauthDone: false,
    };

    const recentMessages = new Map<string, any>();
    const rememberMessage = (msg: any) => {
      const id = msg?.key?.id;
      if (!id || !msg?.message) return;
      recentMessages.set(id, msg.message);
      if (recentMessages.size > 400) {
        const oldest = recentMessages.keys().next().value;
        if (oldest) recentMessages.delete(oldest);
      }
    };

    const hardTracker = createDesyncTracker(HARD_DESYNC_RE, HARD_DESYNC_HIT_THRESHOLD, (reason: any) => {
      forceReauthWhileConnected(reason).catch((e) =>
        console.error(`[WA:${workspaceId.slice(0, 8)}] Desync re-auth failed:`, e.message),
      );
    });

    async function forceReauthWhileConnected(reason: any) {
      if (!isHardDesync(reason)) return;
      if (!shouldWipeAuthKeys({ loggedOut: false, hardDesync: true })) return;
      if (!session || session.forcingReauth || session.stopping || session.desyncReauthDone) return;
      if (session.status !== 'connected' && session.status !== 'connecting') return;
      session.forcingReauth = true;
      session.desyncReauthDone = true;
      session.lastDesyncAt = new Date().toISOString();
      session.lastDisconnectReason = `desync_while_connected:${reason}`;
      session.lastDisconnectAt = session.lastDesyncAt;
      console.warn(
        `[WA:${workspaceId.slice(0, 8)}] Hard desync while connected — forcing re-auth (${reason})`,
      );
      notifyParent(workspaceId, 'reauth_required', {
        desynced: true,
        reason,
        whileConnected: true,
      });
      try {
        if (pgPool) await clearPostgresAuthState(pgPool, workspaceId);
        else fs.rmSync(sessionDir, { recursive: true, force: true });
      } catch (e) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        console.error(`[WA:${workspaceId.slice(0, 8)}] Failed to clear auth on desync:`, e.message);
      }
      session.reconnectAttempts = 0;
      session.status = 'qr_pending';
      hardTracker.reset();
      try {
        // @ts-expect-error TS(2339): Property 'end' does not exist on type 'never'.
        session.socket?.end?.(undefined);
      } catch {
        /* ignore */
      }
    }

    // Shutdown began while this start was awaiting the auth state or version: do not create a
    // socket that closeAllSockets() has already missed.
    if (shuttingDown) return;

    const sock = makeWASocket({
      ...(version ? { version } : {}),
      // @ts-expect-error TS(2322): Type '{ creds: any; keys: { get: (type: string, id... Remove this comment to see the full error message
      auth: state,
      logger: createBaileysLogger(hardTracker),
      // Required so a failed decrypt can be retried and the sender re-encrypts.
      getMessage: async (key: any) => recentMessages.get(key?.id) || undefined,
      printQRInTerminal: false,
      markOnlineOnConnect: false,
      browser: ['CyberControl', 'Chrome', '1.0'],
      // Full archive caused "No matching sessions found" and a restart loop.
      // Only messages newer than the last saved WhatsApp file are accepted.
      syncFullHistory: false,
      shouldSyncHistoryMessage: (msg: any) => {
        const ts = Number(msg?.messageTimestamp || 0);
        return ts >= historyAfterSec;
      },
    });
    // @ts-expect-error TS(2322): Type '{ logger: ILogger; getOrderDetails: (orderId... Remove this comment to see the full error message
    session.socket = sock;
    sessions.set(workspaceId, session);
    await loadPersistedContacts(session, workspaceId);

    sock.ev.on('creds.update', saveCreds);

    // Cafe WhatsApp address book — this is where "saved contact" names live.
    sock.ev.on('contacts.upsert', (list) => {
      for (const c of list || []) indexContact(session, c, workspaceId);
    });
    sock.ev.on('contacts.update', (list) => {
      for (const c of list || []) indexContact(session, c, workspaceId);
    });
    sock.ev.on('messaging-history.set', ({ contacts }) => {
      for (const c of contacts || []) indexContact(session, c, workspaceId);
      if (contacts?.length) {
        console.log(`[WA:${workspaceId.slice(0, 8)}] Indexed ${session.contacts.size} contact keys from history`);
      }
    });

    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        // @ts-expect-error TS(2322): Type 'string' is not assignable to type 'null'.
        session.qr = qr;
        session.status = 'qr_pending';
        notifyParent(workspaceId, 'qr', { qr });
      }

      if (connection === 'open') {
        session.status = 'connected';
        session.qr = null;
        // @ts-expect-error TS(2322): Type 'string | null' is not assignable to type 'nu... Remove this comment to see the full error message
        session.phone = sock.user?.id?.split(':')[0] || null;
        session.reconnectAttempts = 0;
        session.lastDisconnectReason = null;
        session.forcingReauth = false;
        session.desyncReauthDone = false;
        session.failedMediaDownloads = 0;
        hardTracker.reset();
        if (session.reconnectTimer) {
          clearTimeout(session.reconnectTimer);
          session.reconnectTimer = null;
        }
        console.log(`[WA:${workspaceId.slice(0, 8)}] Connected as ${maskPhone(session.phone)}`);
        sock.sendPresenceUpdate('unavailable').catch(() => {});
        // Force address-book / app-state sync so contacts.upsert gets saved names.
        sock
          .resyncAppState(
            ['critical_block', 'critical_unblock_low', 'regular_high', 'regular_low', 'regular'],
            true,
          )
          .then(() => {
            console.log(`[WA:${workspaceId.slice(0, 8)}] App-state sync requested (contacts)`);
          })
          .catch((e) => {
            console.warn(`[WA:${workspaceId.slice(0, 8)}] App-state sync failed:`, e.message);
          });
        notifyParent(workspaceId, 'connected', { phone: session.phone });
      }

      if (connection === 'close') {
        if (session.replacing) return;
        const disconnectError = lastDisconnect?.error;
        const reason = new Boom(disconnectError)?.output?.statusCode;
        const errorMessage = String(disconnectError?.message || disconnectError || '');
        const loggedOut = reason === DisconnectReason.loggedOut;
        const hardDesync = session.desyncReauthDone || isHardDesync(errorMessage);
        const nextAttempt = session.reconnectAttempts + 1;
        const wipeAndReauth = shouldWipeAuthKeys({ loggedOut, hardDesync });

        session.reconnectAttempts = nextAttempt;
        // 405: WhatsApp rejected the client version; fetch a fresh one before reconnecting.
        if (reason === 405) waVersion.markRejected();
        // reason is a numeric Baileys/Boom statusCode (e.g. 408). Always store a
        // string — calling .startsWith on a leftover number crashes the process
        // (uncaught TypeError → Docker restart loop → desync → auth wipe → QR).
        const priorReason = String(session.lastDisconnectReason ?? '');
        session.lastDisconnectReason = priorReason.startsWith('desync_while_connected:')
          ? priorReason
          : reason != null
            ? String(reason)
            : errorMessage || 'unknown';
        session.lastDisconnectAt = new Date().toISOString();
        session.status = wipeAndReauth ? 'logged_out' : 'disconnected';
        session.socket = null;

        // Intentional stop / force-restart: no reconnect scheduling.
        // Still tell the hub so owner-panel whatsapp_numbers.disconnected_at updates.
        // Auth wipe for logout is owned by stopSession so force end() does not wipe.
        if (session.stopping) {
          session.status = 'disconnected';
          notifyParent(workspaceId, 'disconnected', {
            loggedOut,
            reason: reason || null,
            intentional: true,
          });
          return;
        }

        // Already wiped + notified by forceReauthWhileConnected — just restart for QR.
        if (session.desyncReauthDone) {
          session.status = 'qr_pending';
          session.forcingReauth = false;
          console.log(
            `[WA:${workspaceId.slice(0, 8)}] Closed after desync-while-connected re-auth — awaiting QR`,
          );
        } else {
          console.log(
            `[WA:${workspaceId.slice(0, 8)}] Disconnected: ${reason} loggedOut=${loggedOut}` +
              ` attempt=${nextAttempt} hardDesync=${hardDesync} wipe=${wipeAndReauth}`,
          );
          if (wipeAndReauth) {
            notifyParent(workspaceId, 'reauth_required', {
              loggedOut,
              reason: reason || null,
              attempt: nextAttempt,
              desynced: hardDesync,
            });
          }

          if (wipeAndReauth) {
            try {
              if (pgPool) await clearPostgresAuthState(pgPool, workspaceId);
              else fs.rmSync(sessionDir, { recursive: true, force: true });
            } catch (e) {
              // @ts-expect-error TS(2571): Object is of type 'unknown'.
              console.error(`[WA:${workspaceId.slice(0, 8)}] Failed to clear auth:`, e.message);
            }
            session.reconnectAttempts = 0;
            session.status = 'qr_pending';
          }
        }

        const delay = wipeAndReauth || loggedOut
          ? 1000
          : Math.min(5000 * 2 ** Math.max(0, nextAttempt - 1), 30000);

        if (!session.reconnectTimer) {
          // @ts-expect-error TS(2322): Type 'Timeout' is not assignable to type 'null'.
          session.reconnectTimer = setTimeout(() => {
            session.reconnectTimer = null;
            startSession(workspaceId).catch((e) => retryStartLater(workspaceId, 'Reconnect failed', e));
          }, delay);
        }
      }
    });

    sock.ev.on('messages.upsert', async ({ messages }) => {
      for (const msg of messages) {
        if (msg.key.fromMe) continue;
        // Channels (@newsletter) and status updates are not customers sending documents: their
        // media cannot be downloaded by a linked device ("empty media key") and each one used
        // to cost a resolver lookup.
        if (isIgnoredChat(msg.key.remoteJid)) continue;
        rememberMessage(msg);
        if (!msg.message && msg.messageStubType) {
          console.warn(
            `[WA:${workspaceId.slice(0, 8)}] Undecryptable message from ${maskJid(msg.key.remoteJid)} stub=${msg.messageStubType}`,
          );
          continue;
        }
        const innerMsg = unwrapMessage(msg.message);
        // Images and PDFs only (form documents); Word, zip, apk and the like are not kept.
        const hasMedia = innerMsg.imageMessage || isImageOrPdfDocument(innerMsg.documentMessage);
        if (!hasMedia) continue;

        const rawJid = msg.key.remoteJid || '';
        const participantJid = msg.key.participant || '';
        const senderJid = rawJid.endsWith('@g.us') ? participantJid : rawJid;
        // Prefer phone from message metadata when WhatsApp includes it with LID chats.
        const altPn =
          // @ts-expect-error TS(2339): Property 'remoteJidAlt' does not exist on type 'IM... Remove this comment to see the full error message
          msg.key.remoteJidAlt?.replace(/@.*/, '') ||
          msg.key.senderPn?.replace(/@.*/, '') ||
          msg.key.participantPn?.replace(/@.*/, '') ||
          null;
        let phone = altPn;
        let profilePicUrl = null;
        // Address-book name only (never OCR/profile, never WA pushname).
        let contactListName = null;

        if (senderJid.endsWith('@s.whatsapp.net')) {
          phone = senderJid.replace('@s.whatsapp.net', '');
        } else if (senderJid.endsWith('@lid')) {
          const lidNum = senderJid.replace('@lid', '');
          try {
            const data = await resolveLid(lidNum);
            phone = data.phone || phone || lidNum;
            profilePicUrl = data.dpUrl || null;
            // Name comes from cafe address book only (looked up below) — not resolver.
            console.log(`[WA] LID ${maskPhone(lidNum)} → ${data.phone ? maskPhone(phone) : 'unresolved'}`);
          } catch (e) {
            // @ts-expect-error TS(2571): Object is of type 'unknown'.
            console.warn(`[WA] LID ${maskPhone(lidNum)} resolver error: ${e.message}`);
            phone = phone || lidNum;
          }
        } else {
          phone = phone || senderJid.replace(/@.*/, '') || rawJid.replace(/@.*/, '');
          console.warn(`[WA] sender JID has unknown format: ${maskJid(senderJid)} (rawJid=${maskJid(rawJid)})`);
        }

        // Stable per WhatsApp message (time it was sent + message id). A retry from the outbox
        // sends the same name, and the hub skips a name it already stored for this customer.
        const ext = getExtFromMsg(msg);
        const sentMs = messageTimeMs(msg);
        const msgId = String(msg.key.id || sentMs).replace(/[^A-Za-z0-9]/g, '');
        const fileName = `${phone}_${sentMs}_${msgId.slice(-8)}.${ext}`;
        // Tell the Hub now, before the lookups and the download below (seconds; about 50 s when
        // the resolver hangs), so the chat shows a "receiving" card at once. The upload's
        // new_whatsapp_file carries the same fileName and replaces the card. Not awaited.
        // The first event also carries WhatsApp's own small preview (blurred on the card).
        const thumb = getThumbFromMsg(msg);
        const fileStatus = (status: 'downloading' | 'waiting' | 'failed') =>
          void notifyParent(workspaceId, 'file_status', {
            phone,
            fileName,
            senderName: msg.pushName || phone,
            status,
            ...(status === 'downloading' && thumb ? { thumb } : {}),
          });
        fileStatus('downloading');

        // 1) Cafe WA address book (Baileys + DB) — ONLY source for contact-list names.
        const local = await lookupLocalContact(session, { phone, senderJid, workspaceId });
        if (local?.name) contactListName = local.name;
        if (!profilePicUrl && local?.imgUrl) profilePicUrl = local.imgUrl;

        // 2) Baileys profile picture for the phone JID (works more often than LID).
        if (!profilePicUrl && phone && /^\d{8,}$/.test(phone)) {
          try {
            profilePicUrl = await sock.profilePictureUrl(`${phone}@s.whatsapp.net`, 'image');
          } catch {
            try {
              profilePicUrl = await sock.profilePictureUrl(senderJid, 'image');
            } catch {
              /* privacy / none */
            }
          }
        }

        // 3) Resolver — DP + LID support only. Do NOT use resolver contact names:
        // resolver is often a different WhatsApp than the cafe phone's address book.
        if (phone && /^\d{8,}$/.test(phone)) {
          try {
            const data = await fetchContactName(phone);
            if (!profilePicUrl && data.dpUrl) profilePicUrl = data.dpUrl;
            // Says which name sources answered, never the names themselves.
            console.log(
              `[WA] phone ${maskPhone(phone)} contactList=${contactListName ? 'yes' : '-'}` +
                ` local=${local?.name ? 'yes' : '-'} resolverSaved=${data.savedName ? 'yes' : '-'}` +
                ` (ignored for label) dp=${profilePicUrl ? 'yes' : 'no'}`,
            );
          } catch (e) {
            // @ts-expect-error TS(2571): Object is of type 'unknown'.
            console.warn(`[WA] phone ${maskPhone(phone)} resolver failed: ${e.message}`);
          }
        }

        // Display: cafe contact-list name first; else live WA push name; else phone.
        // Never use document/OCR profile names, never resolver address book.
        const pushName = contactListName || msg.pushName || phone;

        try {
          const download = await downloadMedia(sock, msg);
          const buffer = download.buffer;
          if (!buffer) {
            console.warn(
              `[WA:${workspaceId.slice(0, 8)}] Media download failed after ${download.attempts} attempts` +
                ` (.${ext} from ${maskPhone(phone)}): ${download.error} — message skipped`,
            );
            fileStatus('failed');
            continue;
          }

          const result = await outbox.deliver(
            {
              id: `${workspaceId.slice(0, 8)}_${msgId}`,
              workspaceId,
              phone,
              senderName: pushName,
              profilePicUrl,
              fileName,
              receivedAt: Date.now(),
            },
            buffer,
          );
          if (result === 'sent') {
            session.lastUploadAt = new Date().toISOString();
            session.failedMediaDownloads = 0;
            console.log(`[WA:${workspaceId.slice(0, 8)}] Uploaded .${ext} from ${maskPhone(phone)}`);
          } else if (result === 'queued') {
            // The Hub did not take it yet (restarting, Drive not linked); the outbox retries.
            fileStatus('waiting');
          } else {
            fileStatus('failed');
          }
        } catch (e) {
          const message = e instanceof Error ? e.message : String(e);
          console.error(`[WA:${workspaceId.slice(0, 8)}] Media error:`, message);
          hardTracker.note(message);
          fileStatus('failed');
        }
      }
    });
  }

  async function stopSession(workspaceId: any) {
    cancelStartRetry(workspaceId);
    const session = sessions.get(workspaceId);
    const sessionDir = path.join(AUTH_DIR, workspaceId);
    if (session?.socket) {
      session.stopping = true;
      await session.socket.logout().catch(() => {});
      session.socket = null;
      session.status = 'disconnected';
    }
    if (session?.reconnectTimer) {
      clearTimeout(session.reconnectTimer);
      session.reconnectTimer = null;
    }
    // Wipe auth on intentional stop so a later start cannot reload logged-out keys.
    // (close handler returns early when stopping=true, so wipe lives here.)
    try {
      if (pgPool) await clearPostgresAuthState(pgPool, workspaceId);
      else fs.rmSync(sessionDir, { recursive: true, force: true });
    } catch (e) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      console.error(`[WA:${workspaceId.slice(0, 8)}] Failed to clear auth on stop:`, e.message);
    }
    sessions.delete(workspaceId);
  }

  /**
   * Shutdown: close every socket without logging it out, so the next process resumes from the
   * saved auth state. `replacing` makes the close handler skip reconnects and hub notifications.
   * After this, startSession() refuses to create sockets, including starts already awaiting.
   */
  function closeAllSockets() {
    shuttingDown = true;
    for (const id of [...startRetries.keys()]) cancelStartRetry(id);
    for (const session of sessions.values() as Iterable<any>) {
      if (session.reconnectTimer) {
        clearTimeout(session.reconnectTimer);
        session.reconnectTimer = null;
      }
      if (!session.socket) continue;
      session.replacing = true;
      session.stopping = true;
      try {
        session.socket.end(undefined);
      } catch {
        /* already closed */
      }
      session.socket = null;
    }
  }

  return { sessions, startSession, startSessionRetrying, stopSession, closeAllSockets };
}
