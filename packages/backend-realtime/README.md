# @cybercontrol/backend-realtime



<!-- generated:start (tooling/departments/readmes.mjs, do not edit by hand) -->
- **Package:** `@cybercontrol/backend-realtime` (library)
- **Department:** backend
- **Depends on:** `packages/backend-core`
- **Used by:** `apps/backend`, `packages/backend-jobs`, `packages/backend-upload`, `packages/backend-whatsapp`
- **Entry points:** `.`
- **Scripts:** `build`, `test`
<!-- generated:end -->

## Purpose and rules

_Not written yet. Describe what this package owns, what it must not do, and how it talks to its neighbours. Update this file in the same change as the code._

- **Socket.IO is server → client only, one room per workspace.** `setupSocket` admits a connection
  only with a Hub login token in `handshake.auth.token` (`workspaceFromToken`: valid signature, a
  `workspaceId`, not a purpose or MCP token). The socket joins its workspace room. Emit with
  `getIO().to(workspaceId).emit(...)`, never `io.emit`.
- There are no client → server events. The old relays (`connection:status`, `new_whatsapp_file`,
  `upload:*`, `worker:register`, `request:status`) let any socket, logged in or not, broadcast to
  every cafe or put a fake file in a cafe's inbox. The WhatsApp worker reports over HTTP
  (`/api/worker/*`), and `WORKER_SECRET` / `getHubStatus` are gone.
- The token is no longer read from the query string (URLs end up in proxy logs).
- Tested in `src/tenant.test.ts` with raw Socket.IO frames over Node's WebSocket.
- QR cache helpers (`getWorkspaceQR`, `setWorkspaceQR`, `getWorkspaceQRWithAge`) use Redis when
  `REDIS_URL` is set, otherwise process memory.
