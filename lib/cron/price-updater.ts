import { Prisma, TriggerDirection, TriggerType } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { fetchPricesByIds, type SimplePriceItem } from '@/lib/services/coingecko';
import { fetchPrices, type PriceQuery } from '@/lib/services/price-feed';
import { falsePriceJumps } from '@/lib/services/price-jump';
import { sendPriceAlert, sendPriceTargetAlert, TelegramError } from '@/lib/services/telegram';
import { savePortfolioSnapshot } from '@/lib/services/portfolio';
import { syncWallet } from '@/lib/services/wallet-sync';
import { recordHoldingSnapshots } from '@/lib/portfolio/holding-snapshots';
import { noteWalletSyncError } from '@/lib/wallets/sync-health';
import { walletSyncBackoff } from '@/lib/wallets/sync-backoff';
import {
  checkedPrice,
  VERIFIED_COINGECKO_IDS,
  verifiedCoingeckoId,
} from '@/lib/services/reference-price';

// ─────────────────────────────────────────
// Wallet sync tuning
// ─────────────────────────────────────────

/** Гаманець синхронізуємо не частіше, ніж раз на 4 години. */
const WALLET_SYNC_INTERVAL_MS = 4 * 60 * 60 * 1000;
/** Скільки гаманців максимум за один запуск (захист квот Helius/Ankr). */
const MAX_WALLETS_PER_RUN = 10;
/** Два гаманці одночасно зменшують wall time без великого сплеску API/DB. */
const WALLET_SYNC_CONCURRENCY = 2;
/** Leaves time for prices and snapshots within the 60-second function limit (the VM waits for it). */
const WALLET_SYNC_TIME_BUDGET_MS = 30_000;
/** Writes go out in a few transactions instead of one round trip per row. */
const WRITE_BATCH = 50;

// ─────────────────────────────────────────
// Public types
// ─────────────────────────────────────────

export interface PriceUpdaterResult {
  walletsSynced: number;
  pricesUpdated: number;
  /** Cached prices that actually changed and were written. */
  pricesWritten: number;
  balancesRecalculated: number;
  snapshotsCreated: number;
  /** Users whose 30-minute coin snapshot was written (24h result of the movers). */
  holdingSnapshots: number;
  errors: number;
  durationMs: number;
}

// ─────────────────────────────────────────
// Internal types
// ─────────────────────────────────────────

interface BalanceRow {
  id: string;
  chainName: string;
  tokenAddress: string;
  tokenSymbol: string;
  balance: number;
  usdValue: number;
  priceUsd: number;
  priceChange24h: number;
  coingeckoId: string | null;
}

interface PriceInfo {
  price: number;
  change24h: number;
}

interface TriggerWithUser {
  id: string;
  userId: string;
  tokenId: string;
  tokenSymbol: string;
  tokenName: string;
  triggerType: TriggerType;
  threshold: number;
  targetPrice: number | null;
  direction: TriggerDirection;
  interval: number;
  lastPrice: number | null;
  lastCheckedAt: Date | null;
  user: { telegramChatId: string | null; isBlocked: boolean; telegramNotificationsEnabled?: boolean };
}

export interface TriggerEvaluation {
  shouldNotify: boolean;
  shouldUpdate: boolean;
  delta: number;
}

// ─────────────────────────────────────────
// Pure helpers — no I/O, fully unit-testable
// ─────────────────────────────────────────

function priceKey(chainName: string, tokenAddress: string): string {
  return `${chainName}::${tokenAddress === '' ? 'native' : tokenAddress}`;
}

function clampChange(value: number): number {
  return Math.max(-99.9, Math.min(value, 10_000));
}

function directionMatches(direction: TriggerDirection, delta: number): boolean {
  switch (direction) {
    case TriggerDirection.UP:   return delta > 0;
    case TriggerDirection.DOWN: return delta < 0;
    case TriggerDirection.BOTH: return true;
  }
}

/**
 * Determines whether a trigger should fire for a given price.
 * Pure — no side effects, safe to unit-test without mocking.
 */
export function evaluateTrigger(
  trigger: Pick<
    TriggerWithUser,
    'lastPrice' | 'lastCheckedAt' | 'interval' | 'threshold' | 'direction' | 'user'
  >,
  currentPrice: number,
  now: Date,
): TriggerEvaluation {
  if (trigger.lastPrice === null) {
    return { shouldNotify: false, shouldUpdate: true, delta: 0 };
  }

  const intervalMs = trigger.interval * 60 * 1000;
  const elapsed = trigger.lastCheckedAt
    ? now.getTime() - trigger.lastCheckedAt.getTime()
    : Infinity;

  if (elapsed < intervalMs) {
    return { shouldNotify: false, shouldUpdate: false, delta: 0 };
  }

  const delta = ((currentPrice - trigger.lastPrice) / trigger.lastPrice) * 100;
  const shouldNotify =
    Math.abs(delta) >= trigger.threshold &&
    directionMatches(trigger.direction, delta) &&
    !!trigger.user.telegramChatId &&
    trigger.user.telegramNotificationsEnabled !== false &&
    !trigger.user.isBlocked;

  return { shouldNotify, shouldUpdate: true, delta };
}

/**
 * Builds a deduplicated map of price queries from balance rows.
 * Pure — no side effects, safe to unit-test without mocking.
 */
export function buildPriceQueries(balances: BalanceRow[]): Map<string, PriceQuery> {
  const queries = new Map<string, PriceQuery>();
  for (const b of balances) {
    const key = priceKey(b.chainName, b.tokenAddress);
    if (!queries.has(key)) {
      queries.set(key, {
        key,
        isNative: b.tokenAddress === '',
        chainName: b.chainName,
        contractAddress: b.tokenAddress === '' ? undefined : b.tokenAddress || undefined,
      });
    }
  }
  return queries;
}

/**
 * Returns the best available price for a balance row.
 * Priority: price-feed (Binance/DexScreener) → CoinGecko cache; a feed price more than 10% away
 * from CoinGecko is a bad pool reading and CoinGecko wins (reference-price.ts).
 * Pure — no side effects, safe to unit-test without mocking.
 */
export function resolveBalancePrice(
  b: BalanceRow,
  feedPrices: Map<string, PriceInfo>,
  cgPriceMap: Map<string, PriceInfo>,
): PriceInfo | null {
  const feed = feedPrices.get(priceKey(b.chainName, b.tokenAddress));
  const reference = b.coingeckoId ? cgPriceMap.get(b.coingeckoId) : undefined;
  if (feed && reference && checkedPrice(feed.price, reference.price) !== feed.price) return reference;
  return feed ?? reference ?? null;
}

// ─────────────────────────────────────────
// Step 1 — Collect token IDs
// ─────────────────────────────────────────

async function collectTokenIds(): Promise<string[]> {
  const [triggers, balances] = await Promise.all([
    prisma.priceTrigger.findMany({
      where: { isActive: true },
      select: { tokenId: true },
      distinct: ['tokenId'],
    }),
    prisma.tokenBalance.findMany({
      where: { coingeckoId: { not: null }, isSpam: false },
      select: { coingeckoId: true },
      distinct: ['coingeckoId'],
    }),
  ]);

  const ids = new Set<string>();
  for (const t of triggers) if (t.tokenId) ids.add(t.tokenId);
  for (const b of balances) if (b.coingeckoId) ids.add(b.coingeckoId);
  // Reference prices for verified contracts even before a wallet sync stores their id.
  for (const id of VERIFIED_COINGECKO_IDS) ids.add(id);
  return Array.from(ids);
}

// ─────────────────────────────────────────
// Step 2 — Fetch & persist prices
// ─────────────────────────────────────────

/** Runs writes in a few transactions instead of one round trip per row. */
async function writeInBatches(writes: Prisma.PrismaPromise<unknown>[]): Promise<void> {
  for (let i = 0; i < writes.length; i += WRITE_BATCH)
    await prisma.$transaction(writes.slice(i, i + WRITE_BATCH));
}

/** Writes only prices that changed; returns how many rows were written. */
async function persistPrices(prices: Map<string, SimplePriceItem>): Promise<number> {
  const stored = new Map(
    (
      await prisma.tokenPrice.findMany({
        where: { tokenId: { in: [...prices.keys()] } },
        select: { tokenId: true, currentPrice: true, priceChange24h: true, logoUrl: true },
      })
    ).map((row) => [row.tokenId, row]),
  );
  const writes: Prisma.PrismaPromise<unknown>[] = [];
  for (const p of prices.values()) {
    const row = stored.get(p.id);
    if (
      row &&
      row.currentPrice === p.price &&
      Math.abs(row.priceChange24h - p.change24h) < 1e-6 &&
      (!p.image || row.logoUrl === p.image)
    )
      continue;
    writes.push(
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
    );
  }
  await writeInBatches(writes);
  return writes.length;
}

async function fetchAndPersistPrices(
  tokenIds: string[],
): Promise<{ prices: Map<string, SimplePriceItem>; written: number }> {
  const prices = await fetchPricesByIds(tokenIds);
  const written = prices.size > 0 ? await persistPrices(prices) : 0;
  return { prices, written };
}

// ─────────────────────────────────────────
// Step 3 — Recalculate balance USD values
// ─────────────────────────────────────────

async function recalculateBalances(): Promise<number> {
  const rows = await prisma.tokenBalance.findMany({
    where: { isSpam: false, balance: { gt: 0 } },
    select: {
      id: true,
      chainName: true,
      tokenAddress: true,
      tokenSymbol: true,
      balance: true,
      usdValue: true,
      priceUsd: true,
      priceChange24h: true,
      coingeckoId: true,
    },
  });
  // A balance row gets its CoinGecko id at the next wallet sync; verified contracts use it right away.
  const balances = rows.map((b) => ({
    ...b,
    coingeckoId: b.coingeckoId ?? verifiedCoingeckoId(b.chainName, b.tokenAddress) ?? null,
  }));
  if (balances.length === 0) return 0;

  const queries = buildPriceQueries(balances);
  const feedPrices = await fetchPrices(Array.from(queries.values())).catch(
    () => new Map<string, PriceInfo>(),
  );

  // CoinGecko cache (refreshed earlier in this run): fallback, and reference for feed prices
  const cgIds = Array.from(
    new Set(balances.filter((b) => b.coingeckoId).map((b) => b.coingeckoId!)),
  );
  const cgRows =
    cgIds.length > 0
      ? await prisma.tokenPrice.findMany({
          where: { tokenId: { in: cgIds } },
          select: { tokenId: true, currentPrice: true, priceChange24h: true },
        })
      : [];
  const cgPriceMap = new Map<string, PriceInfo>(
    cgRows.map((c) => [c.tokenId, { price: c.currentPrice, change24h: c.priceChange24h }]),
  );

  const priced = balances.flatMap((b) => {
    const resolved = resolveBalancePrice(b, feedPrices, cgPriceMap);
    if (!resolved || resolved.price <= 0 || !Number.isFinite(resolved.price)) return [];
    return [
      { b, resolved, symbol: b.tokenSymbol, previous: b.priceUsd, next: resolved.price, change24h: resolved.change24h },
    ];
  });
  // Coins with a CoinGecko id were already checked against it in resolveBalancePrice.
  const falseJumps = await falsePriceJumps(priced.filter((p) => !p.b.coingeckoId));

  const writes: Prisma.PrismaPromise<unknown>[] = [];
  for (const move of priced) {
    if (falseJumps.has(move)) continue;
    const { b, resolved } = move;

    const newUsd = b.balance * resolved.price;
    const newChange = clampChange(resolved.change24h);

    const unchanged =
      Math.abs(newUsd - b.usdValue) < 0.01 &&
      Math.abs(resolved.price - b.priceUsd) < 1e-9 &&
      Math.abs(newChange - b.priceChange24h) < 1e-6;
    if (unchanged) continue;

    writes.push(
      prisma.tokenBalance.update({
        where: { id: b.id },
        data: { usdValue: newUsd, priceUsd: resolved.price, priceChange24h: newChange },
      }),
    );
  }
  await writeInBatches(writes);
  return writes.length;
}

// ─────────────────────────────────────────
// Step 4 — Portfolio snapshots
// ─────────────────────────────────────────

async function createSnapshots(): Promise<number> {
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
  const users = await prisma.user.findMany({
    where: { isBlocked: false, wallets: { some: {} } },
    select: { id: true },
  });

  let created = 0;
  for (const u of users) {
    const latest = await prisma.portfolioSnapshot.findFirst({
      where: { userId: u.id },
      orderBy: { timestamp: 'desc' },
    });
    if (latest && latest.timestamp > oneHourAgo) continue;
    await savePortfolioSnapshot(u.id);
    created++;
  }
  return created;
}

/**
 * Determines whether a PRICE_TARGET trigger should fire.
 * Fires when price crosses the target (lastPrice was on opposite side).
 * Pure — no side effects, safe to unit-test without mocking.
 */
export function evaluatePriceTargetTrigger(
  trigger: Pick<TriggerWithUser, 'lastPrice' | 'targetPrice' | 'direction' | 'user'>,
  currentPrice: number,
): boolean {
  const { lastPrice, targetPrice, direction, user } = trigger;
  if (lastPrice === null || targetPrice === null) return false;
  if (!user.telegramChatId || user.isBlocked || user.telegramNotificationsEnabled === false) return false;

  if (direction === TriggerDirection.UP || direction === TriggerDirection.BOTH) {
    if (lastPrice < targetPrice && currentPrice >= targetPrice) return true;
  }
  if (direction === TriggerDirection.DOWN || direction === TriggerDirection.BOTH) {
    if (lastPrice > targetPrice && currentPrice <= targetPrice) return true;
  }
  return false;
}

// ─────────────────────────────────────────
// Step 5 — Price trigger evaluation
// ─────────────────────────────────────────

async function processPercentTrigger(
  trigger: TriggerWithUser,
  currentPrice: number,
  now: Date,
): Promise<'notified' | 'updated' | 'skipped' | 'error'> {
  const evaluation = evaluateTrigger(trigger, currentPrice, now);
  if (!evaluation.shouldUpdate) return 'skipped';

  if (evaluation.shouldNotify && trigger.user.telegramChatId) {
    try {
      await sendPriceAlert(trigger.user.telegramChatId, {
        tokenSymbol: trigger.tokenSymbol,
        tokenName: trigger.tokenName,
        deltaPercent: evaluation.delta,
        price: currentPrice,
        intervalMinutes: trigger.interval,
      });
      await prisma.notificationLog.create({
        data: {
          userId: trigger.userId,
          triggerId: trigger.id,
          tokenSymbol: trigger.tokenSymbol,
          message: `${evaluation.delta > 0 ? '+' : ''}${evaluation.delta.toFixed(2)}% за ${trigger.interval}хв ($${currentPrice})`,
          deltaPercent: evaluation.delta,
          price: currentPrice,
          status: 'sent',
        },
      });
    } catch (err) {
      await prisma.notificationLog.create({
        data: {
          userId: trigger.userId,
          triggerId: trigger.id,
          tokenSymbol: trigger.tokenSymbol,
          message: err instanceof TelegramError ? err.message : 'Помилка надсилання',
          deltaPercent: evaluation.delta,
          price: currentPrice,
          status: 'failed',
        },
      });
      await prisma.priceTrigger.update({
        where: { id: trigger.id },
        data: { lastPrice: currentPrice, lastCheckedAt: now },
      });
      return 'error';
    }
  }

  await prisma.priceTrigger.update({
    where: { id: trigger.id },
    data: { lastPrice: currentPrice, lastCheckedAt: now },
  });
  return evaluation.shouldNotify ? 'notified' : 'updated';
}

async function processPriceTargetTrigger(
  trigger: TriggerWithUser,
  currentPrice: number,
  now: Date,
): Promise<'notified' | 'updated' | 'skipped' | 'error'> {
  const shouldFire = evaluatePriceTargetTrigger(trigger, currentPrice);

  if (shouldFire && trigger.user.telegramChatId && trigger.targetPrice !== null) {
    const direction = trigger.direction === TriggerDirection.UP ? 'UP' : 'DOWN';
    try {
      await sendPriceTargetAlert(trigger.user.telegramChatId, {
        tokenSymbol: trigger.tokenSymbol,
        tokenName: trigger.tokenName,
        targetPrice: trigger.targetPrice,
        currentPrice,
        direction,
      });
      await Promise.all([
        prisma.notificationLog.create({
          data: {
            userId: trigger.userId,
            triggerId: trigger.id,
            tokenSymbol: trigger.tokenSymbol,
            message: `Ціль $${trigger.targetPrice} досягнута (${direction === 'UP' ? 'вище' : 'нижче'})`,
            deltaPercent: 0,
            price: currentPrice,
            status: 'sent',
          },
        }),
        // Deactivate after firing — price target is one-shot
        prisma.priceTrigger.update({
          where: { id: trigger.id },
          data: { lastPrice: currentPrice, lastCheckedAt: now, isActive: false },
        }),
      ]);
      return 'notified';
    } catch (err) {
      await prisma.notificationLog.create({
        data: {
          userId: trigger.userId,
          triggerId: trigger.id,
          tokenSymbol: trigger.tokenSymbol,
          message: err instanceof TelegramError ? err.message : 'Помилка надсилання',
          deltaPercent: 0,
          price: currentPrice,
          status: 'failed',
        },
      });
      return 'error';
    }
  }

  // Always update lastPrice so next run can detect the crossing
  await prisma.priceTrigger.update({
    where: { id: trigger.id },
    data: { lastPrice: currentPrice, lastCheckedAt: now },
  });
  return 'updated';
}

async function processTrigger(
  trigger: TriggerWithUser,
  prices: Map<string, SimplePriceItem>,
  now: Date,
): Promise<'notified' | 'updated' | 'skipped' | 'error'> {
  const currentPrice = prices.get(trigger.tokenId)?.price;
  if (typeof currentPrice !== 'number' || currentPrice <= 0) return 'skipped';

  if (trigger.triggerType === TriggerType.PRICE_TARGET) {
    return processPriceTargetTrigger(trigger, currentPrice, now);
  }
  return processPercentTrigger(trigger, currentPrice, now);
}

async function checkTriggers(
  prices: Map<string, SimplePriceItem>,
): Promise<{ checked: number; notified: number; errors: number }> {
  const triggers = await prisma.priceTrigger.findMany({
    where: { isActive: true },
    select: {
      id: true, userId: true, tokenId: true, tokenSymbol: true, tokenName: true,
      triggerType: true, threshold: true, targetPrice: true, direction: true,
      interval: true, lastPrice: true, lastCheckedAt: true,
      user: { select: { telegramChatId: true, isBlocked: true, telegramNotificationsEnabled: true } },
    },
  });

  const result = { checked: 0, notified: 0, errors: 0 };
  const now = new Date();

  for (const trigger of triggers) {
    result.checked++;
    const outcome = await processTrigger(trigger, prices, now);
    if (outcome === 'notified') result.notified++;
    if (outcome === 'error') result.errors++;
  }

  return result;
}

// ─────────────────────────────────────────
// Step 0 — Sync wallet balances (Helius/Ankr)
// ─────────────────────────────────────────

/**
 * Синхронізує баланси гаманців, які не оновлювались понад годину.
 * Обмежено кількістю та часовим бюджетом, щоб не перевищити maxDuration
 * serverless-функції та квоти зовнішніх API.
 */
async function syncDueWallets(startedAt: number): Promise<number> {
  const dueBefore = new Date(Date.now() - WALLET_SYNC_INTERVAL_MS);
  const waiting = walletSyncBackoff.waiting();
  const wallets = await prisma.wallet.findMany({
    where: {
      isActive: true,
      ...(waiting.length ? { id: { notIn: waiting } } : {}),
      user: { isBlocked: false },
      OR: [{ lastSyncAt: null }, { lastSyncAt: { lt: dueBefore } }],
    },
    orderBy: { lastSyncAt: { sort: 'asc', nulls: 'first' } },
    take: MAX_WALLETS_PER_RUN,
    select: { id: true },
  });

  let synced = 0;
  let cursor = 0;
  async function worker(): Promise<void> {
    while (cursor < wallets.length && Date.now() - startedAt < WALLET_SYNC_TIME_BUDGET_MS) {
      const wallet = wallets[cursor++];
      if (!wallet) return;
      try {
        await syncWallet(wallet.id);
        walletSyncBackoff.succeeded(wallet.id);
        synced++;
      } catch (err) {
        console.error(`[price-updater] wallet sync failed walletId=${wallet.id}`, err);
        noteWalletSyncError(err);
        walletSyncBackoff.failed(wallet.id);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(WALLET_SYNC_CONCURRENCY, wallets.length) }, worker));
  return synced;
}

// ─────────────────────────────────────────
// Pipeline orchestrator
// ─────────────────────────────────────────

export async function runPriceUpdater(): Promise<PriceUpdaterResult> {
  const startedAt = Date.now();
  const stepsMs = { walletSync: 0, prices: 0, recalculate: 0, snapshots: 0, holdings: 0 };
  const result: PriceUpdaterResult = {
    walletsSynced: 0,
    pricesUpdated: 0,
    pricesWritten: 0,
    balancesRecalculated: 0,
    snapshotsCreated: 0,
    holdingSnapshots: 0,
    errors: 0,
    durationMs: 0,
  };

  let prices = new Map<string, SimplePriceItem>();

  let stepStartedAt = Date.now();
  try {
    result.walletsSynced = await syncDueWallets(startedAt);
  } catch (err) {
    result.errors++;
    console.error('[price-updater] step 0 (wallet sync):', err);
  } finally {
    stepsMs.walletSync = Date.now() - stepStartedAt;
  }

  stepStartedAt = Date.now();
  try {
    const tokenIds = await collectTokenIds();
    if (tokenIds.length > 0) {
      const fetched = await fetchAndPersistPrices(tokenIds);
      prices = fetched.prices;
      result.pricesUpdated = prices.size;
      result.pricesWritten = fetched.written;
    }
  } catch (err) {
    result.errors++;
    console.error('[price-updater] step 1-2 (fetch prices):', err);
  } finally {
    stepsMs.prices = Date.now() - stepStartedAt;
  }

  stepStartedAt = Date.now();
  try {
    result.balancesRecalculated = await recalculateBalances();
  } catch (err) {
    result.errors++;
    console.error('[price-updater] step 3 (recalculate balances):', err);
  } finally {
    stepsMs.recalculate = Date.now() - stepStartedAt;
  }

  stepStartedAt = Date.now();
  try {
    result.snapshotsCreated = await createSnapshots();
  } catch (err) {
    result.errors++;
    console.error('[price-updater] step 4 (snapshots):', err);
  } finally {
    stepsMs.snapshots = Date.now() - stepStartedAt;
  }

  stepStartedAt = Date.now();
  try {
    const holdings = await recordHoldingSnapshots();
    result.holdingSnapshots = holdings.users;
  } catch (err) {
    result.errors++;
    console.error('[price-updater] step 5 (holding snapshots):', err);
  } finally {
    stepsMs.holdings = Date.now() - stepStartedAt;
  }

  // Перевірку цінових тригерів робить окремий легкий ендпоінт
  // /api/cron/check-triggers (runTriggerCheck) — щоб уникнути дублювання
  // сповіщень і зайвої роботи у важкому апдейті.

  result.durationMs = Date.now() - startedAt;
  console.info('[price-updater] completed', JSON.stringify({ ...result, stepsMs }));
  return result;
}

// ─────────────────────────────────────────
// Lightweight trigger-only check
// ─────────────────────────────────────────

export interface TriggerCheckResult {
  triggersChecked: number;
  notificationsSent: number;
  pricesFetched: number;
  errors: number;
  durationMs: number;
}

/** Лише tokenId активних тригерів — на порядок менше, ніж повний collectTokenIds. */
async function collectTriggerTokenIds(): Promise<string[]> {
  const triggers = await prisma.priceTrigger.findMany({
    where: { isActive: true },
    select: { tokenId: true },
    distinct: ['tokenId'],
  });
  const ids = new Set<string>();
  for (const t of triggers) if (t.tokenId) ids.add(t.tokenId);
  return Array.from(ids);
}

/**
 * Легка перевірка тригерів для частого виклику (окремий cron).
 * Тягне ціни ТІЛЬКИ для токенів активних тригерів і перевіряє їх —
 * без sync гаманців, перерахунку балансів, снапшотів і запису кешу цін.
 */
export async function runTriggerCheck(): Promise<TriggerCheckResult> {
  const startedAt = Date.now();
  const result: TriggerCheckResult = {
    triggersChecked: 0,
    notificationsSent: 0,
    pricesFetched: 0,
    errors: 0,
    durationMs: 0,
  };

  let prices = new Map<string, SimplePriceItem>();

  try {
    const tokenIds = await collectTriggerTokenIds();
    if (tokenIds.length > 0) {
      // Fail-fast: 2 спроби, таймаут 8с → найгірший випадок ~18с, щоб не впертись
      // у ліміт зовнішнього планувальника (cron-job.org ~30с). Якщо CoinGecko
      // рейт-лімітить — цей цикл пропускаємо, наступний (через 5 хв) спробує знову.
      prices = await fetchPricesByIds(tokenIds, { attempts: 2, timeoutMs: 8000 });
      result.pricesFetched = prices.size;
    }
  } catch (err) {
    result.errors++;
    console.error('[trigger-check] fetch prices:', err);
  }

  try {
    const triggerResult = await checkTriggers(prices);
    result.triggersChecked = triggerResult.checked;
    result.notificationsSent = triggerResult.notified;
    result.errors += triggerResult.errors;
  } catch (err) {
    result.errors++;
    console.error('[trigger-check] check triggers:', err);
  }

  result.durationMs = Date.now() - startedAt;
  return result;
}
