# Monitoring and alerts

What watches production, who gets told when it breaks, and what it does not cover.

## What runs
| Check | Where | Fails the run? | Alert |
|-------|-------|----------------|-------|
| `https://api.cybercontrol.fun/api/health` returns `"status":"ok"` | `monitor.yml`, job *Public endpoints* | yes | GitHub email |
| `https://api.cybercontrol.fun/api/extension/health` returns `"service":"extension-service"` | same | yes | GitHub email |
| `https://app.cybercontrol.fun/` and `https://cybercontrol.fun/` return HTML | same | yes | GitHub email |
| Each `LB_IPS` entry answers `/api/health` (only if the variable is set) | same | yes | GitHub email |
| WhatsApp shards in `WA_INSTANCES` have a heartbeat in `wa_instances` under 90 s old | `monitor.yml`, job *Tailnet and WhatsApp shards* | yes | GitHub email |
| Per-node health over Tailscale | same job, last step | no (information only) | none |
| Nightly backup dumped, restored and uploaded | `aws-mvp-db-backup.yml` | yes | GitHub email |
| Per-cafe health drops (daily digest) | backend `healthMonitor` | n/a | WhatsApp to `OWNER_ALERT_PHONE` |

Each public URL gets three tries 10 seconds apart, so a deploy restart does not alert.

The per-node step is information only because two of its checks always fail on the single AWS box:
the resolver (`:3200`) is not on the tailnet, and `cybercontrol-app:3000` is not reachable from
GitHub runners. It used to make the whole job "fail" while `continue-on-error` hid it, so nobody saw
real failures either.

## Who gets the alert
GitHub emails the person who last edited the `cron:` line of a scheduled workflow when a run fails.
To move alerts to someone else, that person edits the `cron:` line (any whitespace change works) and
merges it. Make sure their GitHub notification settings send Actions failure emails.

## Limits
- **GitHub schedules are best-effort.** `*/15` often runs hourly or less when GitHub is busy, so an
  outage can go unnoticed for an hour or more. For minute-level alerts, add an external uptime
  monitor (UptimeRobot, Better Stack and similar have free tiers) on
  `https://api.cybercontrol.fun/api/health` with a phone or WhatsApp notification.
- **No disk, CPU or memory alerts.** Container logs are capped (10 MB x 3 per container in
  `deploy/compose/docker-compose.aws-mvp.yml`), but Postgres growth and uploads are not watched.
  Check `df -h` on the box when you deploy.
- **WhatsApp login state is not checked.** A shard can heartbeat while a cafe's WhatsApp is logged
  out. The Hub shows that per cafe.
