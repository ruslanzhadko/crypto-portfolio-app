import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { isDemoUser } from "@/lib/demo/config";
import { formatKyivTime, sendTelegramHtml } from "@/lib/services/telegram";
import { exchangesEnabled } from "./config";
import { D, sum } from "./decimal";
import { getCapitalOverview } from "./portfolio";
import { safeError, type SyncResult } from "./types";
import { connectionClient } from "./worker";

/**
 * Total balance in a Telegram chat or channel every few minutes (BalanceReport rows).
 *
 * Load: PostgreSQL is read once per 30-minute window (when the worker's idle slot wakes it anyway):
 * the wallets' value and the stored exchange equity. Between windows the exchange part is read
 * straight from each exchange and kept in memory; nothing is written. Wallet value therefore moves
 * only at :00/:30, with the site's wallet price update.
 */
const WINDOW_MS = 30 * 60_000;
const MIN_INTERVAL_MS = 60_000;
const RATE_LIMIT_PAUSE_MS = 30 * 60_000;

type Row = Prisma.ExchangeConnectionGetPayload<{ include: { wallet: true } }>;
type Report = {
  id: string;
  userId: string;
  chatId: string;
  intervalMs: number;
  nextAt: number;
  walletsUsd: string;
  /** Stored equity per connection: used where no live read succeeds. */
  stored: Map<string, string>;
  live: Row[];
  lastTotal: string | null;
  lastAt: number | null;
};

const ACTIVE = ["PENDING", "ACTIVE", "PARTIAL", "ERROR"];

/** Sum of a live read the way the capital overview counts it, or null when part of it is unknown. */
export function liveEquity(row: Pick<Row, "exchange" | "hyperCoreMigratedAt">, result: SyncResult) {
  if (row.exchange === "hyperliquid" && row.hyperCoreMigratedAt === null) return "0";
  if (result.failedAccounts.length) return null;
  const accounts = result.accounts.filter(
    (a) => !(row.exchange === "aster" && a.kind === "spot" && a.errorCode === "SPOT_UNAVAILABLE"),
  );
  if (accounts.some((a) => a.equityUsd === null)) return null;
  return sum(accounts.map((a) => a.equityUsd));
}

const usd = (value: string) =>
  `$${Number(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function formatBalanceReport(total: string, previous: string | null, at = new Date()) {
  const lines = [`💼 <b>Баланс: ${usd(total)}</b>`];
  if (previous !== null) {
    const change = new D(total).minus(previous);
    const percent = new D(previous).isZero() ? null : change.div(previous).times(100);
    const sign = change.isNegative() ? "−" : "+";
    const icon = change.isZero() ? "▫️" : change.isNegative() ? "📉" : "📈";
    lines.push(
      `${icon} ${sign}${usd(change.abs().toFixed())}${percent ? ` (${sign}${percent.abs().toFixed(2)}%)` : ""}`,
    );
  }
  lines.push(`⏱ ${formatKyivTime(at)}`);
  return lines.join("\n");
}

export class BalanceReportService {
  private reports = new Map<string, Report>();
  private loadedWindow = -1;
  private busy = false;
  /** Connections that hit a rate limit are not read live until then. */
  private pausedUntil = new Map<string, number>();

  get size() {
    return this.reports.size;
  }

  async maybeReload(now = Date.now()) {
    const window = Math.floor(now / WINDOW_MS);
    if (window === this.loadedWindow) return false;
    this.loadedWindow = window;
    await this.reload(now);
    return true;
  }

  async reload(now = Date.now()) {
    if (!process.env.TELEGRAM_BOT_TOKEN) {
      this.reports.clear();
      return;
    }
    const rows = (
      await prisma.balanceReport.findMany({
        where: { enabled: true, user: { isBlocked: false } },
        select: { id: true, userId: true, chatId: true, intervalMinutes: true },
      })
    ).filter((r) => !isDemoUser(r.userId));
    const next = new Map<string, Report>();
    for (const r of rows) {
      const overview = await getCapitalOverview(r.userId, { relaxed: true });
      const stored = new Map<string, string>();
      for (const a of overview.accounts.filter((a) => a.included))
        stored.set(a.connectionId, new D(stored.get(a.connectionId) ?? "0").plus(a.equityUsd ?? "0").toFixed());
      const live = exchangesEnabled(r.userId)
        ? await prisma.exchangeConnection.findMany({
            where: { userId: r.userId, status: { in: ACTIVE as never } },
            include: { wallet: true },
          })
        : [];
      const known = this.reports.get(r.id);
      const intervalMs = Math.max(MIN_INTERVAL_MS, r.intervalMinutes * 60_000);
      next.set(r.id, {
        id: r.id,
        userId: r.userId,
        chatId: r.chatId,
        intervalMs,
        nextAt: known?.nextAt ?? now,
        walletsUsd: overview.walletsUsd,
        stored,
        live,
        lastTotal: known?.lastTotal ?? null,
        lastAt: known?.lastAt ?? null,
      });
    }
    this.reports = next;
    console.log(`[balance-report] ${next.size} report(s)`);
  }

  /** Starts the due reports in the background; never blocks the worker loop. */
  tick(now = Date.now()) {
    if (this.busy) return;
    const due = [...this.reports.values()].filter((r) => r.nextAt <= now);
    if (!due.length) return;
    this.busy = true;
    void Promise.allSettled(due.map((r) => this.send(r, now))).finally(() => {
      this.busy = false;
    });
  }

  async total(report: Report, now = Date.now()) {
    const values = new Map(report.stored);
    await Promise.allSettled(
      report.live.map(async (row) => {
        if ((this.pausedUntil.get(row.id) ?? 0) > now) return;
        try {
          const client = await connectionClient(row);
          client.touched = now;
          const value = liveEquity(row, await client.adapter.fetch(true));
          if (value !== null) values.set(row.id, value);
        } catch (error) {
          const code = safeError(error);
          if (code === "RATE_LIMIT") this.pausedUntil.set(row.id, now + RATE_LIMIT_PAUSE_MS);
          console.warn(`[balance-report] ${row.exchange} read failed: ${code}`);
        }
      }),
    );
    return new D(report.walletsUsd).plus(sum([...values.values()])).toFixed();
  }

  async send(report: Report, now = Date.now()) {
    report.nextAt = now + report.intervalMs;
    const total = await this.total(report, now);
    try {
      await sendTelegramHtml(report.chatId, formatBalanceReport(total, report.lastTotal, new Date()));
      report.lastTotal = total;
      report.lastAt = now;
    } catch {
      console.warn("[balance-report] message not sent");
    }
  }
}
