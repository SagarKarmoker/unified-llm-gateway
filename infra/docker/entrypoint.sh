#!/bin/sh
# Apply forward-only migrations before starting the process (ADR-0005/0007).
set -eu

if [ "${SKIP_MIGRATIONS:-false}" != "true" ]; then
  echo "applying migrations"
  node -r @swc-node/register packages/db/src/migrate.ts
fi

exec "$@"
