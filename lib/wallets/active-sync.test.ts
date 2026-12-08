import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/db/prisma", () => ({
  prisma: { wallet: { findUnique: vi.fn(async ({ where }: { where: { id: string } }) => ({ userId: `u-${where.id}` })) } },
}));
vi.mock("@/lib/services/wallet-sync", () => ({ syncWallet: vi.fn() }));
vi.mock("@/lib/services/portfolio", () => ({ savePortfolioSnapshot: vi.fn() }));
import { ACTIVE_FRESH_MS, syncActiveWallets } from "./active-sync";

describe("syncActiveWallets", () => {
  it("syncs each wallet unless just synced, reports errors and snapshots the owners", async () => {
    const sync = vi.fn(async (id: string) => {
      if (id === "bad") throw new Error("down");
      return { walletId: id, skipped: id === "fresh", tokensSynced: 0, transactionsSynced: 0, spamFiltered: 0, totalUsd: 0, syncedAt: new Date() };
    });
    const snapshot = vi.fn(async () => {});
    const onError = vi.fn();
    await expect(syncActiveWallets(["a", "fresh", "bad"], onError, sync, snapshot)).resolves.toBe(1);
    expect(sync).toHaveBeenCalledWith("a", { freshForMs: ACTIVE_FRESH_MS });
    expect(onError).toHaveBeenCalledTimes(1);
    expect(snapshot).toHaveBeenCalledTimes(1);
    expect(snapshot).toHaveBeenCalledWith("u-a");
  });
});
