# CyberControl WhatsApp Service

Multi-tenant WhatsApp session manager using **Baileys** + **wwebjs Resolver** for LID→phone resolution.

Workspace package: `cybercontrol-whatsapp-service`. Logic lives in `@cybercontrol/wa-service` and `@cybercontrol/wa-auth` (imported by package name). This folder is the thin entry + Docker/CD root (paths stay stable).

## Quick Start

```bash
# from monorepo root
pnpm install
pnpm --filter cybercontrol-whatsapp-service start
```

Docker image (built from the repo root; dependencies come from `pnpm-lock.yaml`):

```bash
docker build -f apps/whatsapp-service/Dockerfile -t cybercontrol-whatsapp-service .
```

The Dockerfile runs `pnpm install --frozen-lockfile`, builds, and copies a `pnpm deploy` of this
app, so the image runs the same dependency versions as the workspace and CI. It used to run
`npm install` without a lockfile and pick up whatever npm resolved (a different Baileys than the
tests used). `baileys` is pinned exactly (`6.7.24`): the `^6.7.16` range also matches 6.17.16,
a deprecated release affected by GHSA-qvv5-jq5g-4cgg (message spoofing), which pnpm had locked.

## Services

| Service | Port | Purpose |
|---------|------|---------|
| `whatsapp-service` | 3100 | Baileys — receives files, manages sessions |
| `whatsapp-resolver` | 3200 | wwebjs — resolves LID→phone, fetches DP + saved names |

## Production (GCP #2)

```bash
pm2 start index.js --name whatsapp-service --cwd /opt/whatsapp/service
pm2 start index.js --name whatsapp-resolver --cwd /opt/whatsapp/resolver
pm2 save
```

## Key Features

- **Auto-start** — all sessions resume on boot
- **LID resolution** — anonymous WhatsApp IDs → real phone numbers
- **Retry + disk queue** — no file loss even if parent is down
- **Exponential backoff** — prevents reconnect floods
- **Health endpoint** — disk, memory, session status
- **Crash isolation** — one session's bad frame no longer restarts the worker; SIGTERM stops it in
  under a second (`installProcessHandlers` in `index.ts`, details in `packages/wa-service/README.md`)

## Health Check

```bash
curl http://localhost:3100/health
# {"status":"ok","sessions":3,"diskFree":"22G","memMB":111}
```

## Resolver QR

If resolver disconnects, re-scan at:
```
http://cybercontrol-wa:3200/qr-page?secret=<WA_SECRET>
```

## Full Documentation

See [WHATSAPP_SERVICE.md](./WHATSAPP_SERVICE.md) for architecture, message flow, troubleshooting, and local dev setup.
