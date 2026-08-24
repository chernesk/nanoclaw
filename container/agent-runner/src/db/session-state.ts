/**
 * Persistent key/value state owned by the registered mailbox.
 *
 * Primary use: remember each provider's opaque continuation id so the
 * agent's conversation resumes across container restarts. Keyed per
 * provider because continuations are provider-private — a Claude
 * conversation id means nothing to Codex and vice versa. Switching
 * providers is therefore lossless: each provider's last thread stays
 * on file and resumes cleanly if the user flips back.
 */
import { getAgentMailbox } from '../mailbox/index.js';

const LEGACY_KEY = 'sdk_session_id';

function continuationKey(providerName: string): string {
  return `continuation:${providerName.toLowerCase()}`;
}

function getValue(key: string): string | undefined {
  return getAgentMailbox().operations.getState(key)?.value;
}

function setValue(key: string, value: string): void {
  getAgentMailbox().operations.setState(key, value);
}

function deleteValue(key: string): void {
  getAgentMailbox().operations.deleteState(key);
}

/**
 * One-time migration of the pre-per-provider continuation row.
 *
 * Before this was keyed per provider, continuations lived under the
 * single key `sdk_session_id`. On container start, if that legacy row
 * exists and the current provider has no continuation of its own, adopt
 * the legacy value into the current provider's slot (best-guess — the
 * legacy row was written by whatever provider ran last). The legacy row
 * is always deleted so future provider flips never re-read a stale id
 * through the wrong lens.
 *
 * Returns the continuation the caller should use at startup (either the
 * current provider's existing value, the adopted legacy value, or
 * undefined).
 */
export function migrateLegacyContinuation(providerName: string): string | undefined {
  const legacy = getValue(LEGACY_KEY);
  const currentKey = continuationKey(providerName);
  const current = getValue(currentKey);

  if (legacy === undefined) return current;

  // Always drop the legacy row so no future provider reads it.
  deleteValue(LEGACY_KEY);

  // Prefer the current provider's own slot if one already exists.
  if (current !== undefined) return current;

  setValue(currentKey, legacy);
  return legacy;
}

export function getContinuation(providerName: string): string | undefined {
  return getValue(continuationKey(providerName));
}

export function setContinuation(providerName: string, id: string): void {
  setValue(continuationKey(providerName), id);
}

export function clearContinuation(providerName: string): void {
  deleteValue(continuationKey(providerName));
}

/**
 * The a2a reply stamp: the id of the first inbound message in the batch the
 * agent is currently processing. The poll loop publishes it at batch start;
 * MCP tools (`send_message`, `send_file`) read it and stamp it onto outbound
 * rows so the host's a2a return-path routing can correlate replies back to
 * the originating session.
 *
 * This lives in mailbox state because the MCP server runs as a separate stdio
 * subprocess; module state set by the poll loop is invisible to it.
 */
const IN_REPLY_TO_KEY = 'current_in_reply_to';

/**
 * Ignore a stamp older than this. The poll loop clears the stamp in a
 * finally, but a container killed mid-batch (SIGKILL) can leave one behind;
 * the guard stops a later out-of-batch read from picking up a dead stamp.
 * Generous so a long-running batch's late sends still stamp correctly.
 */
const IN_REPLY_TO_MAX_AGE_MS = 30 * 60 * 1000;

export function setCurrentInReplyTo(id: string | null): void {
  if (id === null) {
    clearCurrentInReplyTo();
    return;
  }
  setValue(IN_REPLY_TO_KEY, id);
}

export function clearCurrentInReplyTo(): void {
  deleteValue(IN_REPLY_TO_KEY);
}

export function getCurrentInReplyTo(): string | null {
  const row = getAgentMailbox().operations.getState(IN_REPLY_TO_KEY);
  if (!row) return null;
  const age = Date.now() - new Date(row.updatedAt).getTime();
  if (!Number.isFinite(age) || age > IN_REPLY_TO_MAX_AGE_MS) return null;
  return row.value;
}

/**
 * Destinations the `send_message` tool has already delivered to during the
 * turn in flight. The poll loop consumes this after the SDK's final `result`
 * text is in hand, so a `<message to="X">...</message>` block that only
 * echoes a send the agent already made via the tool this same turn isn't
 * delivered a second time (the same double-delivery class the task-run
 * "one-door" comment in poll-loop.ts describes).
 *
 * Lives in outbound.db for the same reason as the in-reply-to stamp above:
 * the MCP server is a separate stdio subprocess from the poll loop, so
 * module-level state set by one is invisible to the other.
 */
const TOOL_SENT_DESTINATIONS_KEY = 'tool_sent_destinations';

/** Age guard mirroring IN_REPLY_TO_MAX_AGE_MS — bounds staleness if a turn
 *  ends without ever reaching the poll loop's consume point. */
const TOOL_SENT_DESTINATIONS_MAX_AGE_MS = 30 * 60 * 1000;

export function markToolSentDestination(destination: string): void {
  const row = getOutboundDb()
    .prepare('SELECT value FROM session_state WHERE key = ?')
    .get(TOOL_SENT_DESTINATIONS_KEY) as { value: string } | undefined;
  const existing: string[] = row ? JSON.parse(row.value) : [];
  const set = new Set(existing);
  set.add(destination);
  setValue(TOOL_SENT_DESTINATIONS_KEY, JSON.stringify([...set]));
}

/** Read and clear the set of destinations sent to via tool this turn. */
export function consumeToolSentDestinations(): Set<string> {
  const row = getOutboundDb()
    .prepare('SELECT value, updated_at FROM session_state WHERE key = ?')
    .get(TOOL_SENT_DESTINATIONS_KEY) as { value: string; updated_at: string } | undefined;
  if (!row) return new Set();
  deleteValue(TOOL_SENT_DESTINATIONS_KEY);
  const age = Date.now() - new Date(row.updated_at).getTime();
  if (!Number.isFinite(age) || age > TOOL_SENT_DESTINATIONS_MAX_AGE_MS) return new Set();
  return new Set(JSON.parse(row.value) as string[]);
}
