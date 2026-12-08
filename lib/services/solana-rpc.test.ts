import { describe, expect, it, vi } from "vitest";
import { fetchSolanaBalancesFromRpc } from "./solana-rpc";

const account = (mint: string, uiAmount: number) => ({
  account: { data: { parsed: { info: { mint, tokenAmount: { uiAmount, decimals: 6 } } } } },
});

describe("fetchSolanaBalancesFromRpc", () => {
  it("returns SOL and known mints with their stored names, skipping unknown ones", async () => {
    const fetchMock = vi.fn(async (_url: string, init: { body: string }) => {
      const { method, params } = JSON.parse(init.body) as { method: string; params: [string, { programId: string }] };
      if (method === "getBalance") return Response.json({ result: { value: 2_500_000_000 } });
      return Response.json({
        result: {
          value: params[1].programId.startsWith("Tokenkeg") ? [account("MINT_A", 5), account("MINT_B", 1)] : [account("MINT_A", 1)],
        },
      });
    });
    const tokens = await fetchSolanaBalancesFromRpc(
      "owner",
      new Map([["MINT_A", { symbol: "AAA", name: "A token", logoUrl: null }]]),
      fetchMock as never,
    );
    expect(tokens).toEqual([
      expect.objectContaining({ symbol: "SOL", balance: 2.5, isNative: true }),
      expect.objectContaining({ symbol: "AAA", address: "MINT_A", balance: 6 }),
    ]);
  });
});
