/** Customer profile, read only, grouped as in the Hub. */
import { button, getPhone, h, heading } from '../dom';
import type { ViewParts } from '../shell';

type Field = [key: string, label: string, required?: boolean];

const SECTIONS: { title: string; fields: Field[] }[] = [
  { title: 'Personal', fields: [['name', 'Full name', true], ['first_name', 'First name'], ['middle_name', 'Middle name'], ['last_name', 'Last name'], ['father_name', "Father's name", true], ['mother_name', "Mother's name"], ['husband_name', "Husband's name"], ['dob', 'Date of birth', true], ['gender', 'Gender', true], ['marital_status', 'Marital status'], ['nationality', 'Nationality'], ['category', 'Category'], ['religion', 'Religion']] },
  { title: 'Identity', fields: [['aadhaar_number', 'Aadhaar', true], ['ayushman_id', 'Ayushman / ABHA'], ['name_devanagari', 'Name (Hindi)'], ['pan_number', 'PAN'], ['voter_id', 'Voter ID'], ['driving_license', 'Driving license']] },
  { title: 'Contact and address', fields: [['phone', 'Mobile'], ['email', 'Email'], ['address', 'Address', true], ['permanent_address', 'Permanent address'], ['village', 'Village'], ['block', 'Block'], ['sub_division', 'Sub-division'], ['post_office', 'Post office'], ['police_station', 'Police station'], ['ward_no', 'Ward'], ['city', 'City'], ['district', 'District'], ['state', 'State', true], ['pincode', 'PIN code', true]] },
  { title: '10th', fields: [['board_10th', 'Board'], ['roll_number_10th', 'Roll number'], ['passing_year_10th', 'Year'], ['percentage_10th', 'Percentage'], ['school_name', 'School']] },
  { title: '12th', fields: [['board_12th', 'Board'], ['roll_number_12th', 'Roll number'], ['stream_12th', 'Stream'], ['passing_year_12th', 'Year'], ['percentage_12th', 'Percentage']] },
  { title: 'Graduation', fields: [['university_name', 'University'], ['degree', 'Degree'], ['passing_year_grad', 'Year'], ['percentage_grad', 'Percentage']] },
  { title: 'Bank', fields: [['account_holder_name', 'Account holder'], ['bank_account_number', 'Account number'], ['ifsc_code', 'IFSC'], ['bank_name', 'Bank'], ['branch_name', 'Branch']] },
  { title: 'Travel', fields: [['departure', 'From'], ['arrival', 'To'], ['journey_date', 'Journey date'], ['travel_class', 'Class'], ['quota', 'Quota']] },
];

const META = new Set(['id', 'displayLabel', 'displayName', 'relationship', 'createdAt', 'updatedAt', 'workspaceId', 'createdBy', 'updatedBy', 'documentId', 'confirmedAt', 'confirmedBy', 'source', 'confidence', 'document_type', 'document_label', 'needs_type', 'data']);

function flatten(profile: any): Record<string, string> {
  const out: Record<string, string> = {};
  const raw = { ...(profile || {}), ...((profile && profile.data) || {}) };
  for (const [k, v] of Object.entries(raw)) {
    if (META.has(k)) continue;
    let val: any = v && typeof v === 'object' && 'value' in (v as object) ? (v as any).value : v;
    if (val == null || val === '') continue;
    if (typeof val === 'object') {
      try { val = Object.entries(val).map(([sk, sv]) => `${sk}: ${sv == null ? '' : String(sv)}`).join(', '); } catch { continue; }
    }
    const text = String(val).trim();
    if (!text) continue;
    out[k] = text;
    const u = k.replace(/-/g, '_');
    if (u !== k && !out[u]) out[u] = text;
  }
  if (profile?.name && !out.name) out.name = String(profile.name);
  const phone = getPhone(profile);
  if (phone && !out.phone) out.phone = phone;
  return out;
}

export function profileView(profile: any, loading: boolean, a: { back: () => void; openInHub: () => void }): ViewParts {
  const flat = flatten(profile);
  const used = new Set<string>();
  const sections: HTMLElement[] = [];
  for (const s of SECTIONS) {
    const rows: HTMLElement[] = [];
    for (const [key, label, required] of s.fields) {
      const value = flat[key] || '';
      if (!value && !required) continue;
      used.add(key);
      rows.push(h('div', { class: 'kv' }, h('dt', null, label), value ? h('dd', null, value) : h('dd', { class: 'missing' }, 'Missing')));
    }
    if (rows.length) sections.push(h('section', { class: 'card' }, h('h3', { class: 'section-title' }, s.title), h('dl', null, rows)));
  }
  const extras = Object.keys(flat).filter((k) => !used.has(k));
  if (extras.length) {
    sections.push(h('section', { class: 'card' }, h('h3', { class: 'section-title' }, 'Other'),
      h('dl', null, extras.map((k) => h('div', { class: 'kv' }, h('dt', null, k.replace(/_/g, ' ')), h('dd', null, flat[k]))))));
  }
  return {
    bar: 'plain',
    body: h('div', { class: 'stack' },
      h('div', { class: 'side-head' }, button('←', 'icon-btn', a.back, { 'aria-label': 'Back' }), heading('Profile')),
      loading && !sections.length ? h('div', { class: 'card skeleton', 'aria-busy': 'true' }, h('div', { class: 'sk-lines' }, h('div'), h('div'), h('div'))) : null,
      sections.length ? sections : (!loading ? h('div', { class: 'empty-state' }, h('p', { class: 'muted' }, 'No details saved yet. Complete this profile in the Hub.')) : null)),
    actions: h('div', { class: 'action-row' }, button('Back', 'btn secondary grow', a.back), button('Open in Hub', 'btn ghost', a.openInHub)),
  };
}
