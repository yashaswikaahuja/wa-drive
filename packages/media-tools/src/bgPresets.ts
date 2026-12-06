/** Cafe passport / ID background presets — many options, not only white/blue. */
export type BgPresetId =
  | 'white'
  | 'offwhite'
  | 'lightblue'
  | 'sky'
  | 'blue'
  | 'navy'
  | 'red'
  | 'grey'
  | 'cream'
  | 'green'
  | 'black'
  | 'transparent'
  | 'custom';

export interface BgPreset {
  id: BgPresetId;
  label: string;
  /** CSS / canvas fill; null = keep alpha (PNG transparent) */
  hex: string | null;
}

export const BG_PRESETS: BgPreset[] = [
  { id: 'white', label: 'White', hex: '#ffffff' },
  { id: 'offwhite', label: 'Off-white', hex: '#f5f5f0' },
  { id: 'lightblue', label: 'Light blue', hex: '#a8c8e8' },
  { id: 'sky', label: 'Sky', hex: '#cfe8f7' },
  { id: 'blue', label: 'Blue', hex: '#4a90d9' },
  { id: 'navy', label: 'Navy', hex: '#1e3a5f' },
  { id: 'red', label: 'Red', hex: '#c8102e' },
  { id: 'grey', label: 'Grey', hex: '#d0d0d0' },
  { id: 'cream', label: 'Cream', hex: '#f5e6c8' },
  { id: 'green', label: 'Green', hex: '#2d6a4f' },
  { id: 'black', label: 'Black', hex: '#111111' },
  { id: 'transparent', label: 'Transparent', hex: null },
  { id: 'custom', label: 'Custom', hex: '#ffffff' },
];

/**
 * Upload sizes for exam and service portals.
 *
 * Exam presets record where the rule was read (`source`) and the day it was checked
 * (`checked`, YYYY-MM-DD). Portals change rules each cycle: re-check against the
 * official notice before each season and update both fields. Sources here are the
 * coaching/news pages that quote the notice; the notice itself wins if they differ.
 * Generic print sizes (Passport Seva, PAN, 35×45 mm) have no source.
 *
 * SSC (CGL, CHSL, MTS, GD, JE, CPO) captures the photo live inside the application,
 * so it has signature presets only.
 */
export interface PortalPreset {
  id: string;
  label: string;
  kind: 'photo' | 'signature';
  width: number;
  height: number;
  maxKb: number;
  minKb?: number;
  note: string;
  source?: string;
  checked?: string;
}

export const PRESETS_CHECKED = '2026-12-06';

export const PORTAL_PRESETS: PortalPreset[] = [
  { id: 'bihar_rtps', label: 'Bihar RTPS', kind: 'photo', width: 413, height: 531, maxKb: 50, note: '≈35×45 mm, ≤50 KB', source: 'docs/service-templates/bihar-residence-certificate.md', checked: PRESETS_CHECKED },
  { id: 'ibps', label: 'IBPS PO / Clerk / RRB', kind: 'photo', width: 200, height: 230, minKb: 20, maxKb: 50, note: '200×230, 20–50 KB', source: 'https://guidely.in/blog/ibps-po-photo-and-signature-size-a', checked: PRESETS_CHECKED },
  { id: 'nta', label: 'NTA (NEET, JEE, CUET)', kind: 'photo', width: 413, height: 531, minKb: 10, maxKb: 200, note: '3.5×4.5 cm, 10–200 KB', source: 'https://www.pw.live/news/neet-ug-2026-registration-documents-required-size-format-nta', checked: PRESETS_CHECKED },
  { id: 'upsssc', label: 'UPSSSC OTR / PET', kind: 'photo', width: 413, height: 531, minKb: 50, maxKb: 100, note: '3.5×4.5 cm, 50–100 KB', source: 'https://www.pw.live/news/upsssc-otr-2026-registration-direct-link-upsssc-gov-in', checked: PRESETS_CHECKED },
  { id: 'passport_india', label: 'Passport Seva', kind: 'photo', width: 600, height: 600, maxKb: 300, note: '600×600' },
  { id: 'pan', label: 'PAN', kind: 'photo', width: 213, height: 213, maxKb: 100, note: 'Square' },
  { id: 'custom_35x45', label: '35×45 mm @300dpi', kind: 'photo', width: 413, height: 531, maxKb: 200, note: 'Print-quality' },
];

export const SIGNATURE_PRESETS: PortalPreset[] = [
  { id: 'sig_ssc_6x2', label: 'SSC CHSL / MTS / JE / CPO', kind: 'signature', width: 600, height: 200, minKb: 10, maxKb: 20, note: '6×2 cm, 10–20 KB (photo is live)', source: 'https://www.careerpower.in/blog/ssc-exam-photo-and-signature-resizer', checked: PRESETS_CHECKED },
  { id: 'sig_ssc_4x2', label: 'SSC GD / CGL', kind: 'signature', width: 400, height: 200, minKb: 10, maxKb: 20, note: '4×2 cm, 10–20 KB (photo is live)', source: 'https://testbook.com/news/ssc-gd-signature-photo-size/', checked: PRESETS_CHECKED },
  { id: 'sig_ibps', label: 'IBPS PO / Clerk / RRB', kind: 'signature', width: 140, height: 60, minKb: 10, maxKb: 20, note: '140×60, 10–20 KB', source: 'https://guidely.in/blog/ibps-po-photo-and-signature-size-a', checked: PRESETS_CHECKED },
  { id: 'sig_nta', label: 'NTA (NEET, JEE, CUET)', kind: 'signature', width: 413, height: 177, minKb: 4, maxKb: 30, note: '4–30 KB', source: 'https://www.pw.live/news/neet-ug-2026-registration-documents-required-size-format-nta', checked: PRESETS_CHECKED },
  { id: 'sig_upsssc', label: 'UPSSSC OTR / PET', kind: 'signature', width: 300, height: 100, minKb: 30, maxKb: 50, note: '30–50 KB', source: 'https://www.pw.live/news/upsssc-otr-2026-registration-direct-link-upsssc-gov-in', checked: PRESETS_CHECKED },
  { id: 'signature', label: 'Other portal', kind: 'signature', width: 300, height: 100, maxKb: 30, note: 'Wide crop, ≤30 KB' },
];
