// Test helper: builds Secure QR payloads the way UIDAI does, signed with a throwaway key.
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { gzipSync } from 'node:zlib';

export const fixtureSigner = generateKeyPairSync('rsa', { modulusLength: 2048 });
export const fixtureStranger = generateKeyPairSync('rsa', { modulusLength: 2048 });

export interface FixtureAddress {
  house?: string; street?: string; landmark?: string; location?: string; vtc?: string;
  post_office?: string; sub_district?: string; district?: string; state?: string; pincode?: string;
}

export function v2Text(a: FixtureAddress): string[] {
  return [
    'V2', '3', '123420190101120000000', 'Test Person', '01-01-1990', 'M', 'S/O: Test Parent',
    a.district ?? '', a.landmark ?? '', a.house ?? '', a.location ?? '', a.pincode ?? '', a.post_office ?? '',
    a.state ?? '', a.street ?? '', a.sub_district ?? '', a.vtc ?? '', '6789',
  ];
}

/** Text fields, photo bytes (containing 0xFF), signature; gzip; big integer in decimal. */
/** photoBytes: size of the fake JPEG 2000 photo. Real cards carry ~1 KB, giving ~3000 digits. */
export function securePayload(text: string[], { tamper = false, photoBytes = 0 } = {}): string {
  const parts: Buffer[] = [];
  for (const t of text) parts.push(Buffer.from(t, 'latin1'), Buffer.from([0xff]));
  parts.push(Buffer.from([0x00, 0x00, 0x00, 0x0c, 0xff, 0xff, 0x6a, 0x50, 0xff, 0x01]));
  // Compressed image data does not gzip further; random bytes model that.
  if (photoBytes) parts.push(randomBytes(photoBytes));
  const signed = Buffer.concat(parts);
  const signature = sign('sha256', signed, fixtureSigner.privateKey);
  const body = Buffer.concat([signed, signature]);
  if (tamper) body[20] ^= 0x01;
  return BigInt(`0x${gzipSync(body).toString('hex')}`).toString(10);
}
