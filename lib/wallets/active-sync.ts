import { prisma } from "@/lib/db/prisma";
import { syncWallet } from "@/lib/services/wallet-sync";
import { savePortfolioSnapshot } from "@/lib/services/portfolio";

/** A wallet synced this recently (manual click, deposit sync, the window's due sync) is left alone. */
export const ACTIVE_FRESH_MS = 5 * 60_000;
/** One by one, like the due sync: the window must still fit before the next one. */
const TIME_BUDGET_MS = 120_000;

/**
 * Syncs wallets that just had a transaction (lib/wallets/transfer-alerts.ts), then saves each
 * owner's portfolio snapshot so the capital chart moves in the same window.
 */
export async function syncActiveWallets(
  walletIds: readonly string[],
  onError: (err: unknown) => void = () => {},
  sync = syncWallet,
  snapshot = savePortfolioSnapshot,
): Promise<number> {
  const started = Date.now();
  const owners = new Set<string>();
  let synced = 0;
  for (const [index, id] of walletIds.entries()) {
    if (Date.now() - started > TIME_BUDGET_MS) {
      console.warn(`[wallet-sync] quick sync budget used; ${walletIds.length - index} wallet(s) wait for the regular sync`);
      break;
    }
    try {
      const result = await sync(id, { freshForMs: ACTIVE_FRESH_MS });
      if (!result.skipped) {
        synced++;
        const wallet = await prisma.wallet.findUnique({ where: { id }, select: { userId: true } });
        if (wallet) owners.add(wallet.userId);
      }
    } catch (err) {
      onError(err);
    }
  }
  for (const userId of owners) await snapshot(userId).catch(() => {});
  console.log(`[wallet-sync] quick sync after new transactions: ${synced}/${walletIds.length}`);
  return synced;
}
