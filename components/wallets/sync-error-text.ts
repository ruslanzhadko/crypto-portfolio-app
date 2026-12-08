type Translate = (key: string) => string;

/** Toast text for a failed wallet sync: a translated reason when the API names one (lib/wallets/sync-errors.ts). */
export async function syncErrorText(res: Response, t: Translate): Promise<string> {
  const body = (await res.json().catch(() => null)) as
    | { error?: { message?: string; details?: { reason?: string } } }
    | null;
  const reason = body?.error?.details?.reason;
  if (reason === 'PROVIDER_CONFIG' || reason === 'PROVIDER_BUSY' || reason === 'PROVIDER_DOWN')
    return t(`syncError${reason}`);
  return t('toastSyncFailedRetry');
}
