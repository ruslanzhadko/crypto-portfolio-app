import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchEvmBalancesFromMoralis, normalizeMoralisToken } from "./moralis";

afterEach(() => vi.unstubAllEnvs());

describe("normalizeMoralisToken", () => {
  it("shapes tokens like Ankr: canonical native coin, lower-case contract", () => {
    expect(
      normalizeMoralisToken({ native_token: true, symbol: "ETH", name: "Ether", balance_formatted: "0.5", usd_price: 2000, usd_value: 1000 }, "base"),
    ).toMatchObject({ symbol: "ETH", name: "Base", address: "", isNative: true, usdValue: 1000, priceUsd: 2000 });
    expect(
      normalizeMoralisToken({ token_address: "0xABC", symbol: "USDC", balance_formatted: "10", usd_price: 1, possible_spam: false, decimals: "6" }, "bsc"),
    ).toMatchObject({ address: "0xabc", decimals: 6, usdValue: 10, isSpam: false });
    expect(normalizeMoralisToken({ symbol: "X", balance_formatted: "0" }, "bsc")).toBeNull();
  });
});

describe("fetchEvmBalancesFromMoralis", () => {
  it("lists failed chains and X Layer as unavailable", async () => {
    vi.stubEnv("MORALIS_API_KEY", "k");
    const fetchMock = vi.fn(async (url: URL) =>
      url.searchParams.get("chain") === "0x38"
        ? new Response("", { status: 400 })
        : Response.json({ result: [{ native_token: true, balance_formatted: "1", usd_price: 1 }] }),
    );
    const { tokens, unavailable } = await fetchEvmBalancesFromMoralis("0x1", fetchMock as never);
    expect(unavailable).toEqual(["xlayer", "bsc"]);
    expect(tokens).toHaveLength(6);
  });

  it("fails without a key", async () => {
    vi.stubEnv("MORALIS_API_KEY", "");
    await expect(fetchEvmBalancesFromMoralis("0x1")).rejects.toMatchObject({ name: "MoralisApiError" });
  });
});
