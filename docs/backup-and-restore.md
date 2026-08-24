# Backup and restore

## What's backed up, and why

NanoClaw's durable state splits across three places. Two of them already ride
on the VeraCrypt-encrypted volume (`/run/media/veracrypt1`), which this
install's external-drive backup routine already sweeps up:

- `data/` and `groups/` — both symlinked onto the VeraCrypt volume. Central
  DB, session DBs, agent group filesystems (CLAUDE.md, skills, memory).

The third piece has **no other copy anywhere**: the OneCLI vault's Postgres
data lives in a bare Docker volume (`onecli_pgdata`). Nothing backs up Docker
volumes by default. Losing it means every agent loses its Anthropic API key
and every other credential grant — this is exactly what happened on
2026-08-16/17 (SSD failure → Docker state wiped → only a two-month-stale
manual `pg_dump` to fall back on).

There's a second, smaller gap: the project-root `.env` (Discord bot token,
Telegram bot token, Resend API key, webchat secret, `SIGNAL_ACCOUNT`) lives
directly in the git working directory, **not** on the VeraCrypt volume.

`scripts/backup-nanoclaw.sh` covers both gaps plus a belt-and-suspenders copy
of the central DB, writing into `data/backups/` — which, being inside `data/`,
automatically rides whatever already backs up the VeraCrypt volume:

| What | Where | Why |
|------|-------|-----|
| Central DB (`data/v2.db`) | `data/backups/central-db/v2-<ts>.db` | Hot backup via better-sqlite3's `backup()` API — WAL-consistent, unlike a raw `cp` that could catch mid-checkpoint. Redundant with the VeraCrypt copy, but cheap insurance. |
| OneCLI vault | `data/backups/onecli-vault/onecli-<ts>.sql.gz` | `pg_dump` of the Postgres DB holding every agent's Anthropic/API credential grants. **This is the one that actually bit us.** |
| Config | `data/backups/config/config-<ts>.tar.gz` | Project-root `.env` + `~/.onecli/{docker-compose.yml,.env,config.json}` — the recipe to reconstitute the vault stack. |

Runs daily at 03:30 via `nanoclaw-backup.timer` (systemd `--user`), keeps the
last 14 of each. User lingering is enabled (`loginctl enable-linger`) so this
fires even with no active login session — this also hardens `nanoclaw.service`
itself, which relies on the same mechanism.

**Not backed up, and doesn't need to be:** Docker images
(`nanoclaw-agent-*`). These are fully regenerable from the source tree +
`container_configs` table (both already covered above) via `container/build.sh`
and `buildAgentGroupImage()`.

## Restoring after data loss

### OneCLI vault (the one that matters most)

```bash
scripts/restore-onecli-vault.sh                    # restores the latest backup
scripts/restore-onecli-vault.sh path/to/dump.sql.gz # or a specific one
```

Safe to run against a freshly-`docker compose up`'d stack — it drops
whatever's there (even a freshly auto-created empty DB) and restores the
dump.

**Known gap:** if the OneCLI gateway image (`ghcr.io/onecli/onecli:latest`)
has moved ahead of the pinned CLI (`onecli` binary, currently 2.2.5) since the
backup was taken, some CLI subcommands may 410 against removed endpoints —
this happened with `onecli agents secrets` / `set-secrets`, which the server
replaced with:

```bash
curl -X PUT http://127.0.0.1:10254/v1/agents/<agentId>/grants/secrets/<secretId>
curl -X PUT http://127.0.0.1:10254/v1/agents/<agentId>/grants/connections/<connectionId>
```

Check `docker logs onecli` and the direct API response body — the gateway's
410 errors name the replacement endpoint.

### Central DB / session data / group filesystems

These live on the VeraCrypt volume, so first check whether that volume itself
survived intact — if so, nothing to do. If not, restore from whichever backup
covers `/run/media/veracrypt1` (the Elements drive, per this install's
existing routine), or as a fallback:

```bash
cp data/backups/central-db/v2-<timestamp>.db data/v2.db
```
(stop `nanoclaw.service` first — don't hot-swap the DB under a running host).

### Full environment rebuild (after a fresh OS install / SSD replacement)

This is what actually happened on 2026-08-17. In order:

1. **Reinstall packages that don't come with a fresh Arch/CachyOS install but
   are load-bearing here:**
   ```bash
   sudo pacman -S docker-compose docker-buildx
   yay -S signal-cli   # if using the Signal channel — rebuilds from AUR (~0.14.x)
   ```
2. **Restore `.env`** from `data/backups/config/config-<ts>.tar.gz`
   (`nanoclaw.env` inside the tarball → project root `.env`).
3. **Bring up the OneCLI stack:**
   ```bash
   cd ~/.onecli && docker compose up -d
   ```
4. **Restore the vault:** `scripts/restore-onecli-vault.sh`
5. **Rebuild the base container image:**
   ```bash
   cd /path/to/nanoclaw-v2 && ./container/build.sh
   ```
6. **Rebuild any per-agent-group custom images** (groups with apt/npm
   packages installed via self-mod — check `image_tag` in `container_configs`):
   ```bash
   pnpm exec tsx scripts/q.ts data/v2.db \
     "SELECT agent_group_id, image_tag FROM container_configs WHERE image_tag IS NOT NULL AND image_tag != '';"
   ```
   For each, rebuild via a one-off script calling
   `buildAgentGroupImage(agentGroupId)` from `src/container-runner.ts` (needs
   `initDb()` called first — see git history for the exact throwaway script
   used on 2026-08-17, or write a fresh one; it's ~10 lines).
7. **Restart the service:** `systemctl --user restart nanoclaw`.
8. **Re-enable the backup timer** if this is a fresh install:
   ```bash
   systemctl --user enable --now nanoclaw-backup.timer
   loginctl enable-linger $(whoami)
   ```

## Verifying backups are actually happening

```bash
systemctl --user list-timers nanoclaw-backup.timer
tail logs/backup.log
ls -la data/backups/*/
```
