# AWS MVP — GCP parity on one EC2 box

This is the **single-host** stand-in for the old multi-VM GCP mesh
(`cybercontrol-app` / `cybercontrol-db` / `cybercontrol-wa*`).

Canonical GCP topology: [`GHCR.md`](./GHCR.md) §4, [`NETWORKING.md`](./NETWORKING.md).

---

## Why this felt harder than GCP

GCP was already a finished recipe:

| GCP (easy) | Early AWS MVP (painful) |
|---|---|
| Stable MagicDNS names per VM | Invented `cybercontrol-mvp`, broke name-based routing |
| Host `tailscaled` + `network_mode: host` apps | Mixed host agent + Docker TUN → conflicts |
| nginx + certbot on LB VMs for `api.` | HTTP-only at first → Vercel HTTPS frontend could not talk to API |
| Only `:80`/`:443` public | Accidentally published `:3000`/`:3300`/`:3100` (SG later blocked them) |
| CD: join tailnet → SSH MagicDNS → compose pull | Ad-hoc SSH to EIP + one-off workflows |

The product contract never changed. We re-derived it under time pressure instead of copying the GCP files.

---

## Mental model (same as GCP)

```
  public internet
       │
       │  https://app.cybercontrol.fun     → Vercel (unchanged)
       │  https://api.cybercontrol.fun     → this EC2 EIP
       ▼
  ┌──────────── AWS EC2 (one box) ─────────────────────────────┐
  │  Caddy :443/:80   = GCP cybercontrol-lb (TLS edge)         │
  │       ↓                                                    │
  │  nginx (internal) = path router (backend vs extension)     │
  │       ↓                                                    │
  │  backend :3000  +  extension-service :3300                 │
  │       = GCP cybercontrol-app (+ ext)                       │
  │                                                            │
  │  postgres :5432   = GCP cybercontrol-db                    │
  │  redis            = GCP cybercontrol-redis (co-located)    │
  │  whatsapp-service :3100 + resolver :3200                   │
  │       = GCP cybercontrol-wa / wa-2                         │
  │                                                            │
  │  Tailscale MagicDNS identities (sidecars):                 │
  │    cybercontrol-app  cybercontrol-db  cybercontrol-wa      │
  └────────────────────────────────────────────────────────────┘
```

Same trust zones as NETWORKING.md:

- **Public:** only TLS edge (`:80`/`:443`).
- **Private:** everything else via Docker DNS **or** Tailscale MagicDNS.

---

## Name contract (identical to GCP)

| MagicDNS | Serves on this box | Callers |
|---|---|---|
| `cybercontrol-app` | backend `:3000`, ext `:3300`, nginx via host | Vercel (via public HTTPS), WA `PARENT_URL` for off-box peers |
| `cybercontrol-db` | postgres `:5432` | any tailnet tool / future shards |
| `cybercontrol-wa` | whatsapp-service `:3100` | backend `WA_SERVICE` / `WA_INSTANCES` |

Inside compose, prefer Docker DNS (`postgres`, `backend`, `whatsapp-service`) — same as co-located services talking over localhost on a GCP VM.

---

## Compose file

`deploy/compose/docker-compose.aws-mvp.yml` → `/opt/cybercontrol-docker/docker-compose.yml`

| GCP multi-VM | AWS MVP single-host |
|---|---|
| `docker-compose.app.yml` on app VM | backend + extension-service in the same file |
| native Postgres on db VM | `postgres` service + `tailscale-db` sidecar |
| `docker-compose.wa.yml` on wa VM | `whatsapp-service` + `tailscale-wa` |
| resolver via **pm2** on wa host | `whatsapp-resolver` container (MVP-only; live session migrate carefully) |
| nginx+certbot on **lb** VMs | **Caddy** on this box (TLS) + internal nginx (routes) |
| host `tailscaled` per VM | compose sidecars (disable host `tailscaled` — TUN conflict) |

---

## Public edge

```
DNS:  api.cybercontrol.fun  A → 44.219.62.198
SG:   TCP 22 / 80 / 443 only today. Add UDP 41641 for stable Tailscale.
TLS:  Caddy → Let's Encrypt for api.cybercontrol.fun
App:  Vercel still uses VITE_API_URL=https://api.cybercontrol.fun/api
```

Do **not** open `3000`/`3300`/`3100`/`3010`/`5432` on the security group.
Those ports may be published on the host so the `cybercontrol-app` Tailscale
identity (host TUN) can reach them — same idea as GCP host-network listeners
behind a firewall that only allows 80/443.

**UDP 41641 is still closed on `sg-050440e326f56d557`.** Without it, `tailscaled`
NATs out via a random high port (`44.219.62.198:<ephemeral>`). AWS idle-timeouts
that mapping, the Windows peer falls back to DERP, and
`http://cybercontrol-app:3010` looks intermittent. Workaround: host systemd
`cc-tailscale-keepalive` (and compose `tailscale-app-keepalive`) ping online
peers every 20s. Durable fix: open UDP 41641 on the SG, then pin
`--port=41641` in `TS_EXTRA_ARGS`. AWS CLI session is needed for the SG change.

---

## Ops (keep GCP habits)

1. Images from **GHCR** (`:latest` / `:<sha>`), not build-on-box.
2. Secrets in `/opt/cybercontrol-docker/.env` (assembled from GitHub secrets).
3. Deploy = `docker compose pull && docker compose up -d` (manual gate).
4. Health: `https://api.cybercontrol.fun/api/health`. Alerts: [`MONITORING.md`](./MONITORING.md).
5. Tailscale admin should show `cybercontrol-app`, `cybercontrol-db`, `cybercontrol-wa`.
6. Backups: nightly encrypted dump to S3, see [`DB-BACKUPS.md`](./DB-BACKUPS.md).
7. The compose file on the box is a copy. After changing
   `deploy/compose/docker-compose.aws-mvp.yml` (for example the log limits), run Actions →
   *AWS MVP update compose*: first with **apply = false** to see the redacted diff against the box's
   file, then with **apply = true** and the services to recreate (default `whatsapp-service`). It
   backs up the old file as `docker-compose.yml.bak-<UTC time>`, keeps queued WhatsApp uploads, and
   also recreates `tailscale-wa`/`tailscale-db` when their `network_mode: service:` owner is
   recreated. Other containers pick up the change the next time they are recreated.

Workflow helpers:

- `aws-mvp-tailscale-compose.yml` — inject OAuth + (re)start MagicDNS sidecars.
- `aws-mvp-update-compose.yml` — install the repo compose file on the box (see item 7).
- `aws-mvp-disk.yml` — disk and Docker usage; `prune = true` removes dangling images (old `:latest` pulls) and build cache. Run it when a pull fails with `no space left on device`.

---

## What we will not reinvent

- Frontend hosting stays **Vercel**.
- API hostname stays **`api.cybercontrol.fun`**.
- Service discovery stays **MagicDNS names**, not cloud IPs.
- CD stays **pull GHCR + recreate**, not rebuild on EC2.

---

## Shared secrets

`JWT_SECRET`, `JWT_REFRESH_SECRET` and `WA_SECRET` live in GitHub repo secrets and reach the box
through *AWS MVP sync secrets* (`/opt/cybercontrol-docker/.env`).

With `NODE_ENV=production` the backend, whatsapp-service and the resolver **refuse to start** when
one of them is missing or equals a value printed in this repo (`wa-service-secret-2024`,
`dev-secret-change-me`, `change-me`, ...). The error names the variable, never the value.

`WA_SECRET` is shared by three services: the hub checks it on worker calls (`/api/worker/*`),
whatsapp-service uses it both ways (`SERVICE_SECRET`, which falls back to `WA_SECRET`), and the
resolver checks it on every call. All three must change together.

### Rotate `WA_SECRET`
1. `openssl rand -hex 32` and save it as the repo secret `WA_SECRET`.
2. Wait until the Docker publish workflows for the commit you want are green (the step below pulls
   `:latest`).
3. Actions → *AWS MVP sync secrets* → Run workflow with **recreate_whatsapp = true**. It writes the
   new value, pulls and recreates backend, extension-service, whatsapp-service and the resolver in
   one go, then prints the worker's recent 401 lines (there should be none).
4. Check: Hub → Settings shows WhatsApp connected; send a test photo; an anonymous
   `POST https://api.cybercontrol.fun/api/worker/upload` returns 401.

Do not deploy only the backend with a published `WA_SECRET` in `.env`: it will not start.
