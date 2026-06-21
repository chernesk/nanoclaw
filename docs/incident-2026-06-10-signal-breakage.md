# Incident: Signal Breakage — June 10, 2026

## What Broke

Both Nano and Ember stopped receiving Signal messages around 3 PM EDT. Messages arrived at signal-cli but were discarded with a NullPointerException before nanoclaw ever saw them.

## Root Cause

Signal deployed a server-side protocol change on June 10. signal-cli 0.14.4.1 (installed June 7) depended on `signal-service-java-2.15.3_unofficial_147`, which could not handle the new format. Every incoming envelope threw:

```
NullPointerException: getServerGuid(...) must not be null
```

signal-cli produced envelopes with all sender fields null; nanoclaw silently dropped them (`sender = ''`). The signal-cli author committed a fix the same day (updating to `_unofficial_148` and adding a new `usernameSyncChangeMessage` capability), but no release was cut.

Regular Signal apps (iOS/Android) were unaffected — Signal Inc. maintains them and ships protocol changes in sync with server deployments. signal-cli is a third-party client that sometimes lags.

## Fixes Applied

### 1. Rebuild signal-cli from source (`_unofficial_148`)

The `_148` JARs were available on Maven Central but signal-cli 0.14.4.1 was compiled against `_147`. Simply swapping JARs would have caused `NoSuchMethodError` (the `AccountAttributes.Capabilities` constructor gained a new parameter). Required a full source build.

```bash
cd /tmp && git clone --depth=1 https://github.com/AsamK/signal-cli.git signal-cli-build
cd signal-cli-build
gradle --no-daemon installDist -Plibsignal_client_path=/usr/share/java/libsignal-client/libsignal-client.jar
sudo bash /tmp/install-signal-cli-148.sh   # swaps JARs, removes _147 files
```

Old JARs backed up to `/usr/share/java/signal-cli-backup-20260610/`. Installed version is now effectively 0.14.5-SNAPSHOT.

### 2. UUID priority fix in `src/channels/signal.ts`

With `_148`, signal-cli began populating `envelope.sourceNumber` (phone number) where previously only `envelope.sourceUuid` was set. The adapter's sender resolution:

```typescript
// Before (broken with _148):
const sender = (envelope.sourceNumber ?? envelope.sourceUuid ?? envelope.source ?? '').trim();

// After (fixed):
const sender = (envelope.sourceUuid ?? envelope.sourceNumber ?? envelope.source ?? '').trim();
```

The messaging group for the user's DM with both Nano and Ember was keyed on the UUID (`2ee7ad03-d114-4fbd-99db-bbf8da294cee`), not the phone number. With phone number taking priority, the router couldn't find the messaging group and silently dropped every message. UUID is the stable Signal identifier and should always take priority.

### 3. Ember `chris` destination update

Ember had two signal2 messaging groups wired to it — one keyed on the phone number (`9ee59e73-...`, created first) and one on the UUID (`92d4f461-...`, created later). Its `chris` destination pointed to the phone-number group. With the UUID fix, messages now arrive via the UUID group, which had no destination label — the container formatter labeled those as `from="parent"` (Nano), causing Ember to reply to Nano via A2A instead of to the user via Signal.

Fix: updated `agent_destinations` so `chris → channel → 92d4f461-...` (UUID group).

```
destinations-remove: agent_group_id=ag-1781054557697-1kjwp3, local_name=chris
destinations-add:    agent_group_id=ag-1781054557697-1kjwp3, local_name=chris,
                     target_type=channel, target_id=92d4f461-bd0e-4a5b-aff0-ee124bf280fe
```

Followed by `ncl groups restart` to pick up the new destination.

## Timeline

| Time (EDT) | Event |
|------------|-------|
| ~12:00 | Nano and Ember last known working |
| ~15:06 | Last successful signal-cli receive timestamp (`last-receive-timestamp` in account.db) |
| ~15:00–17:00 | Messages arrive at signal-cli, all throw NPE, nanoclaw sees nothing |
| ~17:14 | Nanoclaw restarted; orphan signal-cli processes cleaned up; still broken |
| ~19:25 | signal-cli rebuilt from master (`_148`); nanoclaw restarted |
| ~19:29 | Message received by signal adapter — but routing dropped (wrong platformId) |
| ~19:32 | UUID priority fix applied; nanoclaw rebuilt and restarted |
| ~19:36 | **Nano working** |
| ~19:39 | Ember message received and routed; container replies via A2A to Nano (wrong) |
| ~19:50 | Ember `chris` destination corrected; container restarted |
| ~19:50 | **Ember working** |

## Prevention / Notes

- **signal-cli updates**: When Signal deploys protocol changes, signal-cli may break within hours. Watch for `NullPointerException` or `getServerGuid` in `nanoclaw.error.log`. Check `github.com/AsamK/signal-cli` commits for "Update libsignal-service" — that's the signal a fix is available.
- **UUID vs phone number**: Signal messaging groups should always be keyed on UUID. The signal adapter now correctly prioritizes `sourceUuid`. If a future signal-cli version changes envelope field population again, confirm UUID is still being returned.
- **Ember destination drift**: The two signal2 messaging groups (phone and UUID) exist because Ember was set up before/after the UUID-keyed group was created. The `chris` destination needs to match whichever group is actually receiving messages. These are now aligned.
