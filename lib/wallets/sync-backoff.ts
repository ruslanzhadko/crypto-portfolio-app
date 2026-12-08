/**
 * Wallets whose sync keeps failing wait longer before the next try: the due sync takes the oldest
 * wallets first, so without this a few broken wallets (bad address, provider outage) would be picked
 * every window and push the working ones out of the 10-wallet batch. Kept in the process that runs
 * the due sync; a restart simply retries everything once.
 */
const BASE_MS = 30 * 60_000;
const MAX_MS = 6 * 3_600_000;

export function createSyncBackoff(base = BASE_MS, max = MAX_MS) {
  const state = new Map<string, { failures: number; until: number }>();
  return {
    /** Wallet ids still waiting, to leave out of this run. */
    waiting(now = Date.now()) {
      return [...state].filter(([, s]) => s.until > now).map(([id]) => id);
    },
    failed(walletId: string, now = Date.now()) {
      const failures = (state.get(walletId)?.failures ?? 0) + 1;
      state.set(walletId, { failures, until: now + Math.min(max, base * 2 ** (failures - 1)) });
    },
    succeeded(walletId: string) {
      state.delete(walletId);
    },
  };
}

export const walletSyncBackoff = createSyncBackoff();
