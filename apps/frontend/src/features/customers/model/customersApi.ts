/**
 * Every HTTP call the Customers page makes. The routes are owned by backend-customers,
 * backend-drive, backend-forms and backend-process; nothing here is new on the server.
 * Calls pass `skipErrorToast` so the page shows its own message where the action happened.
 */
import api from '../../../shared/api';
import type { DriveFile, FormReadiness, Household, PersonDetail } from './types';

const quiet = { skipErrorToast: true } as any;

/**
 * The workspace file list is one call for every customer. The last answer is shown at once
 * (stale-while-revalidate) and every open fetches again, so files that arrived on WhatsApp appear.
 */
let lastFiles: DriveFile[] | null = null;
let inflight: Promise<DriveFile[]> | null = null;

export const customersApi = {
  households: async (): Promise<Household[]> => {
    const r = await api.get('/customers/households', quiet);
    return Array.isArray(r.data) ? r.data : [];
  },

  person: async (id: string): Promise<PersonDetail> => {
    const r = await api.get(`/customers/persons/${encodeURIComponent(id)}`, quiet);
    return { ...r.data, data: r.data?.data || {} };
  },

  createPerson: async (body: { phone: string; name: string; relationship: string }): Promise<{ id: string }> => {
    const r = await api.post('/customers/persons', { ...body, displayLabel: body.name }, quiet);
    return r.data;
  },

  /**
   * Operator edits go onto this person only. `createIfMissing: false` stops the server from moving
   * the save to another family member when the edited name differs from the profile's name.
   */
  saveFields: async (id: string, fields: Record<string, any>) => {
    const r = await api.patch(`/customers/persons/${encodeURIComponent(id)}`, { fields, createIfMissing: false }, quiet);
    return r.data;
  },

  /** Values read from a document: the server may file them under the person the name matches. */
  saveExtracted: async (id: string, body: { fields: Record<string, any>; phone: string; name: string; createIfMissing: boolean }) => {
    const r = await api.patch(`/customers/persons/${encodeURIComponent(id)}`, body, quiet);
    return r.data as { id?: string; created?: boolean; name?: string };
  },

  rename: (id: string, name: string) => api.post(`/customers/persons/${encodeURIComponent(id)}/rename`, { name }, quiet),
  deletePerson: (id: string) => api.delete(`/customers/persons/${encodeURIComponent(id)}`, quiet),
  deleteHousehold: (phone: string) => api.delete(`/customers/households/${encodeURIComponent(phone)}`, quiet),

  cachedFiles: (): DriveFile[] | null => lastFiles,
  files: (): Promise<DriveFile[]> => {
    // One request at a time; callers that arrive while it runs share it.
    if (!inflight) {
      inflight = api.get('/drive/files/ws', quiet)
        .then((r) => { lastFiles = Array.isArray(r.data) ? r.data : []; return lastFiles; })
        .finally(() => { inflight = null; });
    }
    return inflight;
  },
  deleteFile: (id: string) => api.delete(`/drive/files/${encodeURIComponent(id)}`, quiet),
  upload: (fd: FormData) => api.post('/customers/upload', fd, { headers: { 'Content-Type': 'multipart/form-data' }, ...quiet }),

  readiness: async (phone: string): Promise<FormReadiness[]> => {
    const r = await api.get(`/forms/readiness/${encodeURIComponent(phone)}`, quiet);
    return Array.isArray(r.data) ? r.data : [];
  },

  extract: async (fileId: string): Promise<Record<string, any>> => {
    const r = await api.post('/process/extract', { fileId }, quiet);
    return r.data?.suggested || {};
  },

  share: async (personId: string, target: { targetEmail?: string; targetPhone?: string }): Promise<string> => {
    const r = await api.post(`/customers/share/${encodeURIComponent(personId)}`, target, quiet);
    return String(r.data?.token || '');
  },
  importShared: async (token: string): Promise<{ name: string; fieldsImported: number }> => {
    const r = await api.post('/customers/import-shared', { token }, quiet);
    return r.data;
  },
};
