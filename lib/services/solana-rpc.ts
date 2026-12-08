import type { NormalizedToken } from './token-types';
import { isTransientStatus, withProviderRetry } from './provider-retry';
import { COINGECKO_ID_BY_SOLANA_MINT } from '@/lib/utils/known-solana-tokens';

/**
 * Fallback for Solana balances when Helius fails (wallet-sync.ts): plain RPC, SOL plus SPL and
 * Token-2022 accounts. RPC has no names or prices, so a mint keeps the symbol, name and logo it was
 * stored with (`known`); mints never seen before wait for Helius. Prices come from the usual
 * price-feed / CoinGecko enrichment. Same endpoint as the Solana history: SOLANA_RPC_URL, else Ankr.
 */
const TOKEN_PROGRAMS = [
  'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
  'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',
];

export type KnownMint = { symbol: string; name: string; logoUrl: string | null };

export class SolanaRpcError extends Error {
  constructor(message: string, readonly status?: number, readonly transient = isTransientStatus(status)) {
    super(message);
    this.name = 'SolanaRpcError';
  }
}

export function solanaRpcUrl() {
  const ankrKey = process.env.ANKR_API_KEY?.trim();
  return (
    process.env.SOLANA_RPC_URL?.trim() ||
    (ankrKey ? `https://rpc.ankr.com/solana/${ankrKey}` : 'https://api.mainnet-beta.solana.com')
  );
}

async function rpc<T>(method: string, params: unknown[], fetchImpl: typeof fetch): Promise<T> {
  return withProviderRetry(
    async () => {
      let res: Response;
      try {
        res = await fetchImpl(solanaRpcUrl(), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
          signal: AbortSignal.timeout(15_000),
        });
      } catch (error) {
        throw new SolanaRpcError(error instanceof Error ? error.message : 'Solana RPC request failed');
      }
      if (!res.ok) throw new SolanaRpcError(`Solana RPC HTTP ${res.status}`, res.status);
      const body = (await res.json()) as { result?: T; error?: { message?: string } };
      if (body.error || body.result === undefined)
        throw new SolanaRpcError(body.error?.message ?? 'Solana RPC returned no result', undefined, false);
      return body.result;
    },
    (err) => err instanceof SolanaRpcError && err.transient,
  );
}

type ParsedAccount = {
  account?: {
    data?: { parsed?: { info?: { mint?: string; tokenAmount?: { uiAmount?: number | null; decimals?: number } } } };
  };
};

export async function fetchSolanaBalancesFromRpc(
  address: string,
  known: ReadonlyMap<string, KnownMint>,
  fetchImpl: typeof fetch = fetch,
): Promise<NormalizedToken[]> {
  const lamports = await rpc<{ value?: number }>('getBalance', [address], fetchImpl);
  const accounts = await Promise.all(
    TOKEN_PROGRAMS.map((programId) =>
      rpc<{ value?: ParsedAccount[] }>(
        'getTokenAccountsByOwner',
        [address, { programId }, { encoding: 'jsonParsed' }],
        fetchImpl,
      ),
    ),
  );
  const tokens: NormalizedToken[] = [];
  const sol = (lamports.value ?? 0) / 1_000_000_000;
  if (sol > 0)
    tokens.push({
      symbol: 'SOL', name: 'Solana', address: '', decimals: 9, balance: sol, usdValue: 0, priceUsd: 0,
      priceChange24h: 0, logoUrl: null, isNative: true, chainName: 'solana', isSpam: false,
    });
  const byMint = new Map<string, { balance: number; decimals: number }>();
  for (const list of accounts)
    for (const item of list.value ?? []) {
      const info = item.account?.data?.parsed?.info;
      const amount = info?.tokenAmount?.uiAmount ?? 0;
      if (!info?.mint || !(amount > 0)) continue;
      const prev = byMint.get(info.mint);
      byMint.set(info.mint, { balance: (prev?.balance ?? 0) + amount, decimals: info.tokenAmount?.decimals ?? 0 });
    }
  for (const [mint, { balance, decimals }] of byMint) {
    const meta = known.get(mint);
    if (!meta) continue;
    tokens.push({
      symbol: meta.symbol, name: meta.name, address: mint, decimals, balance, usdValue: 0, priceUsd: 0,
      priceChange24h: 0, logoUrl: meta.logoUrl, isNative: false, chainName: 'solana', isSpam: false,
      coingeckoId: COINGECKO_ID_BY_SOLANA_MINT[mint] ?? null,
    });
  }
  return tokens;
}
