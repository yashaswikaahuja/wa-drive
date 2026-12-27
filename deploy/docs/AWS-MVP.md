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
| host `tailscaled` per VM | compose sidecars (host `tailscaled` **masked** — TUN conflict, see below) |

**Internal nginx routes** live in `/opt/cybercontrol-docker/nginx-mvp.conf` on the box, not in the repo. To add a missing extension-service route, run the `AWS MVP nginx route` workflow (`aws-mvp-nginx-route.yml`): it copies the box's own `location /api/mcp` block with the new path, dry run by default; `apply=true` backs the file up, writes it in place, runs `nginx -t` (restoring the backup on failure) and reloads. Dec 2026: `/api/privacy` was missing, so the Settings switch for AI profile access failed with 404.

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

### Host `tailscaled` must stay masked

`tailscale-app` (`network_mode: host`) owns the host's `tailscale0`. The host also has the
`tailscale` apt package from the GCP days. If its `tailscaled.service` starts, it finds
`tailscale0` busy, exits, and its `ExecStopPost=tailscaled --cleanup` deletes the sidecar's
`100.x` address from `tailscale0`. The sidecar does not notice: `tailscale ping` still answers,
but the kernel drops every real packet, so `cybercontrol-app:3000/3010/3200` and SSH over the
tailnet all time out. This happened on 2026-12-02 07:09 UTC when the old host-agent workflow
(`aws-mvp-tailscale.yml`, now removed) ran right after *AWS MVP Tailscale (compose)*, and the
node stayed dead for 20 hours.

- `systemctl mask tailscaled` on the box (done 2026-12-03; *AWS MVP Tailscale (compose)* masks it too).
- `cc-tailscale-keepalive` restarts `tailscale-app` when `tailscale0` loses the node's address for
  two checks in a row (at most once per 10 minutes) and logs `tailscale0 lost ...` to the journal.
- Quick check: `ip -br addr show tailscale0` must list `100.x/32`, not only `fe80::`.

### Sidecar nodes must not be ephemeral

The sidecars log in with the OAuth client secret (`TS_CLIENT_SECRET`). Tailscale registers a node
logged in that way as **ephemeral** unless the secret ends in `?ephemeral=false`, and deletes an
ephemeral node soon after it goes offline. The sidecar keeps its saved state for the deleted node,
and `TS_AUTH_ONCE=true` stops it from logging in again: its log shows `AuthURL is ...` or
`PollNetMap: ... 404: node not found`, and the name stops resolving. On 2026-12-04 all three nodes
were gone, and *Service connectivity (private DNS)* had failed for `cybercontrol-app` and
`cybercontrol-db` since 2026-12-03.

The compose file now appends `?ephemeral=false` to the secret for all three sidecars. A node that
was already deleted needs new state: run *AWS MVP Tailscale (compose)* (it wipes the sidecars' state
volumes and joins again). Check with `tailscale status` in a sidecar, or the Tailscale admin page.
Before 2026-12-04 that workflow's reset never worked: its `docker compose rm` also named the old
`tailscale` service, compose rejected the whole command, and the in-use state volumes were not
removed (errors were hidden by `|| true`).

### Resolver QR page

The resolver has no Tailscale sidecar. `/opt/cybercontrol-docker/docker-compose.override.yml`
(on the box, not in the repo) publishes `3200:3200` on the host, so the QR page is
`http://cybercontrol-app:3200/qr-page?secret=<WA_SECRET>`. `cybercontrol-wa:3200` does not work
here: `cybercontrol-wa` is the sidecar inside the whatsapp-service container, which only has `:3100`.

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
8. **Memory.** The box has 1.9 GB RAM. On Dec 1, 2 and 3 2026 the kernel OOM killer took a `node`
   process or the resolver's Chromium. After the Dec 3 kill the resolver stayed "connected" but
   failed every lookup for about 8 hours. A 2 GB swap file was added on 2026-12-03 (host change,
   not in compose):
   ```bash
   sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
   echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
   echo 'vm.swappiness=10' | sudo tee /etc/sysctl.d/99-cc-swap.conf && sudo sysctl -p /etc/sysctl.d/99-cc-swap.conf
   ```
   `swappiness=10` keeps the working set in RAM and uses swap only under pressure. Check it with
   `free -m` and `swapon --show`. To remove it: `sudo swapoff /swapfile`, delete the fstab line
   and `/etc/sysctl.d/99-cc-swap.conf`, then `sudo rm /swapfile`. A rebuilt box needs these
   commands again. Kernel OOM kills: `sudo journalctl -k | grep -i 'killed process'`.

Workflow helpers:

- `aws-mvp-tailscale-compose.yml` — inject OAuth + (re)start MagicDNS sidecars. Also masks the host `tailscaled`.
  (The old `aws-mvp-tailscale.yml`, which installed and started a host `tailscaled`, is removed: see *Host `tailscaled` must stay masked*.)
- `aws-mvp-update-compose.yml` — install the repo compose file on the box (see item 7).
- `aws-mvp-disk.yml` — disk and Docker usage; `prune = true` removes dangling images (old `:latest` pulls) and build cache. Run it when a pull fails with `no space left on device`.

If GitHub-hosted jobs stop starting (billing), set `CC_RUNNER=cc-local` to run them on the owner PC: [`SELF-HOSTED-RUNNER.md`](./SELF-HOSTED-RUNNER.md).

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

`OPERATOR_MCP_SECRET` (Hub operator tools over MCP, ADR-0015) is shared by `backend` and `extension-service` only, through the same sync. Unset, the `hub_*` tools are off: the Hub refuses `/api/operator-mcp` and `cyb-ext` does not list them. Removing the GitHub secret and running the sync writes it empty, which turns the tools off. Both services must be recreated together after a change (the sync does both).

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
