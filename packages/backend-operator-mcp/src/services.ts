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
  profileFieldKeys?: (workspaceId: string, phone: string, personName: string, savedData: Record<string, unknown>) => Promise<string[]>;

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
