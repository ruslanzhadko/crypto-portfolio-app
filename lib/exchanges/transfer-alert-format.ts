import { escapeHtml, formatKyivTime } from "@/lib/services/telegram";
import type { Transfer } from "./transfers";
import { transferChain, transferExplorerUrl } from "./transfer-networks";

/** Where a transfer happened and what the user calls the other side when it is their own wallet. */
export type TransferSource = { label: string; exchange: string };
export type OwnWallet = { address: string; label: string | null };

const STATUS: Record<Transfer["status"], string> = {
  pending: "⏳ в обработке",
  completed: "✅ выполнен",
  failed: "❌ не прошёл",
};

/** "1000", "0.00012345": the exchange's decimal string without trailing zeros, grouped. */
export function formatAmount(amount: string): string {
  const n = Number(amount);
  if (!Number.isFinite(n)) return amount;
  return n.toLocaleString("en-US", { maximumFractionDigits: n !== 0 && Math.abs(n) < 1 ? 8 : 6 });
}

export function shortAddress(address: string): string {
  return address.length > 14 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address;
}

/** The user's own wallet at the transfer's address, matched without case for EVM-style addresses. */
export function ownWallet(address: string | null, wallets: readonly OwnWallet[]): OwnWallet | null {
  if (!address) return null;
  const target = address.trim();
  const lower = target.toLowerCase();
  return (
    wallets.find((w) =>
      w.address.startsWith("0x") ? w.address.toLowerCase() === lower : w.address === target,
    ) ?? null
  );
}

/** One deposit or withdrawal as Telegram HTML (Russian, like the other alerts). */
export function formatTransferAlert(
  transfer: Transfer,
  source: TransferSource,
  wallets: readonly OwnWallet[],
  at = transfer.occurredAt,
): string {
  const deposit = transfer.direction === "deposit";
  const asset = escapeHtml(transfer.asset);
  const head = `${deposit ? "📥" : "📤"} <b>${deposit ? "Депозит" : "Вывод"}: ${formatAmount(transfer.amount)} ${asset}</b>`;
  const where = [
    escapeHtml(source.label),
    transfer.network ? `сеть ${escapeHtml(transfer.network)}` : null,
    STATUS[transfer.status],
  ]
    .filter(Boolean)
    .join(" · ");
  const lines = [head, where];
  // A deposit's address is the exchange's own deposit address: only a withdrawal names the other side.
  if (!deposit && transfer.address) {
    const own = ownWallet(transfer.address, wallets);
    lines.push(
      own
        ? `↔️ на свой кошелёк${own.label ? ` «${escapeHtml(own.label)}»` : ""} (${escapeHtml(shortAddress(own.address))})`
        : `➡️ на ${escapeHtml(shortAddress(transfer.address))}`,
    );
  }
  if (!deposit && transfer.fee !== null && Number(transfer.fee) > 0)
    lines.push(`💸 комиссия ${formatAmount(transfer.fee)} ${asset}`);
  const url = transferExplorerUrl(transferChain(transfer.network), transfer.txHash);
  if (url) lines.push(`🔗 <a href="${escapeHtml(url)}">транзакция</a>`);
  lines.push(`⏱ ${formatKyivTime(at)}`);
  return lines.join("\n");
}
