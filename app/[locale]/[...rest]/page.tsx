import { notFound } from 'next/navigation';

/**
 * Unknown addresses under a locale: Next.js renders not-found.tsx only when a route calls
 * notFound(), so without this catch-all they get the framework's untranslated 404
 * (next-intl docs, "Error files").
 */
export default function CatchAllPage() {
  notFound();
}
