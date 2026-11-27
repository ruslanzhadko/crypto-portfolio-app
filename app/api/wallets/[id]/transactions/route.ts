import { NextRequest } from 'next/server';
import { isDemoUser } from '@/lib/demo/config';
import { demoTransactionPage } from '@/lib/demo/wallets';
import { prisma } from '@/lib/db/prisma';
import { requireUser } from '@/lib/api/auth-guard';
import { apiError, handleUnknown, ok } from '@/lib/api/response';
import { parseRobinhoodCursor } from '@/lib/services/robinhood';
import { parseHyperEvmCursor } from '@/lib/services/hyperliquid';
import { getWalletTransactionsPayload } from '@/lib/services/wallet-transactions';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const guard = await requireUser();
    if (!guard.ok) return guard.response;

    const sp = req.nextUrl.searchParams;
    const pageToken = sp.get('pageToken') ?? undefined;
    const chain = sp.get('chain');
    if (chain && !['robinhood', 'hyperevm', 'hypercore'].includes(chain)) return apiError('BAD_REQUEST', 'Невідома мережа');
    if (chain === 'robinhood' && pageToken) {
      try { parseRobinhoodCursor(pageToken); }
      catch { return apiError('BAD_REQUEST', 'Некоректна сторінка транзакцій'); }
    }
    if (chain === 'hyperevm' && pageToken) {
      try { parseHyperEvmCursor(pageToken); }
      catch { return apiError('BAD_REQUEST', 'Некоректна сторінка транзакцій'); }
    }
    if (chain === 'hypercore' && pageToken && (!/^\d{1,5}$/.test(pageToken) || Number(pageToken) > 2500)) {
      return apiError('BAD_REQUEST', 'Некоректна сторінка транзакцій');
    }
    const requestedSize = Number.parseInt(sp.get('pageSize') ?? '20', 10);
    const pageSize = Number.isFinite(requestedSize) ? Math.min(Math.max(requestedSize, 1), 50) : 20;

    const wallet = await prisma.wallet.findFirst({
      where: { id: (await params).id, userId: guard.user.id },
      select: { id: true, address: true, network: true },
    });
    if (!wallet) return apiError('NOT_FOUND', 'Гаманець не знайдено');
    if (chain && wallet.network !== 'EVM') return apiError('BAD_REQUEST', 'Потрібен EVM-гаманець');
    // Demo wallets have made-up addresses: a sample history instead of a chain lookup.
    if (isDemoUser(guard.user.id))
      return ok(chain || pageToken ? { transactions: [], hasMore: false } : demoTransactionPage(wallet));

    return ok(await getWalletTransactionsPayload(wallet, pageToken, chain, pageSize));
  } catch (err) {
    return handleUnknown(err);
  }
}
