import { beforeEach, describe, expect, it, vi } from "vitest";
const send = vi.hoisted(() => vi.fn(async (_chatId: string, _text: string) => 1 as number | null));
const fetchMock = vi.hoisted(() => vi.fn());
const db = vi.hoisted(() => {
  const leases = new Map<string, string>();
  return {
    leases,
    prisma: {
      exchangeWorkerLease: {
        findUnique: vi.fn(async ({ where }: { where: { name: string } }) =>
          leases.has(where.name) ? { owner: leases.get(where.name) } : null,
        ),
        upsert: vi.fn(async ({ create }: { create: { name: string; owner: string } }) => {
          leases.set(create.name, create.owner);
        }),
      },
      balanceReport: { findMany: vi.fn(async () => [{ id: "r", userId: "u", chatId: "-1001", intervalMinutes: 5 }]) },
      portfolioCapitalSnapshot: {
        findFirst: vi.fn(async () => ({ totalUsd: { toFixed: () => "150" }, bucket: new Date(Date.parse("2026-11-27T21:55:00Z") - 86_400_000) })),
      },
    },
  };
});
vi.mock("@/lib/db/prisma", () => ({ prisma: db.prisma }));
vi.mock("./portfolio", () => ({
  getCapitalOverview: vi.fn(async () => ({ walletsUsd: "100", accounts: [] })),
}));
vi.mock("./worker", () => ({
  connectionClient: vi.fn(async () => ({ touched: 0, adapter: { fetch: fetchMock } })),
}));
const charts = vi.hoisted(() => ({
  sendPeriodCharts: vi.fn(async () => 1),
  loadDay: vi.fn(async () => null),
  saveDay: vi.fn(async () => {}),
}));
vi.mock("./balance-charts", async (original) => ({
  ...(await original<typeof import("./balance-charts")>()),
  ...charts,
}));
vi.mock("@/lib/services/telegram", async (original) => ({
  ...(await original<typeof import("@/lib/services/telegram")>()),
  sendTelegramHtml: send,
}));
import { ExchangeError, type SyncResult } from "./types";
import { BalanceReportService, formatBalanceReport, liveEquity } from "./balance-report";
import { getCapitalOverview } from "./portfolio";

const account = (equityUsd: string | null, kind: "spot" | "futures" = "futures", errorCode = null as never) => ({
  accountKey: kind,
  kind,
  mode: "",
  equityUsd,
  availableUsd: null,
  unrealizedPnlUsd: null,
  complete: true,
  errorCode,
  balances: [],
});
const result = (...accounts: ReturnType<typeof account>[]): SyncResult => ({ accounts, failedAccounts: [] });
const row = (id: string, exchange = "bybit") => ({ id, exchange, hyperCoreMigratedAt: null }) as never;

describe("liveEquity", () => {
  it("sums the accounts and gives up when one is unknown", () => {
    expect(liveEquity(row("a"), result(account("10.5"), account("4.5", "spot")))).toBe("15");
    expect(liveEquity(row("a"), result(account("10"), account(null)))).toBeNull();
    expect(liveEquity(row("a"), { ...result(account("10")), failedAccounts: [{ accountKey: "x", kind: "spot", errorCode: "UNAVAILABLE" }] })).toBeNull();
  });
  it("counts nothing for a Hyperliquid account the wallet still covers", () => {
    expect(liveEquity(row("h", "hyperliquid"), result(account("99")))).toBe("0");
  });
});

describe("formatBalanceReport", () => {
  it("shows the total and the change since the last message", () => {
    expect(formatBalanceReport("12345.678", null)).toBe("<b>$12,345.68</b>");
    expect(formatBalanceReport("990", "1000")).toBe("<b>$990.00</b>\n📉 −$10.00 (−1.00%)");
  });
  it("shows the change over the day at midnight", () => {
    expect(formatBalanceReport("1100", "1090", "1000")).toBe("<b>$1,100.00</b>\nЗа сутки: 📈 +$100.00 (+10.00%)");
  });
});

describe("BalanceReportService", () => {
  beforeEach(() => {
    send.mockClear();
    fetchMock.mockReset();
    for (const mock of Object.values(charts)) mock.mockClear();
  });
  const report = () => ({
    id: "r",
    userId: "u",
    chatId: "-1001",
    intervalMs: 120_000,
    nextAt: 0,
    walletsUsd: "100",
    stored: new Map([
      ["a", "50"],
      ["b", "30"],
    ]),
    live: [row("a"), row("b")],
    lastTotal: null as string | null,
    lastAt: null as number | null,
    day: "2026-11-28",
    dayBase: null as string | null,
    points: [] as { t: number; v: number; ok: boolean }[],
    pointsDay: "1970-01-01",
    saved: 0,
  });

  it("adds live exchange equity to the wallets and keeps the stored value where a read fails", async () => {
    fetchMock.mockResolvedValueOnce(result(account("70"))).mockRejectedValueOnce(new ExchangeError("RATE_LIMIT"));
    const service = new BalanceReportService();
    const r = report();
    await service.send(r, 1000);
    expect(send).toHaveBeenCalledWith("-1001", expect.stringContaining("$200.00"));
    expect(r.lastTotal).toBe("200");
    expect(r.nextAt).toBe(121_000);
    // The rate-limited connection is not asked again for a while.
    fetchMock.mockResolvedValue(result(account("70")));
    await service.send(r, 200_000);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(send.mock.calls[1]![1]).toContain("▫️ +$0.00 (+0.00%)");
  });

  it("sends the day's change once, then the usual change again", async () => {
    fetchMock.mockResolvedValue(result(account("50")));
    const service = new BalanceReportService();
    const r = { ...report(), day: "2026-11-27", dayBase: "150", lastTotal: "170" };
    const midnight = Date.parse("2026-11-27T22:00:00Z");
    await service.send(r, midnight);
    expect(send.mock.calls[0]![1]).toContain("<b>$200.00</b>\nЗа сутки: 📈 +$50.00 (+33.33%)");
    expect(r).toMatchObject({ day: "2026-11-28", dayBase: null });
    await service.send(r, midnight + 300_000);
    expect(send.mock.calls[1]![1]).not.toContain("За сутки");
  });

  it("does not repeat the day's change after a restart just past midnight", async () => {
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "t");
    db.leases.clear();
    const midnight = Date.parse("2026-11-27T22:00:00Z");
    const first = new BalanceReportService();
    await first.reload(midnight);
    first.tick(midnight);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0]![1]).toContain("За сутки");
    // A deploy restarts the worker five minutes later.
    const second = new BalanceReportService();
    await second.reload(midnight + 300_000);
    second.tick(midnight + 300_000);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send.mock.calls[1]![1]).not.toContain("За сутки");
    vi.unstubAllEnvs();
  });

  it("re-reads the wallet value while the user is on the site", async () => {
    fetchMock.mockResolvedValue(result(account("70")));
    vi.mocked(getCapitalOverview).mockResolvedValueOnce({ walletsUsd: "60", accounts: [] } as never);
    const service = new BalanceReportService();
    await service.send(report(), 1000, true);
    expect(send.mock.calls[0]![1]).toContain("$200.00");
    expect(service.takeTouched()).toBe(true);
    expect(service.takeTouched()).toBe(false);
  });

  it("holds the message for a requested wallet sync, then counts the new wallet value", async () => {
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "t");
    const t = Date.parse("2026-11-28T10:00:00Z");
    const service = new BalanceReportService();
    await service.reload(t);
    // Money moved from a wallet to an exchange: the site syncs the wallets.
    service.walletsChanged("u", t);
    vi.mocked(getCapitalOverview).mockResolvedValueOnce({ walletsUsd: "60", accounts: [] } as never);
    service.tick(t + 1_000);
    expect(send).not.toHaveBeenCalled();
    service.tick(t + 61_000);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0]![1]).toContain("<b>$60.00</b>");
    vi.unstubAllEnvs();
  });

  it("closes the day with a fresh total at midnight and sends its charts once", async () => {
    fetchMock.mockResolvedValue(result(account("50")));
    db.leases.clear();
    const service = new BalanceReportService();
    const midnight = Date.parse("2026-11-27T22:00:00Z");
    const r = { ...report(), live: [row("a")], pointsDay: "2026-11-27", points: [{ t: midnight - 300_000, v: 190, ok: true }] };
    await service.send(r, midnight + 60_000);
    // Wallets are re-read (stored equity cleared), the closing total is the day's last point, at midnight; the day's points are saved.
    expect(charts.saveDay).toHaveBeenCalledWith("r", "2026-11-27", [
      { t: midnight - 300_000, v: 190, ok: true },
      { t: midnight, v: 150, ok: true },
    ]);
    expect(charts.sendPeriodCharts).toHaveBeenCalledTimes(1);
    expect(r.pointsDay).toBe("2026-11-28");
    expect(r.points).toEqual([{ t: midnight + 60_000, v: 150, ok: true }]);
    // A second close of the same day (a restart) sends nothing.
    await service.send({ ...r, pointsDay: "2026-11-27", points: [] }, midnight + 120_000);
    expect(charts.sendPeriodCharts).toHaveBeenCalledTimes(1);
  });

  it("marks a total with a failed exchange read and retries it for the closing point", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    fetchMock.mockRejectedValueOnce(new ExchangeError("UNAVAILABLE")).mockResolvedValueOnce(result(account("75")));
    const service = new BalanceReportService();
    const r = { ...report(), live: [row("a")] };
    const closing = service.total(r, 1000, true);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(await closing).toEqual({ total: "205", ok: true });
    vi.useRealTimers();
    fetchMock.mockRejectedValueOnce(new ExchangeError("UNAVAILABLE"));
    expect(await service.total(r, 2000)).toEqual({ total: "180", ok: false });
  });

  it("asks for a wallet sync once at 23:55 Kyiv", async () => {
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "t");
    const service = new BalanceReportService();
    const eve = Date.parse("2026-11-27T21:55:00Z");
    await service.reload(eve - 600_000);
    service.tick(eve - 600_000);
    expect(service.takePrepares()).toEqual([]);
    service.tick(eve + 1000);
    expect(service.takePrepares()).toEqual(["u"]);
    service.tick(eve + 120_000);
    expect(service.takePrepares()).toEqual([]);
    vi.unstubAllEnvs();
  });
});
