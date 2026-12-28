import { Router, type Router as ExpressRouter } from 'express';
import multer from 'multer';
import { pool, authMiddleware, maskPhone } from '@cybercontrol/backend-core';
import { getDriveForWorkspace, uploadFileToDrive, isDriveGrantError, markDriveRevoked } from '@cybercontrol/backend-drive';
import { autoExtractInBackground, countPendingExtractions, deriveProfile, enqueueExtractionJob, householdChanged, loadDocumentConflicts } from '@cybercontrol/backend-documents';
import { pickCardSiblings } from './cardSiblings.js';
import { textOf } from './personName.js';
import { linkUploadToPerson, registerPersonFolderRoutes } from './personFolders.js';
import { learnFromProfile } from '@cybercontrol/backend-address';

const router: ExpressRouter = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });
registerPersonFolderRoutes(router);

// GET /api/customers/households
router.get('/households', authMiddleware, async (req: any, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT
        primary_contact_phone as phone,
        COUNT(*) as person_count,
        ARRAY_AGG(json_build_object(
          'id', id,
          'name', name,
          'displayLabel', display_label,
          'relationship', relationship,
          'createdAt', created_at,
          'updatedAt', updated_at
        ) ORDER BY relationship = 'self' DESC, created_at) as persons
      FROM profiles
      WHERE workspace_id = $1 AND deleted_at IS NULL
      GROUP BY primary_contact_phone
      ORDER BY MAX(updated_at) DESC
    `, [req.user.workspaceId]);
    res.json(rows);
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

// POST /api/customers/persons
router.post('/persons', authMiddleware, async (req: any, res) => {
  const { phone, relationship, data } = req.body;
  const name = textOf(req.body?.name);
  const displayLabel = textOf(req.body?.displayLabel);
  if (!phone || !name) return res.status(400).json({ error: 'phone and name required' });
  try {
    const { rows } = await pool.query(`
      INSERT INTO profiles (workspace_id, primary_contact_phone, name, display_label, relationship, data, created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id
    `, [req.user.workspaceId, phone, name, displayLabel || name, relationship || 'self', JSON.stringify(data || {}), req.user.userId]);
    res.json({ ok: true, id: rows[0].id });
    void householdChanged(req.user.workspaceId, String(phone));
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

// GET /api/customers/persons/:id — full profile for a single person
router.get('/persons/:id', authMiddleware, async (req: any, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, primary_contact_phone as phone, name, display_label as "displayLabel",
              relationship, data, created_at as "createdAt", updated_at as "updatedAt"
       FROM profiles
       WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL`,
      [req.params.id, req.user.workspaceId]
    );
    if (!rows.length) return res.status(404).json({ error: 'Person not found' });
    const person = rows[0];
    // Document-centric: derive fields from per-document extractions; operator edits (in data) win.
    try {
      const personKey = (person.displayLabel || person.name || '').toLowerCase().replace(/[^a-z\u0900-\u097F]/g, '').trim();
      const derived = await deriveProfile(req.user.workspaceId, person.phone, personKey, person.data || {}, { personId: person.id });
      if (Object.keys(derived).length > 0) person.data = derived;
    } catch (e: any) { console.warn('[deriveProfile]', e.message); }
    res.json(person);
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

// GET /api/customers/persons/:id/conflicts — where this person's documents disagree on
// name, father's name, mother's name or DOB (roadmap 2.1). docs/contracts/person-document-conflicts.md
router.get('/persons/:id/conflicts', authMiddleware, async (req: any, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, primary_contact_phone AS phone, name, display_label AS "displayLabel", data
       FROM profiles
       WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL`,
      [req.params.id, req.user.workspaceId]
    );
    if (!rows.length) return res.status(404).json({ error: 'Person not found' });
    const person = rows[0];
    const personKey = (person.displayLabel || person.name || '').toLowerCase().replace(/[^a-z\u0900-\u097F]/g, '').trim();
    const [conflicts, pending] = await Promise.all([
      loadDocumentConflicts(req.user.workspaceId, person.id, person.phone || '', personKey, person.data || {}),
      countPendingExtractions(req.user.workspaceId, person.id),
    ]);
    res.json({ conflicts, pending });
  } catch (e: any) {
    console.warn('[conflicts]', e.message);
    res.status(500).json({ error: 'Could not compare documents' });
  }
});

/** A field's text (`textOf`): never "[object Object]" for a field whose value is not text. */
function fieldValue(fields: any, key: string): string {
  return textOf(fields?.[key]);
}

function normPersonName(s: string): string {
  return String(s || '').toLowerCase().replace(/[^a-z\u0900-\u097F]/g, '').trim();
}

function personNamesMatch(a: string, b: string): boolean {
  const na = normPersonName(a);
  const nb = normPersonName(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  // Containment for minor OCR drift (min length guard)
  if (na.length >= 4 && nb.length >= 4 && (na.includes(nb) || nb.includes(na))) return true;
  return false;
}

async function createPersonRow(
  workspaceId: string,
  phone: string,
  personName: string,
  relationship: string,
  userId: string,
) {
  const { rows } = await pool.query(
    `INSERT INTO profiles (workspace_id, primary_contact_phone, name, display_label, relationship, data, created_by)
     VALUES ($1,$2,$3,$4,$5,'{}'::jsonb,$6) RETURNING id, data, name, display_label, primary_contact_phone`,
    [workspaceId, phone, personName, personName, relationship || 'self', userId],
  );
  return rows[0];
}

// PATCH /api/customers/persons/:id
// - Missing/stale id → auto-create when phone + name available
// - Extracted name does not match target person → do NOT overwrite; create/find matching person on same phone
router.patch('/persons/:id', authMiddleware, async (req: any, res) => {
  const { fields, displayLabel, relationship, phone, name, createIfMissing } = req.body || {};
  const allowCreate = createIfMissing !== false;
  try {
    let personId = req.params.id;
    let created = false;
    let redirected = false;

    let { rows } = await pool.query(
      `SELECT id, data, name, display_label, primary_contact_phone
       FROM profiles WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL`,
      [personId, req.user.workspaceId]
    );

    // Text only: a whole field object sent as `name` used to become the name "[object Object]".
    const extractedName = textOf(name) || fieldValue(fields, 'name') || fieldValue(fields, 'account_holder_name') || textOf(displayLabel);
    const createPhone = String(phone || rows[0]?.primary_contact_phone || '').replace(/\D/g, '');

    // Target missing → create
    if (!rows.length) {
      if (!allowCreate || !createPhone || createPhone.length < 7 || !extractedName || extractedName.length < 2) {
        return res.status(404).json({
          error: 'Person not found',
          hint: 'Pass phone + name (or fields.name) to auto-create the profile on save',
        });
      }
      const row = await createPersonRow(req.user.workspaceId, createPhone, extractedName, relationship || 'self', req.user.userId);
      rows = [row];
      personId = row.id;
      created = true;
      console.log(`[Customers] auto-created profile ${personId} for ${maskPhone(createPhone)}`);
    } else if (allowCreate && extractedName.length >= 2) {
      // Target exists but extracted identity is a different person → never override
      const targetLabel = String(rows[0].display_label || rows[0].name || '').trim();
      if (targetLabel && !personNamesMatch(targetLabel, extractedName)) {
        const phoneForHousehold = createPhone || String(rows[0].primary_contact_phone || '').replace(/\D/g, '');
        if (!phoneForHousehold || phoneForHousehold.length < 7) {
          return res.status(409).json({
            error: 'Extracted name does not match the selected person',
            selected: targetLabel,
            extracted: extractedName,
            hint: 'Provide phone to create a new profile for the extracted person',
          });
        }
        // Prefer an existing household member with matching name
        const household = await pool.query(
          `SELECT id, data, name, display_label, primary_contact_phone
           FROM profiles
           WHERE workspace_id = $1 AND primary_contact_phone = $2 AND deleted_at IS NULL`,
          [req.user.workspaceId, phoneForHousehold],
        );
        const match = household.rows.find((p: any) =>
          personNamesMatch(p.display_label || p.name || '', extractedName)
        );
        if (match) {
          rows = [match];
          personId = match.id;
          redirected = true;
          console.log(`[Customers] redirected save ${req.params.id} -> ${personId} (name match)`);
        } else {
          const row = await createPersonRow(
            req.user.workspaceId,
            phoneForHousehold,
            extractedName,
            relationship || 'self',
            req.user.userId,
          );
          rows = [row];
          personId = row.id;
          created = true;
          redirected = true;
          console.log(`[Customers] name did not match the selected person: created ${personId}`);
        }
      }
    }

    const current = rows[0].data || {};
    const merged: any = { ...current };
    if (fields) {
      const now = new Date().toISOString();
      for (const [key, info] of Object.entries(fields)) {
        const fieldInfo = info as any;
        merged[key] = {
          value: fieldInfo.value,
          source: fieldInfo.source || 'manual',
          documentId: fieldInfo.documentId || null,
          confidence: fieldInfo.confidence || 1.0,
          confirmedBy: req.user.userId,
          confirmedAt: now,
          // Address engine origin (aadhaar_qr | reference | learned). Kept so learning can tell its
          // own suggestions from operator input. Dropped when the operator edits the value.
          ...(typeof fieldInfo.addressSource === 'string' && /^(aadhaar_qr|reference|learned)$/.test(fieldInfo.addressSource)
            && fieldInfo.source !== 'manual'
            ? { addressSource: fieldInfo.addressSource }
            : {}),
        };
      }
    }
    const updates = ['data = $1::jsonb', 'updated_by = $2', 'updated_at = now()'];
    const params: any[] = [JSON.stringify(merged), req.user.userId];
    let pi = 3;
    // Only rename display when saving onto a matching/new person intentionally. Text only: an
    // object or an empty label is not a name.
    if (displayLabel !== undefined && textOf(displayLabel) && !redirected) {
      updates.push(`display_label = $${pi}`);
      params.push(textOf(displayLabel));
      pi++;
    } else if (created && extractedName) {
      updates.push(`display_label = $${pi}`);
      params.push(extractedName);
      pi++;
    }
    if (relationship !== undefined && !redirected) {
      updates.push(`relationship = $${pi}`);
      params.push(relationship);
      pi++;
    }
    params.push(personId, req.user.workspaceId);
    await pool.query(`UPDATE profiles SET ${updates.join(', ')} WHERE id = $${pi} AND workspace_id = $${pi + 1}`, params);
    // Address engine layer 3: police station, post office and block evidence. Never blocks the save.
    if (fields) {
      void learnFromProfile(pool, { workspaceId: req.user.workspaceId, profileId: personId, before: current, after: merged })
        .catch((e: any) => console.warn('[Customers] address learning skipped:', e?.code || e?.message));
    }
    res.json({
      ok: true,
      id: personId,
      created,
      redirected,
      name: extractedName || rows[0].display_label || rows[0].name,
    });
    if (created) void householdChanged(req.user.workspaceId, String(rows[0].primary_contact_phone || ''));
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

// DELETE /api/customers/persons/:id — soft delete a single person
router.delete('/persons/:id', authMiddleware, async (req: any, res) => {
  try {
    const { rows: gone } = await pool.query(
      "UPDATE profiles SET deleted_at = now() WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL RETURNING id, primary_contact_phone",
      [req.params.id, req.user.workspaceId]
    );
    if (!gone.length) return res.status(404).json({ error: 'Person not found' });
    res.json({ ok: true });
    void householdChanged(req.user.workspaceId, String(gone[0].primary_contact_phone || ''), [gone[0].id]);
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

// DELETE /api/customers/households/:phone — soft delete all persons for a phone
router.delete('/households/:phone', authMiddleware, async (req: any, res) => {
  try {
    const phone = decodeURIComponent(req.params.phone);
    const { rows: gone } = await pool.query(
      "UPDATE profiles SET deleted_at = now() WHERE primary_contact_phone = $1 AND workspace_id = $2 AND deleted_at IS NULL RETURNING id",
      [phone, req.user.workspaceId]
    );
    if (!gone.length) return res.status(404).json({ error: 'Household not found' });
    res.json({ ok: true, deleted: gone.length });
    void householdChanged(req.user.workspaceId, phone, gone.map((r: any) => r.id));
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

// GET /api/customers/group-docs/:phone — group a phone's documents by extracted name
// Each ID doc's cached extraction has a 'name'. Docs with the same (fuzzy) name belong
// to the same applicant. Nameless docs (photo/signature/aadhaar-back) are returned ungrouped
// for the operator to assign manually.
router.get('/group-docs/:phone', authMiddleware, async (req: any, res) => {
  try {
    const phone = decodeURIComponent(req.params.phone);
    const { rows } = await pool.query(
      `SELECT d.id, d.file_name as "fileName", d.tag, d.uploaded_at as "uploadedAt", e.suggested
       FROM drive_files d
       LEFT JOIN extraction_cache e ON e.file_id = d.id
       WHERE d.workspace_id = $1 AND d.customer_id = $2
       ORDER BY d.uploaded_at DESC`,
      [req.user.workspaceId, phone]
    );

    const norm = (s: string) => (s || '').toLowerCase().replace(/[^a-z\u0900-\u097F]/g, '').trim();
    // similarity: one name contained in the other, or share first+last token
    function lev(x: string, y: string): number {
      const m = x.length, n = y.length;
      const dp: number[][] = Array.from({ length: m + 1 }, (_, i) => [i].concat(Array(n).fill(0)));
      for (let j = 0; j <= n; j++) dp[0][j] = j;
      for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++)
        dp[i][j] = Math.min(dp[i-1][j]+1, dp[i][j-1]+1, dp[i-1][j-1] + (x[i-1] === y[j-1] ? 0 : 1));
      return dp[m][n];
    }
    function sameName(a: string, b: string): boolean {
      const na = norm(a), nb = norm(b);
      if (!na || !nb) return false;
      if (na === nb) return true;
      if (na.length >= 4 && nb.length >= 4 && (na.includes(nb) || nb.includes(na))) return true;
      // Whole-name fuzzy (OCR typos): small edit distance relative to length
      const maxLen = Math.max(na.length, nb.length);
      const dist = lev(na, nb);
      if (maxLen >= 6 && dist <= 2) return true;
      if (maxLen >= 10 && dist <= 3) return true;
      // Token overlap with near-matches
      const ta = a.toLowerCase().split(/\s+/).filter(t => t.length >= 3);
      const tb = b.toLowerCase().split(/\s+/).filter(t => t.length >= 3);
      let exact = 0, near = 0;
      for (const x of ta) for (const y of tb) {
        if (x === y) exact++;
        else if (Math.max(x.length, y.length) >= 4 && lev(x, y) <= 2) near++;
      }
      return exact >= 2 || (exact >= 1 && near >= 1) || (near >= 2);
    }

    const groups: { name: string; docs: any[] }[] = [];
    const ungrouped: any[] = [];

    for (const d of rows) {
      const name = d.suggested?.name?.value || d.suggested?.name || '';
      const doc = { id: d.id, fileName: d.fileName, tag: d.tag, hasName: !!name, name };
      if (!name) { ungrouped.push(doc); continue; }
      const g = groups.find(grp => sameName(grp.name, name));
      if (g) { g.docs.push(doc); if (name.length > g.name.length) g.name = name; }
      else groups.push({ name, docs: [doc] });
    }

    res.json({ groups, ungrouped });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

// GET /api/customers/card-siblings/:phone/:fileId — pair the front & back of one ID card.
// A plastic ID prints the SAME number on front and back, so same-number images are the
// same physical card. But two copies of the FRONT also share the number, so we also
// score each image's side (back = has address block; front = photo-side identity) and
// only pair the opened image with an image of the OPPOSITE side — never the same side
// twice. Returns the opened file first, then the other-side sibling if found.
// Falls back to matching by extracted name when the number wasn't read.
router.get('/card-siblings/:phone/:fileId', authMiddleware, async (req: any, res) => {
  try {
    const phone = decodeURIComponent(req.params.phone);
    const fileId = decodeURIComponent(req.params.fileId);
    const { rows } = await pool.query(
      `SELECT d.id, d.tag, e.suggested
       FROM drive_files d
       LEFT JOIN extraction_cache e ON e.file_id = d.id
       WHERE d.workspace_id = $1 AND d.customer_id = $2
       ORDER BY d.uploaded_at DESC`,
      [req.user.workspaceId, phone],
    );
    res.json(pickCardSiblings(fileId, rows));
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

// POST /api/customers/upload — operator uploads / Photo·PDF Save for a customer
// body.source: photo-editor | printdoc | manual-upload | generated (default manual-upload).
// pdf-editor is still accepted so files saved by the old PDF editor stay classified.
router.post('/upload', authMiddleware, upload.single('file') as any, async (req: any, res) => {
  const { phone, personName } = req.body;
  if (!phone) return res.status(400).json({ error: 'phone required' });
  if (!req.file) return res.status(400).json({ error: 'No file attached' });

  const ALLOWED = new Set(['photo-editor', 'printdoc', 'pdf-editor', 'manual-upload', 'generated']);
  const source = ALLOWED.has(String(req.body.source || '')) ? String(req.body.source) : 'manual-upload';
  let sourceMetadata: any = null;
  if (req.body.sourceMetadata) {
    try {
      sourceMetadata = typeof req.body.sourceMetadata === 'string'
        ? JSON.parse(req.body.sourceMetadata)
        : req.body.sourceMetadata;
    } catch { sourceMetadata = { raw: String(req.body.sourceMetadata).slice(0, 200) }; }
  }

  const wsId = req.user.workspaceId;
  try {
    const drive = await getDriveForWorkspace(wsId);
    // Not linked, or the sign-in was revoked (getDriveForWorkspace returns null after the first
    // invalid_grant): the same reconnect answer as below, not a server error.
    if (!drive) return res.status(409).json({ error: 'Google Drive is disconnected. Connect Drive again in Settings.' });

    const fileName = req.file.originalname || `${phone}_${Date.now()}_upload.jpg`;
    const mimetype = req.file.mimetype || 'image/jpeg';
    const { fileId, webContentLink } = await uploadFileToDrive(drive, req.file.buffer, fileName, mimetype, phone, personName || 'Operator Upload');

    // Insert into drive_files with provenance (#318) — never appears in WA received-media.
    // Distinct $10 for drive_file_id: reusing $1 triggers Postgres "inconsistent types deduced".
    await pool.query(
      `INSERT INTO drive_files(id, workspace_id, file_name, customer_id, customer_name, file_url, uploaded_at, source, source_metadata, mime_type, drive_file_id)
       VALUES($1,$2,$3,$4,$5,$6,now(),$7,$8,$9,$10) ON CONFLICT(id) DO NOTHING`,
      [fileId, wsId, fileName, phone, personName || '', `https://drive.google.com/thumbnail?id=${fileId}&sz=w200`, source, sourceMetadata ? JSON.stringify(sourceMetadata) : null, mimetype, fileId]
    );
    // Uploaded inside a person's folder (File Manager): file it there.
    await linkUploadToPerson(wsId, String(phone), fileId, req.body.personId);

    // Durable job first (the sweeper retries it after a restart; the customer page polls it),
    // then the in-memory extract. Only types auto-extract handles get a job.
    if (mimetype.startsWith('image/') || mimetype === 'application/pdf') {
      await enqueueExtractionJob(fileId, wsId, phone);
    }
    autoExtractInBackground(req.file.buffer, fileId, wsId, mimetype, phone);

    res.json({ ok: true, fileId, fileName });
  } catch (e: any) {
    console.error('[Customers] upload error:', e.message);
    if (isDriveGrantError(e)) {
      await markDriveRevoked(wsId);
      return res.status(409).json({ error: 'Google Drive is disconnected. Connect Drive again in Settings.' });
    }
    res.status(500).json({ error: e.message });
  }
});

// POST /api/customers/share/:personId — generate a share token for a profile
router.post('/share/:personId', authMiddleware, async (req: any, res) => {
  const { personId } = req.params;
  const { targetEmail, targetPhone } = req.body;
  const wsId = req.user.workspaceId;
  try {
    const { rows: profiles } = await pool.query(
      'SELECT id, primary_contact_phone, name, display_label, relationship, data FROM profiles WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL',
      [personId, wsId]
    );
    if (!profiles.length) return res.status(404).json({ error: 'Person not found' });
    const profile = profiles[0];

    // Derive full profile data (merges extraction_cache + overrides)
    let fullData = profile.data || {};
    try {
      const personKey = (profile.display_label || profile.name || '').toLowerCase().replace(/[^a-z\u0900-\u097F]/g, '').trim();
      const derived = await deriveProfile(wsId, profile.primary_contact_phone, personKey, fullData, { personId: profile.id });
      if (Object.keys(derived).length > 0) fullData = derived;
    } catch {}

    // Generate token
    const crypto = await import('crypto');
    const token = crypto.randomBytes(16).toString('hex');
    await pool.query(
      `INSERT INTO profile_shares(token, source_workspace_id, profile_id, phone, created_by, snapshot_data, target_email, target_phone)
       VALUES($1, $2, $3, $4, $5, $6, $7, $8)`,
      [token, wsId, personId, profile.primary_contact_phone, req.user.userId,
       JSON.stringify({ ...fullData, _name: profile.display_label || profile.name, _relationship: profile.relationship || 'self' }),
       targetEmail || null, targetPhone || null]
    );
    res.json({ ok: true, token, expiresIn: '7 days' });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

// GET /api/customers/shared/:token — public link to view shared profile (no auth required)
router.get('/shared/:token', async (req: any, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT s.token, s.phone, s.snapshot_data, s.expires_at, s.created_at,
              p.display_label, p.name, p.relationship
       FROM profile_shares s JOIN profiles p ON p.id = s.profile_id
       WHERE s.token = $1 AND s.expires_at > now()`,
      [req.params.token]
    );
    if (!rows.length) return res.status(404).json({ error: 'Invalid or expired share link' });
    const share = rows[0];
    const data = share.snapshot_data || {};
    const { _name, _relationship, ...fields } = data;
    res.json({
      name: share.display_label || share.name || _name || '',
      phone: share.phone,
      relationship: share.relationship || _relationship || 'self',
      fields,
      expiresAt: share.expires_at,
      createdAt: share.created_at,
    });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

// POST /api/customers/import-shared — import a shared profile into this workspace
router.post('/import-shared', authMiddleware, async (req: any, res) => {
  const { token } = req.body;
  if (!token) return res.status(400).json({ error: 'token required' });
  const wsId = req.user.workspaceId;
  try {
    const { rows: shares } = await pool.query(
      `SELECT s.*, p.name, p.display_label, p.primary_contact_phone, p.relationship
       FROM profile_shares s JOIN profiles p ON p.id = s.profile_id
       WHERE s.token = $1 AND s.expires_at > now()`,
      [token]
    );
    if (!shares.length) return res.status(404).json({ error: 'Invalid or expired share token' });
    const share = shares[0];
    if (share.source_workspace_id === wsId) return res.status(400).json({ error: 'Cannot import to same workspace' });

    // Check target restriction (if set)
    if (share.target_email || share.target_phone) {
      // Verify the importer's workspace matches the target
      const { rows: wsUsers } = await pool.query(
        'SELECT email, phone FROM users WHERE workspace_id = $1',
        [wsId]
      );
      const emails = wsUsers.map((u: any) => (u.email || '').toLowerCase());
      const phones = wsUsers.map((u: any) => (u.phone || '').replace(/\D/g, ''));
      const targetEmailMatch = share.target_email && emails.includes(share.target_email.toLowerCase());
      const targetPhoneMatch = share.target_phone && phones.some((p: string) => p.endsWith(share.target_phone.replace(/\D/g, '').slice(-10)));
      if (!targetEmailMatch && !targetPhoneMatch) {
        return res.status(403).json({ error: 'This share is restricted to a specific recipient' });
      }
    }

    // Check if profile already exists
    const { rows: existing } = await pool.query(
      `SELECT id FROM profiles WHERE workspace_id = $1 AND primary_contact_phone = $2 AND display_label = $3 AND deleted_at IS NULL`,
      [wsId, share.primary_contact_phone, share.display_label || share.name]
    );
    if (existing.length) return res.status(409).json({ error: 'Profile already exists in your workspace' });

    // Build full data from snapshot — mark all fields as 'shared' source so deriveProfile respects them
    const snapshot = share.snapshot_data || {};
    const { _name, _relationship, ...fields } = snapshot;
    const profileData: any = {};
    for (const [k, v] of Object.entries(fields)) {
      const fv = v as any;
      profileData[k] = typeof fv === 'object' && fv !== null
        ? { ...fv, source: 'shared' }
        : { value: fv, source: 'shared', confidence: 0.9 };
    }

    // Create profile with full data
    const { rows: [newProfile] } = await pool.query(
      `INSERT INTO profiles(workspace_id, primary_contact_phone, name, display_label, relationship, data, created_by)
       VALUES($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [wsId, share.primary_contact_phone, share.name || _name, share.display_label || _name, share.relationship || _relationship || 'self', JSON.stringify(profileData), req.user.userId]
    );

    // Mark share as used
    await pool.query('UPDATE profile_shares SET used_by_workspace_id = $1, used_at = now() WHERE id = $2', [wsId, share.id]);

    const fieldCount = Object.keys(profileData).length;
    void householdChanged(wsId, String(share.primary_contact_phone || ''));
    res.json({ ok: true, profileId: newProfile.id, name: share.display_label || share.name || _name, fieldsImported: fieldCount });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

export default router;
