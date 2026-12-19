import { Suspense } from 'react';
import type { Metadata } from 'next';
import { TemplatesScreen } from '@/components/scribe/TemplatesScreen';

export const metadata: Metadata = { title: 'Templates' };

export default function Page() {
  return (
    <Suspense fallback={<div className="sc-loading">Loading…</div>}>
      <TemplatesScreen />
    </Suspense>
  );
}
