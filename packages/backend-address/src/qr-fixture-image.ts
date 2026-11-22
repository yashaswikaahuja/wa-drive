// Test helper: render a QR payload as PNG bytes with the zxing-wasm writer (local wasm, no CDN).
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { prepareZXingModule, writeBarcode } from 'zxing-wasm/writer';

let ready: Promise<unknown> | null = null;

export async function qrPng(text: string, scale = 4): Promise<Buffer> {
  if (!ready) {
    const require = createRequire(import.meta.url);
    const bin = readFileSync(require.resolve('zxing-wasm/writer/zxing_writer.wasm'));
    ready = Promise.resolve(prepareZXingModule({
      overrides: { wasmBinary: bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength) as ArrayBuffer },
      fireImmediately: true,
    }));
  }
  await ready;
  const out = await writeBarcode(text, { format: 'QRCode', scale } as any);
  if (out.error || !out.image) throw new Error(`QR write failed: ${out.error}`);
  return Buffer.from(await out.image.arrayBuffer());
}
