import { AnkrApiError } from "@/lib/services/ankr";
import { HeliusApiError, HeliusConfigError } from "@/lib/services/helius";
import { TonApiError } from "@/lib/services/tonapi";

/**
 * Why a wallet sync failed, as a code the UI translates (WalletCard.syncError.*):
 * users saw raw provider text such as "Ankr: Ankr недоступний: Request failed with status code 404".
 * PROVIDER_CONFIG is ours to fix (key or plan), PROVIDER_BUSY passes by itself (rate limit),
 * PROVIDER_DOWN is any other provider failure.
 */
export type WalletSyncErrorCode = "PROVIDER_CONFIG" | "PROVIDER_BUSY" | "PROVIDER_DOWN" | "UNKNOWN";

const CONFIG_STATUSES = new Set([401, 402, 403, 404]);

function providerOf(err: unknown): { name: string; status?: number } | null {
  if (err instanceof AnkrApiError) return { name: "Ankr", status: err.status };
  if (err instanceof HeliusApiError) return { name: "Helius", status: err.status };
  if (err instanceof TonApiError) return { name: "TonAPI", status: err.status };
  return null;
}

export function walletSyncErrorCode(err: unknown): WalletSyncErrorCode {
  if (err instanceof HeliusConfigError) return "PROVIDER_CONFIG";
  const provider = providerOf(err);
  if (!provider) return "UNKNOWN";
  if (provider.status !== undefined && CONFIG_STATUSES.has(provider.status)) return "PROVIDER_CONFIG";
  if (provider.status === 429) return "PROVIDER_BUSY";
  return "PROVIDER_DOWN";
}

/** Short reason for logs and the admin alert: provider, HTTP status and the code, no response text. */
export function walletSyncErrorReason(err: unknown): string {
  if (err instanceof HeliusConfigError) return "Helius: HELIUS_API_KEY not set (PROVIDER_CONFIG)";
  const provider = providerOf(err);
  if (!provider) return (err instanceof Error ? `${err.name}: ${err.message}` : String(err)).slice(0, 120);
  return `${provider.name}: ${provider.status ? `HTTP ${provider.status}` : (err as Error).message.slice(0, 60)} (${walletSyncErrorCode(err)})`;
}
