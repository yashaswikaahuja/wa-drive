import { pool, maskPhone } from '@cybercontrol/backend-core';
import { enrichAadhaarSuggestion, scanAadhaarQr, type QrScan } from '@cybercontrol/backend-address';
import {
  DOC_TYPES,
  DOC_TYPE_LABELS,
  getExtractFieldsForType,
  hasExtractRule,
  resolveDocTypeDecision,
  normalizeDocTypeKey,
  resolveSeedType,
  PROFILE_KEY_ALLOWLIST,
  sanitizeProposedFields,
  saveExtractRule,
} from './doc-extract-maps.js';
import { renderPdfPages } from './pdf-render.js';
import { callVision, llmKeys, mistralKey, VisionUnavailableError } from './vision.js';
import { backfillPersonLinks, fileDocument, resolveMergedPerson } from './person-filing.js';
import { syncReadingKeys } from './reading-keys.js';

function buildClassifyPrompt(): string {
  return `You are classifying an Indian document image for a cyber-cafe. Choose the SINGLE best matching type.
Return ONLY JSON (no markdown): {"document_type":"<key>","document_label":"<short human title>","confidence":0.0}

You MUST pick document_type from EXACTLY this list (use these snake_case keys verbatim):
${DOC_TYPES.join(', ')}

Never invent a new type name. If a document is a standard ID, use the standard key even if the card
calls itself something longer. Distinguishing cues:
- aadhaar: 12-digit Aadhaar number (xxxx xxxx xxxx), UIDAI / "भारत सरकार" / "मेरा आधार". Address side is still aadhaar.
- pan: 10-char code like ABCDE1234F, "Permanent Account Number" / Income Tax Dept. (a PAN card is "pan", not a new type).
- voter_id: EPIC number, Election Commission / electoral photo identity card.
- driving_license: "Driving Licence", DL number, Transport Dept, vehicle classes.
- passport: passport booklet, passport number, Republic of India passport.
- ration_card: ration/PDS card, food security, family member list with rations.
- ayushman: the person's own Ayushman Bharat / PM-JAY / ABHA / golden card with their name and card id.
- marksheet_10th / marksheet_12th / marksheet_graduation / marksheet_postgrad: board/university marksheets by level (Xth=matric/secondary, XIIth=intermediate/senior secondary, graduation=degree, postgrad=masters).
- admit_card: hall ticket / call letter / admit card for an exam.
- result: scorecard / rank card / result sheet.
- certificate: caste/income/residence/birth/other certificate.
- bank_passbook: passbook, bank statement, cheque, account statement.
- form: a paper or printed application form for ONE applicant, with fields to fill (name, father's name,
  address...), blank or filled. A residence/caste/income certificate is "certificate", not form.
- photo: any photograph whose subject is people and that is not a document: a selfie, portrait, passport-size photo,
  or a photo of two or more people (friends, family, group). signature: a signature image.
- other: everything that is not a personal or family document. Always "other", whatever words or numbers it shows:
  phone/app screenshots (recharge, Airtel/Jio, SIM port/MNP, UPI/PhonePe/Paytm, payment or bill receipts,
  SMS, WhatsApp chats, error logs), newspapers and news, job or recruitment notices and posters,
  advertisements and offers, greetings and invitations, religious images, product boxes, lottery tickets,
  guess papers and study notes, photos of places or things with no person as the subject (streets, sites, buildings).
  A notice or advert that only MENTIONS Aadhaar, Ayushman, a driving licence or a certificate is "other".

Pick an ID type only when the image IS that document of its holder (its number and the holder's name are on it).
A ration card listing a whole family is still ration_card.
confidence is 0..1 (how sure).
Return ONLY the JSON.`;
}

function buildTypedExtractPrompt(docType: string, fields: string[]): string {
  const keys = fields.includes('name_devanagari') ? fields : [...fields, 'name_devanagari'];
  return `Extract data from this Indian ${docType} document image. Return ONLY a valid JSON object (no markdown) with these keys: ${keys.join(', ')}.
Do NOT invent document_type. Fill only fields visibly present; leave missing as "".
Rules: Transcribe text EXACTLY as printed. phone is 10-digit mobile only. dob format DD/MM/YYYY. aadhaar_number 12 digits. pan_number 10 chars uppercase.
NAME SPLITTING when "name" is requested: also fill first_name / middle_name / last_name if those keys are listed.
If a Hindi/Devanagari name is printed, put it in name_devanagari and the English transliteration in name when both are listed.
For ayushman / PM-JAY / ABHA cards: ayushman_id is the card/ABHA/PM-JAY ID number printed on the card.
RELATIONSHIP: S/O D/O C/O → father_name; W/O → husband_name when those keys are listed.
ADDRESS SPLITTING when address components are listed: village, post_office, police_station, block, district, state, pincode.
For marksheets: marks_obtained = scored, total_marks = maximum; percentage and division if printed.
Return ONLY the JSON.`;
}

// ── Validation (deterministic correctness checks → real confidence) ──
const VD = [[0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],[5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]];
const VP = [[0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],[9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]];
function aadhaarValid(n: string): boolean {
  if (!/^\d{12}$/.test(n)) return false;
  let c = 0; const r = n.split('').reverse();
  for (let i = 0; i < r.length; i++) c = VD[c][VP[i % 8][parseInt(r[i], 10)]];
  return c === 0;
}
/** Returns { confidence, needsReview } for a field's value. */
function validateField(key: string, value: string): { confidence: number; needsReview: boolean } {
  const v = String(value).trim();
  if (key === 'aadhaar_number') return aadhaarValid(v.replace(/\s/g, '')) ? { confidence: 0.99, needsReview: false } : { confidence: 0.4, needsReview: true };
  if (key === 'pan_number') return /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(v) ? { confidence: 0.97, needsReview: false } : { confidence: 0.4, needsReview: true };
  if (key === 'ifsc_code') return /^[A-Z]{4}0[A-Z0-9]{6}$/.test(v) ? { confidence: 0.97, needsReview: false } : { confidence: 0.5, needsReview: true };
  if (key === 'pincode') return /^\d{6}$/.test(v) ? { confidence: 0.95, needsReview: false } : { confidence: 0.5, needsReview: true };
  if (key === 'dob') {
    const m = v.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    const yr = m ? parseInt(m[3], 10) : 0;
    return (m && yr >= 1900 && yr <= new Date().getFullYear()) ? { confidence: 0.92, needsReview: false } : { confidence: 0.5, needsReview: true };
  }
  if (key === 'email') return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v) ? { confidence: 0.9, needsReview: false } : { confidence: 0.5, needsReview: true };
  if (key === 'phone' || key === 'alt_phone') {
    const digits = v.replace(/\D/g, '');
    return /^[6-9]\d{9}$/.test(digits) ? { confidence: 0.9, needsReview: false } : { confidence: 0.3, needsReview: true };
  }
  return { confidence: 0.85, needsReview: false };
}

/** Convert PDF pages (up to 3) to JPEG buffers via pdftoppm. Marks are often on page 2+. */
async function pdfToImages(buffer: Buffer, dpi = 150): Promise<Buffer[]> {
  // Async with a timeout (pdf-render.ts); execSync here used to freeze the hub for every cafe.
  const imgs = await renderPdfPages(buffer, { dpi, maxPages: 3 });
  return imgs.length ? imgs : [buffer];
}

/**
 * Map generic academic keys (roll_number, registration_number, marks/percentage) to the
 * frontend's LEVEL-SPECIFIC schema keys based on docType. Prevents (a) 10th/12th/grad
 * overwriting each other on the same generic key, and (b) fields landing in "Other details".
 */
function normalizeKeys(parsed: any, docType: string): any {
  const out: any = { ...parsed };
  const move = (from: string, to: string) => {
    if (out[from] != null && String(out[from]).trim() && (out[to] == null || !String(out[to]).trim())) {
      out[to] = out[from]; delete out[from];
    }
  };
  // A diploma/certificate course (e.g. "Advance Diploma in Computer Application") is a separate
  // vocational qualification, NOT the degree — don't let it write graduation keys.
  const courseTxt = String((parsed.course?.value ?? parsed.course ?? parsed.qualification?.value ?? parsed.qualification ?? parsed.degree?.value ?? parsed.degree ?? parsed.document_label?.value ?? parsed.document_label ?? '')).toLowerCase();
  const isDiploma = /diploma|certificate course|computer application|adca|dca|tally|typing|typist/.test(courseTxt);
  if (isDiploma) {
    return out; // a diploma is a separate vocational qualification, never the degree — keep generic
  }
  if (docType === 'marksheet_10th') {
    move('roll_number', 'roll_number_10th'); move('registration_number', 'registration_number_10th');
    move('certificate_number', 'certificate_number_10th'); move('board', 'board_10th'); move('passing_year', 'passing_year_10th');
    move('marks_obtained', 'marks_obtained_10th'); move('marks_10th', 'marks_obtained_10th');
    move('total_marks', 'total_marks_10th'); move('percentage', 'percentage_10th'); move('division', 'division_10th');
  } else if (docType === 'marksheet_12th') {
    move('roll_number', 'roll_number_12th'); move('registration_number', 'registration_number_12th');
    move('certificate_number', 'certificate_number_12th'); move('board', 'board_12th'); move('passing_year', 'passing_year_12th'); move('stream', 'stream_12th');
    move('school_name', 'school_name_12th'); move('roll_code', 'roll_code_12th');
    move('marks_obtained', 'marks_obtained_12th'); move('marks_12th', 'marks_obtained_12th');
    move('total_marks', 'total_marks_12th'); move('percentage', 'percentage_12th'); move('division', 'division_12th');
  } else if (docType === 'marksheet_graduation' || docType === 'marksheet_postgrad') {
    move('roll_number', 'roll_number_grad'); move('registration_number', 'registration_number_grad');
    move('enrollment_number', 'registration_number_grad');
    move('passing_year', 'passing_year_grad'); move('passing_year_graduation', 'passing_year_grad');
    move('marks_obtained', 'marks_obtained_grad'); move('marks_graduation', 'marks_obtained_grad');
    move('total_marks', 'total_marks_grad'); move('percentage', 'percentage_grad'); move('percentage_graduation', 'percentage_grad'); move('division', 'division_grad');
    move('course', 'degree'); move('qualification', 'degree'); move('board', 'university_name');
  } else if (docType === 'certificate') {
    // A certificate can be of ANY level. Detect from its content, then route to that level.
    const txt = (k: string) => String(parsed[k]?.value ?? parsed[k] ?? '').toLowerCase();
    const blob = [txt('degree'), txt('exam_name'), txt('course'), txt('qualification'), txt('document_label'), txt('board_12th'), txt('stream_12th')].join(' ');
    const lvl = /intermediate|10\+2|12th|senior secondary|board_12th|inter /.test(blob) || parsed.board_12th || parsed.stream_12th ? '12th'
      : /matric|secondary school|10th|high school/.test(blob) ? '10th'
      : /bachelor|graduat|b\.?a\.?|b\.?sc|b\.?com|degree|university|honours/.test(blob) ? 'grad'
      : '';
    if (lvl === '12th') {
      move('roll_number', 'roll_number_12th'); move('registration_number', 'registration_number_12th'); move('certificate_number', 'certificate_number_12th');
      move('marks_obtained', 'marks_obtained_12th'); move('total_marks', 'total_marks_12th'); move('percentage', 'percentage_12th'); move('division', 'division_12th');
      move('passing_year', 'passing_year_12th'); move('board', 'board_12th'); move('stream', 'stream_12th'); move('school_name', 'school_name_12th'); move('roll_code', 'roll_code_12th');
    } else if (lvl === '10th') {
      move('roll_number', 'roll_number_10th'); move('registration_number', 'registration_number_10th'); move('certificate_number', 'certificate_number_10th');
      move('marks_obtained', 'marks_obtained_10th'); move('total_marks', 'total_marks_10th'); move('percentage', 'percentage_10th'); move('division', 'division_10th');
      move('passing_year', 'passing_year_10th'); move('board', 'board_10th'); move('school_name', 'school_name'); move('roll_code', 'roll_code_10th');
    } else if (lvl === 'grad') {
      move('course', 'degree'); move('qualification', 'degree');
      move('passing_year', 'passing_year_grad'); move('passing_year_graduation', 'passing_year_grad');
      move('marks_obtained', 'marks_obtained_grad'); move('total_marks', 'total_marks_grad');
      move('percentage', 'percentage_grad'); move('percentage_graduation', 'percentage_grad');
      move('division', 'division_grad'); move('enrollment_number', 'registration_number_grad');
    }
    // unknown level → leave generic (shows as its own labelled section)
  }
  return out;
}

async function bufferToVisionBase64s(buffer: Buffer, fileId: string): Promise<string[]> {
  const head = buffer.slice(0, 1).toString('utf8');
  if (buffer.length < 500 && (head === '{' || head === '[')) {
    throw new Error(`Drive file unavailable or deleted (${fileId}): ${buffer.toString('utf8').slice(0, 180)}`);
  }
  if (buffer[0] === 0x25 && buffer[1] === 0x50 && buffer[2] === 0x44 && buffer[3] === 0x46) {
    const pages = await pdfToImages(buffer);
    return pages.map((p) => p.toString('base64'));
  }
  if (!(buffer[0] === 0xFF && buffer[1] === 0xD8) && !(buffer[0] === 0x89 && buffer[1] === 0x50)) {
    console.warn(`[Extract] ${fileId} unexpected magic bytes ${buffer.slice(0, 4).toString('hex')} size=${buffer.length}`);
  }
  return [buffer.toString('base64')];
}

function parseJsonObject(text: string): any {
  const jsonMatch = String(text || '').match(/\{[\s\S]*\}/);
  if (!jsonMatch) return {};
  try { return JSON.parse(jsonMatch[0]); } catch { return {}; }
}

/** Phase 1 — AI type detection only (cheap). */
export async function classifyDocumentType(
  buffer: Buffer,
  fileId: string,
): Promise<{ documentType: string; documentLabel: string; confidence: number; decision: string }> {
  if (!llmKeys().length && !mistralKey()) {
    throw new Error('No vision API key configured (MISTRAL_API_KEY or AI_API_KEY/LLM_API_KEY/GROQ_API_KEY)');
  }
  const base64s = await bufferToVisionBase64s(buffer, fileId);
  let parsed: any = {};
  for (let attempt = 0; attempt < 2; attempt++) {
    const text = await callVision(base64s, buildClassifyPrompt(), 200);
    parsed = parseJsonObject(text);
    if (parsed.document_type) break;
    if (attempt === 0) await new Promise((r) => setTimeout(r, 600));
  }
  // Primary tag MUST be a seed type (never an invented learned type) so standard
  // IDs like PAN/Aadhaar are always recognised even if the model names them oddly.
  const rawType = String(parsed.document_type || '').trim();
  const documentType = resolveSeedType(rawType);
  const confidenceRaw = Number(parsed.confidence);
  const confidence = Number.isFinite(confidenceRaw)
    ? Math.max(0, Math.min(1, confidenceRaw))
    : (documentType === 'other' ? 0.3 : 0.8);
  const decision = resolveDocTypeDecision(documentType, confidence);
  const documentLabel = String(parsed.document_label || DOC_TYPE_LABELS[documentType] || documentType).trim();
  return { documentType, documentLabel, confidence, decision };
}

/**
 * Rule maker: ask AI what type this is (if needed) and which fields matter.
 * Result is meant to be saved in settings like a form mapping — not re-asked every time.
 */
export async function proposeDocumentRule(
  buffer: Buffer,
  fileId: string,
  hintType?: string | null,
): Promise<{ documentType: string; documentLabel: string; fields: string[]; confidence: number }> {
  if (!llmKeys().length && !mistralKey()) {
    throw new Error('No vision API key configured');
  }
  const base64s = await bufferToVisionBase64s(buffer, fileId);
  const seedList = DOC_TYPES.filter((t) => t !== 'other').join(', ');
  const allow = PROFILE_KEY_ALLOWLIST.join(', ');
  const hint = hintType
    ? `The operator/classifier already named this type as "${hintType}". Propose the lean field list for that type (reuse the type key if valid).`
    : `If it matches a seed type, reuse that key. Otherwise invent a short snake_case document_type.`;
  const prompt = `You are building an extract RULE for an Indian cyber-cafe autofill system (like teaching a form mapping once).
Look at this document image and return ONLY JSON:
{"document_type":"<snake_case>","document_label":"<short title>","fields":["key1","key2"],"confidence":0.0}

${hint}

Seed types (prefer when matching): ${seedList}
Allowed field keys ONLY: ${allow}

Rules:
- fields = ONLY important data for THIS document type (lean). Examples:
  - bank passbook → bank_account_number, ifsc_code, cif_number, bank_name, branch_name
  - ayushman/PM-JAY/ABHA → name, name_devanagari, ayushman_id, gender
  - aadhaar → name, father_name, dob, address parts, aadhaar_number
- Do NOT dump every possible field. No address from bank docs.
- photo/selfie → document_type "photo", fields []
- confidence 0..1. Use low confidence if unclear.
Return ONLY the JSON.`;

  let parsed: any = {};
  for (let attempt = 0; attempt < 2; attempt++) {
    const text = await callVision(base64s, prompt, 500);
    parsed = parseJsonObject(text);
    if (parsed.document_type || (Array.isArray(parsed.fields) && parsed.fields.length)) break;
    if (attempt === 0) await new Promise((r) => setTimeout(r, 600));
  }

  const hintNorm = hintType ? normalizeDocTypeKey(hintType) : null;
  const documentType = normalizeDocTypeKey(String(parsed.document_type || '')) || hintNorm || 'other';
  const documentLabel = String(parsed.document_label || DOC_TYPE_LABELS[documentType] || documentType).trim();
  const fields = sanitizeProposedFields(parsed.fields);
  const confidenceRaw = Number(parsed.confidence);
  const confidence = Number.isFinite(confidenceRaw) ? Math.max(0, Math.min(1, confidenceRaw)) : 0.7;
  return { documentType, documentLabel, fields, confidence };
}

/**
 * Ensure an extract rule exists for this type (seed/owner/learned).
 * If missing → AI proposes fields → save to workspace settings → return fields.
 */
export async function ensureExtractRule(
  workspaceId: string,
  docType: string,
  opts: { buffer: Buffer; fileId: string; label?: string | null },
): Promise<{ fields: string[]; learned: boolean; documentType: string; documentLabel: string }> {
  const type = normalizeDocTypeKey(docType) || docType;
  if (!type || type === 'other') {
    return { fields: [], learned: false, documentType: 'other', documentLabel: 'Other' };
  }
  if (type === 'photo' || type === 'signature') {
    return { fields: [], learned: false, documentType: type, documentLabel: DOC_TYPE_LABELS[type] || type };
  }
  const existing = await getExtractFieldsForType(type, workspaceId);
  if (existing.length > 0) {
    return {
      fields: existing,
      learned: false,
      documentType: type,
      documentLabel: opts.label || DOC_TYPE_LABELS[type] || type,
    };
  }
  const proposed = await proposeDocumentRule(opts.buffer, opts.fileId, type);
  const useType = normalizeDocTypeKey(proposed.documentType) || type;
  const fields = proposed.fields.length ? proposed.fields : sanitizeProposedFields(
    // minimal fallback if AI returns empty but type is known-ish
    useType.includes('bank') ? ['bank_account_number', 'ifsc_code', 'bank_name', 'branch_name']
      : ['name'],
  );
  if (workspaceId && fields.length) {
    await saveExtractRule(workspaceId, useType, fields, proposed.documentLabel || opts.label);
  }
  return {
    fields,
    learned: true,
    documentType: useType,
    documentLabel: proposed.documentLabel || opts.label || DOC_TYPE_LABELS[useType] || useType,
  };
}

/**
 * The rule maker's type, settled against the seed list. A seed alias ("ayushman_card",
 * "aadhar_card") becomes the seed, so it uses the seed field map instead of a learned copy. An
 * invented name for a file the classifier called a seed type is a disagreement: null, and the
 * file goes to Needs type for the operator rather than either guess winning.
 */
export function settleProposedType(proposed: string, hint: string | null): { type: string; seed: boolean } | null {
  const seed = resolveSeedType(proposed);
  if (seed !== 'other') return { type: seed, seed: true };
  if (hint && hint !== 'other' && (DOC_TYPES as readonly string[]).includes(hint)) return null;
  const key = normalizeDocTypeKey(proposed);
  return key && key !== 'other' ? { type: key, seed: false } : null;
}

/** Bump when the QR/address step changes enough that old Aadhaar results should be redone. */
export const QR_STEP_VERSION = 'v2';

/**
 * Saved Aadhaar results from an older QR/address step (v1 guessed the police station and
 * accepted villages LGD had not confirmed). The Extract button re-runs these once instead of
 * returning the old cache.
 */
export function needsQrStepRerun(cached: any): boolean {
  const dt = cached?.document_type;
  if (!dt || typeof dt !== 'object') return false;
  if (normalizeDocTypeKey(String(dt.value || '')) !== 'aadhaar') return false;
  return dt.qrStep !== QR_STEP_VERSION && dt.qrStep !== 'unavailable';
}

/**
 * Address keys an Aadhaar QR answers (with the address engine filling block and the learned
 * police station). When the QR is usable the AI is not asked for these.
 */
export const QR_ADDRESS_KEYS = new Set([
  'address', 'village', 'post_office', 'police_station', 'block', 'sub_district', 'district', 'state', 'pincode',
]);

/** Fields the AI still reads from the card image, given whether the QR address is usable. */
export function aiFieldsFor(fields: string[], qrUsable: boolean): string[] {
  return qrUsable ? fields.filter((k) => !QR_ADDRESS_KEYS.has(k)) : fields;
}

const isPdfBuffer = (b: Buffer) => b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46;

/** Images for the QR search. The Secure QR needs more pixels than the vision model does. */
async function qrImages(aadhaar: boolean, buffer: Buffer, base64s: string[]): Promise<Buffer[]> {
  // Aadhaar PDFs are re-rendered at 300 dpi; other documents reuse the vision pages.
  return isPdfBuffer(buffer) && aadhaar ? pdfToImages(buffer, 300) : base64s.map((b) => Buffer.from(b, 'base64'));
}

/**
 * QR step, run on every document (except photos and signatures).
 *
 * Aadhaar documents: the Secure QR was already searched before the AI call (see
 * extractFieldsForType). Its address is written here and the address engine confirms the
 * village against LGD and fills block, sub-district and a learned police station. With no
 * usable QR the engine cleans the AI-read address instead.
 * Other documents: a quick QR search; if the page carries an Aadhaar QR (forms, printouts,
 * combined scans), its address is added the same way. Otherwise nothing changes.
 * Never fails the extraction.
 */
async function addQrData(type: string, buffer: Buffer, base64s: string[], fileId: string, suggested: any, scan?: QrScan | null): Promise<void> {
  const aadhaar = type === 'aadhaar';
  try {
    const images = scan ? [] : await qrImages(aadhaar, buffer, base64s);
    const t0 = Date.now();
    const { qr, changed } = await enrichAadhaarSuggestion(
      pool, images, suggested, { documentId: fileId, documentType: type }, undefined,
      aadhaar ? { ...(scan ? { scan } : {}) } : { requireQr: true, quick: true },
    );
    if (aadhaar || qr.status !== 'absent') {
      console.log(`[Extract] ${fileId} ${type} qr=${qr.status}${qr.signature ? `/${qr.signature}` : ''}${qr.reason ? ` (${qr.reason})` : ''} address fields=${changed.length} ${Date.now() - t0}ms`);
    }
    // Marks that this result already went through the QR/address step (see /process/extract),
    // and tells the review dialog what happened with the QR.
    if (suggested.document_type) {
      suggested.document_type.qrStep = QR_STEP_VERSION;
      if (aadhaar || qr.status !== 'absent') {
        suggested.document_type.qr = { status: qr.status, ...(qr.signature ? { signature: qr.signature } : {}), ...(qr.reason ? { reason: qr.reason } : {}) };
      }
    }
  } catch (e: any) {
    // Address tables not migrated yet: mark it so the Extract button does not re-run the AI each time.
    if (e?.code === '42P01' && suggested.document_type) suggested.document_type.qrStep = 'unavailable';
    console.warn(`[Extract] ${fileId} QR/address step skipped:`, e?.code || e?.message);
    // The AI was not asked for the address because the QR had it: write the QR address
    // without the reference data (every place value then needs review) rather than none.
    if (scan?.qr.status === 'used') {
      try {
        await enrichAadhaarSuggestion(NO_REFERENCE_DB, [], suggested, { documentId: fileId, documentType: type }, undefined, { scan });
      } catch (e2: any) {
        console.warn(`[Extract] ${fileId} QR address not written:`, e2?.message);
      }
    }
  }
}

/** Stand-in when the address tables cannot be read: no reference rows, no learned facts. */
const NO_REFERENCE_DB = { query: async () => ({ rows: [] as any[] }) };
/** Phase 2 — extract ONLY the configured fields for a known type. */
export async function extractFieldsForType(
  buffer: Buffer,
  fileId: string,
  docType: string,
  fieldKeys?: string[],
  workspaceId?: string | null,
): Promise<{ suggested: any; raw: any }> {
  if (!llmKeys().length && !mistralKey()) {
    throw new Error('No vision API key configured (MISTRAL_API_KEY or AI_API_KEY/LLM_API_KEY/GROQ_API_KEY)');
  }
  const type = normalizeDocTypeKey(docType) || docType;
  if (type === 'photo' || type === 'signature') {
    return {
      suggested: {
        document_type: {
          value: type, source: 'document', documentId: fileId, confidence: 1, needsReview: false, decision: 'known',
        },
      },
      raw: { document_type: type },
    };
  }
  const fields = fieldKeys && fieldKeys.length ? fieldKeys : await getExtractFieldsForType(type, workspaceId);
  if (!fields.length) {
    return {
      suggested: {
        document_type: {
          value: type, source: 'document', documentId: fileId, confidence: 1, needsReview: false, decision: 'known',
        },
      },
      raw: { document_type: type },
    };
  }

  const base64s = await bufferToVisionBase64s(buffer, fileId);

  // Aadhaar: read the QR before the AI. A usable QR answers the address, so the AI is asked
  // only for the rest (name, dob, gender, number). Blurred, missing or badly signed QR: the
  // AI reads everything as before and the engine cleans its address.
  let scan: QrScan | null = null;
  if (type === 'aadhaar') {
    try {
      scan = await scanAadhaarQr(await qrImages(true, buffer, base64s));
    } catch (e: any) {
      console.warn(`[Extract] ${fileId} QR pre-scan failed:`, e?.message);
    }
  }
  const qrUsable = scan?.qr.status === 'used';
  const aiFields = aiFieldsFor(fields, qrUsable);
  if (qrUsable) console.log(`[Extract] ${fileId} aadhaar address from QR; AI reads ${aiFields.length}/${fields.length} fields`);

  let parsed: any = {};
  try {
    for (let attempt = 0; aiFields.length && attempt < 2; attempt++) {
      const text = await callVision(base64s, buildTypedExtractPrompt(type, aiFields), 1800);
      parsed = parseJsonObject(text);
      if (Object.values(parsed).some((v) => v && String(v).trim())) break;
      if (attempt === 0) await new Promise((r) => setTimeout(r, 800));
    }
  } catch (e: any) {
    // With a usable QR the address is still good; return it instead of failing.
    if (!qrUsable) throw e;
    console.warn(`[Extract] ${fileId} AI read failed, keeping the QR address:`, e?.message);
    parsed = {};
  }
  // The QR address wins: drop any address keys the model returned anyway.
  if (qrUsable) for (const k of QR_ADDRESS_KEYS) delete parsed[k];
  parsed.document_type = type;
  parsed = normalizeKeys(parsed, type);

  const rawAddr = String(parsed.address || '').trim();
  const fName = String(parsed.father_name || '').trim();
  const mName = String(parsed.mother_name || '').trim();
  if (!fName && mName && (type === 'aadhaar' || /\b[SsDdCc]\/[Oo]\b/.test(rawAddr))) {
    parsed.father_name = mName;
    parsed.mother_name = '';
  }
  const soMatch = rawAddr.match(/\b(?:[Ss]\/[Oo]|[Dd]\/[Oo]|[Cc]\/[Oo])\s*:?\s*([^,]+)/);
  const woMatch = rawAddr.match(/\b[Ww]\/[Oo]\s*:?\s*([^,]+)/);
  if (soMatch && !String(parsed.father_name || '').trim()) parsed.father_name = soMatch[1].trim();
  if (woMatch && !String(parsed.husband_name || '').trim()) parsed.husband_name = woMatch[1].trim();

  const allowed = new Set(fields);
  const suggested: any = {
    document_type: {
      value: type, source: 'document', documentId: fileId, confidence: 1, needsReview: false, decision: 'known',
    },
  };
  for (const [k, v] of Object.entries(parsed)) {
    if (k === 'document_type' || k === 'document_label' || k === 'extra_fields') continue;
    // Keep name_devanagari when the type map asks for it (Ayushman/Aadhaar Hindi names).
    if (k === 'name_devanagari' && !allowed.has('name_devanagari')) continue;
    if (!allowed.has(k) && !allowed.has(k.replace(/_10th$|_12th$|_grad$/, ''))) {
      // allow normalized level-specific keys derived from generic academic keys
      const base = k.replace(/_10th$|_12th$|_grad$/, '');
      if (!allowed.has(base) && !allowed.has(k)) continue;
    }
    if (!v || !String(v).trim()) continue;
    const { confidence, needsReview } = validateField(k, String(v));
    suggested[k] = { value: v, source: 'document', documentType: type, documentId: fileId, confidence, needsReview };
  }
  await addQrData(type, buffer, base64s, fileId, suggested, scan);
  return { suggested, raw: parsed };
}

/**
 * Typed intake pipeline:
 * classify → ensure extract rule (seed or AI-learned into settings) → extract those fields only.
 * Very unclear docs still get Needs type (operator confirms) instead of silent invent.
 */
export async function extractFromBuffer(
  buffer: Buffer,
  fileId: string,
  opts?: { forcedType?: string; workspaceId?: string },
): Promise<{ suggested: any; raw: any; needsType?: boolean; ruleLearned?: boolean }> {
  if (!llmKeys().length && !mistralKey()) {
    throw new Error('No vision API key configured (MISTRAL_API_KEY or AI_API_KEY/LLM_API_KEY/GROQ_API_KEY)');
  }

  const workspaceId = opts?.workspaceId || '';
  let documentType = normalizeDocTypeKey(opts?.forcedType || '') || '';
  let confidence = 1;
  let decision = 'known';
  let documentLabel = '';

  if (!documentType) {
    const classified = await classifyDocumentType(buffer, fileId);
    documentType = classified.documentType;
    confidence = classified.confidence;
    decision = classified.decision;
    documentLabel = classified.documentLabel;
  } else {
    decision = resolveDocTypeDecision(documentType, 1);
    documentLabel = DOC_TYPE_LABELS[documentType] || documentType;
  }

  // Unclear → try rule maker once when we have a workspace (learn type+fields).
  // If still unusable / low confidence → Needs type for operator.
  if ((!documentType || documentType === 'other' || decision === 'unknown' || decision === 'uncertain')
    && !opts?.forcedType) {
    // A sure "other" (news, adverts, app screenshots) is not a customer document: no new type.
    const sureOther = documentType === 'other' && confidence >= SURE_OTHER_CONFIDENCE;
    if (workspaceId && confidence >= 0.55 && !sureOther) {
      try {
        const hint = documentType !== 'other' ? documentType : null;
        const proposed = await proposeDocumentRule(buffer, fileId, hint);
        const settled = proposed.documentType && proposed.documentType !== 'other'
          ? settleProposedType(proposed.documentType, hint) : null;
        if (settled && proposed.confidence >= 0.6 && (settled.seed || proposed.fields.length > 0)) {
          // A seed type keeps its own field map; only a new type gets a learned rule.
          if (!settled.seed) await saveExtractRule(workspaceId, settled.type, proposed.fields, proposed.documentLabel);
          documentType = settled.type;
          documentLabel = settled.seed ? (DOC_TYPE_LABELS[settled.type] || proposed.documentLabel) : proposed.documentLabel;
          decision = 'known';
          confidence = proposed.confidence;
          const { suggested, raw } = await extractFieldsForType(buffer, fileId, documentType, settled.seed ? undefined : proposed.fields, workspaceId);
          if (documentLabel && !suggested.document_label) {
            suggested.document_label = {
              value: documentLabel, source: 'document', documentType, documentId: fileId,
            };
          }
          if (suggested.document_type) {
            suggested.document_type.confidence = confidence;
            suggested.document_type.decision = 'known';
            if (!settled.seed) suggested.document_type.ruleLearned = true;
          }
          return { suggested, raw, needsType: false, ruleLearned: !settled.seed };
        }
      } catch (e: any) {
        // An outage is not an unknown document: fail so the job is retried later.
        if (e instanceof VisionUnavailableError) throw e;
        console.warn('[Extract] rule maker failed:', e.message);
      }
    }
    const suggested: any = {
      document_type: {
        value: documentType || 'other',
        source: 'ai',
        documentId: fileId,
        confidence,
        needsReview: true,
        decision: decision === 'known' ? 'unknown' : decision,
      },
      needs_type: true,
    };
    if (documentLabel) {
      suggested.document_label = {
        value: documentLabel, source: 'ai', documentType: documentType || 'other', documentId: fileId,
      };
    }
    return {
      suggested,
      raw: { document_type: documentType || 'other', confidence },
      needsType: true,
    };
  }

  // Known / forced type → ensure rule (seed or learn fields) then extract
  let ruleLearned = false;
  let fieldKeys: string[] | undefined;
  if (workspaceId && documentType && documentType !== 'other') {
    const ensured = await ensureExtractRule(workspaceId, documentType, {
      buffer, fileId, label: documentLabel,
    });
    fieldKeys = ensured.fields;
    ruleLearned = ensured.learned;
    documentType = ensured.documentType;
    documentLabel = ensured.documentLabel || documentLabel;
  }

  const { suggested, raw } = await extractFieldsForType(buffer, fileId, documentType, fieldKeys, workspaceId);
  if (documentLabel && !suggested.document_label) {
    suggested.document_label = {
      value: documentLabel, source: 'document', documentType, documentId: fileId,
    };
  }
  if (suggested.document_type) {
    suggested.document_type.confidence = confidence;
    suggested.document_type.decision = 'known';
    if (ruleLearned) suggested.document_type.ruleLearned = true;
  }
  return { suggested, raw, needsType: false, ruleLearned };
}

/**
 * Read cached extraction for a fileId (instant, no Groq call). Scoped to the workspace: file ids
 * come from requests, and the cache holds Aadhaar/PAN fields.
 */
export async function getCachedExtraction(fileId: string, workspaceId: string): Promise<any | null> {
  if (!fileId || !workspaceId) return null;
  try {
    const { rows } = await pool.query(
      'SELECT suggested FROM extraction_cache WHERE file_id = $1 AND workspace_id = $2',
      [fileId, workspaceId],
    );
    return rows.length ? rows[0].suggested : null;
  } catch { return null; }
}

/** "other" at or above this confidence is a sure non-ID (newspaper, promo, receipt): tag it Other. */
export const SURE_OTHER_CONFIDENCE = 0.75;

/**
 * The File Manager / WhatsApp tag for an extraction. Seed types use their label; a learned type
 * (pay_slip, electricity_bill...) uses the model's short title, so it no longer shows as untyped.
 * Unknown documents get "Needs type", unless the model is sure the file is not a customer
 * document: that is "Other".
 */
export function tagForSuggested(suggested: any): string | null {
  const dt = suggested?.document_type;
  const value = String((dt && typeof dt === 'object' ? dt.value : dt) || '').trim();
  if (suggested?.needs_type) {
    return value === 'other' && Number(dt?.confidence) >= SURE_OTHER_CONFIDENCE ? 'Other' : 'Needs type';
  }
  if (!value) return null;
  if (DOC_TYPE_LABELS[value]) return DOC_TYPE_LABELS[value];
  const title = String(suggested?.document_label?.value || '').replace(/\s+/g, ' ').trim()
    || value.replace(/_/g, ' ').replace(/\b[a-z]/g, (c) => c.toUpperCase());
  return title.slice(0, 64) || null;
}

/**
 * The tag an earlier automatic result wrote, which a re-run may replace (a selfie tagged "Other"
 * before #553 becomes "Photo"). Null for an operator-set type: its tag is the operator's.
 */
export function staleAutoTag(prev: any): string | null {
  const dt = prev?.document_type;
  // An old row with a plain-string type cannot carry the operator mark: keep its tag.
  if (!dt || typeof dt !== 'object' || dt.source === 'operator' || dt.tagByOperator) return null;
  return tagForSuggested(prev);
}

/** SQL: the file's cached result has no operator type or tag mark ($2 file id, $3 workspace). */
const NOT_OPERATOR_TAGGED = `NOT EXISTS (SELECT 1 FROM extraction_cache c WHERE c.file_id = $2 AND c.workspace_id = $3
  AND (c.suggested->'document_type'->>'tagByOperator' = 'true' OR c.suggested->'document_type'->>'source' = 'operator'))`;

/** A tag someone chose: not empty and not the "Needs type" placeholder. */
const isRealTag = (t: string | null | undefined) => { const s = String(t || '').trim(); return !!s && s !== 'Needs type'; };

/**
 * Before a re-run writes: is the file's current tag (`tagBefore`) the operator's?
 * - Yes when the cached result carries the mark (the tag route sets it, upgrading an old
 *   plain-string row to carry it).
 * - Not for an empty or "Needs type" tag.
 * - An old plain-string row with a real tag, never re-picked since the route could mark it: yes,
 *   even one equal to the new label (it cannot be told from a pick made before the mark
 *   existed, so it is kept; the safe side).
 * - No stored result yet (the tag route had no row to mark): a real tag is the operator's, even
 *   one equal to the new label (the safe side).
 * - Otherwise not when the re-run will replace it as the old automatic tag (`staleAutoTag`) or
 *   when it already equals the new automatic tag; any other real tag was set by hand.
 */
export function operatorOwnsTag(tagBefore: string | null | undefined, suggested: any, latest: any): boolean {
  const dt = latest?.document_type;
  if (dt && typeof dt === 'object' && (dt.tagByOperator || dt.source === 'operator')) return true;
  if (!isRealTag(tagBefore)) return false;
  const tag = String(tagBefore).trim();
  if (typeof dt === 'string') return true;
  // No stored result yet: the tag route had no row to mark, so a real tag is the operator's,
  // even one equal to the new label (the safe side).
  if (latest == null) return true;
  const stale = staleAutoTag(latest);
  if (stale != null && tag === stale) return false;
  return tag !== tagForSuggested(suggested);
}

/**
 * The tag a re-run leaves on the file: the new automatic tag over an empty tag, or over
 * "Needs type" / the old automatic tag (`staleAutoTag`) when the stored result has no operator
 * mark; otherwise the current tag stays.
 */
export function rerunTag(tagBefore: string | null | undefined, suggested: any, latest: any): string | null {
  const next = tagForSuggested(suggested);
  const current = tagBefore == null ? null : String(tagBefore);
  if (!next) return current;
  if (current == null || current.trim() === '') return next;
  const dt = latest?.document_type;
  const marked = !!(dt && typeof dt === 'object' && (dt.tagByOperator || dt.source === 'operator'));
  if (marked) return current;
  const stale = staleAutoTag(latest);
  return current === 'Needs type' || (stale != null && current === stale) ? next : current;
}

/**
 * Save a re-run's result and tag. One transaction that first locks the file's row, as the tag
 * route does, then reads the tag and the cached result as they are now: a manual tag or type is
 * either already there (and decides the outcome) or waits until this commits. Returns false,
 * with nothing written, when the result is not saved: the operator set the type (before or
 * during this), the file is gone, or the cache row belongs to another workspace. The sweeper
 * then marks the job done without person filing.
 */
export async function saveRerunResult(fileId: string, workspaceId: string, suggested: any): Promise<boolean> {
  const client = await pool.connect();
  let broken = false;
  try {
    await client.query('BEGIN');
    const file = (await client.query(
      'SELECT tag FROM drive_files WHERE id = $1 AND workspace_id = $2 FOR UPDATE', [fileId, workspaceId],
    )).rows[0];
    if (!file) { await client.query('ROLLBACK'); return false; }
    const latest = (await client.query(
      'SELECT suggested FROM extraction_cache WHERE file_id = $1 AND workspace_id = $2 FOR UPDATE', [fileId, workspaceId],
    )).rows[0]?.suggested ?? null;
    if (latest?.document_type?.source === 'operator') { await client.query('ROLLBACK'); return false; }
    const tagBefore = file.tag ?? null;
    if (operatorOwnsTag(tagBefore, suggested, latest) && suggested.document_type && typeof suggested.document_type === 'object') {
      suggested.document_type.tagByOperator = true;
    }
    // No cache row at the read above locked nothing, so an operator type may have been saved since:
    // never over source = 'operator' (nor another workspace's row). Nothing saved → nothing written.
    const saved = await client.query(
      `INSERT INTO extraction_cache (file_id, workspace_id, suggested, created_at)
       VALUES ($1, $2, $3::jsonb, now())
       ON CONFLICT (file_id) DO UPDATE SET suggested = EXCLUDED.suggested, created_at = now()
       WHERE extraction_cache.workspace_id = EXCLUDED.workspace_id
         AND extraction_cache.suggested->'document_type'->>'source' IS DISTINCT FROM 'operator'`,
      [fileId, workspaceId, JSON.stringify(suggested)],
    );
    if (!saved.rowCount) { await client.query('ROLLBACK'); return false; }
    const tag = rerunTag(tagBefore, suggested, latest);
    if (tag !== tagBefore) {
      await client.query('UPDATE drive_files SET tag = $1 WHERE id = $2 AND workspace_id = $3', [tag, fileId, workspaceId]);
    }
    await client.query('COMMIT');
    return true;
  } catch (e) {
    // A connection whose ROLLBACK failed is dropped, not handed back to the pool.
    broken = await client.query('ROLLBACK').then(() => false, () => true);
    throw e;
  } finally {
    client.release(broken);
  }
}

/**
 * Store extraction result so the operator's Build Profile is instant. Also writes the doc tag.
 * A row owned by another workspace is never overwritten (`file_id` is the global primary key).
 * One transaction that locks the file's row first (the order of the tag route and the re-run),
 * so a manual tag either lands before this (and is seen) or after it (and marks the new row).
 * - First result for the file: a real tag already on it (not empty, not "Needs type") is the
 *   operator's, because no automatic path writes a tag before its result. It is marked
 *   `tagByOperator`, so a later re-run cannot take it for the old automatic tag.
 * - Rewrite: an existing mark survives, even one written after the new result was computed.
 * The tag is written only when the result is saved, in the same transaction, so no automatic
 * tag exists without a stored result. Returns false when nothing was saved (another
 * workspace's row, or an error, which is logged and rolled back).
 */
export async function cacheExtraction(fileId: string, workspaceId: string, suggested: any): Promise<boolean> {
  let client: any = null;
  let broken = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const file = (await client.query(
      'SELECT tag FROM drive_files WHERE id = $1 AND workspace_id = $2 FOR UPDATE', [fileId, workspaceId],
    )).rows[0];
    const json = JSON.stringify(suggested);
    const first = JSON.stringify(firstResultFor(suggested, file?.tag));
    const saved = await client.query(
      `INSERT INTO extraction_cache (file_id, workspace_id, suggested, created_at)
       VALUES ($1, $2, $4::jsonb, now())
       ON CONFLICT (file_id) DO UPDATE SET created_at = now(), suggested =
         CASE WHEN extraction_cache.suggested->'document_type'->>'tagByOperator' = 'true'
                   AND jsonb_typeof($3::jsonb->'document_type') = 'object'
              THEN jsonb_set($3::jsonb, '{document_type,tagByOperator}', 'true'::jsonb)
              ELSE $3::jsonb END
       WHERE extraction_cache.workspace_id = EXCLUDED.workspace_id`,
      [fileId, workspaceId, json, first],
    );
    if (!saved.rowCount) { await client.query('ROLLBACK'); return false; }
    // Tag the file from its detected document_type (works for PDFs and images alike)
    const label = tagForSuggested(suggested);
    // Replaces the "Needs type" placeholder too (re-extract from /process/extract), never an operator's tag.
    if (label) {
      await client.query(
        `UPDATE drive_files SET tag = $1 WHERE id = $2 AND workspace_id = $3
           AND (tag IS NULL OR (tag = 'Needs type' AND ${NOT_OPERATOR_TAGGED}))`,
        [label, fileId, workspaceId],
      );
    }
    await client.query('COMMIT');
    return true;
  } catch (e: any) {
    if (client) broken = await client.query('ROLLBACK').then(() => false, () => true);
    console.warn('[extract] cache write failed:', e.message);
    return false;
  } finally {
    client?.release(broken);
  }
}

/**
 * What a file's first stored result is saved as, given the tag already on the file: marked
 * `tagByOperator` when that tag is real (not empty, not "Needs type"), since no automatic path
 * writes a tag before its result. Plain-string or missing types are stored as they are.
 */
export function firstResultFor(suggested: any, currentTag: string | null | undefined): any {
  const dt = suggested?.document_type;
  if (!dt || typeof dt !== 'object' || !isRealTag(currentTag)) return suggested;
  return { ...suggested, document_type: { ...dt, tagByOperator: true } };
}
// Fuzzy name match (same logic as group-docs) for find-or-create
function namesMatch(a: string, b: string): boolean {
  const norm = (x: string) => (x || '').toLowerCase().replace(/[^a-z\u0900-\u097F]/g, '').trim();
  const na = norm(a), nb = norm(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (na.length >= 4 && nb.length >= 4 && (na.includes(nb) || nb.includes(na))) return true;
  const lev = (x: string, y: string): number => {
    const m = x.length, n = y.length;
    const dp: number[][] = Array.from({ length: m + 1 }, (_, i) => [i].concat(Array(n).fill(0)));
    for (let j = 0; j <= n; j++) dp[0][j] = j;
    for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++)
      dp[i][j] = Math.min(dp[i-1][j]+1, dp[i][j-1]+1, dp[i-1][j-1] + (x[i-1] === y[j-1] ? 0 : 1));
    return dp[m][n];
  };
  const maxLen = Math.max(na.length, nb.length);
  const dist = lev(na, nb);
  if (maxLen >= 6 && dist <= 2) return true;
  if (maxLen >= 10 && dist <= 3) return true;
  return false;
}

/**
 * Auto-build/update a profile from extracted data; returns the person's profile id.
 * - New name on this phone → create profile.
 * - Existing (fuzzy-matched) name → that person.
 * - Never overwrites operator-confirmed fields (manual / document_corrected).
 * Skipped (null) if no name (photo/signature docs have no identity) or the phone is unresolved.
 * Serialised per phone (advisory lock) so two files of one new person create one profile.
 */
export async function upsertProfileFromExtraction(workspaceId: string, phone: string, suggested: any, fileId?: string): Promise<string | null> {
  const nameField = suggested?.name;
  const name = (nameField && typeof nameField === 'object' ? nameField.value : nameField) || '';
  if (!name || String(name).trim().length < 2) return null; // no identity → skip
  if (!/^\d{7,13}$/.test(String(phone || ''))) return null; // skip unresolved LID
  const norm = (x: string) => (x || '').toLowerCase().replace(/[^a-z\u0900-\u097F]/g, '').trim();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`profile:${workspaceId}:${phone}`]);
    // Find existing profiles for this phone, fuzzy-match the name → person
    const { rows } = await client.query(
      `SELECT id, name, display_label FROM profiles WHERE workspace_id = $1 AND primary_contact_phone = $2 AND deleted_at IS NULL`,
      [workspaceId, phone]
    );
    let match = rows.find((p: any) => namesMatch(p.display_label || p.name || '', name));
    if (!match && rows.length) {
      // A name of someone the operator merged into another person: file it with that person.
      const { rows: merged } = await client.query(
        `SELECT id, name, display_label, merged_into FROM profiles
         WHERE workspace_id = $1 AND primary_contact_phone = $2 AND deleted_at IS NOT NULL AND merged_into IS NOT NULL`,
        [workspaceId, phone]
      );
      const targetId = resolveMergedPerson(
        name,
        merged.map((m: any) => ({ id: m.id, label: m.display_label || m.name || '', mergedInto: m.merged_into })),
        new Set(rows.map((p: any) => p.id)),
        namesMatch,
      );
      if (targetId) match = rows.find((p: any) => p.id === targetId);
    }
    const personKey = norm(match ? (match.display_label || match.name) : name);
    let personId: string = match?.id;

    if (!match) {
      // New applicant → create an identity row (NO field blob; fields are derived from docs)
      const ins = await client.query(
        `INSERT INTO profiles (workspace_id, primary_contact_phone, name, display_label, relationship, data)
         VALUES ($1,$2,$3,$4,'self','{}'::jsonb) RETURNING id`,
        [workspaceId, phone, name, name]
      );
      personId = ins.rows[0].id;
      console.log(`[AutoProfile] created a profile for ${maskPhone(phone)}${fileId ? ` from ${fileId}` : ''}`);
    }
    // Assign this extraction to the person (document-centric: derive reads use person_key)
    if (fileId) {
      // File it under the person inside the same lock, so a merge or rename of this phone
      // cannot slip in between the match and the link (not over an operator move). The file row
      // first, then its cache row: the same order as the tag route (setOperatorTag) and the
      // re-run (saveRerunResult), so these transactions cannot deadlock each other.
      await client.query(
        `UPDATE drive_files SET person_id = $1, person_source = 'name'
         WHERE id = $2 AND workspace_id = $3 AND person_source IS DISTINCT FROM 'operator'`,
        [personId, fileId, workspaceId]
      );
      await client.query(
        `UPDATE extraction_cache SET person_key = $1, phone = $2 WHERE file_id = $3 AND workspace_id = $4`,
        [personKey, phone, fileId, workspaceId]
      );
      // An operator may have filed it under someone else: the filing wins over the name match.
      await syncReadingKeys((t, p) => client.query(t, p), workspaceId, { fileIds: [fileId] });
    }
    await client.query('COMMIT');
    return personId || null;
  } catch (e: any) {
    await client.query('ROLLBACK').catch(() => {});
    console.warn('[AutoProfile] failed:', e.message);
    return null;
  } finally {
    client.release();
  }
}

/** File a document into its person's folder (person-filing.ts) using the name matching above. */
function fileIntoPersonFolder(workspaceId: string, phone: string | null | undefined, fileId: string, suggested: any) {
  return fileDocument({
    workspaceId,
    phone,
    fileId,
    suggested,
    findOrCreatePerson: (name) => upsertProfileFromExtraction(workspaceId, String(phone || ''), { ...suggested, name: { value: name } }, fileId),
  });
}

// Serial queue — process auto-extracts ONE AT A TIME to avoid Groq rate-limit
// degradation when a customer sends a batch of documents at once.
const _extractQueue: Array<() => Promise<void>> = [];
let _extractRunning = false;
async function _drainQueue() {
  if (_extractRunning) return;
  _extractRunning = true;
  while (_extractQueue.length) {
    const job = _extractQueue.shift()!;
    try { await job(); } catch {}
  }
  _extractRunning = false;
}

/** Fire-and-forget: classify → typed extract only when type known (no field extract if needs type). */
export function autoExtractInBackground(buffer: Buffer, fileId: string, workspaceId: string, mimetype: string, phone?: string) {
  const b = buffer;
  const isJpeg = b[0] === 0xFF && b[1] === 0xD8;
  const isPng = b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47;
  const isPdf = b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46;
  const isImageMime = (mimetype || '').startsWith('image/') || mimetype === 'application/pdf';
  if (!isJpeg && !isPng && !isPdf && !isImageMime) return;
  const buf = Buffer.from(buffer);
  const run = (attempt: number) => _extractQueue.push(async () => {
    try {
      const { suggested, raw, needsType, ruleLearned } = await extractFromBuffer(buf, fileId, { workspaceId });
      const docType = String(raw?.document_type || suggested?.document_type?.value || '').trim();
      if (needsType) {
        // cacheExtraction writes the tag in the same transaction as the result, and only when the
        // result is saved: a real tag with no stored result counts as the operator's
        // (operatorOwnsTag), so no automatic tag may exist without one. Nothing saved: no person
        // filing and no job done either; throw so this retries and the durable job stays pending
        // for the sweeper (which writes nothing over another workspace's row and then finishes).
        if (!(await cacheExtraction(fileId, workspaceId, suggested))) throw new Error('result not saved; retrying');
        // Do NOT upsert profile until operator confirms type (prevents override fights + token waste).
        // Still filed by time: it may sit next to a named document of one person.
        await fileIntoPersonFolder(workspaceId, phone, fileId, suggested);
        console.log(`[AutoExtract] ⏳ ${fileId} → needs type (${docType || '?'}); field extract skipped`);
        markExtractionJobDone(fileId);
        return;
      }
      if (Object.keys(suggested).length > 0) {
        // Result and tag together, and nothing more when it is not saved (see the needs-type branch).
        if (!(await cacheExtraction(fileId, workspaceId, suggested))) throw new Error('result not saved; retrying');
        // Named documents create/match their person; photos, signatures and unnamed pages are
        // pinned by time (person-filing.ts).
        await fileIntoPersonFolder(workspaceId, phone, fileId, suggested);
        console.log(`[AutoExtract] ✓ ${fileId} → ${docType || '?'}, ${Object.keys(suggested).length} fields (typed)${ruleLearned ? ' [rule learned]' : ''}`);
        markExtractionJobDone(fileId);
      } else if (docType === 'photo' || docType === 'signature') {
        await fileIntoPersonFolder(workspaceId, phone, fileId, null);
        console.log(`[AutoExtract] ${fileId} → ${docType} (not an ID doc)`);
        markExtractionJobDone(fileId);
      } else if (attempt < 2) {
        console.warn(`[AutoExtract] ↻ ${fileId} empty, retry ${attempt + 1}`);
        setTimeout(() => run(attempt + 1), 4000);
      } else {
        await fileIntoPersonFolder(workspaceId, phone, fileId, null);
        console.log(`[AutoExtract] ${fileId} → no-data after retries`);
        markExtractionJobDone(fileId);
      }
    } catch (e: any) {
      console.warn(`[AutoExtract] ✗ ${fileId}:`, e.message);
      if (attempt < 2) setTimeout(() => run(attempt + 1), 4000);
    }
  });
  run(0);
  setTimeout(_drainQueue, 500);
}

/**
 * What the AI had said about a file before the operator set its type, kept on the operator's
 * result so accuracy can be measured (AI type vs the type the operator chose). A second
 * correction keeps the first AI guess. Null when there was no AI result.
 */
export function aiGuessOf(prev: any): { value: string; confidence: number | null; needsType: boolean } | null {
  const dt = prev?.document_type;
  if (!dt || typeof dt !== 'object') return null;
  if (dt.source === 'operator') return dt.aiGuess && typeof dt.aiGuess === 'object' ? dt.aiGuess : null;
  const value = String(dt.value || '').trim();
  if (!value) return null;
  const c = Number(dt.confidence);
  return { value, confidence: Number.isFinite(c) ? c : null, needsType: !!prev.needs_type };
}

/**
 * Marks a typed result as the operator's choice (applyConfirmedDocumentType): source 'operator',
 * known, the operator and time, the AI's earlier answer, and via 'ai' when an AI app chose it.
 */
export function markOperatorType(
  suggested: any,
  opts: { operatorId?: string | null; aiGuess?: unknown; via?: 'ai'; now?: Date } = {},
): void {
  const dt = suggested?.document_type;
  if (!dt || typeof dt !== 'object') return;
  dt.source = 'operator';
  dt.confidence = 1;
  dt.needsReview = false;
  dt.decision = 'known';
  dt.correctedAt = (opts.now ?? new Date()).toISOString();
  if (opts.operatorId) dt.correctedBy = opts.operatorId;
  if (opts.aiGuess) dt.aiGuess = opts.aiGuess;
  if (opts.via) dt.via = opts.via;
}

/**
 * Operator confirmed document type → typed field extract + profile upsert.
 * Downloads bytes from Drive via injected downloader callback.
 */
export async function applyConfirmedDocumentType(opts: {
  fileId: string;
  workspaceId: string;
  documentType: string;
  phone?: string | null;
  operatorId?: string | null;
  /** 'ai': an AI app chose the type through the Hub tools (kept as document_type.via, so accuracy
   *  data can tell AI-made choices from a person's). */
  via?: 'ai';
  /** Keep the file's tag (a re-read of a file whose tag a person typed): only the result is written. */
  keepTag?: boolean;
  download: () => Promise<{ buffer: Buffer; mimetype?: string }>;
}): Promise<{ suggested: any; needsType: boolean }> {
  const type = normalizeDocTypeKey(opts.documentType);
  if (!type) throw new Error('Invalid document type');
  const aiGuess = aiGuessOf(await getCachedExtraction(opts.fileId, opts.workspaceId));
  const { buffer } = await opts.download();
  const { suggested, needsType } = await extractFromBuffer(buffer, opts.fileId, {
    forcedType: type,
    workspaceId: opts.workspaceId,
  });
  markOperatorType(suggested, { operatorId: opts.operatorId, aiGuess, via: opts.via });
  delete suggested.needs_type;
  const label = DOC_TYPE_LABELS[type] || type;
  // The operator's result first, then the tag: a re-run checks the result before writing a tag.
  await cacheExtraction(opts.fileId, opts.workspaceId, suggested);
  if (!opts.keepTag) {
    try { await pool.query('UPDATE drive_files SET tag = $1 WHERE id = $2 AND workspace_id = $3', [label, opts.fileId, opts.workspaceId]); } catch {}
  }
  if (opts.phone) {
    await fileIntoPersonFolder(opts.workspaceId, opts.phone, opts.fileId, needsType ? null : suggested);
  }
  markExtractionJobDone(opts.fileId);
  return { suggested, needsType: !!needsType };
}

// ─────────────────────────────────────────────────────────────────────────────
// DURABLE EXTRACTION LEDGER — safety net over the in-memory queue above.
//
// The in-memory queue is lost on restart/deploy, silently dropping in-flight extractions. These
// helpers record each extraction as a durable job (extraction_jobs) and a recovery sweeper
// re-processes anything the in-memory path didn't finish, re-downloading the bytes from Drive.
//
// NON-BREAKING: every function is wrapped so that if the extraction_jobs table is absent (migration
// not yet run), it silently no-ops — the existing in-memory flow is completely unaffected.
// ─────────────────────────────────────────────────────────────────────────────

const EXTRACTION_STUCK_AFTER = "5 minutes"; // a 'pending' job older than this = the in-memory path lost it
const EXTRACTION_MAX_ATTEMPTS = 5;

/** Record a durable job when a document is uploaded (called in-request, so it survives a restart). */
export async function enqueueExtractionJob(fileId: string, workspaceId: string, phone?: string): Promise<void> {
  try {
    await pool.query(
      `INSERT INTO extraction_jobs (file_id, workspace_id, phone, status)
       VALUES ($1, $2, $3, 'pending')
       ON CONFLICT (file_id) DO NOTHING`,
      [fileId, workspaceId, phone || null]
    );
  } catch { /* table absent / DB hiccup → no-op (in-memory path still runs) */ }
}

/** Mark a job done once the in-memory path (or the sweeper) has cached its extraction. */
export function markExtractionJobDone(fileId: string): void {
  pool.query(`UPDATE extraction_jobs SET status='done', updated_at=now() WHERE file_id=$1`, [fileId])
    .catch(() => { /* table absent / DB hiccup → no-op */ });
}

/**
 * Recovery sweeper: claim a small batch of jobs the in-memory path didn't finish (stuck 'pending'
 * past EXTRACTION_STUCK_AFTER — i.e. lost to a restart), re-download the bytes from Drive, and
 * re-run the SAME extraction logic. Idempotent (cacheExtraction upserts by file_id). Small LIMIT
 * keeps it gentle on Groq (natural rate-limit). Safe no-op if the table is absent.
 */
export async function recoverStuckExtractions(): Promise<void> {
  let claimed: Array<{ file_id: string; workspace_id: string; phone: string | null }> = [];
  try {
    const { rows } = await pool.query(
      `UPDATE extraction_jobs SET status='processing', attempts=attempts+1, updated_at=now()
       WHERE file_id IN (
         SELECT file_id FROM extraction_jobs
         WHERE status='pending' AND created_at < now() - interval '${EXTRACTION_STUCK_AFTER}'
         ORDER BY created_at
         LIMIT 3
         FOR UPDATE SKIP LOCKED
       )
       RETURNING file_id, workspace_id, phone`
    );
    claimed = rows as any;
  } catch { return; /* table absent / DB hiccup → nothing to do */ }

  if (!claimed.length) return;
  // Import Drive lazily to avoid a startup import cycle.
  const { getDriveForWorkspace, downloadFileFromDrive } = await import('@cybercontrol/backend-drive');

  for (const job of claimed) {
    try {
      const drive = await getDriveForWorkspace(job.workspace_id);
      if (!drive) throw new Error('no Drive client for workspace');
      // A re-queued file (aws-mvp-extract-requeue) already has a result. The operator's type is
      // never redone; an automatic one is, and its old tag may be replaced. Read directly, not
      // with getCachedExtraction (null on error): a failed read throws and the job goes back to
      // pending, instead of spending an AI call (and maybe learning a rule) on an operator's file.
      const prev = (await pool.query(
        'SELECT suggested FROM extraction_cache WHERE file_id = $1 AND workspace_id = $2', [job.file_id, job.workspace_id],
      )).rows[0]?.suggested ?? null;
      if (prev?.document_type?.source === 'operator') {
        await pool.query(`UPDATE extraction_jobs SET status='done', updated_at=now() WHERE file_id=$1`, [job.file_id]);
        continue;
      }
      const buffer = await downloadFileFromDrive(drive, job.file_id);
      const { suggested } = await extractFromBuffer(buffer, job.file_id, { workspaceId: job.workspace_id });
      if (Object.keys(suggested).length > 0) {
        // Decided and written under the file's row lock (saveRerunResult), after the slow AI
        // call, so an operator action while the AI worked counts. A failed read or write throws:
        // the job goes back to pending.
        if (!(await saveRerunResult(job.file_id, job.workspace_id, suggested))) {
          await pool.query(`UPDATE extraction_jobs SET status='done', updated_at=now() WHERE file_id=$1`, [job.file_id]);
          continue;
        }
      }
      await fileIntoPersonFolder(job.workspace_id, job.phone, job.file_id, suggested);
      await pool.query(`UPDATE extraction_jobs SET status='done', updated_at=now() WHERE file_id=$1`, [job.file_id]);
      console.log(`[ExtractRecover] ✓ recovered ${job.file_id}`);
    } catch (e: any) {
      // failed → back to 'pending' for another pass, or 'failed' after max attempts
      try {
        await pool.query(
          `UPDATE extraction_jobs
           SET status = CASE WHEN attempts >= $2 THEN 'failed' ELSE 'pending' END,
               last_error = $3, updated_at = now()
           WHERE file_id = $1`,
          [job.file_id, EXTRACTION_MAX_ATTEMPTS, String(e?.message || e).slice(0, 500)]
        );
      } catch { /* ignore */ }
      console.warn(`[ExtractRecover] ✗ ${job.file_id}: ${e?.message || e}`);
    }
  }
}

let _recoveryStarted = false;
/** Start the periodic recovery sweeper (call once from index.ts). Guarded against double-start. */
export function startExtractionRecovery(intervalMs = 60_000): void {
  if (_recoveryStarted) return;
  _recoveryStarted = true;
  setInterval(() => { recoverStuckExtractions().catch(() => {}); }, intervalMs);
  console.log('[ExtractRecover] recovery sweeper started');
  // Per-person folders for files received before them: BACKFILL_BATCH files a minute, from
  // cached extractions only (no AI). PERSON_BACKFILL=0 turns it off.
  if (process.env.PERSON_BACKFILL !== '0') {
    let backfillBusy = false;
    setInterval(() => {
      if (backfillBusy) return;
      backfillBusy = true;
      backfillPersonLinks((ws, phone, name, fileId) => upsertProfileFromExtraction(ws, phone, { name: { value: name } }, fileId))
        .catch(() => {})
        .finally(() => { backfillBusy = false; });
    }, intervalMs);
  }
  // Optional one-time backfill of documents uploaded BEFORE this ledger existed (or lost earlier):
  // enqueue drive_files that have no extraction_cache row. Env-guarded so it's deliberate; the
  // sweeper drains them slowly (3/min) so it won't spike Groq.
  if (process.env.EXTRACTION_BACKFILL === '1') {
    pool.query(
      `INSERT INTO extraction_jobs (file_id, workspace_id, phone, status)
       SELECT d.id, d.workspace_id, d.customer_id, 'pending'
       FROM drive_files d
       LEFT JOIN extraction_cache c ON c.file_id = d.id
       WHERE c.file_id IS NULL AND d.workspace_id IS NOT NULL
       ON CONFLICT (file_id) DO NOTHING`
    ).then((r: any) => console.log(`[ExtractRecover] backfill enqueued ${r.rowCount} missing doc(s)`))
     .catch((e: any) => console.warn('[ExtractRecover] backfill skipped:', e.message));
  }
}
