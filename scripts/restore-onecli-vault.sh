#!/usr/bin/env bash
#
# scripts/restore-onecli-vault.sh — restore the OneCLI Postgres vault from a
# backup produced by backup-nanoclaw.sh.
#
# This is the one piece that isn't on the VeraCrypt volume and has no other
# copy anywhere — if it's gone, every agent loses its Anthropic/API grants
# (this is exactly what happened on 2026-08-16/17).
#
# Usage:
#   scripts/restore-onecli-vault.sh                  # restore the latest backup
#   scripts/restore-onecli-vault.sh <path-to-.sql.gz> # restore a specific one
#
# Safe to run against a fresh `docker compose up -d` in ~/.onecli — it stops
# the app container, drops whatever DB is there (even a freshly
# auto-created empty one), restores the dump, and restarts the app.

set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKUP_DIR="$PROJECT_DIR/data/backups/onecli-vault"

DUMP="${1:-}"
if [ -z "$DUMP" ]; then
  DUMP="$(ls -1t "$BACKUP_DIR"/onecli-*.sql.gz 2>/dev/null | head -1)"
  if [ -z "$DUMP" ]; then
    echo "No backups found in $BACKUP_DIR" >&2
    exit 1
  fi
fi
if [ ! -f "$DUMP" ]; then
  echo "Backup file not found: $DUMP" >&2
  exit 1
fi

echo "Restoring OneCLI vault from: $DUMP"
read -r -p "This drops the current onecli database and replaces it. Continue? [y/N] " confirm
if [ "$confirm" != "y" ] && [ "$confirm" != "Y" ]; then
  echo "Aborted."
  exit 1
fi

if ! docker ps -a --format '{{.Names}}' | grep -qx 'onecli-postgres-1'; then
  echo "onecli-postgres-1 container not found. Bring the stack up first:" >&2
  echo "  cd ~/.onecli && docker compose up -d" >&2
  exit 1
fi

echo "Stopping onecli app container..."
docker stop onecli 2>/dev/null || true

echo "Dropping current onecli database..."
docker exec -i onecli-postgres-1 psql -U onecli -d postgres -c "DROP DATABASE IF EXISTS onecli;"

echo "Restoring dump..."
gunzip -c "$DUMP" | docker exec -i onecli-postgres-1 psql -U onecli -d postgres

echo "Starting onecli app container..."
docker start onecli 2>/dev/null || (cd "$HOME/.onecli" && docker compose up -d onecli)

sleep 3
echo "Health check:"
curl -s -m 5 http://127.0.0.1:10254/api/health || echo "(gateway not responding yet — give it a few more seconds)"

echo ""
echo "Done. Verify with: onecli agents list"
echo "Note: newer onecli CLI commands (agents secrets/set-secrets) may 410 against"
echo "a newer gateway — see docs/backup-and-restore.md for the direct-API workaround."
