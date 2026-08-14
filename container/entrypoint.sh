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
# Runs as root until the gosu exec at the bottom (see container/Dockerfile —
# no USER directive there anymore) specifically so this step can install
# OneCLI's per-spawn CA cert system-wide: the OneCLI SDK's
# applyContainerConfig() sets SSL_CERT_FILE/DENO_CERT for the combined CA it
# mounts at /tmp/onecli-combined-ca.pem, but Bun's own fetch/TLS stack
# doesn't consult either of those — it does, like most things, consult the
# OS trust store, so that's what we update here instead of chasing the
# right runtime-specific env var.

set -e

if [ -f /tmp/onecli-combined-ca.pem ]; then
  cp /tmp/onecli-combined-ca.pem /usr/local/share/ca-certificates/onecli.crt
  update-ca-certificates >&2
fi

cat > /tmp/input.json
chown node:node /tmp/input.json

exec gosu node bun run /app/src/index.ts < /tmp/input.json
