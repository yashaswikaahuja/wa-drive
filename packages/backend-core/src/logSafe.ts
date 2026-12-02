/**
 * Helpers for writing logs without customer data.
 *
 * Logs end up in `docker compose logs`, CI job output and support screenshots, so they must not
 * carry phone numbers, names or file names (WhatsApp file names start with the sender's phone).
 * Log ids (file id, workspace id prefix) and these masked forms instead.
 */

/** `917209372901` → `***2901`. Fewer than 4 digits, or none → `***`. */
export function maskPhone(value: unknown): string {
  const digits = String(value ?? '').replace(/\D/g, '');
  return digits.length >= 4 ? `***${digits.slice(-4)}` : '***';
}

/** Masks every run of 7 or more digits (phone numbers, Aadhaar) inside free text such as error messages. */
export function redactDigits(text: unknown): string {
  return String(text ?? '').replace(/\d{7,}/g, (run) => `***${run.slice(-4)}`);
}

/** `9172…_file.JPG` → `jpg`. Only the extension of a file name is safe to log. */
export function fileExt(fileName: unknown): string {
  const m = /\.([A-Za-z0-9]{1,8})$/.exec(String(fileName ?? ''));
  return m ? m[1].toLowerCase() : 'file';
}
