import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';
import { BackButton } from '@/components/errors/back-button';
import { ErrorView } from '@/components/errors/error-view';

/** 404 for unknown addresses ([...rest]) and notFound() outside the dashboard. */
export default async function NotFound() {
  const t = await getTranslations('Errors');
  return (
    <ErrorView
      code="404"
      title={t('notFoundTitle')}
      description={t('notFoundDescription')}
      fullScreen
      actions={
        <>
          <Button asChild>
            <Link href="/">{t('home')}</Link>
          </Button>
          <BackButton label={t('back')} fallback="/" />
        </>
      }
    />
  );
}
