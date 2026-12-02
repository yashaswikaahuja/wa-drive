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

- **Logging:** `docker compose logs` and CI job output must not hold customer data. Log phones,
  LIDs and JIDs through `src/log-safe.ts` (`maskPhone` → `***2901`, `maskJid` → `***0123@lid`),
  and never log contact or push names or file names (they start with the sender's phone).
  `src/log-safe.test.ts` scans every `console.*` call in `session.ts` and fails on a raw
  `phone`, `lidNum`, `senderJid`, `rawJid`, `pushName`, `fileName` or contact-name value.
  This helper is a copy of backend-core's on purpose: the whatsapp department does not import
  backend packages.
