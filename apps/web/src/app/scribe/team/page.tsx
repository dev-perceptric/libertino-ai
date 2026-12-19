import { Suspense } from 'react';
import type { Metadata } from 'next';
import { TeamScreen } from '@/components/scribe/TeamScreen';

export const metadata: Metadata = { title: 'Team' };

export default function Page() {
  return (
    <Suspense fallback={<div className="sc-loading">Loading…</div>}>
      <TeamScreen />
    </Suspense>
  );
}
