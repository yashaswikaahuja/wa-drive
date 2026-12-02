# CyberControl WhatsApp Resolver

Singleton **whatsapp-web.js** oracle for LID→phone, contact names, DP, and system OTP sends (`:3200`).

Workspace package: `cybercontrol-whatsapp-resolver`. Logic lives in `@cybercontrol/wa-resolver` (imported by package name). This folder is the thin entry + Docker/CD root.

```bash
# from monorepo root
pnpm install
pnpm --filter cybercontrol-whatsapp-resolver start

# Docker image, from the repo root; dependencies come from pnpm-lock.yaml
docker build -f apps/whatsapp-resolver/Dockerfile -t cybercontrol-whatsapp-resolver .
```

The Dockerfile runs `pnpm install --frozen-lockfile` and copies a `pnpm deploy` of this app; it
used to run `npm install` without a lockfile. Chromium comes from Debian
(`PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium`); pnpm does not run puppeteer's browser download.

See `whatsapp-service/WHATSAPP_SERVICE.md` for architecture and env vars.
