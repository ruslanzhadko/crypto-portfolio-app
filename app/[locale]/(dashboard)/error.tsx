'use client';

import { RouteError } from '@/components/errors/route-error';

/** Inside the dashboard layout: the sidebar stays, so the user can go elsewhere. */
export default function DashboardError(props: { error: Error & { digest?: string }; reset: () => void }) {
  return <RouteError {...props} home="/dashboard" />;
}
