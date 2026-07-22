# Emergency Cloud Migration

Use this when you need to move NanoClaw to a cloud VM fast.
Full detail lives in the artifact — this is the crisis-mode cheat sheet.

---

## 0. Before you start

- **Signal**: do not run two instances simultaneously — you will break Signal registration. Shut down Signal on Venus before starting it on the cloud VM.
- **VeraCrypt**: mount the volume *before* running the backup script or you'll lose agent memory.
- **DNS/webhooks**: Discord, Telegram, and Resend work from `.env`. Nothing else to update.

---

## 1. Back up (on Venus)

```bash
# Mount VeraCrypt first, then:
bash scripts/backup-for-migration.sh
# → produces ~/nanoclaw-migration-<timestamp>.tar.gz
```

Transfer to the VM:

```bash
scp ~/nanoclaw-migration-*.tar.gz user@<vm-ip>:~
```

---

## 2. Provision the VM

- **Ubuntu 24.04**, 4 GB RAM, 40 GB disk minimum ( or DigitalOcean Basic)
- Open inbound: SSH (22), any webhook ports your channels need

```bash
# On the VM — install Node 22
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs git build-essential

# Install pnpm
npm install -g pnpm

# Install Docker
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER   # then log out and back in
```

---

## 3. Restore NanoClaw

```bash
# Clone the repo
git clone <your-repo-url> ~/nanoclaw-v2
cd ~/nanoclaw-v2

# Extract backup
tar -xzf ~/nanoclaw-migration-*.tar.gz -C /tmp
BACKUP=/tmp/nanoclaw-migration-*

# Restore data
cp -r $BACKUP/data/. data/
cp $BACKUP/.env .env

# Restore groups
cp -r $BACKUP/groups/. groups/

# Restore host config
mkdir -p ~/.config/nanoclaw
cp -r $BACKUP/nanoclaw-config/. ~/.config/nanoclaw/

# Restore agent memory (if VeraCrypt was included)
# Copy to wherever the new host mounts it, then update paths (see step 5)

# Install and build
pnpm install
pnpm run build
./container/build.sh

# Install OneCLI (get the binary from https://onecli.dev or your existing install)
```

---

## 4. Start the service

```bash
# Create systemd unit
cat > ~/.config/systemd/user/nanoclaw.service <<'EOF'
[Unit]
Description=NanoClaw
After=network.target

[Service]
WorkingDirectory=/home/<user>/nanoclaw-v2
ExecStart=/usr/bin/node dist/index.js
Restart=on-failure
RestartSec=5

[Install]
WantedBy=default.target
EOF

systemctl --user daemon-reload
systemctl --user enable --now nanoclaw

# Watch logs
tail -f logs/nanoclaw.log logs/nanoclaw.error.log
```

---

## 5. Fix mount paths

The allowlist and `container_configs` still reference Venus paths. Update them for the new host:

```bash
# Edit the allowlist
nano ~/.config/nanoclaw/mount-allowlist.json
# Update /run/media/veracrypt1/... and /home/chernesk/... paths to wherever
# those directories live on the new host, then restart the service.

# Update container_configs in the DB for each affected agent group
pnpm exec tsx scripts/q.ts data/v2.db \
  "SELECT id, name FROM agent_groups"
# Then for each group that had custom mounts:
pnpm exec tsx scripts/q.ts data/v2.db \
  "UPDATE container_configs SET additional_mounts='[]' WHERE agent_group_id='<id>'"
# Re-add correct paths via the ncl CLI or scripts/update-nano-mounts.ts pattern
```

---

## 6. Verify

```bash
docker ps                          # container running?
systemctl --user status nanoclaw   # service healthy?
# Send a test message via Telegram or Discord
# Check logs/nanoclaw.error.log for anything red
```

---

## Signal special case

Signal registration is phone-number-scoped. Two instances = both break.

1. Stop NanoClaw on Venus first (`systemctl --user stop nanoclaw`)
2. Start on cloud VM and verify it works
3. Only then decommission Venus

If registration breaks: on the VM, stop the service, delete `data/v2-sessions/` for the Signal session, and re-register via the Signal setup flow.

---

## Key credentials checklist

| Credential           | Where                 | Action needed on new host                   |
| -------------------- | --------------------- | ------------------------------------------- |
| Anthropic API key    | `.env` / OneCLI vault | Restore `.env`; reconfigure OneCLI          |
| Telegram bot token   | `.env`                | None — token is portable                    |
| Discord bot token    | `.env`                | None — token is portable                    |
| Resend API key       | `.env`                | None — key is portable                      |
| Signal registration  | `data/v2-sessions/`   | Included in backup; don't run two instances |
| Google Sheets OAuth  | OneCLI vault          | Re-authorize via OneCLI web UI on new host  |
| OneCLI vault secrets | OneCLI export         | Export from old host, import on new host    |
