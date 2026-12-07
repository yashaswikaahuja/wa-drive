// Owner API client. Config (base URL + key) is stored locally on the operator's device.

export interface Metrics {
  signups: number;
  active30d: number;
  paying: number;
  churned: number;
  newThisMonth: number;
  newThisWeek: number;
}

export interface Workspace {
  id: string;
  name: string;
  plan: string;
  status: string;
  location: string | null;
  locationSource: string | null;
  lat: number | null;
  lng: number | null;
  email: string | null;
  phone: string | null;
  createdAt: string | null;
  lastActiveAt: string | null;
  operators: number;
  whatsappConnected: boolean;
  whatsappNumber: string | null;
  files: number;
  filesLast7: number;
  health: number;
  healthBand: 'healthy' | 'watch' | 'at-risk' | 'onboarding';
  healthFlags: string[];
}

export interface Config {
  baseUrl: string;
  key: string;
}

export interface Funnel {
  signedUp: number;
  connected: number;
  activated: number;
  weeklyActive: number;
  paying: number;
}

export interface Trends {
  wauSeries: { week: string; active: number }[];
  stickiness: { wau: number; mau: number; ratio: number };
  cohorts: { cohort: string; size: number; retention: (number | null)[] }[];
}

export interface Operator {
  id: string; name: string | null; email: string | null; phone: string | null;
  role: string; status: string; createdAt: string | null; updatedAt: string | null;
}
export interface WaSession {
  phoneNumber: string | null;
  isCurrent: boolean;
  connected: boolean;
  firstConnectedAt: string | null;
  lastConnectedAt: string | null;
  disconnectedAt: string | null;
}
export interface FileStats { total: number; last7: number; last30: number; lastUpload: string | null; }
export interface ActivityEvent {
  action: string;
  properties: Record<string, unknown> | null;
  createdAt: string;
}
export interface WorkspaceDetail {
  workspace: Workspace;
  operators: Operator[];
  whatsapp: WaSession[];
  files: FileStats;
  activity: ActivityEvent[];
}

const STORE_KEY = 'cc-owner-cfg';
// MagicDNS FQDN is in the Windows NRPT (.ts.net → 100.100.100.100). The short name
// `cybercontrol-app` and the old CGNAT IP 100.112.147.34 are not.
const TAILNET_OWNER_BASE = 'http://cybercontrol-app.taild72c71.ts.net:3010';
const STALE_OWNER_BASE_RE =
  /^https?:\/\/(100\.112\.147\.34|cybercontrol-app)(?::3010)?\/?$/i;

function servedFromOwnerListener(): boolean {
  return typeof window !== 'undefined'
    && window.location.protocol.startsWith('http')
    && window.location.port !== '5180';
}

const DEFAULT_BASE = servedFromOwnerListener() ? window.location.origin : TAILNET_OWNER_BASE;

function normalizeBaseUrl(stored: unknown): string {
  if (servedFromOwnerListener()) return window.location.origin;
  if (typeof stored !== 'string' || !stored.trim()) return TAILNET_OWNER_BASE;
  const raw = stored.trim().replace(/\/$/, '');
  if (STALE_OWNER_BASE_RE.test(raw)) return TAILNET_OWNER_BASE;
  return stored.trim();
}

export function loadConfig(): Config {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) {
      const c = JSON.parse(raw);
      return { baseUrl: normalizeBaseUrl(c.baseUrl), key: c.key || '' };
    }
  } catch { /* ignore */ }
  return { baseUrl: DEFAULT_BASE, key: '' };
}

export function saveConfig(c: Config) {
  localStorage.setItem(STORE_KEY, JSON.stringify(c));
}

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function get<T>(cfg: Config, path: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${cfg.baseUrl.replace(/\/$/, '')}${path}`, {
      headers: { 'x-owner-key': cfg.key },
    });
  } catch {
    throw new ApiError(0, 'Cannot reach the owner API. Check you are on the tailnet and the URL is correct.');
  }
  if (res.status === 401) throw new ApiError(401, 'Invalid owner key.');
  if (res.status === 403) throw new ApiError(403, 'Off-tailnet — this device is not on the personal network.');
  if (!res.ok) {
    let msg = `Request failed (${res.status}).`;
    try { msg = (await res.json()).error || msg; } catch { /* ignore */ }
    throw new ApiError(res.status, msg);
  }
  return res.json() as Promise<T>;
}

export const fetchMetrics = (cfg: Config) => get<Metrics>(cfg, '/owner/metrics');
export const fetchFunnel = (cfg: Config) => get<Funnel>(cfg, '/owner/funnel');
export const fetchTrends = (cfg: Config) => get<Trends>(cfg, '/owner/trends');
export const fetchWorkspaces = (cfg: Config, q: string, sort: string) =>
  get<Workspace[]>(cfg, `/owner/workspaces?limit=500&q=${encodeURIComponent(q)}&sort=${sort}`);
export const fetchWorkspace = (cfg: Config, id: string) =>
  get<WorkspaceDetail>(cfg, `/owner/workspaces/${id}`);

export async function patchLocation(cfg: Config, id: string, location: string | null): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`${cfg.baseUrl.replace(/\/$/, '')}/owner/workspaces/${id}`, {
      method: 'PATCH',
      headers: { 'x-owner-key': cfg.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ location }),
    });
  } catch { throw new ApiError(0, 'Cannot reach the owner API.'); }
  if (res.status === 401) throw new ApiError(401, 'Invalid owner key.');
  if (!res.ok) {
    let m = `Save failed (${res.status}).`;
    try { m = (await res.json()).error || m; } catch { /* ignore */ }
    throw new ApiError(res.status, m);
  }
}

async function send(cfg: Config, method: string, path: string, body?: unknown): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`${cfg.baseUrl.replace(/\/$/, '')}${path}`, {
      method,
      headers: { 'x-owner-key': cfg.key, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch { throw new ApiError(0, 'Cannot reach the owner API.'); }
  if (res.status === 401) throw new ApiError(401, 'Invalid owner key.');
  if (!res.ok) {
    let m = `Request failed (${res.status}).`;
    try { m = (await res.json()).error || m; } catch { /* ignore */ }
    throw new ApiError(res.status, m);
  }
}

// Block (suspend) or unblock a cafe — gates login for all its users.
export const setWorkspaceStatus = (cfg: Config, id: string, action: 'block' | 'unblock') =>
  send(cfg, 'PATCH', `/owner/workspaces/${id}/status`, { action });

// Permanently hard-delete a cafe + all its data. `confirm` must equal the cafe name.
export const deleteWorkspace = (cfg: Config, id: string, confirm: string) =>
  send(cfg, 'DELETE', `/owner/workspaces/${id}`, { confirm });

export interface AiSettings {
  extractionProvider: string;
  extractionModel: string;
  mistralKey: string;
  textProvider: string;
  textModel: string;
  openrouterKey: string;
  /** Preferred generic LLM API key (text fill) */
  llmKey?: string;
  /** @deprecated alias of llmKey — kept for older saved settings */
  groqKey: string;
}

export const fetchAiSettings = (cfg: Config) => get<AiSettings>(cfg, '/owner/ai-settings');

export async function patchAiSettings(cfg: Config, data: Partial<AiSettings>): Promise<void> {
  const res = await fetch(`${cfg.baseUrl.replace(/\/$/, '')}/owner/ai-settings`, {
    method: 'PATCH',
    headers: { 'x-owner-key': cfg.key, 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!res.ok) {
    let msg = 'Save failed';
    try { msg = (await res.json()).error || msg; } catch {}
    throw new ApiError(res.status, msg);
  }
}


export interface DocumentExtractMapsResponse {
  docTypes: string[];
  labels: Record<string, string>;
  defaults: Record<string, string[]>;
  maps: Record<string, string[]>;
}

export const fetchDocumentExtractMaps = (cfg: Config) =>
  get<DocumentExtractMapsResponse>(cfg, '/owner/document-extract-maps');

export async function putDocumentExtractMaps(cfg: Config, maps: Record<string, string[]>): Promise<DocumentExtractMapsResponse> {
  const res = await fetch(`${cfg.baseUrl.replace(/\/$/, '')}/owner/document-extract-maps`, {
    method: 'PUT',
    headers: { 'x-owner-key': cfg.key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ maps }),
  });
  if (!res.ok) {
    let msg = 'Save failed';
    try { msg = (await res.json()).error || msg; } catch {}
    throw new ApiError(res.status, msg);
  }
  return res.json();
}

// ─── Forms catalog (Phase 2) ────────────────────────────────────────────────

export interface CatalogForm {
  id: string;
  name: string;
  short_name: string;
  portal: string;
  url: string;
  lifecycle: 'open' | 'upcoming' | 'closed' | 'archived';
  opens_at: string | null;
  closes_at: string | null;
  source_updated_at: string | null;
  official_notice_url: string | null;
  notice_summary: string | null;
  status: string;
  required_documents: string[];
  fee: Record<string, number> | null;
  photo_specs: unknown | null;
  signature_specs: unknown | null;
  /** 'live': the portal takes the photo with the camera in its own form (SSC). */
  photo_capture?: 'live' | null;
}

export const fetchOwnerForms = (cfg: Config, q?: string, lifecycle?: string) => {
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (lifecycle) params.set('lifecycle', lifecycle);
  return get<CatalogForm[]>(cfg, `/owner/forms?${params.toString()}`);
};

export const fetchOwnerForm = (cfg: Config, id: string) =>
  get<CatalogForm>(cfg, `/owner/forms/${id}`);

export async function patchOwnerForm(cfg: Config, id: string, data: Partial<CatalogForm>): Promise<CatalogForm> {
  const res = await fetch(`${cfg.baseUrl.replace(/\/$/, '')}/owner/forms/${id}`, {
    method: 'PATCH',
    headers: { 'x-owner-key': cfg.key, 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!res.ok) {
    let msg = 'Save failed';
    try { msg = (await res.json()).error || msg; } catch {}
    throw new ApiError(res.status, msg);
  }
  return res.json();
}

// ─── Learning (moved from Hub /admin) ────────────────────────────────────────

export interface LearningStats {
  sessions: number;
  filled: number;
  failed: number;
  corrections: number;
  forms: number;
  fields: number;
  unmapped: number;
}

export interface LearningSession {
  id: string;
  hostname: string | null;
  semanticFormKey: string | null;
  runtimeVersion: string | null;
  totalFilled: number;
  totalFailed: number;
  receivedAt: string;
  workspaceId?: string;
  workspaceName?: string | null;
  records?: any[];
  metrics?: any;
}

export interface LearningCorrection {
  id: string;
  hostname: string | null;
  semanticFormKey: string | null;
  trigger: string | null;
  correctionCount?: number;
  corrections?: any[];
  receivedAt: string;
  workspaceId?: string;
  workspaceName?: string | null;
}

export interface FormMappingSummary {
  formKey: string;
  hostname: string | null;
  title: string | null;
  fieldCount: number;
  unmapped: number;
  fills: number;
  corrections: number;
  lastSeen: string | null;
}

async function jsonSend<T>(cfg: Config, method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${cfg.baseUrl.replace(/\/$/, '')}${path}`, {
      method,
      headers: { 'x-owner-key': cfg.key, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'Cannot reach the owner API.');
  }
  if (res.status === 401) throw new ApiError(401, 'Invalid owner key.');
  if (!res.ok) {
    let m = `Request failed (${res.status}).`;
    try { m = (await res.json()).error || m; } catch { /* ignore */ }
    throw new ApiError(res.status, m);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

export const fetchLearningStats = (cfg: Config) =>
  get<LearningStats>(cfg, '/owner/learning/stats');

export const fetchLearningSessions = (cfg: Config, workspaceId?: string, limit = 50) => {
  const q = new URLSearchParams({ limit: String(limit) });
  if (workspaceId) q.set('workspaceId', workspaceId);
  return get<LearningSession[]>(cfg, `/owner/learning/sessions?${q}`);
};

export const fetchLearningSession = (cfg: Config, id: string) =>
  get<LearningSession>(cfg, `/owner/learning/sessions/${id}`);

export const fetchLearningCorrections = (cfg: Config, workspaceId?: string, limit = 50) => {
  const q = new URLSearchParams({ limit: String(limit) });
  if (workspaceId) q.set('workspaceId', workspaceId);
  return get<LearningCorrection[]>(cfg, `/owner/learning/corrections?${q}`);
};

export const fetchLearningCorrection = (cfg: Config, id: string) =>
  get<LearningCorrection>(cfg, `/owner/learning/corrections/${id}`);

export const fetchMappingList = (cfg: Config) =>
  get<FormMappingSummary[]>(cfg, '/owner/learning/mappings/list');

export const fetchMappingForm = (cfg: Config, formKey: string) =>
  get<Record<string, any> | null>(cfg, `/owner/learning/mappings/${encodeURIComponent(formKey)}`);

export const patchMappingField = (cfg: Config, formKey: string, label: string, body: Record<string, unknown>) =>
  jsonSend<{ ok: boolean }>(cfg, 'PATCH', `/owner/learning/mappings/${encodeURIComponent(formKey)}/${encodeURIComponent(label)}`, body);

export const deleteMappingField = (cfg: Config, formKey: string, label: string) =>
  jsonSend<{ ok: boolean }>(cfg, 'DELETE', `/owner/learning/mappings/${encodeURIComponent(formKey)}/${encodeURIComponent(label)}`);

export const deleteMappingForm = (cfg: Config, formKey: string) =>
  jsonSend<{ ok: boolean }>(cfg, 'DELETE', `/owner/learning/mappings/${encodeURIComponent(formKey)}`);

export const deleteAllMappings = (cfg: Config) =>
  jsonSend<{ ok: boolean }>(cfg, 'DELETE', '/owner/learning/mappings');

export const fetchMappingTranslations = (cfg: Config) =>
  get<Record<string, string>>(cfg, '/owner/learning/mappings/translations');

export const patchMappingTranslations = (cfg: Config, entries: Record<string, string | null>) =>
  jsonSend<{ ok: boolean }>(cfg, 'PATCH', '/owner/learning/mappings/translations', { entries });

