/**
 * People (profiles) of each customer phone, for per-person folders (File Manager) and member
 * chips (WhatsApp chat). Contract: docs/contracts/person-folders.md.
 */
import api from '../../shared/api';
import type { PersonFolder } from './PersonFolderDialogs';

export type PeopleByPhone = Map<string, PersonFolder[]>;

/** households rows -> phone -> people (folder name = displayLabel || name). */
export function peopleFromHouseholds(data: unknown): PeopleByPhone {
  const people: PeopleByPhone = new Map();
  for (const hh of Array.isArray(data) ? data : []) {
    const list = (Array.isArray(hh?.persons) ? hh.persons : [])
      .filter((p: any) => p?.id)
      .map((p: any) => ({ id: String(p.id), name: String(p.displayLabel || p.name || 'Unnamed') }));
    if (hh?.phone && list.length) people.set(String(hh.phone), list);
  }
  return people;
}

/** Loads every phone's people; empty on any error (screens then work without people). */
export async function loadPeopleByPhone(): Promise<PeopleByPhone> {
  try {
    const r = await api.get('/customers/households', { skipErrorToast: true } as any);
    return peopleFromHouseholds(r.data);
  } catch {
    return new Map();
  }
}

/** The move route takes at most this many files per request. */
export const MOVE_BATCH = 500;

/** Move files (all of one phone) to a person of that phone, or to Unsorted (null), 500 at a time. */
export async function moveFilesToPerson(fileIds: string[], personId: string | null): Promise<void> {
  for (let i = 0; i < fileIds.length; i += MOVE_BATCH) {
    await api.patch(
      '/customers/files/person',
      { fileIds: fileIds.slice(i, i + MOVE_BATCH), personId },
      { skipErrorToast: true } as any,
    );
  }
}
