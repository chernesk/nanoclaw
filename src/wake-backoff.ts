/**
 * Bounds the *automatic* retry of failed container wake-ups.
 *
 * host-sweep re-wakes every session with due messages on each tick. Without a
 * limit, a failure that cannot heal itself (a missing image, a stopped Docker
 * daemon, an invalid spec) was retried every minute for as long as the host
 * ran: hundreds of doomed spawns, each doing real docker work and logging.
 *
 * Automatic retries now back off exponentially, and after
 * MAX_CONSECUTIVE_FAILURES the session is parked: no more automatic attempts
 * until something explicit wakes it (an inbound message, an approval,
 * `ncl groups restart`) or the host restarts. Parking loses nothing — the
 * messages stay pending in the session mailbox.
 *
 * In memory on purpose: a host restart is a deliberate fresh start, and
 * systemd's own start limit bounds how often that can happen.
 */
import { log } from './log.js';

const BASE_DELAY_MS = 60_000;
const MAX_DELAY_MS = 30 * 60_000;
export const MAX_CONSECUTIVE_FAILURES = 8;

interface WakeFailure {
  failures: number;
  nextAttemptAtMs: number;
  parked: boolean;
}

const wakeFailures = new Map<string, WakeFailure>();

/** Delay before the next automatic retry after `failures` consecutive failures: 1m, 2m, 4m, 8m, 16m, then 30m. */
export function wakeRetryDelayMs(failures: number): number {
  return Math.min(BASE_DELAY_MS * 2 ** Math.max(failures - 1, 0), MAX_DELAY_MS);
}

/** True when an automatic wake may run now. Parked sessions never do. */
export function mayRetryWake(sessionId: string, now: number = Date.now()): boolean {
  const state = wakeFailures.get(sessionId);
  if (!state) return true;
  if (state.parked) return false;
  return now >= state.nextAttemptAtMs;
}

export function isWakeParked(sessionId: string): boolean {
  return wakeFailures.get(sessionId)?.parked ?? false;
}

export interface WakeFailureOutcome {
  failures: number;
  parked: boolean;
  nextRetryInMs: number | null;
}

/**
 * Record a failed spawn. A failure that reports itself non-retryable parks the
 * session immediately (retrying cannot change the outcome); otherwise it is
 * parked once it has failed MAX_CONSECUTIVE_FAILURES times in a row.
 */
export function recordWakeFailure(
  sessionId: string,
  opts: { retryable?: boolean; now?: number } = {},
): WakeFailureOutcome {
  const now = opts.now ?? Date.now();
  const failures = (wakeFailures.get(sessionId)?.failures ?? 0) + 1;
  const parked = opts.retryable === false || failures >= MAX_CONSECUTIVE_FAILURES;
  const delay = wakeRetryDelayMs(failures);
  wakeFailures.set(sessionId, { failures, nextAttemptAtMs: now + delay, parked });
  if (parked) log.debug('Wake retries parked', { sessionId, failures });
  return { failures, parked, nextRetryInMs: parked ? null : delay };
}

/** A successful spawn, or an explicit wake, starts the count over. */
export function clearWakeFailure(sessionId: string): void {
  wakeFailures.delete(sessionId);
}

/** Test seam. */
export function resetWakeBackoff(): void {
  wakeFailures.clear();
}
