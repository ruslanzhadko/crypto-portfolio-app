import { prisma } from "@/lib/db/prisma";
import { demoUserId } from "@/lib/demo/config";
import { escapeHtml, sendTelegramHtml } from "@/lib/services/telegram";
import { walletSyncErrorReason } from "@/lib/wallets/sync-errors";

/**
 * Wallet syncs that keep failing are only visible in the logs, and the cards just say "Outdated":
 * in December a placeholder provider key stopped every EVM and Solana sync for six days unnoticed.
 * The trigger worker checks after each :00/:30 price update and tells the admins in Telegram once
 * per outage (repeated daily), and again when the wallets recover.
 */
export const STALE_AFTER_MS = 12 * 3_600_000;
const REPEAT_MS = 24 * 3_600_000;
const MAX_REASONS = 4;

/** Recent sync errors in this process, grouped by a short reason. */
const errors = new Map<string, number>();

export function noteWalletSyncError(err: unknown) {
  const reason = walletSyncErrorReason(err);
  errors.set(reason, (errors.get(reason) ?? 0) + 1);
}

export function formatSyncAlert(stale: number, total: number, reasons: ReadonlyMap<string, number>): string {
  const top = [...reasons].sort((a, b) => b[1] - a[1]).slice(0, MAX_REASONS);
  return [
    "⚠️ <b>Кошельки не обновляются</b>",
    `${stale} из ${total} без синхронизации дольше ${STALE_AFTER_MS / 3_600_000} ч.`,
    ...(top.length
      ? ["Ошибки:", ...top.map(([reason, n]) => `• ${escapeHtml(reason)} (${n})`)]
      : ["Ошибок синхронизации в этом процессе нет: проверьте, запускается ли обновление."]),
    "Проверьте ключи провайдеров (Ankr, Helius) в env на VM.",
  ].join("\n");
}

export function formatRecoveryAlert(total: number): string {
  return `✅ <b>Кошельки снова обновляются</b>\nВсе ${total} синхронизированы за последние ${STALE_AFTER_MS / 3_600_000} ч.`;
}

export function createWalletSyncHealth(send = sendTelegramHtml) {
  let alertedAt = 0;
  return {
    async check(now = Date.now()) {
      const demo = demoUserId();
      const where = {
        isActive: true,
        createdAt: { lt: new Date(now - STALE_AFTER_MS) },
        user: { isBlocked: false, ...(demo ? { id: { not: demo } } : {}) },
      };
      const [total, stale] = await Promise.all([
        prisma.wallet.count({ where }),
        prisma.wallet.count({
          where: {
            ...where,
            OR: [{ lastSyncAt: null }, { lastSyncAt: { lt: new Date(now - STALE_AFTER_MS) } }],
          },
        }),
      ]);
      let text: string | null = null;
      if (stale > 0 && now - alertedAt >= REPEAT_MS) {
        text = formatSyncAlert(stale, total, errors);
        alertedAt = now;
      } else if (stale === 0 && alertedAt) {
        text = formatRecoveryAlert(total);
        alertedAt = 0;
      }
      errors.clear();
      if (!text) return;
      const admins = await prisma.user.findMany({
        where: { role: "ADMIN", isBlocked: false, telegramChatId: { not: null } },
        select: { telegramChatId: true },
      });
      for (const admin of admins)
        await send(admin.telegramChatId!, text).catch(() =>
          console.warn("[wallet-health] admin alert not delivered"),
        );
      console.log(`[wallet-health] ${stale ? `${stale}/${total} wallets stale` : "wallets recovered"}, ${admins.length} admin(s) told`);
    },
  };
}
