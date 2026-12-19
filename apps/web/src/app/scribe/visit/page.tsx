import { Suspense } from 'react';
import type { Metadata } from 'next';
import { VisitScreen } from '@/components/scribe/VisitScreen';

export const metadata: Metadata = { title: 'Visit' };

export default function Page() {
  return (
    <Suspense fallback={<div className="sc-loading">Loading…</div>}>
      <VisitScreen />
    </Suspense>
  );
}
