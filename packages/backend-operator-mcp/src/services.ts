/**
 * The Hub work behind the write tools, injected by the app (index.ts wires the real functions;
 * tests pass fakes). Each function is the same work the Hub's own route does for the operator.
 * A missing function makes its tool answer not_available.
 */
export interface DocumentResult {
  documentType: string | null;
  tag: string | null;
  needsType: boolean;
  fieldCount: number;
}

/** A Hub function's answer: its result, or a refusal code. */
export type Outcome<T> = ({ ok: true } & T) | { ok: false; code: string; personId?: string };

export interface HubServices {
  /** POST /api/process/set-document-type: the operator's type, a typed re-read, refiling. */
  setDocumentType?: (workspaceId: string, fileId: string, documentType: string, userId: string) => Promise<DocumentResult | null>;
  /** PATCH /api/drive/files/:id/tag (setOperatorTag): false when the file is not the workspace's. */
  setTag?: (workspaceId: string, fileId: string, tag: string) => Promise<boolean>;
  /** POST /api/process/extract with force: read the file again, keeping an operator-set type. */
  rereadFile?: (workspaceId: string, fileId: string) => Promise<DocumentResult | null>;

  /** Profile field names with a value for a person (deriveProfile: their documents, operator values win). */
  profileFieldKeys?: (workspaceId: string, phone: string, personName: string, savedData: Record<string, unknown>, personId?: string) => Promise<string[]>;

  // Print Doc (print-doc.ts): compose files into one PDF, and save a generated file to Drive
  // (also the edited image of hub_edit_image; `by` is the Drive uploader label, default "Print Doc").
  makePrintDoc?: (workspaceId: string, fileIds: string[], opts: { paper: 'a4' | '4x6'; layout: 'fit' | 'cards'; clean: boolean }) => Promise<{ ok: true; pdf: Buffer; pages: number } | { ok: false; code: string }>;
  saveGeneratedFile?: (workspaceId: string, file: { phone: string; personId: string | null; buffer: Buffer; fileName: string; mimeType: string; source: string; by?: string; personSource?: 'operator' | 'name'; metadata: Record<string, unknown> }) => Promise<{ fileId: string }>;

  // Jobs (backend-jobs jobs.ts).
  listServices?: () => Promise<Array<{ id: string; label: string; executionType: string; requiresDocuments: boolean; requiresReview: boolean }>>;
  listJobs?: (workspaceId: string, opts: { status?: string | null; personId?: string | null; limit?: number }) => Promise<Array<{
    id: string; status: string; serviceType: string; serviceLabel: string; personId: string;
    createdAt: unknown; updatedAt: unknown; startedAt: unknown; completedAt: unknown; hasNotes: boolean;
  }>>;
  createJob?: (workspaceId: string, userId: string, personId: string, serviceType: string, notes: string | null) => Promise<{ ok: true; job: { id: string; status: string } } | { ok: false; code: string }>;
  updateJob?: (workspaceId: string, userId: string, jobId: string, status: string, notes: string | null) => Promise<{ ok: true; previousStatus: string } | { ok: false; code: string; from?: string }>;

  // WhatsApp (backend-whatsapp send.ts), from the cafe's linked number.
  sendText?: (workspaceId: string, phone: string, message: string) => Promise<{ ok: true } | { ok: false; code: string }>;
  sendFile?: (workspaceId: string, phone: string, file: { buffer: Buffer; fileName: string; mimeType: string; caption?: string | null }) => Promise<{ ok: true } | { ok: false; code: string }>;
  /** A workspace file's bytes, name and type for sending (Drive). null when it is not the workspace's. */
  fileForSend?: (workspaceId: string, fileId: string) => Promise<{ buffer: Buffer; fileName: string; mimeType: string } | null>;

  // People (backend-customers personFolders.ts). A refusal is { ok: false, code } (personId when
  // the refusal points at another person, e.g. name_taken).
  /** "Add person" (POST /persons), refusing a second person with the same name on the phone. */
  createPerson?: (workspaceId: string, phone: string, name: string, relationship: string | null, userId: string) => Promise<Outcome<{ id: string }>>;
  /** Save values on the profile as the operator's (PATCH /persons/:id with fields); null removes one. */
  setPersonFields?: (workspaceId: string, personId: string, fields: unknown, userId: string) => Promise<Outcome<{ id: string; saved: string[]; previous: Record<string, boolean> }>>;
  /** POST /persons/:id/rename. */
  renamePerson?: (workspaceId: string, personId: string, name: string, userId: string) => Promise<Outcome<{ id: string; name: string }>>;
  /** POST /persons/:id/merge: fromId's files, extractions and values go to intoId. */
  mergePeople?: (workspaceId: string, fromId: string, intoId: string, userId: string) => Promise<Outcome<{ id: string; movedFiles: number; previous: Array<{ fileId: string; personSource: string | null }>; rekeyed: boolean; addedFields: string[] }>>;
}
