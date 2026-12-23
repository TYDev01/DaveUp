#!/usr/bin/env bash
# Fails if a migration that is already on main was edited, renamed or deleted
# (databases that ran it would never see the change), or if two share a number.
# Usage: infra/check-migrations.sh <commit to compare with>
set -euo pipefail
cd "$(dirname "$0")/.."
dir=apps/api/src/db/migrations
base=$(git merge-base "$1" HEAD)
changed=$(git diff --name-status --no-renames --diff-filter=MDT "$base" HEAD -- "$dir")
if [ -n "$changed" ]; then
  echo "Applied migrations must not change. Add a new file instead:"
  echo "$changed"
  exit 1
fi
same=$(git ls-tree --name-only HEAD "$dir/" | sed 's|.*/||; s|_.*||' | sort | uniq -d)
# Also numbers that main has taken since this branch began.
new=$(git diff --name-only --diff-filter=A "$base" HEAD -- "$dir" | sed 's|.*/||')
for f in $new; do
  taken=$(git ls-tree --name-only "$1" "$dir/" | sed 's|.*/||' | grep "^${f%%_*}_" | grep -vx "$f" || true)
  [ -z "$taken" ] || same="$same ${f%%_*}"
done
if [ -n "${same// /}" ]; then
  echo "Two migrations share a number: $same"
  exit 1
fi
echo "Migrations are only added."
