# Production image (ARCHITECTURE.md §18.1): one Node process serving pages, /api and /ws.
# Build from the repo root: docker build -f infra/Dockerfile .

FROM node:22-slim AS base
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    NEXT_TELEMETRY_DISABLED=1
# pnpm from npm, not corepack: no signature-key downloads at build or start time.
RUN npm install --global --no-fund --no-audit pnpm@12.16.1
WORKDIR /app

# Dependencies first, keyed on manifests only, so a source change reuses this layer.
FROM base AS deps
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc* ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN pnpm install --frozen-lockfile

FROM deps AS build
COPY . .
RUN pnpm build \
 # Production dependencies only, then drop what the runtime never reads.
 && CI=true pnpm install --prod --frozen-lockfile --offline \
 && rm -rf apps/web/.next/cache \
           apps/*/src packages/shared/src apps/*/test packages/shared/test

FROM node:22-slim AS runtime
ENV NODE_ENV=production \
    PORT=3000 \
    NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages/shared ./packages/shared
COPY --from=build /app/apps/server ./apps/server
COPY --from=build --chown=node:node /app/apps/web ./apps/web
USER node
EXPOSE 3000
# The release step runs `node apps/server/dist/db/migrate.js && node apps/server/dist/seed-cli.js`
# in this image before new instances start (railway.json).
CMD ["node", "--enable-source-maps", "apps/server/dist/main.js"]
