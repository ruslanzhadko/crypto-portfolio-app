import { cn } from '@/lib/utils/cn';

interface ErrorViewProps {
  /** HTTP status shown large, e.g. "404"; omitted for errors without one. */
  code?: string;
  title: string;
  description: string;
  /** Server error id (Next.js digest): users can quote it, the logs are searched by it. */
  reference?: { label: string; value: string };
  actions: React.ReactNode;
  /** Full screen for public pages; inside the dashboard the layout already fills the screen. */
  fullScreen?: boolean;
}

/** Shared look of the 404 and error pages: status, short explanation and a way forward. */
export function ErrorView({ code, title, description, reference, actions, fullScreen }: ErrorViewProps) {
  return (
    <main
      className={cn(
        'flex flex-col items-center justify-center px-6 py-16 text-center',
        fullScreen ? 'min-h-screen' : 'min-h-[60vh]',
      )}
    >
      {code && (
        <p className="gradient-text font-mono text-7xl font-bold tracking-tight sm:text-8xl" aria-hidden>
          {code}
        </p>
      )}
      <h1 className="mt-4 text-2xl font-semibold text-text sm:text-3xl">{title}</h1>
      <p className="mt-3 max-w-md text-sm text-text-muted sm:text-base">{description}</p>
      <div className="mt-8 flex flex-wrap items-center justify-center gap-3">{actions}</div>
      {reference && (
        <p className="mt-8 text-xs text-text-muted">
          {reference.label}: <code className="font-mono select-all">{reference.value}</code>
        </p>
      )}
    </main>
  );
}
