#!/usr/bin/env bash
# Runs every supabase/tests/*.test.sql against the LOCAL Supabase database (never a remote one).
# Each file runs in a transaction that is rolled back; a failed check raises an error and psql
# exits non-zero. Used by CI (job e2e, after `supabase start`) and by `npm run test:sql`.
set -uo pipefail

container="${SUPABASE_DB_CONTAINER:-supabase_db_ybank-v2}"
failed=0
total=0

for file in supabase/tests/*.test.sql; do
  if output=$(docker exec -i "$container" psql -U postgres -v ON_ERROR_STOP=1 -qtA < "$file" 2>&1); then
    checks=$(grep -c 'NOTICE:  ok' <<<"$output" || true)
    total=$((total + checks))
    echo "ok    $file ($checks checks)"
  else
    failed=$((failed + 1))
    echo "FAIL  $file"
    grep -E 'ERROR|CONTEXT|FAIL' <<<"$output" | head -5 | sed 's/^/      /'
  fi
done

echo "SQL tests: $total checks passed, $failed file(s) failed"
exit $((failed > 0))
