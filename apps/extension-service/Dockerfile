# Expects CI (or local `pnpm --filter cybercontrol-extension-service build`) to
# produce dist/ with vendored @cybercontrol/svc-* packages before docker build.
FROM node:20-alpine
RUN apk add --no-cache git
WORKDIR /app
# Copy full dist first — package.json uses file:./vendor/svc-* workspace vendoring.
COPY dist/ ./
RUN npm install --omit=dev
# Shown by /health so production can be matched to a commit.
ARG BUILD_SHA=development
ENV BUILD_SHA=$BUILD_SHA
EXPOSE 3300
CMD ["node", "index.js"]
