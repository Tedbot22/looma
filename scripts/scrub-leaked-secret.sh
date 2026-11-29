#!/bin/sh
# Replaces any webhook secret written into a migration file with a placeholder.
# Run it after every `supabase db dump`: the dump copies your scheduled job's command, secret included.
set -e
for f in supabase/migrations/*.sql; do
  sed -E -i "s/(x-webhook-secret'',[[:space:]]*'')[A-Za-z0-9+\/=_-]{20,}('')/\1<REPLACE-WITH-YOUR-SECRET>\2/g" "$f"
done
echo "Done. Now check with:  git diff --stat   (only the baseline should have changed, by one line)"
