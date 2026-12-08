/**
 * Balance providers (Ankr, Helius) sometimes answer 429/5xx or time out for a moment. One quick
 * retry turns most of those into a normal sync instead of a wallet waiting for the next window.
 * Key or plan errors (401/403/404) are never retried: they need a fix, not another call.
 */
export const RETRY_DELAYS_MS = [1_500, 4_000];

/** True for a rate limit, a server error or no answer at all (network error, timeout). */
export function isTransientStatus(status: number | undefined): boolean {
  if (status === undefined) return true;
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function withProviderRetry<T>(
  call: () => Promise<T>,
  transient: (err: unknown) => boolean,
  delays: readonly number[] = RETRY_DELAYS_MS,
  wait: (ms: number) => Promise<unknown> = sleep,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await call();
    } catch (err) {
      const delay = delays[attempt];
      if (delay === undefined || !transient(err)) throw err;
      await wait(delay);
    }
  }
}
