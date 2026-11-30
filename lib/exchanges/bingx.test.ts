import { describe, expect, it, vi } from "vitest";
import { assertBingxReadOnly, BingxAdapter, bingxData } from "./bingx";
import { errorDiagnostics } from "./types";
import { bingx } from "ccxt";
const key = {
  enableReading: true,
  enableWithdrawals: false,
  enableSpotAndMarginTrading: false,
  enableFutures: false,
  enableInternalTransfer: false,
  permitsUniversalTransfer: false,
  enableVanillaOptions: false,
  ipRestrict: true,
};
const next = Date.now() + 3600000;
function fixture() {
  const data: Record<string, unknown> = {
    "account/apiPermissions": key,
    uid: { uid: "123456789012345678" },
    "account/balance": {
      balances: [
        { asset: "BTC", free: "0.1", locked: "0.02" },
        { asset: "USDT", free: "10", locked: "0" },
      ],
    },
    "ticker/price": [{ symbol: "BTC-USDT", price: "70000" }],
    "user/balance": [
      {
        asset: "USDT",
        balance: "100",
        equity: "110",
        unrealizedProfit: "10",
        availableMargin: "50",
      },
    ],
    "user/positions": [
      {
        positionId: "123456789012345678",
        symbol: "BTC-USDT",
        currency: "USDT",
        positionAmt: "0.01",
        positionSide: "SHORT",
        isolated: false,
        avgPrice: "70000",
        initialMargin: "70",
        liquidationPrice: "80000",
        leverage: "10",
        unrealizedProfit: "10",
      },
    ],
    "quote/premiumIndex": [
      {
        symbol: "BTC-USDT",
        markPrice: "69000",
        lastFundingRate: "-0.0001",
        nextFundingTime: next,
      },
    ],
  };
  const request = vi.fn(async (path: string) => ({
    code: 0,
    data: data[path],
  }));
  const adapter = new BingxAdapter(
    request,
    async () => new Map([["USDT", "0.99"]]),
  );
  return { data, request, adapter };
}
describe("BingX spot and perpetuals", () => {
  it("uses documented CCXT signing routes with GET and never sends passphrases", () => {
    const client = new bingx({
      apiKey: "fixture-key",
      secret: "fixture-secret",
    });
    for (const [path, api, suffix] of [
      [
        "account/apiPermissions",
        ["account", "v1", "private"],
        "/openApi/v1/account/apiPermissions",
      ],
      ["uid", ["account", "v1", "private"], "/openApi/account/v1/uid"],
      [
        "user/balance",
        ["swap", "v3", "private"],
        "/openApi/swap/v3/user/balance",
      ],
    ] as const) {
      // CCXT types `api` as a string, but its BingX signer receives the path segments.
      const signed = client.sign(
        path,
        [...api] as unknown as string,
        "GET",
        {},
      );
      expect(signed.url).toContain(suffix + "?");
      expect(signed.url).toContain("signature=");
      expect(signed.headers?.["X-BX-APIKEY"]).toBe("fixture-key");
      expect(signed.method).toBe("GET");
      expect(signed.body).toBeUndefined();
    }
  });
  it("checks read-only permissions and binds to an exact UID", async () => {
    const { adapter } = fixture();
    expect(await adapter.verify()).toEqual({
      externalAccountId: "123456789012345678",
    });
    for (const changed of [
      { enableFutures: true },
      { enableWithdrawals: true },
      { enableInternalTransfer: true },
      { ipRestrict: false },
    ]) {
      const f = fixture();
      f.data["account/apiPermissions"] = { ...key, ...changed };
      await expect(f.adapter.verify()).rejects.toBeTruthy();
    }
  });
  it("values separate pools exactly once and normalizes short position size and next funding", async () => {
    const { adapter } = fixture();
    await adapter.verify();
    const result = await adapter.fetch(true);
    expect(result.failedAccounts).toEqual([]);
    expect(result.accounts.map((a) => a.equityUsd)).toEqual([
      "8325.9",
      "108.9",
    ]);
    expect(result.accounts[1]!.balances[0]!.usdValue).toBe("99");
    expect(result.accounts[1]!.positions![0]).toMatchObject({
      side: "short",
      baseSize: "0.01",
      contractSize: "1",
      notionalUsd: "683.1",
      markPrice: "69000",
      liquidationPrice: "80000",
      unrealizedPnlUsd: "9.9",
      funding: {
        amount: null,
        tradingFees: null,
        nextRate: "-0.0001",
        nextTime: next,
      },
    });
  });
  it("preserves successful spot when futures fail and does not declare positions empty", async () => {
    const f = fixture();
    await f.adapter.verify();
    delete f.data["user/positions"];
    const result = await f.adapter.fetch(true);
    expect(result.accounts.map((a) => a.kind)).toEqual(["spot"]);
    expect(result.failedAccounts).toEqual([
      {
        accountKey: "futures:usdt",
        kind: "futures",
        errorCode: "INVALID_RESPONSE",
      },
    ]);
  });
  it("keeps futures when spot fails and skips spot on frequent position refresh", async () => {
    const f = fixture();
    await f.adapter.verify();
    delete f.data["account/balance"];
    expect((await f.adapter.fetch(true)).accounts.map((a) => a.kind)).toEqual([
      "futures",
    ]);
    f.request.mockClear();
    await f.adapter.fetch(false);
    expect(f.request.mock.calls.map((call) => call[0])).not.toContain(
      "account/balance",
    );
  });
  it("marks unknown spot prices as incomplete and rejects inverse positions", async () => {
    const f = fixture();
    await f.adapter.verify();
    f.data["account/balance"] = {
      balances: [{ asset: "UNKNOWN", free: "1", locked: "0" }],
    };
    expect((await f.adapter.fetch(true)).accounts[0]).toMatchObject({
      complete: false,
      errorCode: "UNPRICED_ASSETS",
    });
    f.data["user/positions"] = [{ positionAmt: "1", symbol: "BTC-USD" }];
    expect((await f.adapter.fetch(false)).failedAccounts[0]?.errorCode).toBe(
      "UNSUPPORTED_ACCOUNT",
    );
  });
  it("maps API errors without exposing provider messages", () => {
    for (const [code, expected] of [
      [100419, "IP_RESTRICTED"],
      [100410, "RATE_LIMIT"],
      [100413, "INVALID_KEY"],
      [100500, "UNAVAILABLE"],
    ]) {
      try {
        bingxData({ code, msg: "secret" });
      } catch (error) {
        expect(error).toMatchObject({ code: expected, message: expected });
      }
    }
  });
});

describe("BingX key permissions as keys report them", () => {
  const real = {
    apiKey: "masked",
    permissions: [2],
    ipAddresses: ["203.0.113.10"],
    note: "Algo",
  };
  it("accepts a read-only key with an IP whitelist", () => {
    expect(() => assertBingxReadOnly(real)).not.toThrow();
    expect(() =>
      assertBingxReadOnly({ ...real, permissions: ["2"] }),
    ).not.toThrow();
  });
  it("rejects trading, transfer or withdrawal rights, a missing read right and no whitelist", () => {
    for (const permissions of [[2, 1], [2, 3], [2, 4], [2, 5], [2, 7], [1], []])
      expect(() => assertBingxReadOnly({ ...real, permissions })).toThrow(
        "UNSAFE_KEY",
      );
    expect(() => assertBingxReadOnly({ ...real, ipAddresses: [] })).toThrow(
      "IP_RESTRICTED",
    );
    expect(() =>
      assertBingxReadOnly({ ...real, ipAddresses: undefined }),
    ).toThrow("IP_RESTRICTED");
  });
  it("verifies an adapter whose key answers in this format", async () => {
    const request = vi.fn(async (path: string) =>
      path === "account/apiPermissions"
        ? real
        : { code: 0, data: { uid: "123456789" } },
    );
    const adapter = new BingxAdapter(request, async () => new Map());
    expect(await adapter.verify()).toEqual({ externalAccountId: "123456789" });
  });
});

describe("errorDiagnostics", () => {
  it("keeps the class and numeric code but never the provider message", () => {
    const error = new Error(
      'bingx {"code":100421,"msg":"timestamp https://signed?url"}',
    );
    error.name = "InvalidNonce";
    expect(errorDiagnostics(error)).toBe("InvalidNonce code 100421");
    expect(errorDiagnostics(new TypeError("fetch failed https://x"))).toBe(
      "TypeError",
    );
    let thrown: unknown;
    try {
      bingxData({ msg: "secret text", data: {} }, "uid");
    } catch (e) {
      thrown = e;
    }
    expect(errorDiagnostics(thrown)).toBe(
      "ExchangeError [uid code undefined fields msg,data]",
    );
  });
});

describe("BingX UID", () => {
  it("accepts the UID as a JSON number", async () => {
    const request = vi.fn(async (path: string) =>
      path === "account/apiPermissions"
        ? { apiKey: "masked", permissions: [2], ipAddresses: ["203.0.113.10"] }
        : { code: 0, data: { uid: 1234567890 } },
    );
    const adapter = new BingxAdapter(request, async () => new Map());
    expect(await adapter.verify()).toEqual({ externalAccountId: "1234567890" });
  });
});

describe("BingX perpetual margin assets", () => {
  it("values USDC margin and positions, skips empty wallets and never fails on them", async () => {
    const f = fixture();
    f.data["user/balance"] = [
      {
        asset: "USDT",
        balance: "100",
        equity: "110",
        unrealizedProfit: "10",
        availableMargin: "50",
      },
      {
        asset: "USDC",
        balance: "20",
        equity: "20",
        unrealizedProfit: "0",
        availableMargin: "20",
      },
      {
        asset: "VST",
        balance: "0",
        equity: "0",
        unrealizedProfit: "0",
        availableMargin: "0",
      },
    ];
    f.data["user/positions"] = [
      {
        positionId: "1",
        symbol: "ETH-USDC",
        currency: "USDC",
        positionAmt: "1",
        positionSide: "LONG",
        isolated: true,
        avgPrice: "3000",
        unrealizedProfit: "5",
        leverage: "2",
      },
    ];
    const adapter = new BingxAdapter(
      f.request,
      async () =>
        new Map([
          ["USDT", "1"],
          ["USDC", "1"],
        ]),
    );
    await adapter.verify();
    const result = await adapter.fetch(false);
    expect(result.failedAccounts).toEqual([]);
    const futures = result.accounts[0]!;
    expect(futures.balances.map((b) => b.symbol)).toEqual(["USDT", "USDC"]);
    expect(futures.equityUsd).toBe("130");
    expect(futures.complete).toBe(true);
    expect(futures.positions?.[0]).toMatchObject({
      base: "ETH",
      settle: "USDC",
      unrealizedPnlUsd: "5",
    });
  });

  it("marks a funded unknown asset incomplete and keeps totals unknown without rates", async () => {
    const f = fixture();
    f.data["user/balance"] = [
      {
        asset: "USDT",
        balance: "1",
        equity: "1",
        unrealizedProfit: "0",
        availableMargin: "1",
      },
      {
        asset: "XYZ",
        balance: "5",
        equity: "5",
        unrealizedProfit: "0",
        availableMargin: "5",
      },
    ];
    f.data["user/positions"] = [];
    const priced = new BingxAdapter(
      f.request,
      async () => new Map([["USDT", "1"]]),
    );
    await priced.verify();
    const account = (await priced.fetch(false)).accounts[0]!;
    expect(account).toMatchObject({
      complete: false,
      errorCode: "UNPRICED_ASSETS",
      equityUsd: "1",
    });
    const unpriced = new BingxAdapter(f.request, async () => new Map());
    await unpriced.verify();
    expect((await unpriced.fetch(false)).accounts[0]!.equityUsd).toBeNull();
  });
});

describe("BingX closed trades of a known coin", () => {
  it("reads the coin's orders even when the ledger has no realized PnL for it", async () => {
    const o = (id: string, side: string, qty: string, price: string, at: number, profit = "0") => ({
      orderId: id,
      symbol: "VANA-USDT",
      side,
      positionSide: "LONG",
      executedQty: qty,
      avgPrice: price,
      profit,
      commission: "-0.5",
      status: "FILLED",
      updateTime: at,
    });
    const request = vi.fn(async (path: string) => ({
      code: 0,
      data:
        path === "user/income"
          ? []
          : path === "trade/positionHistory"
            ? { positionHistory: [] }
            : { orders: [o("1", "BUY", "2000", "0.6689", 1000), o("2", "SELL", "2000", "0.6564", 2000, "-25")] },
    }));
    const adapter = new BingxAdapter(request, async () => new Map());
    const trades = await adapter.closedTrades(0, 10_000, ["VANA-USDT"]);
    expect(request.mock.calls.some(([path]) => path === "user/income")).toBe(false);
    expect(trades).toEqual([
      expect.objectContaining({ base: "VANA", side: "long", entryPrice: "0.6689", closedAt: 2000, pnl: "-26" }),
    ]);
  });
});
