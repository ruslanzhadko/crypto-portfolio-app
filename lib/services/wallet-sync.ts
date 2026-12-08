import { Network } from "@prisma/client";
import { isDemoUser } from "@/lib/demo/config";
import axios from "axios";
import { prisma } from "@/lib/db/prisma";
import {
  MIN_TOKEN_USD,
  type NormalizedToken,
} from "@/lib/services/token-types";
import { fetchSolanaBalances } from "@/lib/services/helius";
import { fetchTonBalances } from "@/lib/services/tonapi";
import { fetchEVMBalancesFromAnkr } from "@/lib/services/ankr";
import { fetchEvmBalancesFromMoralis, moralisConfigured } from "@/lib/services/moralis";
import { fetchSolanaBalancesFromRpc, type KnownMint } from "@/lib/services/solana-rpc";
import { walletSyncErrorReason } from "@/lib/wallets/sync-errors";
import { fetchRobinhoodBalances } from "@/lib/services/robinhood";
import {
  fetchHyperCoreBalances,
  fetchHyperEvmBalances,
} from "@/lib/services/hyperliquid";
import {
  fetchCoinGeckoContractIds,
  fetchPricesByIds,
  searchCoins,
  type SimplePriceItem,
} from "@/lib/services/coingecko";
import { fetchPrices, type PriceQuery } from "@/lib/services/price-feed";
import { falsePriceJumps } from "@/lib/services/price-jump";
import { checkedPrice, verifiedCoingeckoId } from "@/lib/services/reference-price";
import { getChainInfo } from "@/lib/utils/networks";
import { exchangesEnabled, HYPERCORE_CHAINS } from "@/lib/exchanges/config";
import { syncWalletExchanges } from "@/lib/exchanges/wallet-discovery";

export interface SyncResult {
  /** True when the wallet had just been synced and the stored balances were returned instead. */
  skipped?: boolean;
  unavailableChains?: string[];
  walletId: string;
  tokensSynced: number;
  transactionsSynced: number;
  spamFiltered: number;
  totalUsd: number;
  syncedAt: Date;
}

/** Chains read by Ankr (or its Moralis fallback); the rest of an EVM wallet comes from other sources. */
const ANKR_CHAIN_NAMES: ReadonlySet<string> = new Set([
  "ethereum", "bsc", "polygon", "avalanche", "arbitrum", "optimism", "base", "xlayer",
]);

// Ключ для ідентифікації токена незалежно від id запису в БД
function tokenKey(
  chainName: string,
  tokenAddress: string,
  tokenSymbol: string,
): string {
  return `${chainName}::${tokenAddress}::${tokenSymbol.toLowerCase()}`;
}

function shouldMarkSpam(token: NormalizedToken): boolean {
  if (token.isSpam) return true;
  if (token.isNative) return false;
  // Keep unpriced ERC-20/SPL tokens in Spam until a trusted source supplies a
  // usable valuation; otherwise zero-priced airdrops overwhelm the main list.
  if (token.priceUsd <= 0 || token.usdValue <= 0) return true;
  // Dust is spam only for coins CoinGecko does not list by this contract (no market cap):
  // a few cents of real USDC stay USDC and are hidden by the balance filter instead.
  return !token.coingeckoId && token.usdValue < MIN_TOKEN_USD;
}

function upstreamFailure(error: unknown): string {
  if (axios.isAxiosError(error)) {
    return `HTTP ${error.response?.status ?? "no response"} (${error.code ?? "unknown"})`;
  }
  if (
    error instanceof Error &&
    error.message === "ETHERSCAN_API_KEY is not configured"
  ) {
    return "ETHERSCAN_API_KEY is not configured";
  }
  if (error instanceof Error && error.message.startsWith("Etherscan ")) {
    return "Etherscan API rejected the request";
  }
  return error instanceof Error ? error.name : "unknown error";
}

/**
 * Syncs running in this process, by wallet. The :00/:30 window, a deposit-triggered sync and the
 * Sync button can ask for the same wallet at once: they share one provider call and one write.
 */
const inFlight = new Map<string, Promise<SyncResult>>();

export interface SyncOptions {
  /** Return the stored balances when the wallet was synced this recently (no provider call). */
  freshForMs?: number;
}

export function syncWallet(walletId: string, options: SyncOptions = {}): Promise<SyncResult> {
  const running = inFlight.get(walletId);
  if (running) return running;
  const sync = runSync(walletId, options).finally(() => inFlight.delete(walletId));
  inFlight.set(walletId, sync);
  return sync;
}

async function storedResult(walletId: string, syncedAt: Date, skipped: boolean): Promise<SyncResult> {
  const stored = await prisma.tokenBalance.findMany({
    where: { walletId, isHidden: false },
    select: { usdValue: true, isSpam: true },
  });
  return {
    ...(skipped ? { skipped } : {}),
    walletId,
    tokensSynced: stored.length,
    transactionsSynced: 0,
    spamFiltered: skipped ? stored.filter((t) => t.isSpam).length : 0,
    totalUsd: stored.reduce((total, t) => total + t.usdValue, 0),
    syncedAt,
  };
}

async function runSync(walletId: string, options: SyncOptions): Promise<SyncResult> {
  const wallet = await prisma.wallet.findUnique({
    where: { id: walletId },
    select: { id: true, address: true, network: true, userId: true, lastSyncAt: true },
  });
  if (!wallet) throw new Error("Гаманець не знайдено");
  if (
    options.freshForMs &&
    wallet.lastSyncAt &&
    Date.now() - wallet.lastSyncAt.getTime() < options.freshForMs
  )
    return storedResult(walletId, wallet.lastSyncAt, true);
  // Demo wallets hold made-up coins: never ask a chain, keep the stored balances (live prices).
  if (isDemoUser(wallet.userId)) {
    await prisma.wallet.update({ where: { id: walletId }, data: { lastSyncAt: new Date() } });
    return storedResult(walletId, new Date(), false);
  }

  // Транзакції більше не синхронізуються в БД — підтягуються live з Ankr при перегляді.
  const isEvm = wallet.network === Network.EVM;
  const covered = isEvm ? ANKR_CHAIN_NAMES : new Set([wallet.network === Network.TON ? "ton" : "solana"]);
  const main = await stableRead(walletId, covered, () =>
    isEvm
      ? readEvm(wallet.address)
      : wallet.network === Network.TON
        ? fetchTonBalances(wallet.address).then((tokens) => ({ tokens, unavailable: [] }))
        : readSolana(walletId, wallet.address),
  );
  const tokens = main.tokens;
  if (isEvm) {
    const exchangeManaged =
      exchangesEnabled(wallet.userId) &&
      !!(await prisma.exchangeConnection.findFirst({
        where: { walletId, hyperCoreMigratedAt: { not: null } },
        select: { id: true },
      }));
    const results = await Promise.allSettled([
      fetchRobinhoodBalances(wallet.address),
      fetchHyperEvmBalances(wallet.address),
      exchangeManaged
        ? Promise.resolve([])
        : fetchHyperCoreBalances(wallet.address),
    ]);
    for (const result of results)
      if (result.status === "fulfilled") tokens.push(...result.value);
    const robinhoodSynced = results[0]?.status === "fulfilled";
    if (!robinhoodSynced)
      console.warn(
        "[wallet-sync] Robinhood unavailable; keeping its previous balances",
      );
    if (results[1]?.status === "rejected") {
      console.warn(
        `[wallet-sync] HyperEVM unavailable (${upstreamFailure(results[1].reason)}); keeping its previous balances`,
      );
    }
    if (results[2]?.status === "rejected")
      console.warn(
        "[wallet-sync] HyperCore unavailable; keeping its previous balances",
      );
    const unavailableChains = [
      ...main.unavailable,
      ...(!robinhoodSynced ? ["robinhood"] : []),
      ...(results[1]?.status === "rejected" ? ["hyperevm"] : []),
      ...(results[2]?.status === "rejected"
        ? ["hypercore", "hypercore-perps"]
        : []),
    ];
    const result = await saveBalances(walletId, tokens, unavailableChains);
    // Exchange discovery is independent of on-chain balances. A private or
    // unavailable exchange must not turn a successful wallet sync into an error.
    await syncWalletExchanges(walletId).catch(() => {
      console.warn(
        "[wallet-sync] Exchange discovery unavailable; wallet balances saved",
      );
    });
    return result;
  }
  return saveBalances(walletId, tokens, main.unavailable);
}

type MainRead = { tokens: NormalizedToken[]; unavailable: string[] };

/** Ankr; when it fails, Moralis (chains it lacks keep their stored balances). */
async function readEvm(address: string): Promise<MainRead> {
  try {
    return { tokens: await fetchEVMBalancesFromAnkr(address), unavailable: [] };
  } catch (err) {
    if (!moralisConfigured()) throw err;
    console.warn(`[wallet-sync] Ankr failed (${walletSyncErrorReason(err)}); reading EVM balances from Moralis`);
    // The Ankr error is the one reported: it is the provider to fix.
    return fetchEvmBalancesFromMoralis(address).catch(() => Promise.reject(err));
  }
}

/** Helius; when it fails, plain Solana RPC with the names and logos already stored. */
async function readSolana(walletId: string, address: string): Promise<MainRead> {
  try {
    return { tokens: await fetchSolanaBalances(address), unavailable: [] };
  } catch (err) {
    console.warn(`[wallet-sync] Helius failed (${walletSyncErrorReason(err)}); reading Solana balances from RPC`);
    const stored = await prisma.tokenBalance.findMany({
      where: { walletId, chainName: "solana", tokenAddress: { not: "" } },
      select: { tokenAddress: true, tokenSymbol: true, tokenName: true, logoUrl: true },
    });
    const known = new Map<string, KnownMint>(
      stored.map((t) => [t.tokenAddress, { symbol: t.tokenSymbol, name: t.tokenName, logoUrl: t.logoUrl }]),
    );
    const tokens = await fetchSolanaBalancesFromRpc(address, known).catch(() => Promise.reject(err));
    return { tokens, unavailable: [] };
  }
}

/** Held tokens worth at least this much must not vanish on one provider answer. */
export const VANISH_MIN_USD = 25;
const RECHECK_DELAY_MS = 2_000;

/**
 * Providers sometimes answer without part of a wallet (a chain or a page missing). The sync replaces
 * every stored token, so that would show as a sudden loss. When tokens the wallet held (worth
 * $VANISH_MIN_USD or more) are missing, the provider is asked once more and the answer that keeps
 * more of them is used; a real transfer is missing from both answers and is saved as usual.
 */
async function stableRead(
  walletId: string,
  covered: ReadonlySet<string>,
  read: () => Promise<MainRead>,
  wait: (ms: number) => Promise<unknown> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<MainRead> {
  const first = await read();
  const held = await prisma.tokenBalance.findMany({
    where: {
      walletId,
      chainName: { in: [...covered] },
      isSpam: false,
      isHidden: false,
      usdValue: { gte: VANISH_MIN_USD },
    },
    select: { chainName: true, tokenAddress: true, tokenSymbol: true },
  });
  const missing = (r: MainRead) => {
    const got = new Set(r.tokens.map((t) => tokenKey(t.chainName, t.address, t.symbol)));
    // A chain listed as unavailable keeps its stored balances anyway.
    return held.filter(
      (h) => !r.unavailable.includes(h.chainName) && !got.has(tokenKey(h.chainName, h.tokenAddress, h.tokenSymbol)),
    ).length;
  };
  const lost = missing(first);
  if (!lost) return first;
  await wait(RECHECK_DELAY_MS);
  const second = await read().catch(() => null);
  const choice = second && missing(second) < lost ? second : first;
  console.warn(
    `[wallet-sync] ${lost} held token(s) missing from the provider answer; re-read ${second ? `kept ${missing(choice)} missing` : "failed"}`,
  );
  return choice;
}

async function saveBalances(
  walletId: string,
  tokens: NormalizedToken[],
  unavailableChains: string[],
): Promise<SyncResult> {
  const enriched = await applyCachedPrices(tokens);
  await enrichMissingPrices(enriched);
  await applyReferencePrices(enriched);

  // Зберігаємо isHidden/isSpam перед видаленням — щоб відновити після sync
  const prevTokens = await prisma.tokenBalance.findMany({
    where: { walletId },
    select: {
      chainName: true,
      tokenAddress: true,
      tokenSymbol: true,
      isHidden: true,
      priceUsd: true,
    },
  });
  await keepPricesOfFalseJumps(enriched, prevTokens);

  const spamCount = enriched.filter(shouldMarkSpam).length;

  const toSave = enriched.filter((t) => t.balance > 0);

  const prevHidden = new Map<string, boolean>();
  for (const t of prevTokens) {
    if (t.isHidden) {
      prevHidden.set(
        tokenKey(t.chainName, t.tokenAddress, t.tokenSymbol),
        true,
      );
    }
  }

  let protectedChains = [...unavailableChains];
  await prisma.$transaction(async (tx) => {
    // Fence a wallet sync started before the worker's HyperCore cutover.
    if (process.env.EXCHANGES_ENABLED === "true") {
      await tx.$queryRaw`SELECT id FROM "ExchangeConnection" WHERE "walletId" = ${walletId} FOR UPDATE`;
      const migrated = await tx.exchangeConnection.findFirst({
        where: { walletId, hyperCoreMigratedAt: { not: null } },
        select: { id: true },
      });
      if (migrated) {
        protectedChains = [
          ...new Set([...protectedChains, ...HYPERCORE_CHAINS]),
        ];
        unavailableChains = unavailableChains.filter(
          (chain) => !HYPERCORE_CHAINS.includes(chain),
        );
        for (let i = toSave.length - 1; i >= 0; i--)
          if (HYPERCORE_CHAINS.includes(toSave[i]!.chainName))
            toSave.splice(i, 1);
      }
    }
    await tx.tokenBalance.deleteMany({
      where: {
        walletId,
        ...(protectedChains.length
          ? { chainName: { notIn: protectedChains } }
          : {}),
      },
    });

    if (toSave.length > 0) {
      await tx.tokenBalance.createMany({
        data: toSave.map((t) => {
          const key = tokenKey(t.chainName, t.address, t.symbol);
          return {
            walletId,
            tokenSymbol: t.symbol,
            tokenName: t.name,
            chainName: t.chainName,
            tokenAddress: t.address,
            decimals: t.decimals,
            balance: t.balance,
            usdValue: t.usdValue,
            priceUsd: t.priceUsd,
            priceChange24h: t.priceChange24h,
            logoUrl: t.logoUrl,
            coingeckoId: t.coingeckoId ?? null,
            isSpam: shouldMarkSpam(t),
            // Відновлюємо isHidden якщо токен раніше був прихований користувачем
            isHidden: prevHidden.get(key) ?? false,
          };
        }),
        skipDuplicates: true,
      });
    }

    await tx.wallet.update({
      where: { id: walletId },
      data: { lastSyncAt: new Date() },
    });
  });

  const totalUsd = toSave
    .filter((t) => !prevHidden.get(tokenKey(t.chainName, t.address, t.symbol)))
    .reduce((s, t) => s + t.usdValue, 0);

  return {
    unavailableChains,
    walletId,
    tokensSynced: toSave.length,
    transactionsSynced: 0,
    spamFiltered: spamCount,
    totalUsd,
    syncedAt: new Date(),
  };
}

// ─────────────────────────────────────────
// Підтягування цін для токенів без USD-вартості
// ─────────────────────────────────────────

/**
 * Заповнює ціни для токенів, які провайдер повернув без `priceUsd` або з нульовим `usdValue`.
 *
 * Pipeline:
 *  1. price-feed (Binance native + DexScreener за contract address) — головне джерело.
 *  2. CoinGecko по coingeckoId — fallback для токенів без DEX-листингу.
 *
 * CoinGecko результати кешуються у `TokenPrice` (як раніше). DexScreener/Binance
 * не кешуються — їх дешево перезапитати при наступному sync.
 */
async function enrichMissingPrices(tokens: EnrichedToken[]): Promise<void> {
  // Ankr повертає priceUsd/usdValue, але не priceChange24h.
  // Включаємо всі токени з priceChange24h === 0 щоб DexScreener/Binance їх збагатив.
  const needPricing = tokens.filter(
    (t) =>
      t.priceUsd === 0 ||
      t.usdValue === 0 ||
      t.priceChange24h === 0 ||
      !t.logoUrl,
  );
  if (needPricing.length === 0) return;

  // ── 1. price-feed (Binance + DexScreener) ──
  const queries: PriceQuery[] = needPricing
    .filter((t) => !t.chainName.startsWith("hypercore"))
    .map((t) => ({
      key: priceFeedKey(t),
      isNative: t.isNative,
      chainName: t.chainName,
      contractAddress: t.isNative ? undefined : t.address || undefined,
    }));
  const feedPrices = await fetchPrices(queries).catch(() => new Map());

  for (const t of needPricing) {
    const p = feedPrices.get(priceFeedKey(t));
    if (!p) continue;
    applyPriceToToken(t, p.price, p.change24h, p.logoUrl);
  }

  // Persist logos back to TokenPrice so subsequent syncs read them from cache
  const withNewLogos = needPricing.filter((t) => t.logoUrl && t.coingeckoId);
  if (withNewLogos.length > 0) {
    await Promise.allSettled(
      withNewLogos.map((t) =>
        prisma.tokenPrice.updateMany({
          where: { tokenId: t.coingeckoId!, logoUrl: null },
          data: { logoUrl: t.logoUrl! },
        }),
      ),
    );
  }

  // ── 2. CoinGecko fallback (тільки для токенів, що залишились без ціни) ──
  const stillMissing = needPricing.filter(
    (t) => (t.priceUsd === 0 || !t.logoUrl) && t.coingeckoId,
  );
  if (stillMissing.length > 0) {
    const cgIds = Array.from(new Set(stillMissing.map((t) => t.coingeckoId!)));
    const cgPrices = await fetchPricesByIds(cgIds).catch(() => new Map());
    if (cgPrices.size > 0) {
      for (const t of stillMissing) {
        const p = cgPrices.get(t.coingeckoId!);
        if (!p) continue;
        applyPriceToToken(t, p.price, p.change24h, p.image ?? undefined);
      }
      await saveCoinGeckoPricesToCache(cgPrices);
    }
  }

  // ── 3. CoinGecko search для токенів що залишились без лого і без coingeckoId ──
  await enrichMissingLogos(tokens);
}

// Persists CoinGecko prices to TokenPrice cache so the cron and market pages can reuse them.
async function saveCoinGeckoPricesToCache(
  prices: Map<string, SimplePriceItem>,
): Promise<void> {
  await Promise.allSettled(
    Array.from(prices.values()).map((p) =>
      prisma.tokenPrice.upsert({
        where: { tokenId: p.id },
        create: {
          tokenId: p.id,
          symbol: p.symbol ?? p.id,
          name: p.name ?? p.id,
          currentPrice: p.price,
          priceChange24h: p.change24h,
          marketCap: p.marketCap ?? null,
          volume24h: p.volume24h ?? null,
          logoUrl: p.image ?? null,
        },
        update: {
          currentPrice: p.price,
          priceChange24h: p.change24h,
          marketCap: p.marketCap ?? null,
          volume24h: p.volume24h ?? null,
          ...(p.image ? { logoUrl: p.image } : {}),
        },
      }),
    ),
  );
}

// Шукає логотипи через CoinGecko search для токенів без лого і без coingeckoId.
// Зберігає знайдені записи в TokenPrice щоб наступний sync читав з кешу (без запитів).
async function enrichMissingLogos(tokens: EnrichedToken[]): Promise<void> {
  // Solana metadata comes from Helius by mint. A CoinGecko symbol search is unsafe:
  // unrelated tokens frequently share the same ticker (for example CATE).
  const needLogo = tokens.filter(
    (t) =>
      !t.logoUrl &&
      !t.coingeckoId &&
      !t.isNative &&
      t.chainName !== "robinhood" &&
      t.chainName !== "solana" &&
      !t.address,
  );
  if (needLogo.length === 0) return;

  // Дедуплікація за символом — один символ може бути на кількох ланцюгах
  const bySymbol = new Map<string, EnrichedToken>();
  for (const t of needLogo) {
    if (!bySymbol.has(t.symbol.toLowerCase()))
      bySymbol.set(t.symbol.toLowerCase(), t);
  }

  const found = new Map<
    string,
    { id: string; symbol: string; name: string; thumb: string }
  >();

  // Батчами по 3, щоб не перевантажити CoinGecko (30 req/хв на demo ключі)
  const entries = Array.from(bySymbol.entries());
  for (let i = 0; i < entries.length; i += 3) {
    await Promise.allSettled(
      entries.slice(i, i + 3).map(async ([symbolKey, t]) => {
        try {
          const results = await searchCoins(t.symbol);
          const best = results
            .filter((r) => r.symbol.toLowerCase() === symbolKey)
            .sort((a, b) => {
              if (a.marketCapRank === null) return 1;
              if (b.marketCapRank === null) return -1;
              return a.marketCapRank - b.marketCapRank;
            })[0];
          if (best?.thumb) {
            found.set(symbolKey, {
              id: best.id,
              symbol: best.symbol,
              name: best.name,
              thumb: best.thumb,
            });
          }
        } catch {
          // ignore individual search failures
        }
      }),
    );
  }

  if (found.size === 0) return;

  // Застосовуємо лого та coingeckoId до всіх токенів з відповідним символом
  for (const t of needLogo) {
    const match = found.get(t.symbol.toLowerCase());
    if (match) {
      t.coingeckoId = match.id;
      t.logoUrl = match.thumb;
    }
  }

  // Зберігаємо в TokenPrice — наступний sync отримає лого з кешу без пошуку
  await Promise.allSettled(
    Array.from(found.values()).map(({ id, symbol, name, thumb }) =>
      prisma.tokenPrice.upsert({
        where: { tokenId: id },
        update: { logoUrl: thumb },
        create: {
          tokenId: id,
          symbol,
          name,
          currentPrice: 0,
          priceChange24h: 0,
          logoUrl: thumb,
        },
      }),
    ),
  );
}

function priceFeedKey(t: EnrichedToken): string {
  return `${t.chainName}::${t.isNative ? "native" : t.address}::${t.symbol.toLowerCase()}`;
}

function applyPriceToToken(
  t: EnrichedToken,
  price: number,
  change24h: number,
  logoUrl?: string,
): void {
  // For Solana, DexScreener's CDN is generally more browser-friendly than
  // arbitrary metadata origins (many block hotlinking or expire).
  if (logoUrl && (!t.logoUrl || t.chainName === "solana")) t.logoUrl = logoUrl;
  if (!Number.isFinite(price) || price <= 0) return;
  if (t.priceUsd === 0) t.priceUsd = price;
  if (t.priceChange24h === 0 && Number.isFinite(change24h)) {
    t.priceChange24h = Math.max(-99.9, Math.min(change24h, 10_000));
  }
  if (t.usdValue === 0) t.usdValue = t.balance * price;
}

/**
 * Replaces provider or DexScreener prices that disagree with CoinGecko by more than 10%
 * (reference-price.ts): a single bad pool must not move wallet capital.
 */
async function applyReferencePrices(tokens: EnrichedToken[]): Promise<void> {
  const ids = Array.from(
    new Set(tokens.filter((t) => t.coingeckoId).map((t) => t.coingeckoId!)),
  );
  if (ids.length === 0) return;
  const rows = await prisma.tokenPrice.findMany({
    where: { tokenId: { in: ids } },
    select: { tokenId: true, currentPrice: true },
  });
  const reference = new Map(rows.map((r) => [r.tokenId, r.currentPrice]));
  const missing = ids.filter((id) => !reference.has(id));
  if (missing.length > 0) {
    const fresh = await fetchPricesByIds(missing).catch(() => new Map());
    for (const [id, p] of fresh) reference.set(id, p.price);
    if (fresh.size > 0) await saveCoinGeckoPricesToCache(fresh);
  }
  for (const t of tokens) {
    if (!t.coingeckoId) continue;
    const price = checkedPrice(t.priceUsd, reference.get(t.coingeckoId));
    if (price === t.priceUsd) continue;
    t.priceUsd = price;
    t.usdValue = t.balance * price;
  }
}

/** Coins without CoinGecko keep their stored price when a sharp move looks false (price-jump.ts). */
async function keepPricesOfFalseJumps(
  tokens: EnrichedToken[],
  stored: Array<{ chainName: string; tokenAddress: string; tokenSymbol: string; priceUsd: number }>,
): Promise<void> {
  const previous = new Map(
    stored.map((s) => [tokenKey(s.chainName, s.tokenAddress, s.tokenSymbol), s.priceUsd]),
  );
  const moves = tokens
    .filter((t) => !t.coingeckoId)
    .map((t) => ({
      token: t,
      symbol: t.symbol,
      previous: previous.get(tokenKey(t.chainName, t.address, t.symbol)) ?? 0,
      next: t.priceUsd,
      change24h: t.priceChange24h,
    }));
  for (const { token, previous: price } of await falsePriceJumps(moves)) {
    token.priceUsd = price;
    token.usdValue = token.balance * price;
  }
}

// ─────────────────────────────────────────
// Збагачення кешованими цінами
// ─────────────────────────────────────────

interface EnrichedToken extends NormalizedToken {
  coingeckoId: string | null;
}

async function applyCachedPrices(
  tokens: NormalizedToken[],
): Promise<EnrichedToken[]> {
  if (tokens.length === 0) return [];

  const contractIds = tokens.some(
    (t) =>
      !t.isNative &&
      t.address &&
      t.chainName !== "solana" &&
      !t.chainName.startsWith("hypercore"),
  )
    ? await fetchCoinGeckoContractIds().catch(() => new Map<string, string>())
    : new Map<string, string>();

  const symbols = Array.from(
    new Set(tokens.map((t) => t.symbol.toLowerCase())),
  );
  const cached = await prisma.tokenPrice.findMany({
    where: { symbol: { in: symbols, mode: "insensitive" } },
  });

  const priceBySymbol = new Map<
    string,
    { price: number; change24h: number; id: string; logoUrl: string | null }
  >();
  const priceById = new Map<
    string,
    { price: number; change24h: number; id: string; logoUrl: string | null }
  >();
  for (const p of cached) {
    const value = {
      price: p.currentPrice,
      change24h: p.priceChange24h,
      id: p.tokenId,
      logoUrl: p.logoUrl ?? null,
    };
    priceById.set(p.tokenId, value);
    const key = p.symbol.toLowerCase();
    if (!priceBySymbol.has(key)) {
      priceBySymbol.set(key, value);
    }
  }

  return tokens.map((t): EnrichedToken => {
    const verifiedId =
      t.coingeckoId ??
      (t.address
        ? contractIds.get(`${t.chainName}:${t.address.toLowerCase()}`)
        : undefined) ??
      verifiedCoingeckoId(t.chainName, t.address) ??
      null;
    const fromCache = verifiedId
      ? priceById.get(verifiedId)
      : t.isNative
        ? priceBySymbol.get(t.symbol.toLowerCase())
        : undefined;
    let coingeckoId: string | null = verifiedId;
    let usdValue = t.usdValue;
    let priceUsd = t.priceUsd;
    let priceChange24h = t.priceChange24h;
    let logoUrl = t.logoUrl;

    if (t.isNative) {
      const chainInfo = getChainInfo(t.chainName);
      coingeckoId = chainInfo?.coingeckoNativeId ?? null;
      // Нативний токен — логотип з ChainInfo (Trust Wallet CDN) якщо не прийшов від API
      if (!logoUrl && chainInfo?.nativeLogoUrl)
        logoUrl = chainInfo.nativeLogoUrl;
      if (fromCache) {
        if (priceUsd === 0) priceUsd = fromCache.price;
        if (priceChange24h === 0) priceChange24h = fromCache.change24h;
        if (usdValue === 0) usdValue = t.balance * fromCache.price;
      }
    } else if (fromCache && t.chainName !== "robinhood") {
      // Contract assets only use a provider-verified ID, never a ticker match.
      if (priceUsd === 0) priceUsd = fromCache.price;
      if (priceChange24h === 0) priceChange24h = fromCache.change24h;
      if (usdValue === 0) usdValue = t.balance * fromCache.price;
      if (!logoUrl && fromCache.logoUrl) logoUrl = fromCache.logoUrl;
    }

    return { ...t, usdValue, priceUsd, priceChange24h, coingeckoId, logoUrl };
  });
}
