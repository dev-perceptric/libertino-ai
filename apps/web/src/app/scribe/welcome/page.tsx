import { Suspense } from 'react';
import type { Metadata } from 'next';
import { Welcome } from '@/components/scribe/Welcome';

export const metadata: Metadata = { title: 'Welcome' };

export default function Page() {
  return (
    <Suspense fallback={<div className="sc-loading">Loading…</div>}>
      <Welcome />
    </Suspense>
  );
}
