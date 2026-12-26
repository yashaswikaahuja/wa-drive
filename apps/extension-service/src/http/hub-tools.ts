/**
 * Hub operator tools (ADR-0015, contract docs/contracts/operator-mcp.md). The Hub defines them at
 * /api/operator-mcp; this module only lists them and forwards calls, unchanged, with the
 * caller's MCP access token and the shared OPERATOR_MCP_SECRET. Without the secret the tools
 * are not listed and calls answer hub_tools_unavailable.
 */

export interface HubToolsForCaller {
  list(): Promise<any[]>;
  call(name: string, args: any): Promise<any>;
}

export interface HubToolsDeps {
  origin?: () => string;
  secret?: () => string;
  fetch?: typeof fetch;
  now?: () => number;
  /** The MCP session is still active (not expired or revoked) for this user and workspace. */
  sessionActive: (workspaceId: string, userId: string, sessionId: string) => Promise<boolean>;
}

const LIST_TTL_MS = 5 * 60_000;
const TIMEOUT_MS = 20_000;

const toolError = (code: string, extra: Record<string, unknown> = {}) => ({
  content: [{ type: 'text', text: JSON.stringify({ error: code, ...extra }) }],
  isError: true,
});

/** Only well-formed hub_ tool definitions pass; anything else from the Hub is dropped. */
function cleanTools(raw: any): any[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((t) => t && typeof t.name === 'string' && /^hub_[a-z_]{1,60}$/.test(t.name)
    && typeof t.description === 'string' && t.inputSchema && typeof t.inputSchema === 'object')
    .map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema, ...(t.annotations ? { annotations: t.annotations } : {}) }));
}

/** A CallToolResult with text or image items only. */
function cleanResult(raw: any): any {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.content)) return toolError('hub_bad_response');
  const content = raw.content.filter((c: any) => c && ((c.type === 'text' && typeof c.text === 'string')
    || (c.type === 'image' && typeof c.data === 'string' && typeof c.mimeType === 'string')));
  return {
    content,
    ...(raw.structuredContent && typeof raw.structuredContent === 'object' ? { structuredContent: raw.structuredContent } : {}),
    isError: raw.isError === true,
  };
}

export function createHubTools(deps: HubToolsDeps) {
  const origin = deps.origin ?? (() => (process.env.HUB_ORIGIN || 'http://backend:3000').replace(/\/$/, ''));
  const secret = deps.secret ?? (() => process.env.OPERATOR_MCP_SECRET || '');
  const doFetch = deps.fetch ?? fetch;
  const now = deps.now ?? Date.now;
  let cache: { at: number; tools: any[] } | null = null;

  async function hubRequest(path: string, authorization: string, body?: unknown) {
    return doFetch(`${origin()}/api/operator-mcp${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        authorization,
        'x-operator-mcp-secret': secret(),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  }

  /** Tools for one MCP request. `authorization` is the caller's own "Bearer <MCP token>". */
  function forCaller(authorization: string, user: { workspaceId: string; userId: string; mcpSessionId: string | null }): HubToolsForCaller {
    return {
      async list() {
        if (!secret() || !user.mcpSessionId) return [];
        if (cache && now() - cache.at < LIST_TTL_MS) return cache.tools;
        try {
          const res = await hubRequest('/tools', authorization);
          if (!res.ok) return [];
          const tools = cleanTools(((await res.json()) as any)?.tools);
          cache = { at: now(), tools };
          return tools;
        } catch {
          return [];
        }
      },
      async call(name: string, args: any) {
        if (!secret()) return toolError('hub_tools_unavailable');
        if (!user.mcpSessionId) return toolError('mcp_client_session_required');
        if (!(await deps.sessionActive(user.workspaceId, user.userId, user.mcpSessionId))) return toolError('session_revoked');
        let res: Response;
        try {
          res = await hubRequest('/call', authorization, { name, arguments: args && typeof args === 'object' ? args : {} });
        } catch {
          return toolError('hub_unavailable');
        }
        const body: any = await res.json().catch(() => null);
        if (res.ok) return cleanResult(body);
        if (res.status === 429) return toolError('rate_limited', { retryAfterSec: Number(body?.retryAfterSec) || 60 });
        if (res.status === 403) return toolError(typeof body?.error === 'string' ? body.error.slice(0, 64) : 'forbidden');
        if (res.status === 401) return toolError('hub_unauthorized');
        return toolError('hub_unavailable');
      },
    };
  }

  return { forCaller };
}
