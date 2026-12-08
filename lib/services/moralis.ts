import type { NormalizedToken } from './token-types';
import { NATIVE_INFO } from './ankr';
import { isTransientStatus, withProviderRetry } from './provider-retry';

/**
 * Fallback for EVM balances when Ankr fails (wallet-sync.ts): Moralis "wallet token balances with
 * prices", one call per chain. Tokens are shaped like Ankr's (lower-case contract, "" for the native
 * coin, the same native symbol and name), so stored rows, hidden flags and prices line up.
 * X Layer is not read here: its stored balances are kept until Ankr answers again.
 * Env: MORALIS_API_KEY.
 */
const BASE = 'https://deep-index.moralis.io/api/v2.2';
const MAX_PAGES = 3;

/** Our chain name → Moralis chain id. */
export const MORALIS_CHAINS: Record<string, string> = {
  ethereum: '0x1',
  bsc: '0x38',
  polygon: '0x89',
  arbitrum: '0xa4b1',
  optimism: '0xa',
  base: '0x2105',
  avalanche: '0xa86a',
};
/** Ankr chains Moralis does not cover; their previous balances are kept. */
export const MORALIS_MISSING_CHAINS = ['xlayer'];

export class MoralisApiError extends Error {
  constructor(message: string, readonly status?: number, readonly transient = isTransientStatus(status)) {
    super(message);
    this.name = 'MoralisApiError';
  }
}

interface MoralisToken {
  token_address?: string;
  symbol?: string;
  name?: string;
  logo?: string | null;
  thumbnail?: string | null;
  decimals?: number | string;
  balance_formatted?: string;
  usd_price?: number | null;
  usd_price_24hr_percent_change?: number | string | null;
  usd_value?: number | null;
  native_token?: boolean;
  possible_spam?: boolean;
}

export const moralisConfigured = () => !!process.env.MORALIS_API_KEY?.trim();

const finite = (value: unknown) => {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
};

export function normalizeMoralisToken(t: MoralisToken, chainName: string): NormalizedToken | null {
  const balance = finite(t.balance_formatted);
  if (balance <= 0) return null;
  const isNative = !!t.native_token;
  const native = isNative ? NATIVE_INFO[chainName] : null;
  const symbol = (native?.symbol ?? t.symbol?.trim()) || '';
  if (!symbol) return null;
  const priceUsd = Math.max(0, finite(t.usd_price));
  return {
    symbol,
    name: (native?.name ?? t.name?.trim()) || symbol,
    address: isNative ? '' : (t.token_address?.toLowerCase() ?? ''),
    decimals: finite(t.decimals) || 18,
    balance,
    usdValue: Math.max(0, finite(t.usd_value)) || priceUsd * balance,
    priceUsd,
    priceChange24h: finite(t.usd_price_24hr_percent_change),
    logoUrl: t.logo || t.thumbnail || null,
    isNative,
    chainName,
    isSpam: !!t.possible_spam,
  };
}

async function readChain(address: string, chainId: string, key: string, fetchImpl: typeof fetch) {
  const items: MoralisToken[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const url = new URL(`${BASE}/wallets/${encodeURIComponent(address)}/tokens`);
    url.searchParams.set('chain', chainId);
    if (cursor) url.searchParams.set('cursor', cursor);
    const body = await withProviderRetry(
      async () => {
        let res: Response;
        try {
          res = await fetchImpl(url, {
            headers: { accept: 'application/json', 'X-API-Key': key },
            signal: AbortSignal.timeout(20_000),
          });
        } catch (error) {
          throw new MoralisApiError(error instanceof Error ? error.message : 'Moralis request failed');
        }
        if (!res.ok) throw new MoralisApiError(`Moralis HTTP ${res.status}`, res.status);
        return (await res.json()) as { result?: MoralisToken[]; cursor?: string | null };
      },
      (err) => err instanceof MoralisApiError && err.transient,
    );
    items.push(...(body.result ?? []));
    cursor = body.cursor ?? undefined;
    if (!cursor) break;
  }
  return items;
}

/**
 * Balances on the chains Moralis covers. A chain that fails is listed in `unavailable` (its stored
 * balances stay); when every chain fails the error is thrown.
 */
export async function fetchEvmBalancesFromMoralis(
  address: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ tokens: NormalizedToken[]; unavailable: string[] }> {
  const key = process.env.MORALIS_API_KEY?.trim();
  if (!key) throw new MoralisApiError('MORALIS_API_KEY is not set', 401, false);
  const chains = Object.entries(MORALIS_CHAINS);
  const results = await Promise.allSettled(
    chains.map(([, chainId]) => readChain(address, chainId, key, fetchImpl)),
  );
  const tokens: NormalizedToken[] = [];
  const unavailable = [...MORALIS_MISSING_CHAINS];
  results.forEach((result, i) => {
    const chainName = chains[i]![0];
    if (result.status === 'rejected') {
      unavailable.push(chainName);
      return;
    }
    for (const item of result.value) {
      const token = normalizeMoralisToken(item, chainName);
      if (token) tokens.push(token);
    }
  });
  if (results.every((r) => r.status === 'rejected')) throw (results[0] as PromiseRejectedResult).reason;
  return { tokens, unavailable };
}
