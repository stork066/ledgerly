# Build context is the repository root:  docker build -f apps/api/Dockerfile .
FROM node:24-slim AS base
WORKDIR /app
# Prisma's migration engine needs OpenSSL.
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
# Every workspace manifest must be present for `npm ci`, even ones this image does not install.
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/

FROM base AS build
RUN npm ci --workspace @ledgerly/shared --workspace @ledgerly/api --include-workspace-root
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN npm run build -w @ledgerly/shared && npm run build -w @ledgerly/api

FROM base AS runtime
ENV NODE_ENV=production
RUN npm ci --omit=dev --workspace @ledgerly/shared --workspace @ledgerly/api && npm cache clean --force
COPY --from=build /app/packages/shared/dist packages/shared/dist
COPY --from=build /app/apps/api/dist apps/api/dist
COPY apps/api/prisma apps/api/prisma
COPY apps/api/seed apps/api/seed
COPY apps/api/prisma.config.ts apps/api/docker-entrypoint.sh apps/api/

ARG GIT_SHA=dev
ENV GIT_SHA=$GIT_SHA PORT=8080
WORKDIR /app/apps/api
USER node
EXPOSE 8080
ENTRYPOINT ["./docker-entrypoint.sh"]
