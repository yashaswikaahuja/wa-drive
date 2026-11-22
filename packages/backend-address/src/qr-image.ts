/**
 * Find QR codes in document images (JPEG/PNG bytes) with zxing-wasm.
 *
 * The wasm binary is loaded from node_modules, never from a CDN, so this works on servers
 * without internet access to jsDelivr. Returned texts are QR payloads and must not be logged.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';

let prepared: Promise<unknown> | null = null;

export function ensureZxing(): Promise<unknown> {
  if (!prepared) {
    const require = createRequire(import.meta.url);
    const wasmPath = require.resolve('zxing-wasm/reader/zxing_reader.wasm');
    const wasmBinary = readFileSync(wasmPath);
    prepared = Promise.resolve(prepareZXingModule({
      overrides: { wasmBinary: wasmBinary.buffer.slice(wasmBinary.byteOffset, wasmBinary.byteOffset + wasmBinary.byteLength) as ArrayBuffer },
      fireImmediately: true,
    }));
  }
  return prepared;
}

/** QR texts found across the images, in page order, without duplicates. */
export async function readQrTexts(images: Buffer[]): Promise<string[]> {
  await ensureZxing();
  const found: string[] = [];
  for (const image of images) {
    let results;
    try {
      results = await readBarcodes(new Uint8Array(image), {
        formats: ['QRCode'],
        tryHarder: true,
        tryRotate: true,
        tryInvert: true,
        tryDownscale: true,
        maxNumberOfSymbols: 4,
      });
    } catch {
      continue;
    }
    for (const r of results) {
      if (r.isValid && r.text && !found.includes(r.text)) found.push(r.text);
    }
  }
  return found;
}

/** Secure QR payloads are long decimal numbers; the legacy QR is XML. Anything else is ignored. */
export function looksLikeAadhaarQr(text: string): boolean {
  const t = text.trim();
  return /^\d{200,}$/.test(t.replace(/\s+/g, '')) || /^(<\?xml|<PrintLetterBarcodeData)/i.test(t);
}
