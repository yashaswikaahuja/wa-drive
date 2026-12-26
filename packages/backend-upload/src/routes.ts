import { Router, type Router as ExpressRouter } from 'express';
import multer from 'multer';
import sharp from 'sharp';
import { pool, requireWorkerSecret, maskPhone, redactDigits, fileExt } from '@cybercontrol/backend-core';
import { getDriveForWorkspace, findOrCreateFolder, uploadFileToDrive, isDriveGrantError, markDriveRevoked } from '@cybercontrol/backend-drive';
import { getIO } from '@cybercontrol/backend-realtime';
import { autoExtractInBackground, enqueueExtractionJob } from '@cybercontrol/backend-documents';
import { sniffMime, isUnextractable } from './mime.js';

const router: ExpressRouter = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 },
});

// Concurrency limiter — only 1 Drive upload at a time
let hubUploadActive = 0;
const hubUploadQueue: Array<() => void> = [];
const HUB_UPLOAD_CONCURRENCY = 1;
// workspace|phone|fileName of uploads in progress (see the dedup step in POST /upload).
const inFlight = new Set<string>();

function acquireUploadSlot(): Promise<void> {
  return new Promise(resolve => {
    if (hubUploadActive < HUB_UPLOAD_CONCURRENCY) { hubUploadActive++; resolve(); }
    else hubUploadQueue.push(resolve);
  });
}

function releaseUploadSlot() {
  const next = hubUploadQueue.shift();
  if (next) next();
  else hubUploadActive--;
}

function mimeToType(mime: string) {
  if (mime.startsWith('image/')) return 'photo';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime === 'application/pdf') return 'document';
  return 'file';
}

router.post('/upload', requireWorkerSecret, upload.single('file'), async (req: any, res) => {
  const uploadWsId = req.body.workspaceId || null;

  // Get workspace-scoped Drive client
  let drive: any = null;
  if (uploadWsId) {
    try {
      drive = await getDriveForWorkspace(uploadWsId);
      if (drive) console.log('[Hub] Using workspace Drive tokens for', uploadWsId.slice(0, 8));
    } catch (e: any) { console.warn('[Hub] WS token load error:', e.message); }
  }
  if (!drive) { res.status(401).json({ error: 'Not connected to Drive' }); return; }
  if (!req.file) { res.status(400).json({ error: 'No file' }); return; }

  const { phone, senderName, profilePicUrl } = req.body;
  const fileName = req.body.fileName || req.file.originalname || ('file_' + Date.now() + '.jpg');
  // The worker often declares WhatsApp media as octet-stream; store the real type (src/mime.ts).
  const declaredMime = String(req.body.mimetype || req.file.mimetype || '');
  const mimetype = sniffMime(req.file.buffer, declaredMime);
  const fileSize = req.file.size;

  // senderName must be the WhatsApp address-book / push name from WA service.
  // Do NOT overwrite with profiles/OCR document names — the sender phone may be
  // sending someone else's document.

  // Logs carry the file id, extension and a masked phone only — never the file name (WhatsApp
  // file names start with the sender's phone) or the sender's name.
  const ws8 = uploadWsId ? String(uploadWsId).slice(0, 8) : '-';
  const logFile = `${fileExt(fileName)} ${(fileSize / 1024).toFixed(0)}KB from ${maskPhone(phone)} ws=${ws8}`;

  console.log(`[Hub] Upload queued: ${logFile}`);
  // Dedup: the worker names each WhatsApp message's file the same way on every retry (it queues
  // files the hub did not take), so a name this customer already has means it is already stored.
  // No time window: a retry can come days later, once the cafe links Drive.
  const flightKey = `${uploadWsId}|${phone}|${fileName}`;
  if (inFlight.has(flightKey)) {
    // The first copy is still uploading; ask the worker to come back rather than store it twice.
    return res.status(503).json({ error: 'Same file is still uploading; retry later' });
  }
  inFlight.add(flightKey);
  res.on('close', () => inFlight.delete(flightKey));
  try {
    const dedupCheck = await pool.query(
      'SELECT id FROM drive_files WHERE workspace_id=$1 AND customer_id=$2 AND file_name=$3 LIMIT 1',
      [uploadWsId, phone, fileName]
    );
    if (dedupCheck.rows.length > 0) {
      console.log(`[Hub] Dedup: ${logFile} already uploaded as ${dedupCheck.rows[0].id}, skipping`);
      return res.json({ fileUrl: null, fileId: dedupCheck.rows[0].id, dedup: true });
    }
  } catch {}

  // Sharp image validation
  // Validated as before only when the sender said image: a sniffed HEIC would now fail sharp.
  if (declaredMime.startsWith('image/')) {
    if (!req.file.buffer || req.file.buffer.length < 100) {
      console.error(`[Hub] ✗ Rejected ${logFile} — buffer empty or too small (${req.file.buffer?.length ?? 0} bytes)`);
      return res.status(400).json({ error: 'Invalid image: buffer empty or too small' });
    }
    try {
      const meta = await sharp(req.file.buffer).metadata();
      if (!meta.width || !meta.height) {
        console.error(`[Hub] ✗ Rejected ${logFile} — Sharp could not read image dimensions`);
        return res.status(400).json({ error: 'Invalid image: cannot read dimensions' });
      }
      console.log(`[Hub] ✓ Image valid: ${logFile} (${meta.width}x${meta.height} ${meta.format})`);
    } catch (sharpErr: any) {
      console.error(`[Hub] ✗ Rejected ${logFile} — Sharp error: ${redactDigits(sharpErr.message)}`);
      return res.status(400).json({ error: `Invalid image: ${sharpErr.message}` });
    }
  }

  await acquireUploadSlot();
  try {
    console.log(`[Hub] Uploading: ${logFile}`);
    const { fileId, webContentLink } = await uploadFileToDrive(drive, req.file.buffer, fileName, mimetype, phone, senderName);

    // Zero-effort prep: extract in background so Build Profile is instant later.
    // Does NOT auto-apply to profile — operator still reviews. Just pre-computes.
    // The vision step sends bytes as JPEG and has no HEIC converter: a sniffed HEIC is not queued
    // for extraction (before the sniff, an octet-stream HEIC was skipped the same way).
    if (uploadWsId && !isUnextractable(mimetype, declaredMime)) autoExtractInBackground(req.file.buffer, fileId, uploadWsId, mimetype, phone);

    req.file.buffer = null; // Release buffer

    console.log(`[Hub] ✓ Uploaded: ${logFile} → ${fileId}`);

    // DB insert
    try {
      // Use distinct params for id and drive_file_id — reusing $1 makes Postgres
      // raise "inconsistent types deduced for parameter $1" and drop the row (#318).
      await pool.query(
        `INSERT INTO drive_files(id,workspace_id,file_name,customer_id,customer_name,file_url,uploaded_at,profile_pic_url,source,mime_type,drive_file_id)
         VALUES($1,$2,$3,$4,$5,$6,now(),$7,'whatsapp',$8,$9) ON CONFLICT(id) DO NOTHING`,
        [fileId, uploadWsId, fileName, phone, senderName, `https://drive.google.com/thumbnail?id=${fileId}&sz=w200`, profilePicUrl || null, mimetype || null, fileId]
      );
      if (profilePicUrl) await pool.query('UPDATE drive_files SET profile_pic_url = $1 WHERE workspace_id = $2 AND customer_id = $3', [profilePicUrl, uploadWsId, phone]);
      if (senderName) await pool.query('UPDATE drive_files SET customer_name = $1 WHERE workspace_id = $2 AND customer_id = $3 AND customer_name != $1', [senderName, uploadWsId, phone]);
      // Owner-panel activity signal (best-effort; column added in migration 007).
      pool.query('UPDATE workspaces SET last_active_at = now() WHERE id = $1', [uploadWsId]).catch(() => {});
    } catch (e: any) { console.warn('[Upload] DB:', e.message); }

    // Durable extraction ledger (safety net): record the job in-request so it survives a backend
    // restart even if the in-memory autoExtract above is lost. Non-fatal; no-ops if table absent.
    if (uploadWsId && !isUnextractable(mimetype, declaredMime)) enqueueExtractionJob(fileId, uploadWsId, phone);

    // Socket emit to workspace room
    const io = getIO();
    io.to(uploadWsId).emit('new_whatsapp_file', {
      id: fileId,
      customerId: phone,
      customerName: senderName,
      phoneNumber: phone,
      fileName,
      fileUrl: `https://drive.google.com/thumbnail?id=${fileId}&sz=w200`,
      dpUrl: profilePicUrl || null,
      type: mimeToType(mimetype),
      size: fileSize,
      timestamp: new Date().toISOString(),
      profilePicUrl: profilePicUrl || null,
    });

    res.json({ fileUrl: webContentLink, fileId });
  } catch (e: any) {
    console.error(`[Hub] ✗ Upload failed: ${logFile} | ${redactDigits(e.message)}`);
    if (uploadWsId && isDriveGrantError(e)) {
      // Google refused the cafe's sign-in. Mark Drive disconnected so the Hub says so; 401 keeps
      // the file in the worker's outbox until the cafe links Drive again.
      await markDriveRevoked(uploadWsId);
      res.status(401).json({ error: 'Not connected to Drive' });
      return;
    }
    res.status(500).json({ error: 'Upload failed' });
  } finally {
    releaseUploadSlot();
  }
});

export default router;
