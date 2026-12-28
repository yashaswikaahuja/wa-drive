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

export interface HubServices {
  /** POST /api/process/set-document-type: the operator's type, a typed re-read, refiling. */
  setDocumentType?: (workspaceId: string, fileId: string, documentType: string, userId: string) => Promise<DocumentResult | null>;
  /** PATCH /api/drive/files/:id/tag (setOperatorTag): false when the file is not the workspace's. */
  setTag?: (workspaceId: string, fileId: string, tag: string) => Promise<boolean>;
  /** POST /api/process/extract with force: read the file again, keeping an operator-set type. */
  rereadFile?: (workspaceId: string, fileId: string) => Promise<DocumentResult | null>;
}
