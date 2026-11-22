/**
 * Offline decoder for the UIDAI Secure QR code printed on Aadhaar letters, e-Aadhaar
 * PDFs and PVC cards.
 *
 * A QR scanner shows the payload as one long decimal number. That number is the
 * big-endian integer form of a gzip stream. The decompressed bytes hold text fields
 * separated by 0xFF, then the JPEG 2000 photo, optional mobile/email hashes, and a
 * 256-byte RSA-SHA256 signature over everything before it.
 *
 * Privacy: callers get address fields only. Name, date of birth, gender, the photo
 * and the reference id are parsed past and dropped here, and nothing is logged.
 */
import { X509Certificate, createPublicKey, verify, type KeyObject } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gunzipSync, inflateRawSync, inflateSync } from 'node:zlib';

const DELIMITER = 0xff;
const SIGNATURE_BYTES = 256;
const MAX_DECOMPRESSED = 256 * 1024;

/** Field order from the UIDAI Secure QR specification. */
const V1_FIELDS = [
  'email_mobile_indicator', 'reference_id', 'name', 'dob', 'gender', 'care_of',
  'district', 'landmark', 'house', 'location', 'pincode', 'post_office', 'state',
  'street', 'sub_district', 'vtc',
] as const;
const V2_FIELDS = ['version', ...V1_FIELDS, 'mobile_last4'] as const;

export interface AadhaarQrAddress {
  house: string;
  street: string;
  landmark: string;
  location: string;
  vtc: string;
  post_office: string;
  sub_district: string;
  district: string;
  state: string;
  pincode: string;
}

export type SignatureStatus = 'valid' | 'invalid' | 'unverified' | 'unsigned';

export interface AadhaarQrResult {
  version: string;
  address: AadhaarQrAddress;
  signature: SignatureStatus;
}

export class AadhaarQrError extends Error {
  constructor(readonly code: 'not_secure_qr' | 'decompress_failed' | 'malformed', message: string) {
    super(message);
    this.name = 'AadhaarQrError';
  }
}

/** The old (2018 and earlier) Aadhaar QR is plain XML and is not signed in a checkable way. */
export function isLegacyXmlQr(payload: string): boolean {
  return /^\s*(<\?xml|<PrintLetterBarcodeData)/i.test(payload);
}

const XML_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function xmlAttr(xml: string, name: string): string {
  const m = xml.match(new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i'));
  const raw = m ? (m[2] ?? m[3] ?? '') : '';
  return raw
    .replace(/&(amp|lt|gt|quot|apos);/g, (_, e) => XML_ENTITIES[e])
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Old Aadhaar QR (cards and letters printed before about 2019): plain XML attributes,
 * no signature. Only the address attributes are read; uid, name, gender, yob, dob and co
 * are ignored.
 */
export function decodeLegacyXmlQr(payload: string): AadhaarQrResult {
  if (!isLegacyXmlQr(payload) || !/PrintLetterBarcodeData/i.test(payload)) {
    throw new AadhaarQrError('malformed', 'not an Aadhaar XML QR');
  }
  const address: AadhaarQrAddress = {
    house: xmlAttr(payload, 'house'),
    street: xmlAttr(payload, 'street'),
    landmark: xmlAttr(payload, 'lm'),
    location: xmlAttr(payload, 'loc'),
    vtc: xmlAttr(payload, 'vtc'),
    post_office: xmlAttr(payload, 'po'),
    sub_district: xmlAttr(payload, 'subdist'),
    district: xmlAttr(payload, 'dist'),
    state: xmlAttr(payload, 'state'),
    pincode: xmlAttr(payload, 'pc'),
  };
  if (!/^\d{6}$/.test(address.pincode) && !address.state) {
    throw new AadhaarQrError('malformed', 'QR does not carry an address');
  }
  return { version: 'XML', address, signature: 'unsigned' };
}

export function decimalToBytes(payload: string): Buffer {
  const digits = payload.replace(/\s+/g, '');
  if (!/^\d{200,}$/.test(digits)) {
    throw new AadhaarQrError('not_secure_qr', 'payload is not a Secure QR decimal number');
  }
  let hex = BigInt(digits).toString(16);
  if (hex.length % 2) hex = `0${hex}`;
  return Buffer.from(hex, 'hex');
}

function decompress(bytes: Buffer): Buffer {
  const opts = { maxOutputLength: MAX_DECOMPRESSED };
  for (const fn of [gunzipSync, inflateSync, inflateRawSync]) {
    try {
      return fn(bytes, opts);
    } catch {
      // try the next container format
    }
  }
  throw new AadhaarQrError('decompress_failed', 'payload did not decompress');
}

/** Split the first `count` text fields; the photo after them may contain 0xFF bytes. */
function splitTextFields(data: Buffer, count: number): { fields: string[]; end: number } | null {
  const fields: string[] = [];
  let start = 0;
  for (let i = 0; i < count; i++) {
    const at = data.indexOf(DELIMITER, start);
    if (at < 0) return null;
    fields.push(data.subarray(start, at).toString('latin1').trim());
    start = at + 1;
  }
  return { fields, end: start };
}

let cachedKeys: KeyObject[] | null = null;

function parseKeys(material: string | Buffer): KeyObject[] {
  const text = Buffer.isBuffer(material) ? material.toString('utf8') : material;
  const blocks = text.match(/-----BEGIN [A-Z ]+-----[\s\S]+?-----END [A-Z ]+-----/g);
  if (!blocks) {
    // A .cer file downloaded from UIDAI may be DER.
    return Buffer.isBuffer(material) ? [new X509Certificate(material).publicKey] : [];
  }
  return blocks.map((block) => (block.includes('CERTIFICATE')
    ? new X509Certificate(block).publicKey
    : createPublicKey(block)));
}

/** UIDAI's public Secure QR certificates, shipped with this package (see certs/README.md). */
export const BUNDLED_CERT_PATH = fileURLToPath(new URL('../certs/uidai-secure-qr.crt', import.meta.url));

/**
 * UIDAI signing keys come from AADHAAR_QR_CERT_PEM (one or more PEM blocks) or
 * AADHAAR_QR_CERT_PATH. When neither is set, the bundled certificates are used.
 * Without any keys every result is `unverified`.
 */
export function loadUidaiKeys(env: NodeJS.ProcessEnv = process.env): KeyObject[] {
  if (cachedKeys) return cachedKeys;
  const keys: KeyObject[] = [];
  if (env.AADHAAR_QR_CERT_PEM) keys.push(...parseKeys(env.AADHAAR_QR_CERT_PEM.replace(/\\n/g, '\n')));
  if (env.AADHAAR_QR_CERT_PATH) keys.push(...parseKeys(readFileSync(env.AADHAAR_QR_CERT_PATH)));
  if (!env.AADHAAR_QR_CERT_PEM && !env.AADHAAR_QR_CERT_PATH && existsSync(BUNDLED_CERT_PATH)) {
    keys.push(...parseKeys(readFileSync(BUNDLED_CERT_PATH, 'utf8')));
  }
  cachedKeys = keys;
  return keys;
}

export function resetUidaiKeyCache(): void {
  cachedKeys = null;
}

function checkSignature(data: Buffer, keys: KeyObject[]): SignatureStatus {
  if (!keys.length) return 'unverified';
  if (data.length <= SIGNATURE_BYTES) return 'invalid';
  const signed = data.subarray(0, data.length - SIGNATURE_BYTES);
  const signature = data.subarray(data.length - SIGNATURE_BYTES);
  return keys.some((key) => {
    try {
      return verify('sha256', signed, key, signature);
    } catch {
      return false;
    }
  }) ? 'valid' : 'invalid';
}

export function decodeAadhaarSecureQr(payload: string, keys: KeyObject[] = loadUidaiKeys()): AadhaarQrResult {
  const data = decompress(decimalToBytes(payload));

  const head = splitTextFields(data, 1);
  const versioned = !!head && /^V\d+$/.test(head.fields[0]);
  const names: readonly string[] = versioned ? V2_FIELDS : V1_FIELDS;
  const split = splitTextFields(data, names.length);
  if (!split) throw new AadhaarQrError('malformed', 'QR text fields are incomplete');

  const raw: Record<string, string> = {};
  names.forEach((name, i) => { raw[name] = split.fields[i]; });
  if (!/^\d{6}$/.test(raw.pincode ?? '') && !raw.state) {
    throw new AadhaarQrError('malformed', 'QR does not carry an address');
  }

  return {
    version: versioned ? raw.version : 'V1',
    address: {
      house: raw.house ?? '',
      street: raw.street ?? '',
      landmark: raw.landmark ?? '',
      location: raw.location ?? '',
      vtc: raw.vtc ?? '',
      post_office: raw.post_office ?? '',
      sub_district: raw.sub_district ?? '',
      district: raw.district ?? '',
      state: raw.state ?? '',
      pincode: raw.pincode ?? '',
    },
    signature: checkSignature(data, keys),
  };
}
