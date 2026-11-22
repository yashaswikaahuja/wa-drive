/**
 * Text normalisation for Indian place names.
 *
 * Every name is stored and compared through `placeKey`, which turns
 * "Vill. Rampura", "रामपुरा" and "RAMPURA B.O" into the same sound-alike key
 * ("rampur"). The key is only for matching. Display values keep the official
 * spelling from the reference data.
 */

const DEVANAGARI_VOWELS: Record<string, string> = {
  'अ': 'a', 'आ': 'aa', 'इ': 'i', 'ई': 'ee', 'उ': 'u', 'ऊ': 'oo', 'ऋ': 'ri',
  'ए': 'e', 'ऐ': 'ai', 'ओ': 'o', 'औ': 'au', 'ऑ': 'o',
};

const DEVANAGARI_MATRAS: Record<string, string> = {
  'ा': 'aa', 'ि': 'i', 'ी': 'ee', 'ु': 'u', 'ू': 'oo', 'ृ': 'ri',
  'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॉ': 'o',
};

const RAW_CONSONANTS: Record<string, string> = {
  'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'ङ': 'n',
  'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh', 'ञ': 'n',
  'ट': 't', 'ठ': 'th', 'ड': 'd', 'ढ': 'dh', 'ण': 'n',
  'त': 't', 'थ': 'th', 'द': 'd', 'ध': 'dh', 'न': 'n',
  'प': 'p', 'फ': 'ph', 'ब': 'b', 'भ': 'bh', 'म': 'm',
  'य': 'y', 'र': 'r', 'ल': 'l', 'व': 'v', 'श': 'sh', 'ष': 'sh', 'स': 's', 'ह': 'h',
  'ळ': 'l', 'क़': 'k', 'ख़': 'kh', 'ग़': 'g', 'ज़': 'z', 'ड़': 'r', 'ढ़': 'rh', 'फ़': 'f', 'य़': 'y',
};

// Nukta letters (ज़, ड़) are composition exclusions, so NFC keeps them as two code points.
// Normalise the keys the same way the input is normalised.
const DEVANAGARI_CONSONANTS: Record<string, string> = Object.fromEntries(
  Object.entries(RAW_CONSONANTS).map(([k, v]) => [k.normalize('NFC'), v]),
);

const VIRAMA = '्';
const NUKTA = '़';
const NASAL = new Set(['ं', 'ँ']);
const VISARGA = 'ः';

/**
 * Simple phonetic Devanagari to Latin. Good enough for matching, not for display.
 * Applies Hindi schwa deletion so रामपुर becomes "raampur", not "raamapura".
 */
export function transliterateDevanagari(input: string): string {
  const s = input.normalize('NFC');
  // Each unit is a consonant with its vowel, a standalone vowel, or other text.
  // `inherent` marks a consonant whose vowel is the unwritten schwa.
  const units: { text: string; vowel: string; consonant: boolean; inherent: boolean }[] = [];
  for (let i = 0; i < s.length; i++) {
    let ch = s[i];
    if (s[i + 1] === NUKTA) { ch += NUKTA; i++; }
    const cons = DEVANAGARI_CONSONANTS[ch] ?? DEVANAGARI_CONSONANTS[ch.replace(NUKTA, '')];
    if (cons !== undefined) {
      const next = s[i + 1];
      if (next === VIRAMA) { units.push({ text: cons, vowel: '', consonant: true, inherent: false }); i++; continue; }
      if (next && DEVANAGARI_MATRAS[next] !== undefined) {
        units.push({ text: cons, vowel: DEVANAGARI_MATRAS[next], consonant: true, inherent: false }); i++; continue;
      }
      units.push({ text: cons, vowel: 'a', consonant: true, inherent: true });
      continue;
    }
    const vowel = DEVANAGARI_VOWELS[ch] ?? DEVANAGARI_MATRAS[ch];
    if (vowel !== undefined) { units.push({ text: '', vowel, consonant: false, inherent: false }); continue; }
    if (NASAL.has(ch)) { units.push({ text: 'n', vowel: '', consonant: false, inherent: false }); continue; }
    if (ch === VISARGA) { units.push({ text: 'h', vowel: '', consonant: false, inherent: false }); continue; }
    if (ch === VIRAMA) continue;
    units.push({ text: ch, vowel: '', consonant: false, inherent: false });
  }

  const isWordEnd = (i: number) => i === units.length - 1 || !units[i + 1].consonant && !units[i + 1].vowel && units[i + 1].text !== 'n';
  for (let i = units.length - 1; i >= 0; i--) {
    const u = units[i];
    if (!u.inherent) continue;
    if (isWordEnd(i)) { if (i > 0) u.vowel = ''; continue; }
    const prev = units[i - 1];
    const next = units[i + 1];
    if (prev && prev.vowel && next?.consonant && next.vowel) u.vowel = '';
  }
  return units.map((u) => u.text + u.vowel).join('');
}

/**
 * Words that label an address part instead of naming a place.
 * Matched as whole tokens after punctuation is removed, so "po" in "Vill+PO Rampur"
 * goes, but "pokhra" stays.
 */
const LABEL_TOKENS = new Set<string>([
  'vill', 'village', 'vil', 'gram', 'gaon', 'grm', 'gm', 'mauza', 'mouza',
  'po', 'post', 'postoffice', 'bo', 'so', 'ho', 'gpo',
  'ps', 'thana', 'police', 'station', 'policestation',
  'dist', 'distt', 'district', 'jila', 'zila', 'zilla',
  'teh', 'tehsil', 'tahsil', 'taluka', 'taluk', 'mandal', 'block', 'blk', 'subdivision', 'anchal', 'circle',
  'ward', 'no', 'mohalla', 'muhalla', 'tola', 'via', 'near', 'at',
  'state', 'pin', 'pincode', 'code',
  'ग्राम', 'गांव', 'गाँव', 'पोस्ट', 'डाकघर', 'थाना', 'जिला', 'ज़िला', 'तहसील', 'प्रखंड', 'ब्लॉक', 'पिन',
].map((t) => t.normalize('NFKC')));

/** Lowercase, script-folded, punctuation-free, labels removed. Keeps word boundaries. */
export function cleanPlaceText(input: unknown): string {
  if (input === null || input === undefined) return '';
  let s = String(input).normalize('NFKC').toLowerCase();
  // Join dotted abbreviations before splitting: "p.o." -> "po", "p. s." -> "ps".
  s = s.replace(/\b([a-z])\s*\.\s*([a-z])\s*\.?(?=\s|$|[^a-z])/g, '$1$2');
  s = s.replace(/[.,/\\()\[\]{}:;'"`!?_+\-–—|#&*]+/g, ' ');
  const words = s.split(/\s+/).filter(Boolean).filter((w) => !LABEL_TOKENS.has(w));
  return words.map((w) => (/[\u0900-\u097f]/.test(w) ? transliterateDevanagari(w) : w)).join(' ').trim();
}

function soundWord(word: string): string {
  let w = word.replace(/[^a-z]/g, '');
  if (!w) return '';
  w = w
    .replace(/chh/g, 'c').replace(/ch/g, 'c')
    .replace(/ph/g, 'f').replace(/kh/g, 'k').replace(/gh/g, 'g').replace(/jh/g, 'j')
    .replace(/th/g, 't').replace(/dh/g, 'd').replace(/bh/g, 'b').replace(/sh/g, 's')
    .replace(/q/g, 'k').replace(/x/g, 'ks').replace(/w/g, 'v').replace(/z/g, 'j')
    .replace(/ee/g, 'i').replace(/oo/g, 'u').replace(/ou/g, 'au')
    .replace(/ea/g, 'ia').replace(/iy(?=[aeiou])/g, 'i')
    .replace(/(.)\1+/g, '$1');
  if (w.length > 3) w = w.replace(/[ah]+$/, '');
  return w;
}

/**
 * Sound-alike key used for every stored and queried name.
 * "Purnea" and "Purnia", "Bhagalpur" and "Bhagal pur" do not collapse to one key, but they
 * end up close enough for pg_trgm similarity to rank them first.
 */
export function placeKey(input: unknown): string {
  return cleanPlaceText(input).split(' ').map(soundWord).filter(Boolean).join(' ');
}

/** Post office names in the India Post directory end with B.O, S.O, H.O or G.P.O. */
export function postOfficeKey(input: unknown): string {
  return placeKey(postOfficeDisplay(input));
}

/** "Rampur B.O" -> "Rampur". Forms ask for the office name without the office class. */
export function postOfficeDisplay(input: unknown): string {
  return String(input ?? '').replace(/\s+(b\.?\s*o|s\.?\s*o|h\.?\s*o|g\.?\s*p\.?\s*o)\.?\s*$/i, '').trim();
}

export function normalizePincode(input: unknown): string | null {
  const digits = String(input ?? '').replace(/\D/g, '');
  return /^[1-9]\d{5}$/.test(digits) ? digits : null;
}

function trigrams(key: string): Set<string> {
  const set = new Set<string>();
  for (const word of key.split(' ').filter(Boolean)) {
    const padded = `  ${word} `;
    for (let i = 0; i + 3 <= padded.length; i++) set.add(padded.slice(i, i + 3));
  }
  return set;
}

/** Same measure as pg_trgm similarity(), for comparing keys already in memory. */
export function keySimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const ta = trigrams(a);
  const tb = trigrams(b);
  let shared = 0;
  for (const t of ta) if (tb.has(t)) shared++;
  const union = ta.size + tb.size - shared;
  return union ? shared / union : 0;
}

/** Title-case a value for display when no official spelling is available. */
export function displayCase(input: string): string {
  return input.trim().replace(/\s+/g, ' ').toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());
}
