#!/bin/sh
# LOCAL ONLY. Builds a disposable harness database of its own, applies every pending migration above 0107 and seeds the January screen data.
#   HARNESS_DB_NAME=ogevia_test_0172c1c4c900 HARNESS_ADMIN_URL=postgres://postgres:harness@127.0.0.1:5432/postgres sh local-harness/run-january-db.sh
set -e
cd "$(dirname "$0")/.."
: "${HARNESS_DB_NAME:?set HARNESS_DB_NAME (ogevia_test_<12 hex>)}"
: "${HARNESS_ADMIN_URL:?set HARNESS_ADMIN_URL (a local superuser URL)}"
case "$HARNESS_ADMIN_URL" in *@127.0.0.1:*|*@localhost:*) ;; *) echo "local database only"; exit 1;; esac
pnpm exec tsx local-harness/setup.ts >/dev/null
url="${HARNESS_ADMIN_URL%/*}/$HARNESS_DB_NAME"
for f in db/pending/migrations/*.sql; do
  v=$(basename "$f" | cut -c1-4)
  [ "$v" -le 0107 ] && continue
  { echo "begin; set local role ogevia_owner;"; cat "$f"; echo; echo "commit;"; } | psql -q "$url" -v ON_ERROR_STOP=1 >/dev/null || { echo "FAILED $f"; exit 1; }
done
pnpm exec tsx local-harness/seed-january.ts
