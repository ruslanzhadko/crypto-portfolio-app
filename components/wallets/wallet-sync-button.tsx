'use client';

import { startTransition } from 'react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils/cn';
import { getChainDisplayName } from '@/lib/utils/networks';
import { runInBackground, useBackgroundTask } from '@/components/dashboard/background-tasks';
import { syncErrorText } from '@/components/wallets/sync-error-text';

export function WalletSyncButton({
  walletId,
  className,
}: {
  walletId: string;
  className?: string;
}) {
  const router = useRouter();
  const t = useTranslations('WalletCard');
  // A background task, not a transition: the user can leave the page while the wallet syncs.
  const isPending = useBackgroundTask(`wallet-sync:${walletId}`);
  const { toast } = useToast();

  function onSync() {
    runInBackground(`wallet-sync:${walletId}`, async () => {
      const res = await fetch(`/api/wallets/${walletId}/sync`, { method: 'POST' });
      if (!res.ok) {
        toast({
          variant: 'destructive',
          title: t('toastSyncFailedTitle'),
          description: await syncErrorText(res, t),
        });
        return;
      }
      const data = (await res.json()) as {
        result?: { tokensSynced?: number; spamFiltered?: number; unavailableChains?: string[] };
      };
      toast({
        title: t('toastSyncDoneTitle'),
        description: data.result?.unavailableChains?.length
          ? t('unavailableChains', {
              chains: [...new Set(data.result.unavailableChains.map(getChainDisplayName))].join(', '),
            })
          : t('toastSyncDoneDescription', {
              tokens: data.result?.tokensSynced ?? 0,
              spam: data.result?.spamFiltered ?? 0,
            }),
      });
      // Сигналізуємо клієнтським компонентам (TransactionList тощо) про оновлення
      window.dispatchEvent(new CustomEvent('wallet-synced', { detail: { walletId } }));
      startTransition(() => router.refresh());
    });
  }

  return (
    <Button onClick={onSync} disabled={isPending} className={className}>
      <RefreshCw className={cn('h-4 w-4', isPending && 'animate-spin')} />
      Sync
    </Button>
  );
}
