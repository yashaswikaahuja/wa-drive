import { google } from 'googleapis';
import { pool, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI } from '@cybercontrol/backend-core';

// Used only to start the OAuth redirect and exchange the code.
// It must not stay signed in as a cafe. Tenant reads and writes use
// getDriveForWorkspace, which loads that workspace's own secret.
export const oauth2Client: any = new google.auth.OAuth2(GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI);

/** Shared Drive tokens are not loaded. A process-wide client listed every cafe's folders. */
export async function loadDriveTokenFromDB() {
  oauth2Client.setCredentials({});
}

/** Always null. Call getDriveForWorkspace. A shared client is how this leak returned. */
export function getDrive() {
  return null;
}

export function getDriveAccessToken() {
  return null;
}

function driveClientFromTokens(wsId: string, accessToken?: string, refreshToken?: string) {
  const wsAuth = new google.auth.OAuth2(GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI);
  wsAuth.setCredentials({
    access_token: accessToken || undefined,
    refresh_token: refreshToken || undefined,
  });
  wsAuth.on('tokens', async (tokens: any) => {
    try {
      if (tokens.refresh_token)
        await pool.query(`INSERT INTO workspace_secrets(workspace_id,key,value,updated_at) VALUES($1,'drive_refresh_token',$2,now()) ON CONFLICT(workspace_id,key) DO UPDATE SET value=$2,updated_at=now()`, [wsId, tokens.refresh_token]);
      if (tokens.access_token)
        await pool.query(`INSERT INTO workspace_secrets(workspace_id,key,value,updated_at) VALUES($1,'drive_access_token',$2,now()) ON CONFLICT(workspace_id,key) DO UPDATE SET value=$2,updated_at=now()`, [wsId, tokens.access_token]);
    } catch {}
  });
  return google.drive({ version: 'v3', auth: wsAuth });
}

/**
 * True when Google refused the workspace's saved sign-in (`invalid_grant`): the cafe revoked
 * access, changed its Google password, or the refresh token expired. Retrying cannot fix it;
 * only linking Drive again can.
 */
export function isDriveGrantError(e: any): boolean {
  const code = e?.response?.data?.error ?? e?.errors?.[0]?.reason ?? '';
  return code === 'invalid_grant' || /\binvalid_grant\b/.test(String(e?.message || ''));
}

/**
 * Remember that this workspace's Drive sign-in is dead. From then on getDriveForWorkspace returns
 * null and GET /drive/status answers not connected, until the cafe links Drive again (the OAuth
 * callback clears the mark). The tokens are kept; they are simply no longer used.
 */
export async function markDriveRevoked(wsId: string, opts: { refreshToken?: string } = {}): Promise<void> {
  if (!wsId) return;
  try {
    // With refreshToken: only while that token is still the saved one. A check that started
    // before an admin linked Drive again must not mark the new sign-in revoked.
    const r = opts.refreshToken
      ? await pool.query(
        `INSERT INTO workspace_secrets(workspace_id,key,value,updated_at)
         SELECT $1,'drive_revoked_at',$2,now()
         WHERE EXISTS (SELECT 1 FROM workspace_secrets WHERE workspace_id=$1 AND key='drive_refresh_token' AND value=$3)
         ON CONFLICT(workspace_id,key) DO NOTHING`,
        [wsId, new Date().toISOString(), opts.refreshToken]
      )
      : await pool.query(
        `INSERT INTO workspace_secrets(workspace_id,key,value,updated_at) VALUES($1,'drive_revoked_at',$2,now())
         ON CONFLICT(workspace_id,key) DO NOTHING`,
        [wsId, new Date().toISOString()]
      );
    if (r.rowCount) console.warn('[Drive] Sign-in revoked by Google (invalid_grant) for workspace:', wsId.slice(0, 8));
  } catch (e: any) {
    console.warn('[Drive] could not record revoked sign-in:', e.message);
  }
}

/** Clear the revoked mark after a fresh link. */
export async function clearDriveRevoked(wsId: string): Promise<void> {
  if (!wsId) return;
  await pool.query("DELETE FROM workspace_secrets WHERE workspace_id=$1 AND key='drive_revoked_at'", [wsId]);
  grantChecks.delete(wsId);
  grantInFlight.delete(wsId);
}

type GrantResult = 'ok' | 'revoked' | 'unknown';
const GRANT_CHECK_TTL_MS = 60_000;
const GRANT_CHECK_TIMEOUT_MS = 8_000;
const grantChecks = new Map<string, { at: number; result: GrantResult }>();
/** One Google refresh at a time per workspace: Settings open in several tabs share it. */
const grantInFlight = new Map<string, Promise<GrantResult>>();

/** Ask Google for a fresh access token with the saved refresh token. Rejects with invalid_grant when revoked. */
async function refreshWithGoogle(refreshToken: string): Promise<void> {
  const auth = new google.auth.OAuth2(GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI);
  auth.setCredentials({ refresh_token: refreshToken });
  await auth.refreshAccessToken();
}

/**
 * Check with Google that the workspace's saved Drive sign-in still works, so Settings stops
 * saying "Connected" the moment a cafe removes CyberControl from its Google account (not only
 * after an upload fails). `invalid_grant` marks Drive revoked. A network error or timeout is
 * 'unknown' and changes nothing. One answer per workspace is reused for a minute.
 */
export async function checkDriveGrant(
  wsId: string,
  refreshToken: string,
  refresh: (token: string) => Promise<void> = refreshWithGoogle,
): Promise<GrantResult> {
  const cached = grantChecks.get(wsId);
  if (cached && Date.now() - cached.at < GRANT_CHECK_TTL_MS) return cached.result;
  const running = grantInFlight.get(wsId);
  if (running) return running;
  // Every caller waits on this same guarded promise, so all of them see the relink check below.
  let check!: Promise<GrantResult>;
  check = (async () => {
    const result = await askGoogle(wsId, refreshToken, refresh);
    // Drive was linked again while it ran (clearDriveRevoked dropped it): the answer is about
    // the old sign-in, so it is neither cached nor reported as revoked.
    if (grantInFlight.get(wsId) !== check) return result === 'revoked' ? 'unknown' : result;
    grantChecks.set(wsId, { at: Date.now(), result });
    return result;
  })().finally(() => {
    if (grantInFlight.get(wsId) === check) grantInFlight.delete(wsId);
  });
  grantInFlight.set(wsId, check);
  return check;
}

async function askGoogle(
  wsId: string,
  refreshToken: string,
  refresh: (token: string) => Promise<void>,
): Promise<GrantResult> {
  let result: GrantResult;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      refresh(refreshToken),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('grant check timed out')), GRANT_CHECK_TIMEOUT_MS); }),
    ]);
    result = 'ok';
  } catch (e: any) {
    result = isDriveGrantError(e) ? 'revoked' : 'unknown';
  } finally {
    if (timer) clearTimeout(timer);
  }
  if (result === 'revoked') await markDriveRevoked(wsId, { refreshToken });
  return result;
}

/** Drive client for one workspace. No shared token, no fallback. Null when the sign-in was revoked. */
export async function getDriveForWorkspace(wsId: string) {
  if (!wsId) return null;
  const tokRow = await pool.query(
    "SELECT key, value FROM workspace_secrets WHERE workspace_id = $1 AND key IN ('drive_access_token','drive_refresh_token','drive_revoked_at')",
    [wsId]
  );
  const wsTokens: Record<string, string> = {};
  tokRow.rows.forEach((r: any) => (wsTokens[r.key] = r.value));
  if (wsTokens.drive_revoked_at) return null;
  if (!wsTokens.drive_refresh_token && !wsTokens.drive_access_token) return null;
  return driveClientFromTokens(wsId, wsTokens.drive_access_token, wsTokens.drive_refresh_token);
}

export async function findOrCreateFolder(drive: any, name: string, parentId?: string) {
  const parentClause = parentId ? `'${parentId}' in parents` : `'root' in parents`;
  const q = `name='${name}' and mimeType='application/vnd.google-apps.folder' and trashed=false and ${parentClause}`;
  const res = await drive.files.list({ q, fields: 'files(id)', spaces: 'drive', pageSize: 1 });
  if (res.data.files?.length) return res.data.files[0].id;
  const f = await drive.files.create({
    requestBody: { name, mimeType: 'application/vnd.google-apps.folder', parents: [parentId ?? 'root'] },
    fields: 'id',
  });
  return f.data.id;
}

/** Download a file's raw bytes from Drive by id (used by the extraction recovery sweeper to
 *  re-process a document whose in-memory extraction was lost on a restart). */
export async function downloadFileFromDrive(drive: any, fileId: string): Promise<Buffer> {
  const res = await drive.files.get(
    { fileId, alt: 'media' },
    { responseType: 'arraybuffer' }
  );
  return Buffer.from(res.data as ArrayBuffer);
}

/** Drive thumbnailLink is typically `…=s220`. Bump the size token for Hub tiles. */
export function sizedThumbnailLink(link: string, sizePx = 240): string {
  if (!link) return link;
  if (/=s\d+\b/.test(link)) return link.replace(/=s\d+\b/, `=s${sizePx}`);
  if (/[?&]sz=/.test(link)) return link.replace(/([?&]sz=)[^&]+/, `$1s${sizePx}`);
  const sep = link.includes('?') ? '&' : '?';
  return `${link}${sep}sz=s${sizePx}`;
}

async function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      p,
      new Promise<T>((_, rej) => {
        timer = setTimeout(() => rej(new Error(label)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function readImageBuffer(url: string): Promise<{ buffer: Buffer; contentType: string } | null> {
  try {
    const resp = await withTimeout(fetch(url, { redirect: 'follow' }), 2500, 'thumb_fetch_timeout');
    if (!resp.ok) return null;
    const contentType = (resp.headers.get('content-type') || 'image/jpeg').split(';')[0].trim();
    if (!contentType.startsWith('image/')) return null;
    const buffer = Buffer.from(await withTimeout(resp.arrayBuffer(), 2500, 'thumb_body_timeout'));
    if (buffer.length < 32) return null;
    return { buffer, contentType };
  } catch {
    return null;
  }
}

/**
 * Small JPEG of page-1 / image preview from Drive's own thumbnail, not the full file.
 * Returns null when Drive has not generated a thumbnail yet.
 */
export async function fetchDriveThumbnail(
  drive: any,
  fileId: string,
  sizePx = 240,
): Promise<{ buffer: Buffer; contentType: string } | null> {
  try {
    const meta: any = await withTimeout(
      drive.files.get({ fileId, fields: 'thumbnailLink,hasThumbnail' }),
      2500,
      'thumb_meta_timeout',
    );
    const link = String(meta?.data?.thumbnailLink || '').trim();
    if (!link) return null;
    return await readImageBuffer(sizedThumbnailLink(link, sizePx));
  } catch {
    return null;
  }
}

export async function uploadFileToDrive(drive: any, buffer: Buffer, fileName: string, mimetype: string, phone: string, senderName: string) {
  const customersId = await findOrCreateFolder(drive, 'customers');
  const phoneId = await findOrCreateFolder(drive, phone, customersId);
  const { Readable } = await import('stream');
  const file = await Promise.race([
    drive.files.create({
      requestBody: {
        name: fileName,
        parents: [phoneId],
        description: JSON.stringify({ customerName: senderName }),
      },
      media: { mimeType: mimetype, body: Readable.from(buffer) },
      fields: 'id,webContentLink',
    }),
    new Promise((_, rej) => setTimeout(() => rej(new Error('Drive upload timeout (30s)')), 30000)),
  ]) as any;
  const fileId = file.data.id;
  await drive.permissions.create({ fileId, requestBody: { role: 'reader', type: 'anyone' } });
  return { fileId, webContentLink: file.data.webContentLink };
}
