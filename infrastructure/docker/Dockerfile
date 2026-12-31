# syntax=docker/dockerfile:1
# One file, four images: api, worker, web, and tools (migrations and the first administrator).
FROM node:24-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH NEXT_TELEMETRY_DISABLED=1 CI=true
RUN npm install -g pnpm@12.15.0
WORKDIR /repo

FROM base AS build
# How many tasks are built at once. Fewer leave room for other sites on the same server.
ARG TURBO_CONCURRENCY=10
ENV TURBO_CONCURRENCY=$TURBO_CONCURRENCY
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm fetch --store-dir /pnpm/store
COPY . .
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --offline --frozen-lockfile --store-dir /pnpm/store
RUN pnpm db:generate && pnpm build
# Only what a service needs at run time. Its own code is already bundled.
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
  for app in api worker; do \
    pnpm --filter "@pentacrm/$app" --config.inject-workspace-packages=true deploy --prod --store-dir /pnpm/store "/out/$app"; \
  done

FROM node:24-slim AS service
ENV NODE_ENV=production API_HOST=0.0.0.0 UPLOAD_DIR=/data/uploads
WORKDIR /app
# Created here so that a new volume belongs to the unprivileged user.
RUN mkdir -p /data/uploads && chown -R node:node /data
USER node

FROM service AS api
COPY --from=build /out/api/node_modules ./node_modules
COPY --from=build /repo/apps/api/package.json ./
COPY --from=build /repo/apps/api/dist ./dist
EXPOSE 4100
CMD ["node", "--enable-source-maps", "dist/server.js"]

FROM service AS worker
COPY --from=build /out/worker/node_modules ./node_modules
COPY --from=build /repo/apps/worker/package.json ./
COPY --from=build /repo/apps/worker/dist ./dist
EXPOSE 4101
CMD ["node", "--enable-source-maps", "dist/worker.js"]

FROM node:24-slim AS web
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000
WORKDIR /app
USER node
COPY --from=build --chown=node:node /repo/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=node:node /repo/apps/web/public ./apps/web/public
EXPOSE 3000
CMD ["node", "apps/web/server.js"]

FROM build AS tools
CMD ["sh", "-c", "pnpm db:migrate && pnpm db:seed"]
