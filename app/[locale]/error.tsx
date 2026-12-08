'use client';

import { RouteError } from '@/components/errors/route-error';

/** Public pages (landing, feed, changelog, sign-in): the dashboard has its own boundary. */
export default function LocaleError(props: { error: Error & { digest?: string }; reset: () => void }) {
  return <RouteError {...props} home="/" />;
}
