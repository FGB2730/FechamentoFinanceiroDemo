#!/bin/bash
set -e
pnpm install --frozen-lockfile
pnpm --filter db push

# Data-only migrations are deliberately idempotent and are not represented by
# drizzle-kit push. Re-run every checked-in SQL file after task merges so an
# existing development database receives formula/classification updates too.
for migration in lib/db/migrations/*.sql; do
  [ -e "$migration" ] || continue
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$migration"
done
