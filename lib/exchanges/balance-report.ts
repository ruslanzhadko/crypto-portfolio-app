import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { isDemoUser } from "@/lib/demo/config";
import { sendTelegramHtml } from "@/lib/services/telegram";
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
 * straight from each exchange and kept in memory; nothing is written. Wallet value is read again
 * before a message while the database is awake anyway: the user is on the site, or a wallet sync was
 * just requested after a transfer (else money moved from a wallet to an exchange counts twice).
 */
const WINDOW_MS = 30 * 60_000;
const MIN_INTERVAL_MS = 60_000;
const RATE_LIMIT_PAUSE_MS = 30 * 60_000;
/** The site syncs wallets within ~50 s of a request; the next message waits for it at most this long. */
export const WALLET_SYNC_SETTLE_MS = 60_000;
/**
 * The Kyiv day whose daily change was sent, kept in the lease table (name → owner): a worker started
 * just after midnight (a deploy at 00:05 on 09.12) has no memory of the message and sent it twice.
 */
const dayKey = (reportId: string) => `daily-report:${reportId}`;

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
  /** Kyiv day of the last daily change; the first midnight after a start reports the past day. */
  day: string;
  /** Total of about 24 hours ago, loaded in the midnight window. */
  dayBase: string | null;
  /** A wallet sync was requested: re-read the wallet value from then on (messages wait for it). */
  walletsDueAt?: number;
};

type Overview = Awaited<ReturnType<typeof getCapitalOverview>>;

function storedEquity(overview: Overview) {
  const stored = new Map<string, string>();
  for (const a of overview.accounts.filter((a) => a.included))
    stored.set(a.connectionId, new D(stored.get(a.connectionId) ?? "0").plus(a.equityUsd ?? "0").toFixed());
  return stored;
}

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

function changeLine(total: string, previous: string) {
  const change = new D(total).minus(previous);
  const percent = new D(previous).isZero() ? null : change.div(previous).times(100);
  const sign = change.isNegative() ? "−" : "+";
  const icon = change.isZero() ? "▫️" : change.isNegative() ? "📉" : "📈";
  return `${icon} ${sign}${usd(change.abs().toFixed())}${percent ? ` (${sign}${percent.abs().toFixed(2)}%)` : ""}`;
}

/** The total and its change since the last message; at midnight the change over the day instead. */
export function formatBalanceReport(total: string, previous: string | null, dayBase: string | null = null) {
  const lines = [`<b>${usd(total)}</b>`];
  if (dayBase !== null) lines.push(`За сутки: ${changeLine(total, dayBase)}`);
  else if (previous !== null) lines.push(changeLine(total, previous));
  return lines.join("\n");
}

/** Calendar day in Kyiv, e.g. 2026-11-28. */
export const kyivDay = (at: number) => new Date(at).toLocaleDateString("en-CA", { timeZone: "Europe/Kyiv" });

export class BalanceReportService {
  private reports = new Map<string, Report>();
  private loadedWindow = -1;
  private busy = false;
  /** The database was read outside the 30-minute window: an idle worker closes the pool after it. */
  private touched = false;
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
      const stored = storedEquity(overview);
      const live = exchangesEnabled(r.userId)
        ? await prisma.exchangeConnection.findMany({
            where: { userId: r.userId, status: { in: ACTIVE as never } },
            include: { wallet: true },
          })
        : [];
      const known = this.reports.get(r.id);
      let day = known?.day ?? kyivDay(now - WINDOW_MS);
      if (day !== kyivDay(now) && (await this.dailySentOn(r.id)) === kyivDay(now)) day = kyivDay(now);
      // The window that starts a new Kyiv day: the database is awake, read the total of a day ago.
      const dayBase =
        day !== kyivDay(now) ? await this.totalDayAgo(r.userId, now) : (known?.dayBase ?? null);
      const intervalMs = Math.max(MIN_INTERVAL_MS, r.intervalMinutes * 60_000);
      next.set(r.id, {
        id: r.id,
        userId: r.userId,
        chatId: r.chatId,
        intervalMs,
        nextAt: dayBase !== null ? now : (known?.nextAt ?? now),
        walletsUsd: overview.walletsUsd,
        stored,
        live,
        lastTotal: known?.lastTotal ?? null,
        lastAt: known?.lastAt ?? null,
        day,
        dayBase,
        walletsDueAt: known?.walletsDueAt,
      });
    }
    this.reports = next;
    console.log(`[balance-report] ${next.size} report(s)`);
  }

  private async dailySentOn(reportId: string) {
    const row = await prisma.exchangeWorkerLease
      .findUnique({ where: { name: dayKey(reportId) }, select: { owner: true } })
      .catch(() => null);
    return row?.owner ?? null;
  }

  private async totalDayAgo(userId: string, now: number) {
    const row = await prisma.portfolioCapitalSnapshot.findFirst({
      where: { userId, complete: true, bucket: { lte: new Date(now - 86_400_000) } },
      orderBy: { bucket: "desc" },
      select: { totalUsd: true, bucket: true },
    });
    // Too old a point would not be "a day".
    return row && row.bucket.getTime() > now - 90_000_000 ? row.totalUsd.toFixed() : null;
  }

  /** True once after a message read the database (see `touched`). */
  takeTouched() {
    const touched = this.touched;
    this.touched = false;
    return touched;
  }

  /** The site was asked to sync this user's wallets: count their new value in the next message. */
  walletsChanged(userId: string, now = Date.now()) {
    for (const r of this.reports.values())
      if (r.userId === userId) r.walletsDueAt = now + WALLET_SYNC_SETTLE_MS;
  }

  /**
   * Starts the due reports in the background; never blocks the worker loop. `awake(userId)`: the
   * database is in use for this user anyway (they are on the site), so the wallet value is re-read.
   */
  tick(now = Date.now(), awake: (userId: string) => boolean = () => false) {
    if (this.busy) return;
    // A message due while a wallet sync runs waits for it instead of counting the money twice.
    const due = [...this.reports.values()].filter(
      (r) => r.nextAt <= now && !(r.walletsDueAt !== undefined && r.walletsDueAt > now),
    );
    if (!due.length) return;
    this.busy = true;
    void Promise.allSettled(due.map((r) => this.send(r, now, awake(r.userId)))).finally(() => {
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

  async send(report: Report, now = Date.now(), awake = false) {
    report.nextAt = now + report.intervalMs;
    if (awake || (report.walletsDueAt !== undefined && report.walletsDueAt <= now)) {
      this.touched = true;
      try {
        const overview = await getCapitalOverview(report.userId, { relaxed: true });
        report.walletsUsd = overview.walletsUsd;
        report.stored = storedEquity(overview);
        report.walletsDueAt = undefined;
      } catch {
        report.walletsDueAt = undefined;
        console.warn("[balance-report] wallet value not refreshed");
      }
    }
    const total = await this.total(report, now);
    try {
      const daily = report.dayBase !== null;
      await sendTelegramHtml(report.chatId, formatBalanceReport(total, report.lastTotal, report.dayBase));
      report.day = kyivDay(now);
      report.dayBase = null;
      if (daily) {
        const at = new Date(now);
        const expiresAt = new Date(now + 3 * 86_400_000);
        await prisma.exchangeWorkerLease
          .upsert({
            where: { name: dayKey(report.id) },
            create: { name: dayKey(report.id), owner: report.day, expiresAt, heartbeatAt: at },
            update: { owner: report.day, expiresAt, heartbeatAt: at },
          })
          .catch(() => console.warn("[balance-report] daily mark not saved"));
      }
      report.lastTotal = total;
      report.lastAt = now;
    } catch {
      console.warn("[balance-report] message not sent");
    }
  }
}
