/**
 * Files from this computer or the camera, handed from Print Doc's start screen to the editor.
 * They are not in Drive, so they travel in memory under a short token in the URL (?local=…).
 * A page refresh loses them; the editor then says so and shows the start screen again.
 */
const held = new Map<string, File[]>();
const MAX_HELD = 4;

export function holdLocalFiles(files: File[]): string {
  const token = Math.random().toString(36).slice(2, 10);
  held.set(token, files.slice());
  // Keep only the last few hand-offs (each can be several photos).
  while (held.size > MAX_HELD) held.delete(held.keys().next().value as string);
  return token;
}

/** The files for a token, or null when they are gone (refresh, or too old). */
export function localFiles(token: string): File[] | null {
  return held.get(token) ?? null;
}

/** Images and PDFs only, the formats the editor can place. */
export function printableFiles(list: FileList | File[] | null | undefined): File[] {
  return Array.from(list || []).filter((f) => f.type.startsWith('image/') || f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
}
