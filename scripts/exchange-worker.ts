import { DailySummary } from "../lib/positions/daily-summary";
import { prisma } from "../lib/db/prisma";
import { mkdir, writeFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import {
  discoverHyperliquid,
  earliestDueAt,
  evictClients,
  flushCapitalSnapshots,
  newWorkerId,
  pullForward,
  runOneJob,
  setPositionObserver,
  setRecentReader,
  workerHeartbeat,
} from "../lib/exchanges/worker";
import { PositionAlertService } from "../lib/positions/alert-service";
import { TransferAlertService } from "../lib/exchanges/transfer-alerts";
import { BalanceReportService } from "../lib/exchanges/balance-report";
import { refreshPositionView } from "../lib/positions/view-refresh";
import { createAlertSignalClient } from "../lib/alerts/signal-client";
import { sleep } from "../lib/exchanges/transport";
import { prepareWalletConnections } from "../lib/exchanges/wallet-schema";
import { createActivityClient } from "../lib/exchanges/activity-client";
import {
  createWalletSyncClient,
  noteDeposit,
  takeDueDeposits,
} from "../lib/exchanges/deposit-watch";
import {
  ACTIVITY_IDLE_POLL_MS,
  ACTIVITY_LONG_POLL_MS,
  nextIdleSlot,
} from "../lib/exchanges/config";

const ACTIVE_HEARTBEAT_MS = 20_000;
// Private to the worker (owned by its user in the image), not the shared temp directory.
const RUN_DIR = join(process.cwd(), ".worker-run");
const ALIVE_FILE = join(RUN_DIR, "alive");
const ID_FILE = join(RUN_DIR, "id");
const MAINTENANCE_MS = 60_000;
/** Neon scales to zero after 5 idle minutes; never wake it more often than this. */
const MIN_IDLE_WAKE_MS = 5 * 60_000;
/** Keeps the worker "online" in the UI until a little after the next slot. */
const IDLE_LEASE_MARGIN_MS = 10 * 60_000;

async function maintenance() {
  await discoverHyperliquid();
  await evictClients();
  await prisma.exchangeSyncRun.deleteMany({
    where: { createdAt: { lt: new Date(Date.now() - 7 * 86400_000) } },
  });
  await prisma.exchangeWorkerLease.deleteMany({
    where: {
      name: { startsWith: "worker:" },
      expiresAt: { lt: new Date(Date.now() - 86400_000) },
    },
  });
}

async function main() {
  if (process.env.EXCHANGES_ENABLED !== "true")
    throw new Error("EXCHANGES_ENABLED must be true");
  await prepareWalletConnections();
  const owner = newWorkerId();
  const activity = createActivityClient();
  const walletSync = createWalletSyncClient();
  // A likely deposit or withdrawal: have the web app sync wallets now, not in up to 4 hours.
  const requestWalletSyncs = async () => {
    if (!walletSync) return;
    // 23:55 Kyiv: fresh wallets for the point that closes the day and its charts.
    for (const userId of balances.takePrepares()) noteDeposit(userId, null);
    for (const d of takeDueDeposits()) {
      const ok = await walletSync.request(d.userId, d.walletId);
      if (ok) balances.walletsChanged(d.userId);
      console.log(
        `[exchange-worker] transfer suspected; wallet sync ${ok ? "requested" : "request failed"}`,
      );
    }
  };
  const isActive = (userId: string) => !activity || activity.isActive(userId);
  // Position alerts: background polling for users who turned them on (POSITION_ALERTS.md).
  const alerts = new PositionAlertService();
  const daily = new DailySummary();
  // Deposits and withdrawals in Telegram: exchange history read every 2 minutes, compared in memory.
  const transfers = new TransferAlertService();
  // Total balance in a Telegram chat or channel every few minutes; exchanges read in memory.
  const balances = new BalanceReportService();
  const alertSignal = createAlertSignalClient();
  setPositionObserver((c, result, at) => alerts.observe(c, result, at));
  setRecentReader((c, maxAgeMs) => alerts.recent(c, maxAgeMs));
  if (!process.env.TELEGRAM_BOT_TOKEN)
    console.warn(
      "[position-alerts] TELEGRAM_BOT_TOKEN not set: position alerts go to the site log only",
    );
  const runAlerts = async (fast: boolean) => {
    try {
      const reloaded = await alerts.maybeReload(
        activity?.positionAlertsVersion() ?? null,
      );
      if (alerts.size) await alerts.pollDue();
      const transfersReloaded = await transfers
        .maybeReload(activity?.positionAlertsVersion() ?? null)
        .catch(() => {
          console.error("[transfer-alerts] reload failed");
          return false;
        });
      transfers.tick();
      const balancesReloaded = await balances.maybeReload().catch(() => {
        console.error("[balance-report] reload failed");
        return false;
      });
      // While the user is on the site the database is awake anyway: re-read wallets for the message.
      balances.tick(Date.now(), (userId) => fast && isActive(userId));
      await alerts.resolveClosed();
      await alerts.importClosed();
      const corrected = (await alerts.recheckClosed()) || (await alerts.reconcileEstimates());
      const users = await alerts.flush();
      for (const userId of users) await alertSignal?.fired(userId, Date.now());
      // Yesterday's trading summary, once right after midnight in Kyiv.
      const summarized = await daily.maybeRun();
      // In idle mode nothing else keeps the database awake: close the pool after touching it.
      const balancesRead = balances.takeTouched();
      if (!fast && (reloaded || transfersReloaded || balancesReloaded || balancesRead || corrected || users.length || summarized)) await prisma.$disconnect();
    } catch {
      console.error("[position-alerts] cycle failed; retrying next round");
    }
  };
  // The bot asked for fresh positions: one read and one message edit per request.
  const runPositionViews = async (fast: boolean) => {
    const requests = activity?.takePositionViews() ?? [];
    if (!requests.length) return;
    for (const request of requests)
      await refreshPositionView(request, (row) => alerts.readForView(row)).catch(() =>
        console.error("[position-views] refresh failed"),
      );
    if (!fast) await prisma.$disconnect();
  };
  console.log(
    activity
      ? "[exchange-worker] Viewer-driven mode: fast sync for viewers, otherwise every idle slot."
      : "[exchange-worker] Activity signal not configured: fast sync for everyone.",
  );
  let stopping = false,
    fast = !activity,
    lastMaintenance = 0,
    viewers = new Set<string>(),
    idleWakeAt = 0;
  // Database heartbeat only while fast; an idle slot writes a long lease itself.
  const heartbeat = setInterval(() => {
    if (fast) void workerHeartbeat(owner).catch(() => {});
  }, ACTIVE_HEARTBEAT_MS);
  const writeAlive = () =>
    writeFile(ALIVE_FILE, JSON.stringify({ at: Date.now() }), {
      mode: 0o600,
    }).catch(() => {});
  let alive: ReturnType<typeof setInterval> | undefined;
  process.on("SIGTERM", () => {
    stopping = true;
  });
  process.on("SIGINT", () => {
    stopping = true;
  });
  try {
    await workerHeartbeat(owner);
    await mkdir(RUN_DIR, { recursive: true, mode: 0o700 });
    await writeFile(ID_FILE, owner, { mode: 0o600 });
    await writeAlive();
    alive = setInterval(() => void writeAlive(), 15_000);
    while (!stopping) {
      const cycleStart = Date.now();
      try {
        if (activity) {
          // Idle: the site holds this request until someone opens it (never past the next slot).
          const wait =
            fast || !idleWakeAt
              ? 0
              : Math.max(0, Math.min(ACTIVITY_LONG_POLL_MS, idleWakeAt - Date.now()));
          const current = await activity.poll(Date.now(), wait);
          const arrived = [...current].filter((id) => !viewers.has(id));
          viewers = current;
          if (arrived.length) {
            await pullForward(arrived);
            idleWakeAt = 0;
          }
        }
        const wasFast = fast;
        fast = !activity || viewers.size > 0;
        await runAlerts(fast);
        await runPositionViews(fast);
        // A transfer seen in the exchange history (every 2 min) syncs the wallet now, not at the next slot.
        await requestWalletSyncs();

        if (fast) {
          if (!wasFast) await workerHeartbeat(owner);
          if (Date.now() - lastMaintenance > MAINTENANCE_MS) {
            await maintenance();
            lastMaintenance = Date.now();
          }
          const ran = await runOneJob(isActive);
          await requestWalletSyncs();
          if (!ran) {
            await flushCapitalSnapshots(isActive);
            await sleep(2000);
          }
          continue;
        }

        // Idle: one database window per slot, nothing in between.
        if (Date.now() >= idleWakeAt) {
          const slot = nextIdleSlot();
          await workerHeartbeat(
            owner,
            slot.getTime() - Date.now() + IDLE_LEASE_MARGIN_MS,
          );
          await maintenance();
          lastMaintenance = Date.now();
          while (!stopping && (await runOneJob(isActive))) {
            /* drain everything due in this slot */
          }
          await requestWalletSyncs();
          await flushCapitalSnapshots(isActive, true);
          const due = (await earliestDueAt())?.getTime() ?? slot.getTime();
          idleWakeAt = Math.min(
            slot.getTime(),
            Math.max(due, Date.now() + MIN_IDLE_WAKE_MS),
          );
          // Close pooled connections so they cannot keep the compute awake.
          await prisma.$disconnect();
        }
        // The long poll above already took part of the idle interval.
        await sleep(
          Math.max(
            0,
            Math.min(
              ACTIVITY_IDLE_POLL_MS - (Date.now() - cycleStart),
              idleWakeAt - Date.now(),
            ),
          ),
        );
      } catch {
        console.error(
          "[exchange-worker] Cycle failed; retrying. Provider details redacted.",
        );
        await sleep(5000);
      }
    }
  } finally {
    // Points gathered since the last window, so a deploy does not cut a hole in today's chart.
    await balances.savePoints().catch(() => {});
    clearInterval(heartbeat);
    clearInterval(alive);
    await unlink(ALIVE_FILE).catch(() => {});
    await unlink(ID_FILE).catch(() => {});
    await prisma.exchangeWorkerLease.deleteMany({
      where: { name: `worker:${owner}` },
    });
    await prisma.$disconnect();
  }
}
void main().catch(() => {
  console.error(
    "[exchange-worker] Startup failed. Check configuration and database migration.",
  );
  process.exitCode = 1;
});
