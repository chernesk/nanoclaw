/**
 * Local customization file — not part of the upstream channels/providers
 * branches, will not be overwritten by upgrade skills.
 *
 * The agent-runner container runs on Bun, but the OneCLI SDK's
 * applyContainerConfig() only sets SSL_CERT_FILE and DENO_CERT for the
 * combined CA cert it mounts into each spawned container (OpenSSL's and
 * Deno's conventions respectively) — it never sets NODE_EXTRA_CA_CERTS,
 * which is what Bun's own fetch/TLS stack actually reads for Node
 * compatibility. Without this, every agent gets "self-signed certificate
 * detected" on any API call that goes through OneCLI's proxy, because the
 * cert is present on disk but nothing tells Bun to trust it.
 *
 * The mount path is stable — the SDK always mounts the combined cert at
 * this exact container path, not something we need to compute.
 */
import { registerContainerEnvContributor } from './hosthooks.js';

registerContainerEnvContributor('bun-onecli-ca-trust', () => ({
  NODE_EXTRA_CA_CERTS: '/tmp/onecli-combined-ca.pem',
}));
