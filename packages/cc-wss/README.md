# @cc/wss

CyberControl service-worker WSS client - reconnect, session, ws-client

<!-- generated:start (tooling/departments/readmes.mjs, do not edit by hand) -->
- **Package:** `@cc/wss` (library)
- **Department:** extension
- **Depends on:** no other workspace packages
- **Used by:** `apps/extension`
- **Entry points:** `.`, `./reconnect-manager`, `./ws-client`, `./wss-session`
- **Scripts:** `typecheck`, `test`, `build`
<!-- generated:end -->

## Purpose and rules

Service-worker side of the extension's socket to extension-service: connect and reconnect, session state, and the `browser_task` handlers the MCP tools run (`wss-session.ts`).

- `list_files` is per person. With a `profileId`, `pickListedFiles` returns only files whose `personId` is that profile. Files filed under another person on the phone are dropped and counted in `otherPeopleCount`; files with no person are counted in `unsortedCount` and listed (with `unsorted: true`) only when the task carries `includeUnsorted`. A shared family phone must never hand the agent a sibling's document. Contract: `docs/mcp-browser.md`.
- `upload_file` only accepts a Hub file id, an http(s) URL or capped base64, never a computer path, and never submits the form.
- No business planning here. The server decides what to fill; this package carries tasks and replies.
