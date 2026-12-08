import Link from 'next/link';
import { ErrorView } from '@/components/errors/error-view';

/**
 * 404 outside the locale tree (a missing file such as /foo.png, which the middleware does not
 * localize). The root layout renders no document, so this page brings its own (next-intl docs).
 */
export default function RootNotFound() {
  return (
    <html lang="en" className="dark">
      <body
        className="min-h-screen bg-background text-text antialiased"
        style={{ fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif' }}
      >
        <ErrorView
          code="404"
          title="Page not found"
          description="The address may be mistyped, or the page was moved."
          fullScreen
          actions={
            <Link
              href="/"
              className="inline-flex h-10 items-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary-hover"
            >
              Home
            </Link>
          }
        />
      </body>
    </html>
  );
}
