import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { isDemoUser } from "@/lib/demo/config";
import { sendTelegramHtml } from "@/lib/services/telegram";
import { exchangesEnabled } from "./config";
import { D, sum } from "./decimal";
import { getCapitalOverview } from "./portfolio";
import { safeError, type SyncResult } from "./types";
import { connectionClient } from "./worker";
import { kyivDay, kyivMidnight, kyivMinutes, loadDay, saveDay, sendPeriodCharts, type Point } from "./balance-charts";

/**
 * Total balance in a Telegram chat or channel every few minutes (BalanceReport rows).
 *
 * Load: PostgreSQL is read once per 30-minute window (when the worker's idle slot wakes it anyway):
 * the wallets' value and the stored exchange equity. Between windows the exchange part is read
 * straight from each exchange and kept in memory; nothing is written. Wallet value is read again
 * before a message while the database is awake anyway: the user is on the site, or a wallet sync was
 * just requested after a transfer (else money moved from a wallet to an exchange counts twice).
 *
 * Charts: every total is kept as a point of the Kyiv day and saved in the :00/:30 windows. At 23:55
 * the wallets are synced; the midnight message re-reads them, retries failed exchange reads and closes
 * the day: a chart of the day (and of the week on Sunday, the month on its last day) goes to the chat.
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
/** The last Kyiv day whose charts were sent. */
const chartKey = (reportId: string) => `balance-chart:${reportId}`;
/** Wallets are synced this many minutes after midnight's eve (23:55), before the day closes. */
const PREPARE_MINUTE = 23 * 60 + 55;
/** The first total after midnight closes the day only if it came this soon after it. */
const CLOSE_GRACE_MS = 15 * 60_000;
/** A failed exchange read for the closing point is tried again after this pause. */
const CLOSE_RETRY_MS = 3_000;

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
  /** Totals of `pointsDay` (Kyiv) for the charts; `saved` of them are in the database. */
  points: Point[];
  pointsDay: string;
  saved: number;
  /** Kyiv day whose pre-midnight wallet sync was requested. */
  prepDay?: string;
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

export { kyivDay };

export class BalanceReportService {
  private reports = new Map<string, Report>();
  private loadedWindow = -1;
  private busy = false;
  private prepares = new Set<string>();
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
    await this.savePoints();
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
        ...(known ? { points: known.points, pointsDay: known.pointsDay, saved: known.saved, prepDay: known.prepDay } : await this.startPoints(r.id, now)),
      });
    }
    this.reports = next;
    console.log(`[balance-report] ${next.size} report(s)`);
  }

  private dailySentOn(reportId: string) {
    return this.readMark(dayKey(reportId));
  }

  private async readMark(name: string) {
    const row = await prisma.exchangeWorkerLease
      .findUnique({ where: { name }, select: { owner: true } })
      .catch(() => null);
    return row?.owner ?? null;
  }

  private async writeMark(name: string, owner: string, now: number) {
    const at = new Date(now);
    const expiresAt = new Date(now + 40 * 86_400_000);
    await prisma.exchangeWorkerLease
      .upsert({
        where: { name },
        create: { name, owner, expiresAt, heartbeatAt: at },
        update: { owner, expiresAt, heartbeatAt: at },
      })
      .catch(() => console.warn(`[balance-report] mark ${name.split(":")[0]} not saved`));
  }

  /**
   * Points after a start: today's saved ones; yesterday's instead when its charts are still due (a
   * restart around midnight), so the next message closes that day first.
   */
  private async startPoints(reportId: string, now: number) {
    const today = kyivDay(now);
    const yesterday = kyivDay(kyivMidnight(today) - 1);
    const sent = await this.readMark(chartKey(reportId));
    const day = sent !== null && sent < yesterday && now - kyivMidnight(today) < CLOSE_GRACE_MS ? yesterday : today;
    const points = (await loadDay(reportId, day).catch(() => null)) ?? [];
    return { points, pointsDay: day, saved: points.length };
  }

  /** Writes the points gathered since the last window; called while the database is awake. */
  async savePoints() {
    for (const r of this.reports.values()) {
      if (r.points.length === r.saved) continue;
      try {
        await saveDay(r.id, r.pointsDay, r.points);
        r.saved = r.points.length;
      } catch {
        console.warn("[balance-chart] points not saved");
      }
    }
  }

  /** Users whose wallets should be synced before their day closes; each is handed out once a day. */
  takePrepares() {
    const users = [...this.prepares];
    this.prepares.clear();
    return users;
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
    const today = kyivDay(now);
    if (kyivMinutes(now) >= PREPARE_MINUTE)
      for (const r of this.reports.values())
        if (r.prepDay !== today) {
          r.prepDay = today;
          this.prepares.add(r.userId);
        }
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

  /**
   * Wallets plus each exchange read live (stored equity where a read fails). `ok`: every exchange
   * answered. `retry`: failed reads are tried once more (the point that closes a day).
   */
  async total(report: Report, now = Date.now(), retry = false) {
    const values = new Map(report.stored);
    const read = (rows: Row[]) =>
      Promise.all(
        rows.map(async (row) => {
          if ((this.pausedUntil.get(row.id) ?? 0) > now) return row;
          try {
            const client = await connectionClient(row);
            client.touched = now;
            const value = liveEquity(row, await client.adapter.fetch(true));
            if (value === null) return row;
            values.set(row.id, value);
            return null;
          } catch (error) {
            const code = safeError(error);
            if (code === "RATE_LIMIT") this.pausedUntil.set(row.id, now + RATE_LIMIT_PAUSE_MS);
            console.warn(`[balance-report] ${row.exchange} read failed: ${code}`);
            return row;
          }
        }),
      ).then((rows) => rows.filter((row): row is Row => row !== null));
    let failed = await read(report.live);
    if (retry && failed.length) {
      await new Promise((resolve) => setTimeout(resolve, CLOSE_RETRY_MS));
      failed = await read(failed.filter((row) => (this.pausedUntil.get(row.id) ?? 0) <= now));
    }
    return {
      total: new D(report.walletsUsd).plus(sum([...values.values()])).toFixed(),
      ok: failed.length === 0,
    };
  }

  async send(report: Report, now = Date.now(), awake = false) {
    report.nextAt = now + report.intervalMs;
    const today = kyivDay(now);
    // The first total of a new Kyiv day closes the previous one: read everything as fresh as possible.
    const closing = report.pointsDay !== today ? report.pointsDay : null;
    if (awake || closing || (report.walletsDueAt !== undefined && report.walletsDueAt <= now)) {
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
    const { total, ok } = await this.total(report, now, closing !== null);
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
    const point = { t: now, v: Number(total), ok };
    if (closing) await this.closeDay(report, closing, point, now);
    report.points.push(point);
  }

  /** Saves the finished day and sends its charts once (a mark in the lease table survives restarts). */
  private async closeDay(report: Report, day: string, point: Point, now: number) {
    this.touched = true;
    const midnight = kyivMidnight(kyivDay(now));
    const points = report.points;
    if (now - midnight <= CLOSE_GRACE_MS) points.push({ ...point, t: midnight });
    await saveDay(report.id, day, points).catch(() => console.warn("[balance-chart] day not saved"));
    report.pointsDay = kyivDay(now);
    report.points = (await loadDay(report.id, report.pointsDay).catch(() => null)) ?? [];
    report.saved = report.points.length;
    const sent = await this.readMark(chartKey(report.id));
    if (sent !== null && sent >= day) return;
    const count = await sendPeriodCharts(report, day, points);
    if (count) await this.writeMark(chartKey(report.id), day, now);
    console.log(`[balance-chart] ${count} chart(s) sent for ${day}`);
  }
}
