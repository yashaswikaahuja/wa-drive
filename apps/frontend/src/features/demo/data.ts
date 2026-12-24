/**
 * Made-up data for the /demo prototype. No real customer: names are common, phones follow the
 * dummy pattern 90000 000NN, identity numbers are masked. WhatsApp display names imitate what
 * cafes really see ("papa 🙏", ".", emoji) because that is the problem the desk has to solve.
 */

export type DocKind = 'aadhaar' | 'pan' | 'marksheet_10' | 'marksheet_12' | 'photo' | 'signature' | 'caste' | 'income' | 'form' | 'unknown';

export interface Doc {
  id: string;
  phone: string;
  kind: DocKind;
  /** Received at (epoch ms). */
  at: number;
  /** Details from this document are saved in the profile. */
  read: boolean;
  /** Arrived after the operator last opened the chat. */
  unseen: boolean;
  /** Filed to this person; null = Unsorted. */
  personId: string | null;
  source: 'whatsapp' | 'upload' | 'photo-editor';
}

export interface FillRecord { formId: string; at: number; filled: number; total: number }

export interface Conflict { field: string; values: { value: string; from: string }[] }

export interface Person {
  id: string;
  phone: string;
  name: string;
  relation: string;
  details: Record<string, string>;
  /** What this person's documents say (the demo's "reading" copies from here). */
  truth: Record<string, string>;
  fills: FillRecord[];
  conflicts: Conflict[];
}

/** One WhatsApp chat = one phone. `waName` is the sender's own WhatsApp name. */
export interface Sender { phone: string; waName: string; hue: number }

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
  photo: 'Photo', signature: 'Signature', caste: 'Caste certificate', income: 'Income certificate', form: 'Filled form', unknown: 'Needs type',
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
  photo: [], signature: [], form: [], unknown: [],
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
const ago = (m: number) => Date.now() - m * 60_000;
const pick = (t: Record<string, string>, kinds: DocKind[]) =>
  Object.fromEntries(kinds.flatMap((k) => DOC_FIELDS[k]).filter((k) => t[k]).map((k) => [k, t[k]]));

export interface Seed { senders: Sender[]; persons: Person[]; docs: Doc[] }

export function seed(): Seed {
  const senders: Sender[] = [];
  const persons: Person[] = [];
  const docs: Doc[] = [];
  let n = 0;
  const phone = (i: number) => `+91 90000 000${String(i).padStart(2, '0')}`;
  const sender = (i: number, waName: string, hue: number) => { senders.push({ phone: phone(i), waName, hue }); return phone(i); };
  const person = (p: string, id: string, name: string, relation: string, truth: Record<string, string>, saved: DocKind[], extra: Partial<Person> = {}) => {
    persons.push({ id, phone: p, name, relation, truth: { ...truth, mobile: p }, details: saved.length ? { ...pick(truth, saved), mobile: p } : {}, fills: [], conflicts: [], ...extra });
    return id;
  };
  /** kind, minutes ago, person (null = Unsorted), read, unseen */
  const doc = (p: string, kind: DocKind, m: number, personId: string | null, read = false, unseen = false, source: Doc['source'] = 'whatsapp') =>
    docs.push({ id: `d${++n}`, phone: p, kind, at: ago(m), personId, read, unseen, source });

  // A family phone: five people, a backlog of unsorted and untyped files (like the real "papa" chat).
  const a = sender(1, 'papa 🙏🥰', 280);
  const sunita = person(a, 'p1', 'Sunita Devi', 'Self', T('Sunita Devi', 'Gopal Ram', 'Lakshmi Devi', { gender: 'Female', dob: '02/01/1976', category: 'SC' }), ['aadhaar']);
  const rohit = person(a, 'p2', 'Rohit Kumar', 'Son', T('Rohit Kumar', 'Mohan Lal', 'Sunita Devi', { category: 'SC' }), ['aadhaar', 'marksheet_10', 'marksheet_12']);
  const priya = person(a, 'p3', 'Priya Kumari', 'Daughter', T('Priya Kumari', 'Mohan Lal', 'Sunita Devi', { gender: 'Female', dob: '28/07/2005', category: 'SC' }), ['aadhaar'], {
    conflicts: [
      { field: 'name', values: [{ value: 'Priya Kumari', from: 'Aadhaar card' }, { value: 'PRIYA KUMARI SINGH', from: '10th marksheet' }] },
      { field: 'dob', values: [{ value: '28/07/2005', from: 'Aadhaar card' }, { value: '14/01/2005', from: '10th marksheet' }] },
    ],
  });
  const mohan = person(a, 'p4', 'Mohan Lal', 'Husband', T('Mohan Lal', 'Shiv Ram', 'Phool Devi', { dob: '10/10/1970', category: 'SC', income: '₹48,000' }), ['aadhaar', 'income']);
  person(a, 'p5', 'Lalita Devi', 'Mother-in-law', T('Lalita Devi', 'Ram Prasad', 'Sita Devi', { gender: 'Female', dob: '01/01/1950', category: 'SC' }), []);
  doc(a, 'aadhaar', 20, null, false, true); doc(a, 'unknown', 19, null, false, true); doc(a, 'photo', 19, null, false, true);
  doc(a, 'unknown', 18, null, false, true); doc(a, 'marksheet_12', 300, null); doc(a, 'caste', 310, null); doc(a, 'unknown', 2900, null);
  doc(a, 'aadhaar', 3000, sunita, true); doc(a, 'photo', 3000, sunita, true);
  doc(a, 'aadhaar', 4000, rohit, true); doc(a, 'marksheet_10', 4000, rohit, true); doc(a, 'marksheet_12', 4000, rohit, true); doc(a, 'photo', 4001, rohit, true); doc(a, 'signature', 4001, rohit, true);
  doc(a, 'aadhaar', 5000, priya, true); doc(a, 'marksheet_10', 5000, priya); doc(a, 'form', 5100, null);
  doc(a, 'aadhaar', 6000, mohan, true); doc(a, 'income', 6000, mohan, true);

  // New senders the cafe has never named.
  const k = sender(2, 'King', 0); doc(k, 'aadhaar', 120, null, false, true);
  const s = sender(3, '18ādh1', 200);
  doc(s, 'aadhaar', 125, null, false, true); doc(s, 'marksheet_10', 125, null, false, true); doc(s, 'marksheet_12', 124, null, false, true);
  doc(s, 'photo', 124, null, false, true); doc(s, 'signature', 123, null, false, true); doc(s, 'unknown', 123, null, false, true);
  const dot = sender(4, '.', 30); doc(dot, 'pan', 7000, null); doc(dot, 'unknown', 7000, null); doc(dot, 'photo', 7001, null);
  const al = sender(5, '~Aliza ✨', 320); doc(al, 'aadhaar', 9000, null); doc(al, 'photo', 9000, null);
  const su = sender(6, 'Surya NARAYAN', 40);
  doc(su, 'aadhaar', 8600, null); doc(su, 'marksheet_10', 8600, null); doc(su, 'caste', 8601, null); doc(su, 'income', 8601, null);

  // Named customers.
  const l = sender(7, 'Lakshita Garg', 340);
  const lak = person(l, 'p6', 'Lakshita Garg', 'Self', T('Lakshita Garg', 'Rajesh Garg', 'Meena Garg', { gender: 'Female', category: 'General' }), ['aadhaar', 'marksheet_10', 'marksheet_12', 'pan']);
  ['aadhaar', 'marksheet_10', 'marksheet_12', 'pan', 'photo', 'signature'].forEach((kk, i) => doc(l, kk as DocKind, 7200 + i, lak, true));
  persons.find((p) => p.id === lak)!.fills.push({ formId: 'ssc-chsl', at: ago(6900), filled: 15, total: 17 });
  const dr = sender(8, 'Dr. Praveen Kumar Singh.', 200);
  const pk = person(dr, 'p7', 'Praveen Kumar Singh', 'Self', T('Praveen Kumar Singh', 'Ramesh Singh', 'Usha Singh', { category: 'General', dob: '05/05/1985' }), ['aadhaar']);
  doc(dr, 'aadhaar', 7300, pk, true); doc(dr, 'pan', 7300, pk); doc(dr, 'photo', 7301, pk, true);

  // A walk-in without WhatsApp: files came from the cafe's own scanner.
  person('+91 90000 00009', 'p8', 'Anil Sharma', 'Self', T('Anil Sharma', 'Mahesh Sharma', 'Usha Sharma', { category: 'General', dob: '21/07/1998' }), ['aadhaar', 'pan', 'marksheet_10', 'marksheet_12']);
  ['aadhaar', 'pan', 'marksheet_10', 'marksheet_12', 'photo'].forEach((kk) => doc('+91 90000 00009', kk as DocKind, 1500, 'p8', kk !== 'photo', false, 'upload'));

  return { senders, persons, docs };
}

/** Senders who "write" when the operator presses "Simulate a WhatsApp message". */
export const ARRIVALS: { waName: string; kinds: DocKind[] }[] = [
  { waName: 'Pooja 🌸', kinds: ['aadhaar', 'marksheet_12', 'photo'] },
  { waName: 'Deepak', kinds: ['aadhaar', 'caste', 'unknown'] },
  { waName: '❤️', kinds: ['unknown', 'unknown'] },
];
