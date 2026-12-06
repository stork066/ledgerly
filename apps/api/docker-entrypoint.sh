#!/bin/sh
set -e

# Apply pending migrations before serving traffic. Prisma takes a Postgres advisory lock, so two
# replicas starting at once cannot run the same migration twice.
npx --no prisma migrate deploy

exec node --import @azure/monitor-opentelemetry/loader --import ./dist/telemetry.js dist/server.js
