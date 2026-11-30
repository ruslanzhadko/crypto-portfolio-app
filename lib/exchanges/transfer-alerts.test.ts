import { beforeEach, describe, expect, it, vi } from "vitest";
const send = vi.hoisted(() => vi.fn(async () => 7 as number | null));
const edit = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/lib/db/prisma", () => ({ prisma: {} }));
vi.mock("./worker", () => ({ connectionClient: vi.fn() }));
vi.mock("@/lib/services/telegram", async (original) => ({
  ...(await original<typeof import("@/lib/services/telegram")>()),
  sendTelegramHtml: send,
  editTelegramHtml: edit,
}));
import { TransferAlertService } from "./transfer-alerts";
import { formatTransferAlert } from "./transfer-alert-format";
import type { Transfer } from "./transfers";

const START = Date.parse("2026-11-27T10:00:00Z");
/** Reads happen right after the start: known transfers are not yet old enough to be forgotten. */
const NOW = START + 5 * 60_000;
const transfer = (over: Partial<Transfer> = {}): Transfer => ({
  direction: "deposit",
  asset: "USDT",
  network: "BSC",
  amount: "1000.00000000",
  fee: null,
  address: "0xdeposit",
  txHash: null,
  status: "pending",
  externalId: "1",
  occurredAt: new Date(START + 60_000),
  ...over,
});
const watched = () => ({
  row: { id: "c1", label: "Binance", exchange: "binance" } as never,
  chatId: "42",
  wallets: [{ address: "0xAbCdEf0000000000000000000000000000001234", label: "Main" }],
  nextAt: 0,
  seen: null,
});

describe("TransferAlertService.compare", () => {
  beforeEach(() => {
    send.mockClear();
    edit.mockClear();
  });

  it("skips transfers made before the worker started and sends those made after", async () => {
    const service = new TransferAlertService(START);
    const w = watched();
    await service.compare(w, [
      transfer({ externalId: "old", occurredAt: new Date(START - 60_000) }),
      transfer({ externalId: "new" }),
    ], NOW);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]).toEqual(["42", expect.stringContaining("Депозит: 1,000 USDT")]);
  });

  it("sends a new transfer once and edits the message when its status changes", async () => {
    const service = new TransferAlertService(START);
    const w = watched();
    await service.compare(w, [], NOW);
    await service.compare(w, [transfer()], NOW);
    await service.compare(w, [transfer()], NOW);
    expect(send).toHaveBeenCalledTimes(1);
    await service.compare(w, [transfer({ status: "completed" })], NOW);
    expect(edit).toHaveBeenCalledWith("42", 7, expect.stringContaining("✅ выполнен"));
  });

  it("does not report a failed transfer, nor known ones after an empty answer", async () => {
    const service = new TransferAlertService(START);
    const w = watched();
    await service.compare(w, [transfer({ externalId: "a", occurredAt: new Date(START - 1) })], NOW);
    await service.compare(w, [], NOW);
    await service.compare(w, [transfer({ externalId: "a", occurredAt: new Date(START - 1) })], NOW);
    await service.compare(w, [transfer({ externalId: "b", status: "failed" })], NOW);
    expect(send).not.toHaveBeenCalled();
  });
});

describe("formatTransferAlert", () => {
  it("names the user's own wallet on a withdrawal and links the transaction", () => {
    const text = formatTransferAlert(
      transfer({
        direction: "withdrawal",
        asset: "ETH",
        network: "ARBITRUM",
        amount: "0.5",
        fee: "0.0001",
        address: "0xabcdef0000000000000000000000000000001234",
        txHash: `0x${"a".repeat(64)}`,
        status: "completed",
      }),
      { label: "Bybit <main>", exchange: "bybit" },
      [{ address: "0xAbCdEf0000000000000000000000000000001234", label: "Main" }],
    );
    expect(text).toContain("📤 <b>Вывод: 0.5 ETH</b>");
    expect(text).toContain("Bybit &lt;main&gt;");
    expect(text).toContain("на свой кошелёк «Main»");
    expect(text).toContain("комиссия 0.0001 ETH");
    expect(text).toContain('href="https://arbiscan.io/tx/0x');
  });

  it("shows another address shortened", () => {
    const text = formatTransferAlert(
      transfer({ direction: "withdrawal", address: "TXyz1234567890abcdefghij" }),
      { label: "OKX", exchange: "okx" },
      [],
    );
    expect(text).toContain("➡️ на TXyz12…ghij");
  });
});
