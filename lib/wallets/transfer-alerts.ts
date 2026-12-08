import { prisma } from "@/lib/db/prisma";
import { isDemoUser } from "@/lib/demo/config";
import { escapeHtml, formatKyivTime, sendTelegramHtml } from "@/lib/services/telegram";
import {
  readPositionAlertSettings,
  transferAlertsOn,
} from "@/lib/positions/alert-settings";
import {
  getWalletTransactionsPayload,
  type TransactionWalletRef,
} from "@/lib/services/wallet-transactions";
import { transferExplorerUrl } from "@/lib/exchanges/transfer-networks";
import {
  formatAmount,
  ownWallet,
  shortAddress,
  type OwnWallet,
} from "@/lib/exchanges/transfer-alert-format";

/**
 * Telegram alerts for wallet sends and receives, and the signal for a quick balance sync.
 * Runs in the :00/:30 window of the trigger worker, when the database is awake anyway: each
 * wallet's newest transactions are read from the same providers as the site's transaction list
 * (spam marked the same way) and compared in memory. Every active wallet is read, so a wallet with
 * a new transaction is synced in the same window instead of waiting for its 4-hour turn; the
 * Telegram message goes only to users who turned transfer alerts on.
 * Free-tier budget: one read per wallet per window (two or three provider calls).
 *
 * The first read after a start is the base: only transactions made after the start are reported.
 */
const PAGE_SIZE = 10;
/** The window also runs the wallet price update; wallets left over continue in the next window. */
const TIME_BUDGET_MS = 90_000;
const SEEN_LIMIT = 200;

export type WalletTx = {
  hash?: string | null;
  chainName?: string;
  type?: string;
  tokenSymbol?: string | null;
  value?: number | null;
  fromAddress?: string | null;
  toAddress?: string | null;
  timestamp?: string;
  isSpam?: boolean;
};

type Watched = TransactionWalletRef & {
  label: string | null;
  /** Null when the user gets no transfer alerts: the wallet is read for the quick sync only. */
  chatId: string | null;
  own: OwnWallet[];
  seen: Set<string> | null;
};

const CHAIN_NAMES: Record<string, string> = {
  ethereum: "Ethereum",
  bsc: "BNB Chain",
  polygon: "Polygon",
  arbitrum: "Arbitrum",
  optimism: "Optimism",
  base: "Base",
  avalanche: "Avalanche",
  xlayer: "X Layer",
  solana: "Solana",
  ton: "TON",
};

const keyOf = (tx: WalletTx) => `${tx.chainName ?? ""}:${tx.hash ?? ""}:${tx.type ?? ""}`;

/** Plain sends and receives only: swaps and trades are not transfers. */
export function isTransfer(tx: WalletTx): boolean {
  return (
    (tx.type === "send" || tx.type === "receive") &&
    !tx.isSpam &&
    !!tx.hash &&
    !!tx.tokenSymbol &&
    typeof tx.value === "number" &&
    tx.value > 0
  );
}

export function formatWalletTransfer(
  tx: WalletTx,
  wallet: { label: string | null; address: string },
  own: readonly OwnWallet[],
): string {
  const out = tx.type === "send";
  const head = `${out ? "📤" : "📥"} <b>${out ? "Отправлено" : "Получено"}: ${formatAmount(String(tx.value))} ${escapeHtml(tx.tokenSymbol ?? "")}</b>`;
  const name = wallet.label
    ? `Кошелёк «${escapeHtml(wallet.label)}»`
    : `Кошелёк ${escapeHtml(shortAddress(wallet.address))}`;
  const chain = tx.chainName ? (CHAIN_NAMES[tx.chainName] ?? escapeHtml(tx.chainName)) : null;
  const lines = [head, [name, chain].filter(Boolean).join(" · ")];
  const other = out ? tx.toAddress : tx.fromAddress;
  if (other) {
    const mine = ownWallet(other, own.filter((w) => w.address.toLowerCase() !== wallet.address.toLowerCase()));
    lines.push(
      mine
        ? `↔️ ${out ? "на свой кошелёк" : "со своего кошелька"}${mine.label ? ` «${escapeHtml(mine.label)}»` : ""}`
        : `${out ? "➡️ на" : "⬅️ от"} ${escapeHtml(shortAddress(other))}`,
    );
  }
  const url = transferExplorerUrl(tx.chainName ?? null, tx.hash ?? null);
  if (url) lines.push(`🔗 <a href="${escapeHtml(url)}">транзакция</a>`);
  const at = tx.timestamp ? new Date(tx.timestamp) : new Date();
  lines.push(`⏱ ${formatKyivTime(at)}`);
  return lines.join("\n");
}

export class WalletTransferAlertService {
  private wallets: Watched[] = [];
  /** Where the next window starts when the last one ran out of time. */
  private cursor = 0;
  /** Wallets with a new transaction since the last takeActive(), to be synced. */
  private active = new Set<string>();

  constructor(
    private readonly startedAt = Date.now(),
    private readonly read: (wallet: TransactionWalletRef) => Promise<WalletTx[]> = async (wallet) =>
      (await getWalletTransactionsPayload(wallet, undefined, null, PAGE_SIZE)).transactions as WalletTx[],
  ) {}

  get size() {
    return this.wallets.length;
  }

  async reload() {
    const users = (
      await prisma.user.findMany({
        where: { isBlocked: false, wallets: { some: { isActive: true } } },
        select: {
          id: true,
          telegramChatId: true,
          telegramNotificationsEnabled: true,
          positionAlerts: true,
          wallets: {
            where: { isActive: true },
            select: { id: true, address: true, network: true, label: true },
          },
        },
      })
    ).filter((u) => !isDemoUser(u.id));
    const known = new Map(this.wallets.map((w) => [w.id, w]));
    let alerted = 0;
    this.wallets = users.flatMap((u) => {
      const chatId =
        process.env.TELEGRAM_BOT_TOKEN &&
        u.telegramChatId &&
        u.telegramNotificationsEnabled &&
        u.positionAlerts !== null &&
        transferAlertsOn(readPositionAlertSettings(u.positionAlerts))
          ? u.telegramChatId
          : null;
      if (chatId) alerted++;
      return u.wallets.map((w) => ({
        id: w.id,
        address: w.address,
        network: w.network,
        label: w.label,
        chatId,
        own: u.wallets,
        seen: known.get(w.id)?.seen ?? null,
      }));
    });
    console.log(
      `[wallet-transfers] ${users.length} user(s), ${this.wallets.length} wallet(s), alerts for ${alerted} user(s)`,
    );
  }

  /** Wallets that had a new transaction since the last call; the caller syncs them. */
  takeActive(): string[] {
    const ids = [...this.active];
    this.active.clear();
    return ids;
  }

  /** One read per wallet, as many as fit in the time budget. */
  async poll() {
    const began = Date.now();
    const count = this.wallets.length;
    const start = this.cursor;
    for (let i = 0; i < count; i++) {
      if (Date.now() - began > TIME_BUDGET_MS) {
        console.warn(`[wallet-transfers] time budget used; ${count - i} wallet(s) wait for the next window`);
        return;
      }
      const index = (start + i) % count;
      this.cursor = (index + 1) % count;
      const wallet = this.wallets[index]!;
      let rows: WalletTx[];
      try {
        rows = await this.read(wallet);
      } catch {
        console.warn(`[wallet-transfers] ${wallet.network} read failed`);
        continue;
      }
      await this.compare(wallet, rows);
    }
  }

  async compare(wallet: Watched, rows: WalletTx[]) {
    const first = wallet.seen === null;
    const seen = (wallet.seen ??= new Set());
    // Swaps and contract calls change balances too; spam airdrops do not count.
    const fresh = rows
      .filter((tx) => !!tx.hash && !tx.isSpam)
      .filter((tx) => !seen.has(keyOf(tx)))
      .sort((a, b) => Date.parse(a.timestamp ?? "") - Date.parse(b.timestamp ?? ""));
    for (const tx of fresh) {
      seen.add(keyOf(tx));
      const at = Date.parse(tx.timestamp ?? "");
      if (first && !(at >= this.startedAt)) continue;
      this.active.add(wallet.id);
      if (!wallet.chatId || !isTransfer(tx)) continue;
      await sendTelegramHtml(wallet.chatId, formatWalletTransfer(tx, wallet, wallet.own)).catch(() =>
        console.warn("[wallet-transfers] message not sent"),
      );
    }
    // Keep the newest keys only; older transactions never come back in a short page.
    if (seen.size > SEEN_LIMIT) for (const key of [...seen].slice(0, seen.size - SEEN_LIMIT)) seen.delete(key);
  }
}
