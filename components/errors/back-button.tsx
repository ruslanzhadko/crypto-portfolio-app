'use client';

import { ArrowLeft } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';

/** Goes to the previous page; opened from outside (no history), it leads to `fallback`. */
export function BackButton({ label, fallback }: { label: string; fallback: string }) {
  const router = useRouter();
  return (
    <Button
      variant="ghost"
      onClick={() => (window.history.length > 1 ? router.back() : router.push(fallback))}
    >
      <ArrowLeft className="h-4 w-4" />
      {label}
    </Button>
  );
}
