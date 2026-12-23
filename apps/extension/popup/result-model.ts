/**
 * Turns a fill result (CcFillOrchestrator.runProductFill) into what the Result screen shows.
 * Pure: no DOM, no chrome. Record shapes: server pipeline rows (result filled|failed|skipped,
 * failReason 'needs_operator' for asked boxes, reviewReason = server reason text) and legacy kernel
 * records (failReason codes, result 'waiting_human' for OTP/CAPTCHA).
 */

export interface BoxRow { label: string; selector: string | null; why: string; value?: string }

export type GroupId = 'retry' | 'questions' | 'uploads' | 'codes' | 'failed' | 'check' | 'locked' | 'skipped';

export interface Group { id: GroupId; title: string; hint: string; rows: BoxRow[]; collapsed: boolean }

export interface ResultModel {
  filled: number;
  /** Boxes that belong to the application (submit buttons and unrelated controls left out). */
  total: number;
  groups: Group[];
  filledRows: BoxRow[];
  /** Marks for the page outline: filled boxes to check. */
  checkSelectors: string[];
  message: string;
  waiting: string;
  undoable: boolean;
  /** Fill again is the next step: boxes were not tried, or a CAPTCHA/OTP must be typed first. */
  fillAgainFirst: boolean;
}

/** The server stopped before it tried these boxes; pressing Fill again tries them. */
function notTried(l: string): boolean {
  return l.includes('ran out of time') || l.includes('no ai answer') || l.includes('press fill again');
}

const REVIEW_TEXT: Record<string, string> = {
  profile_flagged: 'value may be misread from the document',
  conditional_guess: 'chosen by a rule, not by the customer',
  guessed_match: 'matched by label, form not taught yet',
  ai_match: 'matched by AI',
};

/** Plain words for the reason codes and server reason texts an operator sees. */
export function reasonText(raw: string): string {
  const r = String(raw || '').trim();
  const l = r.toLowerCase();
  if (!r) return '';
  if (l.startsWith('profile has no')) return 'not in the customer profile';
  if (l.includes('matches none of the options')) return 'profile value is not one of the choices';
  if (l.includes('does not fit this box')) return 'profile value does not fit this box';
  if (l.startsWith('value longer than the box') || l === 'too_long') return 'value is longer than the box allows';
  if (l.includes('no ai configured')) return 'no rule for this box yet';
  if (l.includes('ai planner failed')) return 'AI was not available, no rule fits';
  if (l.startsWith('declaration')) return 'read it and tick it yourself';
  if (l === 'not planned') return 'not planned';
  if (l === 'value_mismatch') return 'the page changed the value';
  if (l === 'not_found' || l === 'no-element' || l === 'no_record') return 'box not found on the page';
  if (l === 'label_drift') return 'the box label changed';
  if (l === 'did not land') return 'the value did not stay in the box';
  if (l === 'placeholder_planned_value') return 'only a placeholder value was available';
  if (REVIEW_TEXT[l]) return REVIEW_TEXT[l];
  // Free text from the planner: keep it short and without selector-like fragments.
  const clean = r.replace(/[#.][A-Za-z0-9_-]{2,}/g, '').replace(/\s+/g, ' ').trim();
  return clean.length > 70 ? clean.slice(0, 67) + '…' : clean;
}

/** "father_name" → "Father name". */
function humanKey(k: string): string {
  const s = String(k || '').replace(/[_.-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim().toLowerCase();
  return s ? s[0].toUpperCase() + s.slice(1) : '';
}

/**
 * A name the operator can read. Some portals give boxes only a number ("17290") or nothing;
 * a selector is never shown. Order: page label, profile key, section, "Unnamed box".
 */
export function labelOf(r: any): string {
  const raw = String(r.visualLabel || r.label || '').trim();
  if (raw && /\p{L}/u.test(raw)) return raw.slice(0, 60);
  const key = r.profileKey ? humanKey(r.profileKey) : '';
  if (key) return key.slice(0, 60);
  const section = String(r.section || '').trim();
  if (section && /\p{L}/u.test(section)) return `Box in ${section}`.slice(0, 60);
  return 'Unnamed box';
}

function row(r: any, why: string): BoxRow {
  const v = r.value != null && r.value !== '' ? r.value : r.plannedValue;
  return { label: labelOf(r), selector: r.selector || null, why, value: v != null ? String(v).slice(0, 40) : '' };
}

export function buildResult(out: any): ResultModel {
  const records: any[] = Array.isArray(out?.records) ? out.records : [];
  const g: Record<GroupId, BoxRow[]> = { retry: [], questions: [], uploads: [], codes: [], failed: [], check: [], locked: [], skipped: [] };
  const filledRows: BoxRow[] = [];
  const checkSelectors: string[] = [];
  let notNeeded = 0;

  for (const r of records) {
    const reason = String(r.failReason || r.reviewReason || '');
    const l = reason.toLowerCase();
    if (r.result === 'filled' || r.result === 'chosen') {
      filledRows.push(row(r, ''));
      if (r.needsReview && r.failReason !== 'needs_operator') {
        g.check.push(row(r, REVIEW_TEXT[r.reviewReason] || 'please check'));
        if (r.selector) checkSelectors.push(r.selector);
      }
      continue;
    }
    if (r.result === 'waiting_human' || /captcha|\botp\b|human_gate:(otp|captcha)/.test(l)) {
      g.codes.push(row(r, /otp/.test(l) ? 'type the OTP' : 'type the code shown'));
    } else if (l.includes('file upload') || l === 'human_gate:upload') {
      g.uploads.push(row(r, 'place a file'));
    } else if (l.startsWith('locked now')) {
      g.locked.push(row(r, 'opens after another box is filled'));
    } else if (l.includes('submit control') || l.includes('not part of the application') || l === 'human_gate:submit') {
      notNeeded += 1;
    } else if (notTried(l) || notTried(String(r.reviewReason || '').toLowerCase())) {
      g.retry.push(row(r, 'not tried yet'));
    } else if (r.failReason === 'needs_operator') {
      g.questions.push(row(r, reasonText(r.reviewReason) || 'choose or type this yourself'));
    } else if (r.result === 'failed' || r.result === 'error') {
      g.failed.push(row(r, reasonText(reason) || 'did not take'));
    } else {
      g.skipped.push(row(r, reasonText(reason) || 'skipped'));
    }
  }

  const groups: Group[] = [
    { id: 'retry', title: 'Not tried yet', hint: 'The server ran out of time before these. Press Fill again to try them.', rows: g.retry, collapsed: true },
    { id: 'questions', title: 'Questions', hint: 'Fill these yourself', rows: g.questions, collapsed: false },
    { id: 'uploads', title: 'Uploads', hint: 'Place photos and PDFs', rows: g.uploads, collapsed: false },
    { id: 'codes', title: 'CAPTCHA and OTP', hint: 'Type these on the page', rows: g.codes, collapsed: false },
    { id: 'failed', title: 'Did not take', hint: 'Check and type these', rows: g.failed, collapsed: false },
    { id: 'check', title: 'Check these', hint: 'Filled, outlined on the page', rows: g.check, collapsed: false },
    { id: 'locked', title: 'Locked until another box is filled', hint: 'Press Fill again after they open', rows: g.locked, collapsed: true },
    { id: 'skipped', title: 'Skipped', hint: '', rows: g.skipped, collapsed: true },
  ].filter((x) => x.rows.length > 0) as Group[];

  const filled = typeof out?.filled === 'number' ? out.filled : filledRows.length;
  const waitingList = Array.isArray(out?.waitingHuman) ? out.waitingHuman : [];
  let waiting = '';
  if (waitingList.length) {
    const what = waitingList.some((w: any) => w.gate === 'otp') ? 'OTP' : 'CAPTCHA';
    const rest = out.pausedMidFill ? 'the remaining boxes' : 'the new boxes';
    waiting = out.waitingHumanArmed
      ? `Paused at the ${what}. Enter it on the page and press its Verify button. CyberControl fills ${rest} after that.`
      : `Enter the ${what} on the page, then press Fill again for ${rest}.`;
  }

  return {
    filled,
    total: Math.max(filled, records.length - notNeeded),
    groups,
    filledRows,
    checkSelectors,
    message: String(out?.operatorMessage || ''),
    waiting,
    undoable: filled > 0,
    fillAgainFirst: g.retry.length > 0 || (waitingList.length > 0 && !out.waitingHumanArmed),
  };
}

/** Error screen text for a fill that produced no result. */
export function errorFor(out: any): { code: string; title: string; body: string } {
  const code = String(out?.error || 'fill_failed');
  if (code === 'pipeline_no_answer') {
    return { code, title: 'No answer from the server', body: 'The form may still be filling. Check the page, then fill again.' };
  }
  if (code === 'no_fields' || code === 'no fields detected') {
    return { code, title: 'No form boxes on this page', body: 'Open the page that has the form, then fill again.' };
  }
  if (code === 'no_tab') return { code, title: 'No form page open', body: 'Open the form page in this window, then fill again.' };
  return { code, title: 'Could not fill this page', body: 'Check the page and your connection, then fill again.' };
}
