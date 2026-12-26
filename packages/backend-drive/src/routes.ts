import { Router, type Router as ExpressRouter } from 'express';
import { pool, logActivity, authMiddleware, requireRole, signPurposeToken, verifyPurposeToken, APP_ORIGIN } from '@cybercontrol/backend-core';
import { oauth2Client, getDriveForWorkspace, fetchDriveThumbnail, clearDriveRevoked, checkDriveGrant } from './service.js';
import { parseFitQuery, fitFile, FIT_MAX_BYTES, type FitResult } from './fit.js';

const router: ExpressRouter = Router();

const DRIVE_STATE_PURPOSE = 'drive_oauth';
// One OAuth round trip (consent screen + redirect) fits easily in 10 minutes.
const DRIVE_STATE_TTL = '10m';
// Nonces already used by a callback. One backend instance today; a second instance
// would only allow a replay within the 10-minute expiry, never a different workspace.
const usedStateNonces = new Map<string, number>();

function rememberNonce(nonce: string, expSeconds: number): boolean {
  const now = Date.now();
  for (const [n, exp] of usedStateNonces) if (exp * 1000 < now) usedStateNonces.delete(n);
  if (usedStateNonces.has(nonce)) return false;
  usedStateNonces.set(nonce, expSeconds);
  return true;
}

function drivePage(message: string, status: 'ok' | 'error') {
  const safe = message.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const notify = status === 'ok'
    ? `window.opener&&window.opener.postMessage({type:"DRIVE_CONNECTED"},${JSON.stringify(APP_ORIGIN)});window.close();`
    : '';
  return `<!doctype html><meta charset="utf-8"><p style="font-family:system-ui;padding:24px">${safe}</p><script>${notify}</script>`;
}

// OAuth2 Step 1 — a cafe admin asks for a consent URL. The state is signed and names
// the admin's own workspace, so nobody can link a Drive to someone else's cafe.
router.post('/auth-url', authMiddleware, requireRole('admin'), (req: any, res) => {
  const state = signPurposeToken(DRIVE_STATE_PURPOSE, { ws: req.user.workspaceId, uid: req.user.userId }, DRIVE_STATE_TTL);
  const url = oauth2Client.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    scope: ['https://www.googleapis.com/auth/drive.file'],
    state,
  });
  res.json({ url });
});

// The old unauthenticated entry point. It took any workspace id from the query string.
router.get('/auth', (_req, res) => {
  res.status(410).send(drivePage('This link has expired. Open CyberControl → Settings and click Connect Drive again.', 'error'));
});

// OAuth2 Step 2 — callback
router.get('/callback', async (req, res) => {
  const code = req.query.code as string;
  if (!code) { res.status(400).send(drivePage('Google did not return a code. Please try Connect Drive again.', 'error')); return; }
  const state = verifyPurposeToken(req.query.state, DRIVE_STATE_PURPOSE);
  const wsId = typeof state?.ws === 'string' ? state.ws.trim() : '';
  if (!state || !wsId || typeof state.nonce !== 'string' || !rememberNonce(state.nonce, Number(state.exp) || 0)) {
    res.status(400).send(drivePage('This Drive link is invalid or was already used. Please click Connect Drive again.', 'error'));
    return;
  }
  try {
    const { tokens } = await oauth2Client.getToken(code);
    oauth2Client.setCredentials({});
    if (tokens.refresh_token) {
      await pool.query(`INSERT INTO workspace_secrets(workspace_id,key,value,updated_at) VALUES($1,'drive_refresh_token',$2,now()) ON CONFLICT(workspace_id,key) DO UPDATE SET value=$2,updated_at=now()`, [wsId, tokens.refresh_token]);
    }
    if (tokens.access_token) {
      await pool.query(`INSERT INTO workspace_secrets(workspace_id,key,value,updated_at) VALUES($1,'drive_access_token',$2,now()) ON CONFLICT(workspace_id,key) DO UPDATE SET value=$2,updated_at=now()`, [wsId, tokens.access_token]);
    }
    console.log('[Drive] Connected for workspace:', wsId.slice(0, 8));
    await clearDriveRevoked(wsId);
    logActivity(wsId, 'drive.linked');
    res.send(drivePage('Google Drive is connected. You can close this window.', 'ok'));
  } catch (e: any) {
    console.error('[Drive] Callback error:', e.message);
    res.status(500).send(drivePage('Google Drive could not be connected. Please try again.', 'error'));
  }
});

// Status check — this workspace only. A missing token is "not connected",
// never the process-wide Drive used by another cafe. A sign-in Google refused
// (invalid_grant, see markDriveRevoked) is also "not connected": `revoked: true`
// tells the page to ask the cafe to connect Drive again.
router.get('/status', authMiddleware, async (req: any, res) => {
  const wsId = req.user?.workspaceId;
  if (!wsId) return res.json({ connected: false });
  try {
    const r = await pool.query(
      "SELECT key, value FROM workspace_secrets WHERE workspace_id=$1 AND key IN ('drive_refresh_token','drive_revoked_at')",
      [wsId]
    );
    const keys: Record<string, string> = {};
    r.rows.forEach((row: any) => (keys[row.key] = row.value));
    if (keys.drive_revoked_at) return res.json({ connected: false, revoked: true });
    if (keys.drive_refresh_token) {
      // Ask Google, so access removed from the Google account shows at once (cached 60 s).
      const grant = await checkDriveGrant(wsId, keys.drive_refresh_token);
      if (grant === 'revoked') return res.json({ connected: false, revoked: true });
      return res.json({ connected: true });
    }
  } catch {}
  const drive = await getDriveForWorkspace(wsId);
  res.json({ connected: !!drive });
});

// Per-workspace Drive files (DB-backed)
// Query: ?source=whatsapp (WA Documents view) | ?source=all|omit (File Manager — every provenance)
//         ?customerId=91… to scope to one phone
router.get('/files/ws', authMiddleware, async (req: any, res) => {
  const workspaceId = req.user?.workspaceId;
  if (!workspaceId) return res.status(401).json({ error: 'Workspace required' });
  try {
    const source = String(req.query.source || '').trim().toLowerCase();
    const customerId = String(req.query.customerId || '').trim();
    const params: any[] = [workspaceId];
    let where = 'workspace_id = $1';
    if (source && source !== 'all') {
      params.push(source);
      where += ` AND COALESCE(source, 'whatsapp') = $${params.length}`;
    }
    if (customerId) {
      params.push(customerId);
      where += ` AND customer_id = $${params.length}`;
    }
    const r = await pool.query(
      `SELECT id, file_name as "fileName", customer_id as "customerId", customer_name as "customerName",
              file_url as "fileUrl", uploaded_at as "timestamp", profile_pic_url as "dpUrl", tag,
              COALESCE(source, 'whatsapp') as source, source_metadata as "sourceMetadata",
              mime_type as "mimeType", drive_file_id as "driveFileId", person_id as "personId"
       FROM drive_files WHERE ${where} ORDER BY uploaded_at DESC`,
      params
    );
    res.json(r.rows);
  } catch (e: any) { console.error('[drive/files/ws]', e.message); res.status(500).json({ error: 'Failed to load files' }); }
});

// Download proxy
router.get('/download/:fileId', (req: any, res, next) => {
  if (!req.headers.authorization && req.query.token) req.headers.authorization = 'Bearer ' + req.query.token;
  authMiddleware(req, res, next);
}, async (req: any, res) => {
  const { fileId } = req.params;
  const owned = await pool.query(
    `SELECT id, drive_file_id FROM drive_files
     WHERE workspace_id = $1 AND (id::text = $2 OR drive_file_id = $2)
     LIMIT 1`,
    [req.user.workspaceId, fileId]
  );
  if (!owned.rows.length) return res.status(404).json({ error: 'File not found' });
  const drive = await getDriveForWorkspace(req.user.workspaceId);
  if (!drive) return res.status(401).json({ error: 'Drive not connected for this workspace' });
  const googleId = owned.rows[0].drive_file_id || owned.rows[0].id;
  try {
    const metaRes = await drive.files.get({ fileId: googleId, fields: 'mimeType,name' });
    const mime = metaRes.data.mimeType || 'application/octet-stream';
    const driveRes = await drive.files.get({ fileId: googleId, alt: 'media' }, { responseType: 'arraybuffer' });
    const buffer = Buffer.from(driveRes.data as any);
    const fitSpec = parseFitQuery(req.query || {});
    if (fitSpec) {
      let fitted: FitResult;
      try {
        fitted = await fitFile(buffer, mime, fitSpec);
      } catch (fitErr: any) {
        console.warn('[drive/download] fit failed:', fitErr?.message);
        fitted = { buffer, mime, ext: '', info: { changed: false, ok: false, kb: Math.round(buffer.length / 102.4) / 10, format: mime, notes: ['fit_failed'] } };
      }
      const baseName = String(metaRes.data.name || 'file');
      const name = fitted.ext ? baseName.replace(/\.[^.]+$/, '') + '.' + fitted.ext : baseName;
      res.setHeader('Access-Control-Expose-Headers', 'X-CC-Fit, Content-Disposition');
      if (fitted.buffer.length > FIT_MAX_BYTES) {
        // The extension refuses bodies over its cap before reading headers it would need, so
        // answer small: a 413 with the fit info and no file.
        const info = { ...fitted.info, ok: false, notes: [...(fitted.info.notes || []).filter((n) => n !== 'over_extension_limit'), 'over_extension_limit'] };
        res.setHeader('X-CC-Fit', JSON.stringify(info));
        return res.status(413).json({ error: 'fit_too_large', fit: info });
      }
      res.setHeader('Content-Type', fitted.mime);
      res.setHeader('Content-Disposition', `inline; filename="${name}"`);
      res.setHeader('X-CC-Fit', JSON.stringify(fitted.info));
      return res.send(fitted.buffer);
    }
    res.setHeader('Content-Type', mime);
    res.setHeader('Content-Disposition', `inline; filename="${metaRes.data.name || 'file'}"`);
    res.send(buffer);
  } catch (e: any) { res.status(e.code || 500).json({ error: 'Download failed: ' + e.message }); }
});

// Tile thumbnail — Drive's small JPEG (~s240), not the full file.
router.get('/thumb/:fileId', (req: any, res, next) => {
  if (!req.headers.authorization && req.query.token) req.headers.authorization = 'Bearer ' + req.query.token;
  authMiddleware(req, res, next);
}, async (req: any, res) => {
  const { fileId } = req.params;
  const owned = await pool.query(
    `SELECT id, drive_file_id FROM drive_files
     WHERE workspace_id = $1 AND (id::text = $2 OR drive_file_id = $2)
     LIMIT 1`,
    [req.user.workspaceId, fileId]
  );
  if (!owned.rows.length) return res.status(404).json({ error: 'File not found' });
  const drive = await getDriveForWorkspace(req.user.workspaceId);
  if (!drive) return res.status(401).json({ error: 'Drive not connected for this workspace' });
  const googleId = owned.rows[0].drive_file_id || owned.rows[0].id;
  try {
    const thumb = await fetchDriveThumbnail(drive, googleId, 240);
    if (!thumb) return res.status(404).json({ error: 'No thumbnail' });
    res.setHeader('Content-Type', thumb.contentType);
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.send(thumb.buffer);
  } catch (e: any) {
    res.status(e.code || 500).json({ error: 'Thumbnail failed: ' + e.message });
  }
});

export default router;


// Tag a file with document category (Hub badge). Prefer POST /process/set-document-type for typed extract.
router.patch('/files/:id/tag', authMiddleware, async (req: any, res) => {
  const { tag } = req.body;
  if (!tag) return res.status(400).json({ error: 'tag required' });
  try {
    // One transaction, the file's row locked first (as the re-run's saveRerunResult does): the
    // operator mark and the tag are saved together or not at all, and a re-run cannot interleave.
    // The mark keeps a re-run from replacing the tag, even one equal to the tag the AI had
    // written (backend-documents staleAutoTag). An old row whose document_type is a plain string
    // is upgraded to the object form to carry it. A failure is an error, never a silent success.
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const found = await client.query(
        'SELECT 1 FROM drive_files WHERE id = $1 AND workspace_id = $2 FOR UPDATE', [req.params.id, req.user.workspaceId],
      );
      if (found.rowCount) {
        await client.query(
          `UPDATE extraction_cache SET suggested = CASE
             WHEN jsonb_typeof(suggested->'document_type') = 'object'
               THEN jsonb_set(suggested, '{document_type,tagByOperator}', 'true'::jsonb)
             ELSE jsonb_set(suggested, '{document_type}', jsonb_build_object('value', suggested->'document_type', 'tagByOperator', true))
           END
           WHERE file_id = $1 AND workspace_id = $2 AND jsonb_typeof(suggested->'document_type') IN ('object', 'string')`,
          [req.params.id, req.user.workspaceId],
        );
        await client.query('UPDATE drive_files SET tag = $1 WHERE id = $2 AND workspace_id = $3', [tag, req.params.id, req.user.workspaceId]);
      }
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      throw e;
    } finally {
      client.release();
    }
    res.json({ ok: true });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

// DELETE /api/drive/files/:id — remove a received document from the operator's view
router.delete('/files/:id', authMiddleware, async (req: any, res) => {
  try {
    const { rowCount } = await pool.query('DELETE FROM drive_files WHERE id = $1 AND workspace_id = $2', [req.params.id, req.user.workspaceId]);
    if (!rowCount) return res.status(404).json({ error: 'Document not found' });
    // Only this cafe's cache row; before, any logged-in user could wipe another cafe's by id.
    await pool.query('DELETE FROM extraction_cache WHERE file_id = $1 AND workspace_id = $2', [req.params.id, req.user.workspaceId]).catch(() => {});
    res.json({ ok: true });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});
