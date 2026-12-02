# Build from the repo root (dependencies come from pnpm-lock.yaml):
#   docker build -f apps/whatsapp-service/Dockerfile -t cybercontrol-whatsapp-service .
# Ignore rules: Dockerfile.dockerignore next to this file.
#
# The image used to run `npm install` on a copied package.json, without a lockfile, so it got
# whatever npm resolved that day (a different Baileys than the repo tests). Now it installs with
# `pnpm install --frozen-lockfile` and copies a `pnpm deploy` of this app.

# Node 22: the build scripts run with --experimental-strip-types. The runtime stays on Node 20;
# every dependency in this tree is plain JavaScript (no native addons).
FROM node:22-slim AS builder
WORKDIR /repo
# git: kept as in the old image in case a dependency is ever fetched from a git URL.
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates \
  && rm -rf /var/lib/apt/lists/*
RUN corepack enable && corepack prepare pnpm@10.12.1 --activate
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY tooling ./tooling
# All of packages/ (like apps/backend/Dockerfile.monorepo): the frozen-lockfile check reads every
# workspace package; only this app's tree is installed.
COPY packages ./packages
COPY apps/whatsapp-service ./apps/whatsapp-service
RUN pnpm install --frozen-lockfile --filter cybercontrol-whatsapp-service...
RUN pnpm --filter cybercontrol-whatsapp-service build
RUN pnpm --filter cybercontrol-whatsapp-service deploy --prod --legacy /out \
  && rm -rf /out/dist /out/scripts /out/*.ts

FROM node:20-slim
WORKDIR /app
COPY --from=builder /out/ ./
RUN mkdir -p /app/sessions /app/upload_queue
VOLUME ["/app/sessions", "/app/upload_queue"]
EXPOSE 3100
CMD ["node", "index.js"]
