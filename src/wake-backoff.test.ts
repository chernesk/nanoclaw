import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./log.js', () => ({
  log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import {
  MAX_CONSECUTIVE_FAILURES,
  clearWakeFailure,
  isWakeParked,
  mayRetryWake,
  recordWakeFailure,
  resetWakeBackoff,
  wakeRetryDelayMs,
} from './wake-backoff.js';

const MIN = 60_000;

describe('wake-backoff', () => {
  beforeEach(() => resetWakeBackoff());

  it('backs off 1m, 2m, 4m, 8m, 16m and then holds at 30m', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8].map(wakeRetryDelayMs)).toEqual([
      1 * MIN,
      2 * MIN,
      4 * MIN,
      8 * MIN,
      16 * MIN,
      30 * MIN,
      30 * MIN,
      30 * MIN,
    ]);
  });

  it('allows a session that has never failed', () => {
    expect(mayRetryWake('s1')).toBe(true);
  });

  it('holds automatic retries off until the backoff has elapsed', () => {
    recordWakeFailure('s1', { now: 0 });
    expect(mayRetryWake('s1', 30_000)).toBe(false);
    expect(mayRetryWake('s1', 1 * MIN - 1)).toBe(false);
    expect(mayRetryWake('s1', 1 * MIN)).toBe(true);
  });

  it('lengthens the wait with each consecutive failure', () => {
    recordWakeFailure('s1', { now: 0 });
    recordWakeFailure('s1', { now: 1 * MIN });
    // second failure at t=1m -> next attempt allowed 2m later, at t=3m
    expect(mayRetryWake('s1', 3 * MIN - 1)).toBe(false);
    expect(mayRetryWake('s1', 3 * MIN)).toBe(true);
  });

  it('parks the session after MAX_CONSECUTIVE_FAILURES and never retries automatically again', () => {
    let last;
    for (let i = 0; i < MAX_CONSECUTIVE_FAILURES; i++) last = recordWakeFailure('s1', { now: i });
    expect(last).toMatchObject({ failures: MAX_CONSECUTIVE_FAILURES, parked: true, nextRetryInMs: null });
    expect(isWakeParked('s1')).toBe(true);
    expect(mayRetryWake('s1', Number.MAX_SAFE_INTEGER)).toBe(false);
  });

  it('does not park before the limit', () => {
    for (let i = 0; i < MAX_CONSECUTIVE_FAILURES - 1; i++) recordWakeFailure('s1', { now: i });
    expect(isWakeParked('s1')).toBe(false);
  });

  it('parks immediately on a failure that says retrying cannot help', () => {
    const outcome = recordWakeFailure('s1', { retryable: false, now: 0 });
    expect(outcome).toMatchObject({ failures: 1, parked: true, nextRetryInMs: null });
    expect(mayRetryWake('s1', 10 * MIN)).toBe(false);
  });

  it('an explicit wake (clear) or a successful spawn starts the count over', () => {
    for (let i = 0; i < MAX_CONSECUTIVE_FAILURES; i++) recordWakeFailure('s1', { now: i });
    clearWakeFailure('s1');
    expect(isWakeParked('s1')).toBe(false);
    expect(mayRetryWake('s1', 0)).toBe(true);
    expect(recordWakeFailure('s1', { now: 0 }).failures).toBe(1);
  });

  it('tracks sessions independently', () => {
    for (let i = 0; i < MAX_CONSECUTIVE_FAILURES; i++) recordWakeFailure('bad', { now: i });
    expect(mayRetryWake('bad', 10 * MIN)).toBe(false);
    expect(mayRetryWake('good', 10 * MIN)).toBe(true);
  });
});
