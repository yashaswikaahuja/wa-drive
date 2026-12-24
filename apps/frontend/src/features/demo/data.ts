/**
 * Made-up data for the /demo prototype. No real customer: names are common, phones follow the
 * dummy pattern 90000 000NN and identity numbers are masked.
 */

export type DocKind = 'aadhaar' | 'pan' | 'marksheet_10' | 'marksheet_12' | 'photo' | 'signature' | 'caste' | 'income' | 'unknown';

export interface Doc {
  id: string;
  kind: DocKind;
  /** Received at (epoch ms). */
  at: number;
  /** Details from this document are saved in the profile. */
  read: boolean;
  /** Arrived after the operator last opened the customer. */
  unseen: boolean;
}

export interface FillRecord { formId: string; at: number; filled: number; total: number }

export interface Customer {
  id: string;
  name: string;
  phone: string;
  relation?: string;
  /** Saved profile values. */
  details: Record<string, string>;
  /** What the documents say (the demo's "reading" copies from here). */
  truth: Record<string, string>;
  docs: Doc[];
  fills: FillRecord[];
  note?: string;
}

export interface FieldDef { key: string; label: string; section: Section }
export type Section = 'Personal' | 'Address' | 'Education' | 'ID numbers';

export const FIELDS: FieldDef[] = [
  { key: 'name', label: 'Name', section: 'Personal' },
  { key: 'father_name', label: "Father's name", section: 'Personal' },
  { key: 'mother_name', label: "Mother's name", section: 'Personal' },
  { key: 'dob', label: 'Date of birth', section: 'Personal' },
  { key: 'gender', label: 'Gender', section: 'Personal' },
  { key: 'category', label: 'Category', section: 'Personal' },
  { key: 'mobile', label: 'Mobile', section: 'Personal' },
  { key: 'email', label: 'Email', section: 'Personal' },
  { key: 'village', label: 'Village / Town', section: 'Address' },
  { key: 'post_office', label: 'Post office', section: 'Address' },
  { key: 'police_station', label: 'Police station', section: 'Address' },
  { key: 'block', label: 'Block', section: 'Address' },
  { key: 'district', label: 'District', section: 'Address' },
  { key: 'state', label: 'State', section: 'Address' },
  { key: 'pin', label: 'PIN code', section: 'Address' },
  { key: 'board_10', label: '10th board', section: 'Education' },
  { key: 'year_10', label: '10th year', section: 'Education' },
  { key: 'roll_10', label: '10th roll no.', section: 'Education' },
  { key: 'percent_10', label: '10th marks %', section: 'Education' },
  { key: 'board_12', label: '12th board', section: 'Education' },
  { key: 'year_12', label: '12th year', section: 'Education' },
  { key: 'percent_12', label: '12th marks %', section: 'Education' },
  { key: 'aadhaar', label: 'Aadhaar', section: 'ID numbers' },
  { key: 'pan', label: 'PAN', section: 'ID numbers' },
  { key: 'caste_cert', label: 'Caste certificate no.', section: 'ID numbers' },
  { key: 'income', label: 'Yearly income', section: 'ID numbers' },
];
export const SECTIONS: Section[] = ['Personal', 'Address', 'Education', 'ID numbers'];
export const fieldLabel = (k: string) => FIELDS.find((f) => f.key === k)?.label || k;

export const DOC_LABEL: Record<DocKind, string> = {
  aadhaar: 'Aadhaar card', pan: 'PAN card', marksheet_10: '10th marksheet', marksheet_12: '12th marksheet',
  photo: 'Photo', signature: 'Signature', caste: 'Caste certificate', income: 'Income certificate', unknown: 'Not sure yet',
};
export const DOC_KINDS: DocKind[] = ['aadhaar', 'pan', 'marksheet_10', 'marksheet_12', 'caste', 'income', 'photo', 'signature'];

/** Which details each document gives when read. */
export const DOC_FIELDS: Record<DocKind, string[]> = {
  aadhaar: ['name', 'father_name', 'dob', 'gender', 'village', 'post_office', 'district', 'state', 'pin', 'aadhaar'],
  pan: ['name', 'father_name', 'dob', 'pan'],
  marksheet_10: ['name', 'mother_name', 'board_10', 'year_10', 'roll_10', 'percent_10'],
  marksheet_12: ['board_12', 'year_12', 'percent_12'],
  caste: ['category', 'caste_cert', 'block', 'police_station'],
  income: ['income'],
  photo: [], signature: [], unknown: [],
};

export interface Form {
  id: string;
  short: string;
  name: string;
  portal: string;
  fee: string;
  /** Details the extension needs. */
  needs: string[];
  docs: DocKind[];
  photo?: string;
  signature?: string;
  filledByCafe: number;
}

export const FORMS: Form[] = [
  { id: 'ssc-chsl', short: 'SSC CHSL', name: 'Combined Higher Secondary Level', portal: 'SSC', fee: '₹100, free for SC / ST / women',
    needs: ['name', 'father_name', 'mother_name', 'dob', 'gender', 'category', 'mobile', 'email', 'board_10', 'year_10', 'roll_10', 'board_12', 'year_12', 'aadhaar', 'district', 'state', 'pin'],
    docs: ['aadhaar', 'marksheet_10', 'marksheet_12', 'signature'], photo: 'Taken live in the form', signature: '400×200 px, 10–20 KB', filledByCafe: 14 },
  { id: 'rrb-ntpc', short: 'RRB NTPC', name: 'Railway Non-Technical Popular Categories', portal: 'Railway', fee: '₹500, ₹250 for SC / ST',
    needs: ['name', 'father_name', 'mother_name', 'dob', 'gender', 'category', 'mobile', 'email', 'board_10', 'year_10', 'roll_10', 'percent_10', 'aadhaar', 'village', 'district', 'state', 'pin'],
    docs: ['aadhaar', 'marksheet_10', 'photo', 'signature'], photo: '200×230 px, 20–50 KB', signature: '140×60 px, 10–20 KB', filledByCafe: 6 },
  { id: 'bihar-police', short: 'Bihar Police Constable', name: 'CSBC Constable recruitment', portal: 'CSBC Bihar', fee: '₹675, ₹180 for SC / ST',
    needs: ['name', 'father_name', 'mother_name', 'dob', 'gender', 'category', 'caste_cert', 'mobile', 'board_12', 'year_12', 'percent_12', 'village', 'post_office', 'police_station', 'block', 'district', 'pin'],
    docs: ['aadhaar', 'marksheet_12', 'caste', 'photo', 'signature'], photo: '3.5×4.5 cm, under 50 KB', signature: 'under 20 KB', filledByCafe: 9 },
  { id: 'pm-kisan', short: 'PM Kisan', name: 'PM Kisan Samman Nidhi registration', portal: 'PM Kisan', fee: 'Free',
    needs: ['name', 'father_name', 'dob', 'gender', 'category', 'mobile', 'aadhaar', 'village', 'block', 'district', 'state'],
    docs: ['aadhaar'], filledByCafe: 21 },
  { id: 'caste-cert', short: 'Caste certificate', name: 'RTPS Bihar caste certificate', portal: 'RTPS Bihar', fee: 'Free',
    needs: ['name', 'father_name', 'mother_name', 'gender', 'category', 'mobile', 'village', 'post_office', 'police_station', 'block', 'district', 'pin'],
    docs: ['aadhaar', 'photo'], photo: 'Passport size', filledByCafe: 17 },
  { id: 'income-cert', short: 'Income certificate', name: 'RTPS Bihar income certificate', portal: 'RTPS Bihar', fee: 'Free',
    needs: ['name', 'father_name', 'mother_name', 'gender', 'mobile', 'income', 'village', 'post_office', 'police_station', 'block', 'district', 'pin'],
    docs: ['aadhaar', 'photo'], filledByCafe: 12 },
  { id: 'scholarship', short: 'Post-matric scholarship', name: 'PMS Bihar (SC / ST / BC / EBC)', portal: 'PMS Bihar', fee: 'Free',
    needs: ['name', 'father_name', 'mother_name', 'dob', 'gender', 'category', 'caste_cert', 'income', 'mobile', 'board_12', 'year_12', 'percent_12', 'aadhaar', 'district'],
    docs: ['aadhaar', 'marksheet_12', 'caste', 'income', 'photo'], photo: '200×230 px', filledByCafe: 4 },
  { id: 'neet', short: 'NEET UG', name: 'National Eligibility cum Entrance Test', portal: 'NTA', fee: '₹1700, ₹1000 for SC / ST',
    needs: ['name', 'father_name', 'mother_name', 'dob', 'gender', 'category', 'mobile', 'email', 'board_10', 'year_10', 'roll_10', 'board_12', 'year_12', 'aadhaar', 'state', 'pin'],
    docs: ['aadhaar', 'marksheet_10', 'marksheet_12', 'photo', 'signature'], photo: 'Passport and postcard size', signature: '10–30 KB', filledByCafe: 2 },
];

const T = (name: string, father: string, mother: string, extra: Record<string, string> = {}): Record<string, string> => ({
  name, father_name: father, mother_name: mother, dob: '12/03/2003', gender: 'Male', category: 'BC', mobile: '',
  email: '', village: 'Rampur', post_office: 'Rampur', police_station: 'Sadar', block: 'Hilsa', district: 'Nalanda',
  state: 'Bihar', pin: '801302', board_10: 'BSEB Patna', year_10: '2019', roll_10: '0000-1042', percent_10: '71.4',
  board_12: 'BSEB Patna', year_12: '2021', percent_12: '68.2', aadhaar: 'XXXX XXXX 0001', pan: 'XXXXX0001X',
  caste_cert: 'BCCCO/2024/00011', income: '₹72,000', ...extra,
});
const minsAgo = (m: number) => Date.now() - m * 60_000;
const d = (id: string, kind: DocKind, ago: number, read = false, unseen = false): Doc => ({ id, kind, at: minsAgo(ago), read, unseen });
const f = (formId: string, ago: number, total: number): FillRecord => ({ formId, at: minsAgo(ago), filled: total, total });
const pick = (t: Record<string, string>, keys: string[]) => Object.fromEntries(keys.filter((k) => t[k]).map((k) => [k, t[k]]));

function customer(id: string, name: string, phone: string, truth: Record<string, string>, docs: Doc[], savedFrom: DocKind[], extra: Partial<Customer> = {}): Customer {
  const keys = savedFrom.flatMap((k) => DOC_FIELDS[k]);
  return { id, name, phone, truth: { ...truth, mobile: phone }, details: { ...pick(truth, keys), ...(keys.length ? { mobile: phone } : {}) }, docs, fills: [], ...extra };
}

export function seedCustomers(): Customer[] {
  return [
    customer('c1', 'Rahul Kumar', '+91 90000 00001', T('Rahul Kumar', 'Suresh Prasad', 'Sunita Devi'),
      [d('c1a', 'aadhaar', 4, false, true), d('c1b', 'marksheet_10', 4, false, true), d('c1c', 'unknown', 3, false, true)], []),
    customer('c2', 'Priya Kumari', '+91 90000 00002', T('Priya Kumari', 'Ramesh Yadav', 'Kiran Devi', { gender: 'Female', category: 'EBC', dob: '05/11/2004' }),
      [d('c2a', 'aadhaar', 26, true), d('c2b', 'marksheet_12', 25, false, true), d('c2c', 'caste', 24, false, true), d('c2d', 'photo', 24, true)], ['aadhaar'], { note: 'Wants Bihar Police form today' }),
    customer('c3', 'Anil Sharma', '+91 90000 00003', T('Anil Sharma', 'Mahesh Sharma', 'Usha Sharma', { category: 'General', dob: '21/07/1998' }),
      [d('c3a', 'aadhaar', 60, true), d('c3b', 'pan', 59, true), d('c3c', 'marksheet_10', 58, true), d('c3d', 'marksheet_12', 58, true), d('c3e', 'photo', 57, true), d('c3f', 'signature', 57, true)],
      ['aadhaar', 'pan', 'marksheet_10', 'marksheet_12']),
    customer('c4', 'Sunita Devi', '+91 90000 00004', T('Sunita Devi', 'Gopal Ram', 'Lakshmi Devi', { gender: 'Female', category: 'SC', dob: '02/01/1976' }),
      [d('c4a', 'aadhaar', 140, true), d('c4b', 'photo', 139, true)], ['aadhaar']),
    customer('c5', 'Mohit Raj', '+91 90000 00005', T('Mohit Raj', 'Vinod Kumar', 'Rekha Devi', { category: 'BC', dob: '15/08/2002' }),
      [d('c5a', 'aadhaar', 300, true), d('c5b', 'marksheet_10', 299, true), d('c5c', 'marksheet_12', 298, true), d('c5d', 'photo', 298, true), d('c5e', 'signature', 297, true)],
      ['aadhaar', 'marksheet_10', 'marksheet_12'], { fills: [f('rrb-ntpc', 280, 17)] }),
    customer('c6', 'Ramesh Paswan', '+91 90000 00006', T('Ramesh Paswan', 'Jagdish Paswan', 'Phool Devi', { category: 'SC', dob: '10/10/1969', income: '₹48,000' }),
      [d('c6a', 'aadhaar', 1500, true)], ['aadhaar'], { fills: [f('pm-kisan', 1450, 11)] }),
    customer('c7', 'Neha Gupta', '+91 90000 00007', T('Neha Gupta', 'Rajesh Gupta', 'Meena Gupta', { gender: 'Female', category: 'General' }),
      [d('c7a', 'marksheet_12', 2900, false), d('c7b', 'photo', 2900, true)], []),
    customer('c8', 'Vikash Yadav', '+91 90000 00008', T('Vikash Yadav', 'Shiv Yadav', 'Geeta Devi', { dob: '01/01/2001' }),
      [d('c8a', 'aadhaar', 4300, true), d('c8b', 'marksheet_10', 4300, true), d('c8c', 'caste', 4299, true), d('c8d', 'income', 4299, true), d('c8e', 'photo', 4298, true)],
      ['aadhaar', 'marksheet_10', 'caste', 'income'], { fills: [f('caste-cert', 4200, 12)] }),
  ];
}

/** Customers who "send" documents when the operator presses "Simulate a new document". */
export const ARRIVALS: { name: string; phone: string; truth: Record<string, string>; kinds: DocKind[] }[] = [
  { name: 'Pooja Singh', phone: '+91 90000 00011', truth: T('Pooja Singh', 'Ajay Singh', 'Savita Singh', { gender: 'Female', category: 'General' }), kinds: ['aadhaar', 'marksheet_12'] },
  { name: 'Deepak Mandal', phone: '+91 90000 00012', truth: T('Deepak Mandal', 'Naresh Mandal', 'Kamla Devi', { category: 'EBC' }), kinds: ['aadhaar', 'caste', 'photo'] },
  { name: 'Kajal Kumari', phone: '+91 90000 00013', truth: T('Kajal Kumari', 'Manoj Das', 'Rinku Devi', { gender: 'Female', category: 'SC' }), kinds: ['marksheet_10', 'unknown'] },
];
