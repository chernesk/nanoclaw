#!/usr/bin/env bash
#
# scripts/backup-nanoclaw.sh — daily backup of everything that isn't already
# covered by the VeraCrypt-mounted data/ + groups/ tree.
#
# Backs up three things, each rotated to KEEP_COUNT copies:
#   1. central-db/  — hot backup of data/v2.db (belt-and-suspenders on top of
#                      the veracrypt-backed copy; guarantees a WAL-consistent
#                      snapshot even if the live file is mid-checkpoint).
#   2. onecli-vault/ — pg_dump of the OneCLI Postgres vault (agents, secrets,
#                      grants). This lives in a bare Docker volume that
#                      nothing else backs up — losing it means every agent
#                      loses its Anthropic/API credentials.
#   3. config/       — project-root .env (channel bot tokens, webchat secret —
#                      NOT on the veracrypt volume) plus ~/.onecli's
#                      docker-compose.yml/.env/config.json (the recipe to
#                      reconstitute the vault stack).
#
# All three land under data/backups/, which is itself inside data/ — so it
# rides whatever already backs up the VeraCrypt volume to the Elements drive.
# No new offsite plumbing needed.
#
# Run manually, or via the nanoclaw-backup.timer systemd unit.

set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$PROJECT_DIR"

TS="$(date +%Y%m%d-%H%M%S)"
KEEP_COUNT=14

BACKUP_ROOT="data/backups"
CENTRAL_DB_DIR="$BACKUP_ROOT/central-db"
ONECLI_VAULT_DIR="$BACKUP_ROOT/onecli-vault"
CONFIG_DIR="$BACKUP_ROOT/config"

mkdir -p "$CENTRAL_DB_DIR" "$ONECLI_VAULT_DIR" "$CONFIG_DIR"

log() { echo "[$(date '+%Y-%m-%d %H:%M:%S')] $*"; }

fail=0

# ── 1. Central DB ──
log "Backing up central DB..."
if pnpm exec tsx scripts/backup-central-db.ts "$CENTRAL_DB_DIR/v2-$TS.db" 2>&1; then
  log "Central DB backup OK"
else
  log "ERROR: central DB backup failed"
  fail=1
fi

# ── 2. OneCLI vault (Postgres) ──
log "Backing up OneCLI vault..."
if docker ps --format '{{.Names}}' | grep -qx 'onecli-postgres-1'; then
  if docker exec onecli-postgres-1 pg_dump -U onecli onecli 2>/dev/null | gzip > "$ONECLI_VAULT_DIR/onecli-$TS.sql.gz"; then
    log "OneCLI vault backup OK"
  else
    log "ERROR: onecli pg_dump failed"
    rm -f "$ONECLI_VAULT_DIR/onecli-$TS.sql.gz"
    fail=1
  fi
else
  log "ERROR: onecli-postgres-1 container not running — skipping vault backup"
  fail=1
fi

# ── 3. Config (.env + ~/.onecli recipe) ──
log "Backing up config..."
CONFIG_TMP="$(mktemp -d)"
trap 'rm -rf "$CONFIG_TMP"' EXIT

cp "$PROJECT_DIR/.env" "$CONFIG_TMP/nanoclaw.env" 2>/dev/null || log "WARN: no .env found at project root"
if [ -d "$HOME/.onecli" ]; then
  mkdir -p "$CONFIG_TMP/onecli"
  cp "$HOME/.onecli/docker-compose.yml" "$CONFIG_TMP/onecli/" 2>/dev/null || true
  cp "$HOME/.onecli/.env" "$CONFIG_TMP/onecli/onecli.env" 2>/dev/null || true
  cp "$HOME/.onecli/config.json" "$CONFIG_TMP/onecli/" 2>/dev/null || true
fi
# The vault's secret-encryption key lives only in the onecli container's data
# volume. A pg_dump without it cannot be decrypted, so it is part of the backup.
if docker ps --format '{{.Names}}' | grep -qx 'onecli'; then
  mkdir -p "$CONFIG_TMP/onecli"
  if docker exec onecli cat /app/data/secret-encryption-key > "$CONFIG_TMP/onecli/secret-encryption-key" 2>/dev/null \
    && [ -s "$CONFIG_TMP/onecli/secret-encryption-key" ]; then
    log "OneCLI encryption key included"
  else
    log "ERROR: could not read OneCLI encryption key"
    rm -f "$CONFIG_TMP/onecli/secret-encryption-key"
    fail=1
  fi
else
  log "ERROR: onecli container not running — encryption key not backed up"
  fail=1
fi

# The archive now holds credentials; keep it owner-only.
(umask 077; tar -czf "$CONFIG_DIR/config-$TS.tar.gz" -C "$CONFIG_TMP" .)
log "Config backup OK"

# ── Retention: keep last KEEP_COUNT per category ──
prune() {
  local dir="$1"
  local pattern="$2"
  # shellcheck disable=SC2012
  ls -1t "$dir"/$pattern 2>/dev/null | tail -n "+$((KEEP_COUNT + 1))" | while read -r f; do
    rm -f "$f"
    log "Pruned old backup: $f"
  done
}
prune "$CENTRAL_DB_DIR" 'v2-*.db'
prune "$ONECLI_VAULT_DIR" 'onecli-*.sql.gz'
prune "$CONFIG_DIR" 'config-*.tar.gz'

if [ "$fail" -ne 0 ]; then
  log "Backup completed WITH ERRORS"
  exit 1
fi
log "Backup completed successfully"
