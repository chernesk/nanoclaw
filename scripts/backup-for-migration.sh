#!/usr/bin/env bash
# Collects everything needed to restore NanoClaw on a new machine.
# Run from any directory — paths are resolved relative to the repo root.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(dirname "$SCRIPT_DIR")"
TIMESTAMP="$(date +%Y%m%d-%H%M%S)"
BACKUP_NAME="nanoclaw-migration-$TIMESTAMP"
STAGE_DIR="/tmp/$BACKUP_NAME"
TARBALL="$HOME/$BACKUP_NAME.tar.gz"

cd "$REPO"

echo "=== NanoClaw migration backup ==="
echo "Repo: $REPO"
echo "Output: $TARBALL"
echo ""

# ── VeraCrypt check ────────────────────────────────────────────────────────────
if ! mountpoint -q /run/media/veracrypt1 2>/dev/null; then
  echo "WARNING: VeraCrypt volume is not mounted at /run/media/veracrypt1"
  echo "  Agent memory (Nano, Atlas) will NOT be included in this backup."
  echo "  Mount the volume and re-run to include it, or accept the omission."
  echo ""
  read -rp "Continue without VeraCrypt data? [y/N] " yn
  [[ "$yn" =~ ^[Yy]$ ]] || { echo "Aborted."; exit 1; }
  SKIP_VERACRYPT=true
else
  SKIP_VERACRYPT=false
fi

# ── WAL checkpoint (safe while service is running) ─────────────────────────────
echo "Checkpointing v2.db WAL..."
pnpm exec tsx scripts/q.ts data/v2.db "PRAGMA wal_checkpoint(FULL)" > /dev/null 2>&1 || \
  echo "  (checkpoint failed or WAL not present — continuing)"

# ── Stage files ───────────────────────────────────────────────────────────────
mkdir -p "$STAGE_DIR"

echo "Collecting files..."

# Central DB (copy all three WAL files together for consistency)
mkdir -p "$STAGE_DIR/data"
for f in data/v2.db data/v2.db-shm data/v2.db-wal; do
  [[ -e "$f" ]] && cp "$f" "$STAGE_DIR/data/"
done

# Session DBs
[[ -d data/v2-sessions ]] && cp -r data/v2-sessions "$STAGE_DIR/data/"

# Env file (authoritative copy used by the service)
[[ -d data/env ]] && cp -r data/env "$STAGE_DIR/data/"

# Misc state
for f in data/telegram-pairings.json data/upgrade-state.json data/install-id; do
  [[ -e "$f" ]] && cp "$f" "$STAGE_DIR/data/"
done

# Root .env (API keys)
[[ -f .env ]] && cp .env "$STAGE_DIR/.env"

# Per-agent-group filesystems
[[ -d groups ]] && cp -r groups "$STAGE_DIR/groups"

# Host config (mount allowlist, etc.)
if [[ -d "$HOME/.config/nanoclaw" ]]; then
  mkdir -p "$STAGE_DIR/nanoclaw-config"
  cp -r "$HOME/.config/nanoclaw/." "$STAGE_DIR/nanoclaw-config/"
fi

# VeraCrypt agent memory
if [[ "$SKIP_VERACRYPT" == false ]]; then
  echo "Collecting VeraCrypt agent memory..."
  mkdir -p "$STAGE_DIR/veracrypt"
  for dir in \
    "/run/media/veracrypt1/Personal/Nano" \
    "/run/media/veracrypt1/Personal/Atlas" \
    "/run/media/veracrypt1/nanoclaw"; do
    if [[ -d "$dir" ]]; then
      rel="${dir#/run/media/veracrypt1/}"
      mkdir -p "$STAGE_DIR/veracrypt/$(dirname "$rel")"
      cp -r "$dir" "$STAGE_DIR/veracrypt/$(dirname "$rel")/"
    fi
  done
fi

# ── Write a restore notes file ────────────────────────────────────────────────
cat > "$STAGE_DIR/RESTORE-NOTES.txt" <<EOF
NanoClaw migration backup — $TIMESTAMP
Source host: $(hostname)
Backed-up paths:
  data/v2.db + WAL files   (central DB)
  data/v2-sessions/         (session DBs — can be omitted for a clean start)
  data/env/                 (service env)
  .env                      (API keys — handle with care)
  groups/                   (per-agent-group filesystems)
  nanoclaw-config/          (mount allowlist etc → restore to ~/.config/nanoclaw/)
  veracrypt/                (agent memory from VeraCrypt — if included)

VeraCrypt included: $( [[ "$SKIP_VERACRYPT" == false ]] && echo yes || echo NO )

See docs/emergency-cloud-migration.md in the repo for full restore steps.
Mount paths in container_configs and nanoclaw-config/mount-allowlist.json
will need updating for the new host's filesystem layout.
EOF

# ── Pack ──────────────────────────────────────────────────────────────────────
echo "Creating tarball..."
tar -czf "$TARBALL" -C /tmp "$BACKUP_NAME"
rm -rf "$STAGE_DIR"

SIZE="$(du -sh "$TARBALL" | cut -f1)"
echo ""
echo "Done. Backup: $TARBALL ($SIZE)"
echo ""
echo "Next: transfer to the cloud VM and follow docs/emergency-cloud-migration.md"
