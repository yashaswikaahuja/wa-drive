#!/bin/bash
# Keep Tailscale magicsock / AWS UDP NAT mappings warm so owner-panel :3010
# does not fail on the first request after idle (DERP rediscovery >5s).
#
# Also self-heals the host TUN: the tailscale-app sidecar (network_mode: host) owns tailscale0.
# If its 100.x address disappears from tailscale0 (a host tailscaled ran `--cleanup`, as on
# 2026-12-02), tailscaled keeps answering Tailscale pings but the kernel drops every real packet,
# so cybercontrol-app:3000/3010/3200 and SSH all time out. Restarting the sidecar re-adds it.
set -u
CONTAINER="${CONTAINER:-cybercontrol-docker-tailscale-app-1}"
INTERVAL="${INTERVAL:-20}"
HEAL_AFTER="${HEAL_AFTER:-2}"          # consecutive bad checks before a restart
HEAL_COOLDOWN="${HEAL_COOLDOWN:-600}"  # seconds between restarts

missing=0
last_heal=0

while true; do
  if docker inspect -f '{{.State.Running}}' "$CONTAINER" 2>/dev/null | grep -q true; then
    want=$(docker exec "$CONTAINER" tailscale ip -4 2>/dev/null | head -1)
    if [ -n "$want" ] && ! ip -4 addr show dev tailscale0 2>/dev/null | grep -q "inet $want/"; then
      missing=$((missing + 1))
      now=$(date +%s)
      if [ "$missing" -ge "$HEAL_AFTER" ] && [ $((now - last_heal)) -ge "$HEAL_COOLDOWN" ]; then
        logger -t cc-tailscale-keepalive "tailscale0 lost $want; restarting $CONTAINER"
        docker restart "$CONTAINER" >/dev/null 2>&1 || true
        last_heal=$now
        missing=0
        sleep "$INTERVAL"
        continue
      fi
    else
      missing=0
    fi
    hosts=$(docker exec "$CONTAINER" tailscale status 2>/dev/null | awk 'NR>1 && $0 !~ /offline/ {print $2}')
    for h in $hosts; do
      [ -n "$h" ] || continue
      docker exec "$CONTAINER" tailscale ping -c 1 --timeout 3s "$h" >/dev/null 2>&1 || true
    done
  fi
  sleep "$INTERVAL"
done
