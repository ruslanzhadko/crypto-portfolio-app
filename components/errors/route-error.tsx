'use client';

import { startTransition, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { RotateCw } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';
import { ErrorView } from './error-view';

/**
 * Body of an error.tsx boundary. The raw message is never shown: in production a server error
 * reaches the browser only as a digest, and a client message can be technical. The digest is
 * shown so a user can quote it and the server log can be searched for it.
 */
export function RouteError({
  error,
  reset,
  home,
}: {
  error: Error & { digest?: string };
  reset: () => void;
  home: '/' | '/dashboard';
}) {
  const t = useTranslations('Errors');
  const router = useRouter();

  useEffect(() => {
    console.error('[error-boundary]', error);
  }, [error]);

  // reset() alone re-renders only the client part; refresh() asks the server components again.
  function retry() {
    startTransition(() => {
      router.refresh();
      reset();
    });
  }

  return (
    <ErrorView
      code="500"
      title={t('errorTitle')}
      description={t('errorDescription')}
      fullScreen={home === '/'}
      reference={error.digest ? { label: t('reference'), value: error.digest } : undefined}
      actions={
        <>
          <Button onClick={retry}>
            <RotateCw className="h-4 w-4" />
            {t('retry')}
          </Button>
          <Button variant="outline" asChild>
            <Link href={home}>{home === '/' ? t('home') : t('dashboard')}</Link>
          </Button>
        </>
      }
    />
  );
}
