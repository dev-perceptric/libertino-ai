import { Suspense } from 'react';
import type { Metadata } from 'next';
import { Dashboard } from '@/components/scribe/Dashboard';

export const metadata: Metadata = { title: 'Home' };

export default function Page() {
  return (
    <Suspense fallback={<div className="sc-loading">Loading…</div>}>
      <Dashboard />
    </Suspense>
  );
}
