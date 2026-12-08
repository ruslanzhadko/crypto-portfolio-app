import { prisma } from '@/lib/db/prisma';
import { requireUser } from '@/lib/api/auth-guard';
import { apiError, handleUnknown, ok } from '@/lib/api/response';
import { syncWallet } from '@/lib/services/wallet-sync';
import { savePortfolioSnapshot } from '@/lib/services/portfolio';
import { walletSyncErrorCode, walletSyncErrorReason } from '@/lib/wallets/sync-errors';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** Repeated clicks within a minute get the stored balances: provider credits are spent per sync. */
const MANUAL_FRESH_MS = 60_000;

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const guard = await requireUser();
    if (!guard.ok) return guard.response;

    const wallet = await prisma.wallet.findFirst({
      where: { id: (await params).id, userId: guard.user.id },
      select: { id: true },
    });
    if (!wallet) return apiError('NOT_FOUND', 'Гаманець не знайдено');

    const result = await syncWallet(wallet.id, { freshForMs: MANUAL_FRESH_MS });
    if (!result.skipped) savePortfolioSnapshot(guard.user.id).catch(() => {});

    return ok({ result });
  } catch (err) {
    const reason = walletSyncErrorCode(err);
    if (reason === 'UNKNOWN') return handleUnknown(err);
    console.warn(`[wallet-sync] manual sync failed: ${walletSyncErrorReason(err)}`);
    // The UI shows a translated text for `details.reason`; the message is only a fallback.
    return apiError('UPSTREAM_ERROR', 'Wallet data provider is unavailable', { reason });
  }
}
