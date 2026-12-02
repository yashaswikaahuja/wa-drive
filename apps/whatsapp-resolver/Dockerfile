# Build from the repo root (dependencies come from pnpm-lock.yaml):
#   docker build -f apps/whatsapp-resolver/Dockerfile -t cybercontrol-whatsapp-resolver .
# Ignore rules: Dockerfile.dockerignore next to this file.
#
# The image used to run `npm install` without a lockfile, so it got whatever npm resolved that
# day. Now it installs with `pnpm install --frozen-lockfile` and copies a `pnpm deploy`.

# Node 22: the build scripts run with --experimental-strip-types. The runtime stays on Node 20.
FROM node:22-slim AS builder
WORKDIR /repo
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates \
  && rm -rf /var/lib/apt/lists/*
RUN corepack enable && corepack prepare pnpm@10.12.1 --activate
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY tooling ./tooling
COPY packages ./packages
COPY apps/whatsapp-resolver ./apps/whatsapp-resolver
# pnpm does not run puppeteer's postinstall (not in onlyBuiltDependencies), so no bundled Chrome
# is downloaded; the runtime uses the distro chromium below.
RUN pnpm install --frozen-lockfile --filter cybercontrol-whatsapp-resolver...
RUN pnpm --filter cybercontrol-whatsapp-resolver build
RUN pnpm --filter cybercontrol-whatsapp-resolver deploy --prod --legacy /out \
  && rm -rf /out/dist /out/scripts /out/*.ts

FROM node:20-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
  chromium \
  ca-certificates \
  fonts-liberation \
  && rm -rf /var/lib/apt/lists/*
ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium
WORKDIR /app
COPY --from=builder /out/ ./
RUN mkdir -p /app/session /app/.wwebjs_auth
VOLUME ["/app/session", "/app/.wwebjs_auth"]
EXPOSE 3200
CMD ["node", "index.js"]
