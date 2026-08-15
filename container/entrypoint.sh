#!/bin/bash
# NanoClaw agent container entrypoint.
#
# The host passes initial session parameters via stdin as a single JSON blob,
# then the agent-runner opens the session DBs at /workspace/{inbound,outbound}.db
# and enters its poll loop. All further IO flows through those DBs.
#
# We capture stdin to a file first so /tmp/input.json is available for
# post-mortem inspection if the container exits unexpectedly, then exec bun
# so that bun becomes PID 1's direct child (under tini) and receives signals.
#
# The real host spawn (src/container-runner.ts) overrides ENTRYPOINT with
# `--entrypoint bash` and never runs this script — this only executes for a
# bare `docker run <image>` (manual testing, the default CMD path), as the
# `node` user (Dockerfile USER node). The OneCLI CA-cert install below needs
# root to write into the system trust store, so it's best-effort here and
# skipped when not root; NODE_EXTRA_CA_CERTS (src/local-hosthooks.ts) covers
# CA trust for the real spawn path regardless of user.

set -e

if [ "$(id -u)" = "0" ]; then
  if [ -f /tmp/onecli-combined-ca.pem ]; then
    cp /tmp/onecli-combined-ca.pem /usr/local/share/ca-certificates/onecli.crt
    update-ca-certificates >&2
  fi
  cat > /tmp/input.json
  chown node:node /tmp/input.json
  exec gosu node bun run /app/src/index.ts < /tmp/input.json
fi

cat > /tmp/input.json
exec bun run /app/src/index.ts < /tmp/input.json
