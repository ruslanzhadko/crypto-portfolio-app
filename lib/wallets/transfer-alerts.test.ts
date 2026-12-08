import { beforeEach, describe, expect, it, vi } from "vitest";
const send = vi.hoisted(() => vi.fn(async (_chatId: string, _text: string) => 1 as number | null));
vi.mock("@/lib/db/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/services/wallet-transactions", () => ({ getWalletTransactionsPayload: vi.fn() }));
vi.mock("@/lib/services/telegram", async (original) => ({
  ...(await original<typeof import("@/lib/services/telegram")>()),
  sendTelegramHtml: send,
}));
import { formatWalletTransfer, isTransfer, WalletTransferAlertService, type WalletTx } from "./transfer-alerts";

const START = Date.parse("2026-11-27T10:00:00Z");
const A = "0xaaaa000000000000000000000000000000000001";
const B = "0xbbbb000000000000000000000000000000000002";
const tx = (over: Partial<WalletTx> = {}): WalletTx => ({
  hash: `0x${"1".repeat(64)}`,
  chainName: "base",
  type: "receive",
  tokenSymbol: "USDC",
  value: 250,
  fromAddress: "0xcccc000000000000000000000000000000000003",
  toAddress: A,
  timestamp: new Date(START + 60_000).toISOString(),
  isSpam: false,
  ...over,
});
const wallet = () => ({
  id: "w1",
  address: A,
  network: "EVM" as const,
  label: "Main",
  chatId: "42",
  own: [
    { address: A, label: "Main" },
    { address: B, label: "Cold" },
  ],
  seen: null,
});

describe("WalletTransferAlertService", () => {
  beforeEach(() => send.mockClear());

  it("reports only transfers made after the start on the first read, then each new one once", async () => {
    const service = new WalletTransferAlertService(START, async () => []);
    const w = wallet();
    await service.compare(w, [
      tx({ hash: "0xold", timestamp: new Date(START - 1).toISOString() }),
      tx({ hash: "0xnew" }),
    ]);
    expect(send).toHaveBeenCalledTimes(1);
    await service.compare(w, [tx({ hash: "0xnew" }), tx({ hash: "0xnext", type: "send", toAddress: B })]);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1]![1]).toContain("на свой кошелёк «Cold»");
  });

  it("marks wallets with new transactions for a quick sync, alerts or not", async () => {
    const service = new WalletTransferAlertService(START, async () => []);
    const silent = { ...wallet(), id: "w2", chatId: null };
    await service.compare(silent, [tx({ hash: "0xswap", type: "swap" })]);
    await service.compare(wallet(), [tx({ hash: "0xspam", isSpam: true }), tx({ hash: "0xold", timestamp: new Date(START - 1).toISOString() })]);
    expect(send).not.toHaveBeenCalled();
    expect(service.takeActive()).toEqual(["w2"]);
    expect(service.takeActive()).toEqual([]);
  });

  it("skips spam, swaps and empty amounts", () => {
    expect(isTransfer(tx({ isSpam: true }))).toBe(false);
    expect(isTransfer(tx({ type: "swap" }))).toBe(false);
    expect(isTransfer(tx({ value: 0 }))).toBe(false);
    expect(isTransfer(tx())).toBe(true);
  });

  it("polls every wallet with the reader and survives a failed read", async () => {
    const read = vi.fn(async (w: { id: string }) => {
      if (w.id === "w1") throw new Error("down");
      return [tx({ hash: "0xb" })];
    });
    const service = new WalletTransferAlertService(START, read);
    (service as unknown as { wallets: unknown[] }).wallets = [wallet(), { ...wallet(), id: "w2" }];
    await service.poll();
    expect(read).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe("formatWalletTransfer", () => {
  it("shows amount, wallet, chain, counterparty and the explorer link", () => {
    const text = formatWalletTransfer(tx(), { label: "Main <1>", address: A }, []);
    expect(text).toContain("📥 <b>Получено: 250 USDC</b>");
    expect(text).toContain("Кошелёк «Main &lt;1&gt;» · Base");
    expect(text).toContain("⬅️ от 0xcccc…0003");
    expect(text).toContain('href="https://basescan.org/tx/0x');
  });
});
