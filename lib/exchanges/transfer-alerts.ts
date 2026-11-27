import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { isDemoUser } from "@/lib/demo/config";
import { editTelegramHtml, sendTelegramHtml } from "@/lib/services/telegram";
import {
  readPositionAlertSettings,
  transferAlertsOn,
} from "@/lib/positions/alert-settings";
import { exchangesEnabled } from "./config";
import { safeError } from "./types";
import type { Transfer } from "./transfers";
import { connectionClient } from "./worker";
import { formatTransferAlert, type OwnWallet } from "./transfer-alert-format";

/**
 * Telegram alerts for exchange deposits and withdrawals. Each watched connection's history of the
 * last day is read from the exchange every 2 minutes and compared in memory: PostgreSQL is read only
 * when the list of users is (re)loaded, and nothing is written. A message goes out when a transfer
 * first appears and is edited when its status changes (pending → completed).
 *
 * After a restart the first read is the base: transfers made before the worker started are not
 * reported again, those made after it are (the old worker was already gone).
 */
export const TRANSFER_POLL_MS = 2 * 60_000;
const LOOKBACK_MS = 86_400_000;
const FAILURE_PAUSE_MS = 10 * 60_000;
const RATE_LIMIT_PAUSE_MS = 30 * 60_000;
const WINDOW_MS = 30 * 60_000;

type Row = Prisma.ExchangeConnectionGetPayload<{ include: { wallet: true } }>;
type Watched = {
  row: Row;
  chatId: string;
  wallets: OwnWallet[];
  nextAt: number;
  /** `${direction}:${externalId}` → last status and the message sent for it, if any. */
  seen: Map<string, { status: Transfer["status"]; message: number | null; at: number }> | null;
};

const keyOf = (t: Transfer) => `${t.direction}:${t.externalId}`;

export class TransferAlertService {
  private connections = new Map<string, Watched>();
  private loadedWindow = -1;
  private version: number | null = null;
  private busy = false;

  constructor(private readonly startedAt = Date.now()) {}

  get size() {
    return this.connections.size;
  }

  /** Reloads users and connections once per window and when the site signals a settings change. */
  async maybeReload(version: number | null, now = Date.now()) {
    const window = Math.floor(now / WINDOW_MS);
    const changed = version !== null && version !== this.version;
    if (version !== null) this.version = version;
    if (window === this.loadedWindow && !changed) return false;
    this.loadedWindow = window;
    await this.reload(now);
    return true;
  }

  async reload(now = Date.now()) {
    if (!process.env.TELEGRAM_BOT_TOKEN) {
      this.connections.clear();
      return;
    }
    const users = (
      await prisma.user.findMany({
        where: {
          isBlocked: false,
          telegramChatId: { not: null },
          telegramNotificationsEnabled: true,
          positionAlerts: { not: Prisma.DbNull },
        },
        select: {
          id: true,
          telegramChatId: true,
          positionAlerts: true,
          wallets: { where: { isActive: true }, select: { address: true, label: true } },
        },
      })
    ).filter(
      (u) =>
        !isDemoUser(u.id) &&
        exchangesEnabled(u.id) &&
        transferAlertsOn(readPositionAlertSettings(u.positionAlerts)),
    );
    const byUser = new Map(users.map((u) => [u.id, u]));
    const rows = users.length
      ? await prisma.exchangeConnection.findMany({
          where: {
            userId: { in: [...byUser.keys()] },
            status: { in: ["PENDING", "ACTIVE", "PARTIAL", "ERROR"] },
          },
          include: { wallet: true },
        })
      : [];
    const wanted = rows.filter((r) => {
      const settings = readPositionAlertSettings(byUser.get(r.userId)!.positionAlerts);
      return !settings.excludedConnections.includes(r.id);
    });
    const ids = new Set(wanted.map((r) => r.id));
    for (const id of this.connections.keys()) if (!ids.has(id)) this.connections.delete(id);
    wanted.forEach((row, index) => {
      const user = byUser.get(row.userId)!;
      const known = this.connections.get(row.id);
      this.connections.set(row.id, {
        row,
        chatId: user.telegramChatId!,
        wallets: user.wallets,
        // New connections are spread over the interval instead of all reading at once.
        nextAt: known?.nextAt ?? now + ((index * 7_000) % TRANSFER_POLL_MS),
        seen: known?.seen ?? null,
      });
    });
    console.log(`[transfer-alerts] ${byUser.size} user(s), ${this.connections.size} connection(s)`);
  }

  /** Starts the due reads in the background; one round at a time, never blocks the worker loop. */
  tick(now = Date.now()) {
    if (this.busy) return;
    const due = [...this.connections.values()].filter((w) => w.nextAt <= now);
    if (!due.length) return;
    this.busy = true;
    void Promise.allSettled(due.map((w) => this.pollOne(w, now))).finally(() => {
      this.busy = false;
    });
  }

  async pollOne(watched: Watched, now = Date.now()) {
    watched.nextAt = now + TRANSFER_POLL_MS;
    let rows: Transfer[];
    try {
      const client = await connectionClient(watched.row);
      // A client kept alive by these reads is never rebuilt (rebuilding writes the re-encrypted key).
      client.touched = now;
      if (!client.adapter.transfers) {
        this.connections.delete(watched.row.id);
        return;
      }
      rows = await client.adapter.transfers(now - LOOKBACK_MS);
    } catch (error) {
      const code = safeError(error);
      watched.nextAt = now + (code === "RATE_LIMIT" ? RATE_LIMIT_PAUSE_MS : FAILURE_PAUSE_MS);
      console.warn(`[transfer-alerts] ${watched.row.exchange} read failed: ${code}`);
      return;
    }
    await this.compare(watched, rows, now);
  }

  /** Sends what is new since the last read and edits messages whose transfer changed status. */
  async compare(watched: Watched, rows: Transfer[], now = Date.now()) {
    const first = watched.seen === null;
    const seen = (watched.seen ??= new Map());
    const source = { label: watched.row.label, exchange: watched.row.exchange };
    // Transfers older than the read window never come back: forget them. Only by age, so an empty
    // answer from the exchange cannot make known transfers look new on the next read.
    for (const [key, entry] of seen) if (entry.at < now - 2 * LOOKBACK_MS) seen.delete(key);
    for (const t of rows.sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime())) {
      const key = keyOf(t);
      const known = seen.get(key);
      if (known) {
        if (known.status === t.status) continue;
        known.status = t.status;
        if (known.message !== null)
          await editTelegramHtml(
            watched.chatId,
            known.message,
            formatTransferAlert(t, source, watched.wallets),
          ).catch(() => console.warn("[transfer-alerts] status change: message not edited"));
        continue;
      }
      const news = (!first || t.occurredAt.getTime() >= this.startedAt) && t.status !== "failed";
      const at = t.occurredAt.getTime();
      seen.set(key, { status: t.status, message: null, at });
      if (!news) continue;
      try {
        const message = await sendTelegramHtml(
          watched.chatId,
          formatTransferAlert(t, source, watched.wallets),
        );
        seen.set(key, { status: t.status, message, at });
      } catch {
        console.warn("[transfer-alerts] message not sent");
      }
    }
  }
}
