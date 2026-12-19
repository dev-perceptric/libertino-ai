import { Suspense } from 'react';
import type { Metadata } from 'next';
import { PlansScreen } from '@/components/scribe/PlansScreen';

export const metadata: Metadata = { title: 'Plans' };

export default function Page() {
  return (
    <Suspense fallback={<div className="sc-loading">Loading…</div>}>
      <PlansScreen />
    </Suspense>
  );
}
