'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { ErrorView } from '@/components/errors/error-view';
import './globals.css';

/**
 * Last boundary: the locale layout itself failed, so there is no html, translations or session.
 * It renders its own document (Next.js global-error convention) and picks the language from the URL.
 */
const TEXT = {
  en: {
    title: 'Something went wrong',
    description: 'The site could not load. Your data is safe; try again in a few seconds.',
    retry: 'Try again',
    home: 'Home',
    reference: 'Error code',
  },
  ru: {
    title: 'Что-то пошло не так',
    description: 'Сайт не загрузился. Ваши данные в безопасности, попробуйте ещё раз через несколько секунд.',
    retry: 'Повторить',
    home: 'На главную',
    reference: 'Код ошибки',
  },
  uk: {
    title: 'Щось пішло не так',
    description: 'Сайт не завантажився. Ваші дані в безпеці, спробуйте ще раз за кілька секунд.',
    retry: 'Повторити',
    home: 'На головну',
    reference: 'Код помилки',
  },
} as const;

export default function GlobalError({ error }: { error: Error & { digest?: string }; reset: () => void }) {
  const segment = usePathname()?.split('/')[1];
  const locale = segment === 'ru' || segment === 'uk' ? segment : 'en';
  const t = TEXT[locale];

  useEffect(() => {
    console.error('[global-error]', error);
  }, [error]);

  // A full reload: reset() cannot rebuild a root layout that failed on the server.
  return (
    <html lang={locale} className="dark">
      <body
        className="min-h-screen bg-background text-text antialiased"
        style={{ fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif' }}
      >
        <ErrorView
          code="500"
          title={t.title}
          description={t.description}
          fullScreen
          reference={error.digest ? { label: t.reference, value: error.digest } : undefined}
          actions={
            <>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="inline-flex h-10 items-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary-hover"
              >
                {t.retry}
              </button>
              <a
                href={`/${locale}`}
                className="inline-flex h-10 items-center rounded-lg border border-border px-4 text-sm font-medium hover:bg-surface-2"
              >
                {t.home}
              </a>
            </>
          }
        />
      </body>
    </html>
  );
}
