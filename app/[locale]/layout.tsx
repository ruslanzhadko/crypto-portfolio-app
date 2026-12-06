import type { Metadata, Viewport } from 'next';
import { JetBrains_Mono, Manrope } from 'next/font/google';
import { SessionProvider } from 'next-auth/react';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, setRequestLocale } from 'next-intl/server';
import { SpeedInsights } from '@vercel/speed-insights/next';
import { Analytics } from '@vercel/analytics/next';
import { Toaster } from '@/components/ui/toaster';
import { PrizeProvider } from '@/contexts/prize-context';
import { routing } from '@/i18n/routing';
import { notFound } from 'next/navigation';
import '../globals.css';

const manrope = Manrope({
  subsets: ['latin', 'cyrillic'],
  variable: '--font-manrope',
  display: 'swap',
});

const mono = JetBrains_Mono({
  subsets: ['latin'],
  variable: '--font-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'CryptoPortfolio',
  applicationName: 'CryptoPortfolio',
  manifest: '/manifest.webmanifest',
  appleWebApp: {
    capable: true,
    title: 'CryptoPortfolio',
    statusBarStyle: 'default',
  },
  // An `icons` object here replaces the file-based app/icon.png, so the favicon has to be listed too.
  icons: {
    icon: [
      { url: '/icons/app-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icons/app-512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: [{ url: '/icons/app-180.png', sizes: '180x180', type: 'image/png' }],
  },
  description:
    'Track your crypto portfolio across 10 networks with real-time price analytics.',
};

export const viewport: Viewport = {
  themeColor: '#0a0a0f',
  width: 'device-width',
  initialScale: 1,
};

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

export default async function LocaleLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;

  if (!routing.locales.includes(locale as (typeof routing.locales)[number])) {
    notFound();
  }

  setRequestLocale(locale);

  const messages = await getMessages();

  return (
    <html lang={locale} className={`dark ${manrope.variable} ${mono.variable}`}>
      <body className="min-h-screen bg-background font-sans text-text antialiased">
        <NextIntlClientProvider messages={messages}>
          <SessionProvider>
            <PrizeProvider>
              {children}
              <Toaster />
            </PrizeProvider>
          </SessionProvider>
        </NextIntlClientProvider>
        {/* Vercel-only scripts; the self-hosted build has no /_vercel endpoints. */}
        {process.env.VERCEL && (
          <>
            <SpeedInsights />
            <Analytics />
          </>
        )}
      </body>
    </html>
  );
}
