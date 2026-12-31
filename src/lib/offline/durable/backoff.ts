export const BACKOFF_BASE_MS = 5000;
export const BACKOFF_MAX_MS = 5 * 60_000;

/** Delay before the next automatic attempt after `retries` failed runs. */
export function backoffDelay(retries: number, jitter = 0): number {
  if (!Number.isFinite(retries) || retries <= 0) {
    return 0;
  }
  const delay = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** Math.min(retries - 1, 16));
  // Jitter only shortens the wait, so devices spread out without passing the cap.
  return Math.round(delay * (1 - 0.2 * Math.min(Math.max(jitter, 0), 1)));
}

export type RetryState = { retry_count?: number; next_retry_at?: string | null };

export function nextRetry(state: RetryState, now: string, jitter = 0): Required<RetryState> {
  const count = (Number.isInteger(state.retry_count) && (state.retry_count ?? 0) > 0 ? (state.retry_count as number) : 0) + 1;
  const at = Date.parse(now);
  return { retry_count: count, next_retry_at: Number.isFinite(at) ? new Date(at + backoffDelay(count, jitter)).toISOString() : null };
}

/** Whether an automatic attempt should still wait. */
export function isBackingOff(state: RetryState | null | undefined, now: number = Date.now()): boolean {
  const at = state?.next_retry_at ? Date.parse(state.next_retry_at) : Number.NaN;
  // A time further away than any delay comes from a clock that moved back.
  return Number.isFinite(at) && at > now && at - now <= BACKOFF_MAX_MS;
}
