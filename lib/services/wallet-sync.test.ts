import { beforeEach, describe, expect, it, vi } from "vitest";
import { syncWallet } from "./wallet-sync";
import { syncWalletExchanges } from "@/lib/exchanges/wallet-discovery";

const mocks = vi.hoisted(() => ({
  migration: vi.fn().mockResolvedValue(null),
  ankr: vi.fn(),
  robinhood: vi.fn(),
  hyperevm: vi.fn(),
  hypercore: vi.fn(),
  deleteMany: vi.fn(),
  createMany: vi.fn(),
  findPrices: vi.fn(),
  count: vi.fn(),
  contractIds: vi.fn(),
  fetchPrices: vi.fn(),
  moralis: vi.fn(),
  moralisConfigured: vi.fn(() => false),
}));
vi.mock("./moralis", () => ({
  fetchEvmBalancesFromMoralis: mocks.moralis,
  moralisConfigured: mocks.moralisConfigured,
}));
vi.mock("@/lib/wallets/sync-errors", () => ({ walletSyncErrorReason: () => "reason" }));
vi.mock("./ankr", () => ({ fetchEVMBalancesFromAnkr: mocks.ankr }));
vi.mock("./robinhood", () => ({ fetchRobinhoodBalances: mocks.robinhood }));
vi.mock("./hyperliquid", () => ({
  fetchHyperEvmBalances: mocks.hyperevm,
  fetchHyperCoreBalances: mocks.hypercore,
}));
vi.mock("./coingecko", () => ({
  fetchCoinGeckoContractIds: mocks.contractIds,
  fetchPricesByIds: vi.fn(async () => new Map()),
  searchCoins: vi.fn(),
}));
vi.mock("./price-feed", () => ({ fetchPrices: mocks.fetchPrices }));
vi.mock("@/lib/exchanges/wallet-discovery", () => ({
  syncWalletExchanges: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/db/prisma", () => {
  const db = {
    exchangeConnection: { findFirst: mocks.migration },
    $queryRaw: vi.fn(),
    wallet: {
      findUnique: vi
        .fn()
        .mockResolvedValue({ id: "wallet", address: "0x123", network: "EVM" }),
      update: vi.fn(),
    },
    tokenBalance: {
      findMany: vi.fn().mockResolvedValue([]),
      count: mocks.count,
      deleteMany: mocks.deleteMany,
      createMany: mocks.createMany,
    },
    tokenPrice: { findMany: mocks.findPrices, updateMany: vi.fn() },
  };
  return {
    prisma: { ...db, $transaction: (fn: (tx: typeof db) => unknown) => fn(db) },
  };
});
const native = {
  symbol: "ETH",
  name: "Ethereum",
  address: "",
  decimals: 18,
  balance: 1,
  usdValue: 2000,
  priceUsd: 2000,
  priceChange24h: 1,
  logoUrl: "/eth.png",
  isNative: true,
  chainName: "ethereum",
  isSpam: false,
};
beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  vi.mocked(syncWalletExchanges).mockResolvedValue(undefined);
  mocks.migration.mockResolvedValue(null);
  mocks.ankr.mockResolvedValue([native]);
  mocks.robinhood.mockResolvedValue([{ ...native, chainName: "robinhood" }]);
  mocks.hyperevm.mockResolvedValue([]);
  mocks.hypercore.mockResolvedValue([]);
  mocks.findPrices.mockResolvedValue([]);
  mocks.count.mockResolvedValue(0);
  mocks.contractIds.mockResolvedValue(new Map());
  mocks.fetchPrices.mockResolvedValue(new Map());
});
describe("exchange discovery during wallet sync", () => {
  it("checks existing wallets and keeps saved balances if Aster cannot be read", async () => {
    vi.mocked(syncWalletExchanges).mockRejectedValueOnce(
      new Error("private account"),
    );
    const result = await syncWallet("wallet");
    expect(syncWalletExchanges).toHaveBeenCalledWith("wallet");
    expect(result.totalUsd).toBeGreaterThan(0);
    expect(mocks.createMany).toHaveBeenCalled();
  });
});
describe("contract market identity", () => {
  it("stores CoinGecko ID only from the exact chain and contract", async () => {
    const contract = {
      ...native,
      symbol: "USDT",
      name: "Tether USD",
      address: "0xabc",
      isNative: false,
      chainName: "bsc",
    };
    mocks.ankr.mockResolvedValue([contract]);
    mocks.robinhood.mockResolvedValue([]);
    mocks.contractIds.mockResolvedValue(new Map([["bsc:0xabc", "tether"]]));
    await syncWallet("wallet");
    expect(mocks.createMany.mock.calls[0]?.[0].data[0].coingeckoId).toBe(
      "tether",
    );
  });
});
describe("Robinhood wallet synchronization", () => {
  it("keeps ODYSSEUS visible when its exact Robinhood contract has a price", async () => {
    mocks.ankr.mockResolvedValue([]);
    mocks.robinhood.mockResolvedValue([
      {
        ...native,
        symbol: "ODYSSEUS",
        name: "KEKIUS ODYSSEUS",
        address: "0x296293317f67da4f333968bb86928681e26b77fa",
        chainName: "robinhood",
        isNative: false,
        balance: 1_024_024.08,
        priceUsd: 0,
        usdValue: 0,
      },
    ]);
    mocks.fetchPrices.mockResolvedValue(
      new Map([
        [
          "robinhood::0x296293317f67da4f333968bb86928681e26b77fa::odysseus",
          { price: 0.00003481, change24h: 2.37, source: "dexscreener" },
        ],
      ]),
    );
    const result = await syncWallet("wallet");
    expect(result.spamFiltered).toBe(0);
    const saved = mocks.createMany.mock.calls[0]?.[0].data[0];
    expect(saved.isSpam).toBe(false);
    expect(saved.priceUsd).toBe(0.00003481);
    expect(saved.usdValue).toBeCloseTo(35.646, 2);
  });
  it("moves unpriced non-native tokens into Spam", async () => {
    mocks.ankr.mockResolvedValue([]);
    mocks.robinhood.mockResolvedValue([
      {
        ...native,
        symbol: "UNKNOWN",
        address: "0xabc",
        chainName: "robinhood",
        isNative: false,
        balance: 1000,
        priceUsd: 0,
        usdValue: 0,
      },
    ]);
    const result = await syncWallet("wallet");
    expect(result.spamFiltered).toBe(1);
    expect(mocks.createMany.mock.calls[0]?.[0].data[0].isSpam).toBe(true);
  });
  it("still classifies a priced dust ERC-20 as spam", async () => {
    mocks.ankr.mockResolvedValue([]);
    mocks.robinhood.mockResolvedValue([
      {
        ...native,
        symbol: "DUST",
        address: "0xabc",
        chainName: "robinhood",
        isNative: false,
        balance: 1,
        priceUsd: 0.01,
        usdValue: 0.01,
      },
    ]);
    const result = await syncWallet("wallet");
    expect(result.spamFiltered).toBe(1);
    expect(mocks.createMany.mock.calls[0]?.[0].data[0].isSpam).toBe(true);
  });
  it("keeps dust of a CoinGecko-listed contract out of Spam", async () => {
    const usdc = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48";
    mocks.ankr.mockResolvedValue([
      {
        ...native,
        symbol: "USDC",
        name: "USD Coin",
        address: usdc,
        isNative: false,
        balance: 0.02,
        priceUsd: 1,
        usdValue: 0.02,
      },
    ]);
    mocks.robinhood.mockResolvedValue([]);
    mocks.contractIds.mockResolvedValue(new Map([[`ethereum:${usdc}`, "usd-coin"]]));
    const result = await syncWallet("wallet");
    expect(result.spamFiltered).toBe(0);
    expect(mocks.createMany.mock.calls[0]?.[0].data[0].isSpam).toBe(false);
  });
  it("persists Robinhood together with Ankr chains for the same wallet", async () => {
    const result = await syncWallet("wallet");
    expect(result.tokensSynced).toBe(2);
    expect(result.unavailableChains).toEqual([]);
    expect(
      mocks.createMany.mock.calls[0]?.[0].data.map(
        (t: { chainName: string }) => t.chainName,
      ),
    ).toEqual(["ethereum", "robinhood"]);
  });
  it("preserves stored Robinhood balances on upstream failure and reports partial sync", async () => {
    mocks.robinhood.mockRejectedValue(new Error("403"));
    const result = await syncWallet("wallet");
    expect(mocks.deleteMany).toHaveBeenCalledWith({
      where: { walletId: "wallet", chainName: { notIn: ["robinhood"] } },
    });
    expect(result.unavailableChains).toEqual(["robinhood"]);
  });
  it("clears Robinhood balances after a successful empty response", async () => {
    mocks.ankr.mockResolvedValue([]);
    mocks.robinhood.mockResolvedValue([]);
    mocks.count.mockResolvedValue(1);
    await syncWallet("wallet");
    expect(mocks.deleteMany).toHaveBeenCalledWith({
      where: { walletId: "wallet" },
    });
  });
  it("preserves failed Robinhood data while clearing successfully empty Ankr chains", async () => {
    mocks.ankr.mockResolvedValue([]);
    mocks.robinhood.mockRejectedValue(new Error("unavailable"));
    await syncWallet("wallet");
    expect(mocks.deleteMany).toHaveBeenCalledWith({
      where: { walletId: "wallet", chainName: { notIn: ["robinhood"] } },
    });
  });
  it("preserves HyperCore balances when its API fails", async () => {
    mocks.hypercore.mockRejectedValue(new Error("timeout"));
    const result = await syncWallet("wallet");
    expect(result.unavailableChains).toEqual(["hypercore", "hypercore-perps"]);
    expect(mocks.deleteMany).toHaveBeenCalledWith({
      where: {
        walletId: "wallet",
        chainName: { notIn: ["hypercore", "hypercore-perps"] },
      },
    });
  });
  it("preserves HyperEVM balances when its indexed API is unavailable", async () => {
    mocks.hyperevm.mockRejectedValue(
      new Error("ETHERSCAN_API_KEY is not configured"),
    );
    const result = await syncWallet("wallet");
    expect(result.unavailableChains).toEqual(["hyperevm"]);
    expect(mocks.deleteMany).toHaveBeenCalledWith({
      where: {
        walletId: "wallet",
        chainName: { notIn: ["hyperevm"] },
      },
    });
  });
});

it("does not report exchange-managed HyperCore as unavailable while preserving its records", async () => {
  vi.stubEnv("EXCHANGES_ENABLED", "true");
  mocks.migration.mockResolvedValue({ id: "connection" });
  const result = await syncWallet("wallet");
  expect(mocks.hypercore).not.toHaveBeenCalled();
  expect(result.unavailableChains).toEqual([]);
  expect(mocks.deleteMany).toHaveBeenCalledWith({
    where: {
      walletId: "wallet",
      chainName: { notIn: ["hypercore", "hypercore-perps"] },
    },
  });
  vi.unstubAllEnvs();
});

describe("one sync per wallet", () => {
  it("shares a running sync between callers", async () => {
    const [a, b] = await Promise.all([syncWallet("wallet"), syncWallet("wallet")]);
    expect(a).toBe(b);
    expect(mocks.ankr).toHaveBeenCalledTimes(1);
  });

  it("returns the stored balances without a provider call when the wallet was just synced", async () => {
    const { prisma } = await import("@/lib/db/prisma");
    const lastSyncAt = new Date(Date.now() - 20_000);
    vi.mocked(prisma.wallet.findUnique).mockResolvedValueOnce({
      id: "wallet", address: "0x123", network: "EVM", userId: "u", lastSyncAt,
    } as never);
    vi.mocked(prisma.tokenBalance.findMany).mockResolvedValueOnce([
      { usdValue: 10, isSpam: false },
      { usdValue: 0, isSpam: true },
    ] as never);
    const result = await syncWallet("wallet", { freshForMs: 60_000 });
    expect(result).toMatchObject({ skipped: true, tokensSynced: 2, spamFiltered: 1, totalUsd: 10, syncedAt: lastSyncAt });
    expect(mocks.ankr).not.toHaveBeenCalled();
  });
});

describe("provider fallbacks and vanished tokens", () => {
  it("reads EVM balances from Moralis when Ankr fails and keeps X Layer", async () => {
    mocks.ankr.mockRejectedValue(new Error("ankr down"));
    mocks.moralisConfigured.mockReturnValue(true);
    mocks.moralis.mockResolvedValue({ tokens: [native], unavailable: ["xlayer"] });
    const result = await syncWallet("wallet");
    expect(mocks.moralis).toHaveBeenCalledWith("0x123");
    expect(result.unavailableChains).toContain("xlayer");
    expect(mocks.deleteMany.mock.calls[0]![0].where.chainName.notIn).toContain("xlayer");
    mocks.moralisConfigured.mockReturnValue(false);
  });

  it("reports the Ankr error when there is no fallback", async () => {
    mocks.ankr.mockRejectedValue(new Error("ankr down"));
    await expect(syncWallet("wallet")).rejects.toThrow("ankr down");
  });

  it("asks again when a held token is missing and keeps the fuller answer", async () => {
    const { prisma } = await import("@/lib/db/prisma");
    const usdc = { ...native, symbol: "USDC", name: "USD Coin", address: "0xusdc", isNative: false, chainName: "base" };
    // stableRead's query of held tokens, then the usual reads return nothing.
    vi.mocked(prisma.tokenBalance.findMany).mockResolvedValueOnce([
      { chainName: "base", tokenAddress: "0xusdc", tokenSymbol: "USDC" },
    ] as never);
    mocks.ankr.mockResolvedValueOnce([native]).mockResolvedValueOnce([native, usdc]);
    vi.useFakeTimers();
    try {
      const sync = syncWallet("wallet");
      await vi.runAllTimersAsync();
      await sync;
    } finally {
      vi.useRealTimers();
    }
    expect(mocks.ankr).toHaveBeenCalledTimes(2);
    expect(mocks.createMany.mock.calls[0]![0].data.map((t: { tokenSymbol: string }) => t.tokenSymbol)).toContain("USDC");
  });
});
