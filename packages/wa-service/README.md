# @cybercontrol/wa-service

Baileys multi-tenant WhatsApp service runtime (sessions, media, parent bridge, HTTP)

<!-- generated:start (tooling/departments/readmes.mjs, do not edit by hand) -->
- **Package:** `@cybercontrol/wa-service` (library)
- **Department:** whatsapp
- **Depends on:** `packages/wa-auth`
- **Used by:** `apps/whatsapp-service`
- **Entry points:** `.`, `./create-app`
- **Scripts:** `build`, `typecheck`, `test`
<!-- generated:end -->

## Purpose and rules

_Not written yet. Describe what this package owns, what it must not do, and how it talks to its neighbours. Update this file in the same change as the code._

- **No WebSocket endpoint.** QR codes and connection status reach the hub only through
  `notifyParent` (HTTP with the worker secret). The old `/ws?workspaceId=` endpoint had no auth and
  streamed a cafe's live QR and phone to anyone who could reach port 3100; nothing connected to it.
