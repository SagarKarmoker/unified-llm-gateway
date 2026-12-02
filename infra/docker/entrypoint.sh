#!/bin/sh
# Apply forward-only migrations before starting the process (ADR-0005/0007).
set -eu

if [ "${SKIP_MIGRATIONS:-false}" != "true" ]; then
  echo "applying migrations"
  node -r /app/infra/docker/register.cjs /app/packages/db/src/migrate.ts
fi

exec "$@"
