#!/usr/bin/env bash
# Run the whole CyberControl stack on this machine with Docker (docker-compose.yml).
#
#   bash scripts/local-up.sh           build what changed and start everything
#   bash scripts/local-up.sh --no-build  start with the images already built
#
# On Windows run it in WSL (Docker Desktop or Docker inside WSL). It:
#   1. creates .env from .env.example when there is none, and replaces placeholder secrets
#      (JWT_SECRET, JWT_REFRESH_SECRET, WA_SECRET) with random ones. The backend refuses to start
#      with the placeholders. Nothing else in .env is touched;
#   2. builds the images one at a time (parallel builds run out of memory on a 4 GB WSL);
#   3. starts everything and waits until the Hub answers.
# Stop:  docker compose stop      Logs:  docker compose logs -f backend
set -euo pipefail
cd "$(dirname "$0")/.."

BUILD=1
[ "${1:-}" = "--no-build" ] && BUILD=0

command -v docker >/dev/null || { echo "docker is not installed (on Windows: run this in WSL)"; exit 1; }
docker compose version >/dev/null || { echo "docker compose is not available"; exit 1; }

if [ ! -f .env ]; then
  cp .env.example .env
  echo "created .env from .env.example"
fi
random() { openssl rand -hex 32 2>/dev/null || head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n'; }
for key in JWT_SECRET JWT_REFRESH_SECRET WA_SECRET; do
  value=$(grep -E "^${key}=" .env | tail -1 | cut -d= -f2- | tr -d '\r' || true)
  case "$value" in
    ""|change-me|change-me-too|wa-service-secret|secret|changeme)
      if grep -qE "^${key}=" .env; then
        sed -i.bak -E "s|^${key}=.*|${key}=$(random)|" .env && rm -f .env.bak
      else
        printf '%s=%s\n' "$key" "$(random)" >> .env
      fi
      echo "set a random ${key} in .env (it was a placeholder)"
      ;;
  esac
done

if [ "$BUILD" = 1 ]; then
  for service in backend extension-service frontend whatsapp-service whatsapp-resolver; do
    echo "=== building $service"
    docker compose build "$service"
  done
fi

docker compose up -d --no-build

port=$(grep -E '^HUB_PORT=' .env | tail -1 | cut -d= -f2- | tr -d '\r' || true)
port=${port:-5173}
echo "waiting for http://localhost:${port} ..."
for _ in $(seq 1 60); do
  if curl -fs -m 5 "http://localhost:${port}/api/health" >/dev/null 2>&1; then
    docker compose ps --format '{{.Service}}: {{.State}} {{.Status}}'
    echo
    echo "Hub:  http://localhost:${port}"
    echo "New database: sign up with an email and password (no phone, it needs an SMS code)."
    exit 0
  fi
  sleep 5
done
echo "the Hub did not answer in 5 minutes. Look at: docker compose ps; docker compose logs db-init backend"
docker compose ps
exit 1
