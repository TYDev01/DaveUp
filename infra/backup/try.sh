#!/usr/bin/env bash
# For the automatic checks: runs the real backup image against the test
# database, restores the result into an empty one, and compares them.
set -euo pipefail
owner=postgres://daveup_owner:daveup_owner_dev@localhost:5434
export PGPASSWORD=daveup_owner_dev
sql() { docker run --rm --network host -e PGPASSWORD postgres:16.4-alpine psql -h localhost -p 5434 -U daveup_owner -v ON_ERROR_STOP=1 -Atqc "$2" "$1"; }

out=$(mktemp -d)
chmod 777 "$out"
keys=$(docker run --rm daveup-backup npm run --silent backup:key)
public=$(grep -o 'age1[a-z0-9]*' <<<"$keys")
BACKUP_PRIVATE_KEY=$(grep -o 'AGE-SECRET-KEY-1[A-Z0-9]*' <<<"$keys")
export BACKUP_PRIVATE_KEY

sql daveup_test "insert into person (full_name, email) values ('Backup Check', 'backup@example.test')"
docker run --rm --network host -v "$out:/out" -e BACKUP_DIR=/out -e BACKUP_PUBLIC_KEY="$public" -e OWNER_DATABASE_URL="$owner/daveup_test" daveup-backup
[ "$(sql daveup_test "select ok from backup_run")" = t ]

sql daveup_test "create database restored"
docker run --rm --network host -v "$out:/out" -e BACKUP_DIR=/out -e BACKUP_PRIVATE_KEY -e RESTORE_DATABASE_URL="$owner/restored" daveup-backup npm run --silent backup:restore -- latest
[ "$(sql restored "select full_name from person where email = 'backup@example.test'")" = "Backup Check" ]
echo "Backed up and restored."
