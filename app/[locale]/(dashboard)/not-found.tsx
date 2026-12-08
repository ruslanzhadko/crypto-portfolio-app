import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';
import { BackButton } from '@/components/errors/back-button';
import { ErrorView } from '@/components/errors/error-view';

/** notFound() of a dashboard page (another user's wallet, a removed exchange): the sidebar stays. */
export default async function DashboardNotFound() {
  const t = await getTranslations('Errors');
  return (
    <ErrorView
      code="404"
      title={t('itemNotFoundTitle')}
      description={t('itemNotFoundDescription')}
      actions={
        <>
          <Button asChild>
            <Link href="/dashboard">{t('dashboard')}</Link>
          </Button>
          <BackButton label={t('back')} fallback="/dashboard" />
        </>
      }
    />
  );
}
