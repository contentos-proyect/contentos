#!/usr/bin/env bash
# Cliente PostgreSQL oficial, independiente de los paquetes apt del corredor.
set -euo pipefail
command_name="${0##*/}"
case "$command_name" in pg_dump|pg_restore) ;; *) exit 2 ;; esac
exec docker run --rm --network host \
  --user "$(id -u):$(id -g)" \
  --mount "type=bind,source=${TMPDIR},target=${TMPDIR}" \
  --env PGHOST --env PGPORT --env PGDATABASE --env PGUSER --env PGPASSWORD --env PGSSLMODE \
  --entrypoint "$command_name" postgres:17 "$@"
